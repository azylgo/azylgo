"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type { CabinetVersion } from "../../shared/contracts/cabinet";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { documentPackageMessages } from "../../shared/i18n/document-package";
import { reviewActionMessages } from "../../shared/i18n/review-actions";
import { supportMessages } from "../../shared/i18n/support";
import { CabinetApiError, cabinetCommand, cabinetGet } from "../../shared/ui/cabinet-api";
import { CabinetFailure, CabinetLoading } from "../../shared/ui/CabinetState";
import styles from "./ProfessionalPackageReviewScreen.module.css";

type Disposition = "included" | "excluded_duplicate" | "excluded_blank" | "excluded_unreadable";
type PackageDocument = {
  documentKey: string;
  position: number;
  classificationKey: string;
  pageCount: number;
  titlePl: string;
  titleApplicant: string | null;
  applicantLanguageTag: string | null;
};
type PackagePage = {
  pageId: string;
  pageVersionId: string;
  assetId: string;
  sourcePageNumber: number;
  sourceOrdinal: number;
  disposition: Disposition;
  documentKey: string | null;
  position: number | null;
  rotationDegrees: number;
  duplicateOfPageId: string | null;
  reasonKey: string | null;
  qualityStatus: string | null;
};
type PackageWarning = {
  id: string;
  kind: string;
  severity: "info" | "attention" | "blocking";
  pageId: string | null;
  documentKey: string | null;
  detail: string;
};
type PackageRequest = {
  id: string;
  kind: string;
  status: string;
  text: string;
  responseText: string | null;
  responseUploadSessionId: string | null;
  responsePackageId: string | null;
  responseReviewId: string | null;
  dueOn: string | null;
};
type DocumentPackage = {
  id: string;
  version: number;
  status: string;
  counts: { sourcePages: number; accountedPages: number; documents: number; excludedPages: number; warnings: number };
  documents: PackageDocument[];
  pages: PackagePage[];
  warnings: PackageWarning[];
  requests: PackageRequest[];
};
type ReviewDetail = {
  id: string;
  dossierId: string;
  targetId: string;
  requiredReviewLevel: "R1" | "R2" | "R3";
  dossierRevision: number;
  claimedBySelf: boolean;
  documentPackage: DocumentPackage;
};
type Lease = { token: string; dossierRevision: number };

function asVersion(revision: number): CabinetVersion {
  return `rev-${revision}`;
}

function safeError(error: unknown) {
  return error instanceof CabinetApiError
    ? error
    : new CabinetApiError({
        status: 0,
        code: "REQUEST_FAILED",
        messageKey: "cabinet.request.failed",
        retryable: true,
        requestId: null,
        currentVersion: null,
        fieldErrors: [],
      });
}

function nextRevision(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export default function ProfessionalPackageReviewScreen({
  locale,
  reviewId,
  reviewBasePath = "/profesjonalista/przeglady",
}: {
  locale: AzylGoLocale;
  reviewId: string;
  reviewBasePath?: string;
}) {
  const router = useRouter();
  const common = cabinetMessages(locale);
  const packageCopy = documentPackageMessages(locale);
  const reviewCopy = reviewActionMessages(locale);
  const supportCopy = supportMessages(locale);
  const endpoint = `/api/v2/work/reviews/${encodeURIComponent(reviewId)}`;
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [documents, setDocuments] = useState<PackageDocument[]>([]);
  const [pages, setPages] = useState<PackagePage[]>([]);
  const [lease, setLease] = useState<Lease | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CabinetApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [acknowledgeWarnings, setAcknowledgeWarnings] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<{ signature: string; key: string } | null>(null);

  function applyDetail(next: ReviewDetail) {
    setDetail(next);
    setDocuments(next.documentPackage.documents);
    setPages(next.documentPackage.pages);
    setError(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    cabinetGet<ReviewDetail>(endpoint, controller.signal).then((response) => {
      if (controller.signal.aborted) return;
      setDetail(response.data);
      setDocuments(response.data.documentPackage.documents);
      setPages(response.data.documentPackage.pages);
      setError(null);
    }).catch((value) => {
      if (!controller.signal.aborted) setError(safeError(value));
    });
    return () => controller.abort();
  }, [endpoint, attempt]);

  /*
   * Explicit reloads run only after a staff command. Keeping them out of the
   * mount effect avoids a second synchronous state transition and preserves
   * the currently visible review while the authoritative response arrives.
   */
  async function loadAfterCommand() {
    const response = await cabinetGet<ReviewDetail>(endpoint);
    applyDetail(response.data);
  }

  const assignedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of pages) {
      if (page.disposition === "included" && page.documentKey) {
        counts.set(page.documentKey, (counts.get(page.documentKey) ?? 0) + 1);
      }
    }
    return counts;
  }, [pages]);
  const blockingWarnings = detail?.documentPackage.warnings.filter((warning) => warning.severity === "blocking") ?? [];

  async function claim() {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await cabinetCommand<{
        claim: { leaseToken: string };
        dossierRevision: number;
      }>(endpoint, { action: "claim" }, { version: asVersion(detail.dossierRevision) });
      setLease({
        token: response.data.claim.leaseToken,
        dossierRevision: nextRevision(response.data.dossierRevision, detail.dossierRevision + 1),
      });
      setDetail((current) => current ? { ...current, claimedBySelf: true } : current);
      setNotice(reviewCopy.leaseHelp);
    } catch (value) {
      setError(safeError(value));
    } finally {
      setBusy(false);
    }
  }

  async function command(action: string, payload: Record<string, unknown> = {}) {
    if (!lease || busy) return null;
    const body = { action, leaseToken: lease.token, ...payload };
    const signature = JSON.stringify(body);
    if (!pending.current || pending.current.signature !== signature) {
      pending.current = { signature, key: crypto.randomUUID() };
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await cabinetCommand<Record<string, unknown>>(
        endpoint,
        body,
        { version: asVersion(lease.dossierRevision), idempotencyKey: pending.current.key },
      );
      pending.current = null;
      const revision = nextRevision(response.data.dossierRevision, lease.dossierRevision + 1);
      setLease((current) => current ? { ...current, dossierRevision: revision } : current);
      return response.data;
    } catch (value) {
      const safe = safeError(value);
      if (safe.status === 403 || safe.status === 409 || safe.status === 412) setLease(null);
      setError(safe);
      return null;
    } finally {
      setBusy(false);
    }
  }

  function updatePage(pageId: string, patch: Partial<PackagePage>) {
    setPages((current) => current.map((page) => page.pageId === pageId ? { ...page, ...patch } : page));
  }

  function addDocument() {
    const documentKey = `manual_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    setDocuments((current) => [...current, {
      documentKey,
      position: current.length,
      classificationKey: "unknown",
      pageCount: 0,
      titlePl: common.common.noTitle,
      titleApplicant: null,
      applicantLanguageTag: null,
    }]);
  }

  async function saveCorrection() {
    const activeDocuments = documents
      .filter((document) => (assignedCounts.get(document.documentKey) ?? 0) > 0)
      .map((document, position) => ({ ...document, position }));
    if (!activeDocuments.length || pages.some((page) => page.disposition === "included" && !page.documentKey)) return;
    const data = await command("package_correct", { documents: activeDocuments, pages });
    const nextReviewId = typeof data?.reviewItemId === "string" ? data.reviewItemId : null;
    if (nextReviewId) router.replace(`${reviewBasePath}/${encodeURIComponent(nextReviewId)}`);
  }

  async function requestMaterial(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const message = String(form.get("message") ?? "").trim();
    if (!message) return;
    const data = await command("package_request_material", {
      requestKind: String(form.get("requestKind") ?? "document"),
      message,
      ...(form.get("documentKey") ? { documentKey: String(form.get("documentKey")) } : {}),
      ...(form.get("pageId") ? { pageId: String(form.get("pageId")) } : {}),
      ...(form.get("dueOn") ? { dueOn: String(form.get("dueOn")) } : {}),
    });
    if (data) {
      formElement.reset();
      setNotice(supportCopy.saved);
      await loadAfterCommand().catch((value) => setError(safeError(value)));
    }
  }

  async function reprocess() {
    const data = await command("package_reprocess");
    if (data) {
      setNotice(packageCopy.statusReceived);
      await loadAfterCommand().catch((value) => setError(safeError(value)));
    }
  }

  async function approve() {
    const data = await command("package_approve", {
      acknowledgeWarnings: acknowledgeWarnings || blockingWarnings.length === 0,
      reasonKey: "package_reviewed",
    });
    if (data) router.push(reviewBasePath);
  }

  if (!detail && !error) return <CabinetLoading copy={common.common} />;
  if (!detail && error) return <CabinetFailure copy={common.common} error={error} onRetry={() => setAttempt((value) => value + 1)} />;
  if (!detail) return null;

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p>{packageCopy.packagesTitle}</p>
        <h1>{packageCopy.proposed}</h1>
        <p>{packageCopy.pagesAccounted.replace("{count}", String(detail.documentPackage.counts.accountedPages))}</p>
      </header>

      {error && <CabinetFailure copy={common.common} error={error} onRetry={() => setAttempt((value) => value + 1)} />}
      {notice && <p className={styles.notice} role="status">{notice}</p>}

      {!lease && (
        <section className={styles.claim}>
          <p>{reviewCopy.leaseHelp}</p>
          <button type="button" disabled={busy} onClick={() => void claim()}>
            {detail.claimedBySelf ? reviewCopy.renewClaim : reviewCopy.claim}
          </button>
        </section>
      )}

      <section className={styles.workspace} aria-busy={busy}>
        <div className={styles.sourceColumn}>
          <h2>{packageCopy.originals}</h2>
          <ol className={styles.sourcePages}>
            {pages.map((page) => (
              <li key={page.pageId} className={styles.sourcePage} data-excluded={page.disposition !== "included"}>
                <img
                  src={`/api/v2/work/reviews/${encodeURIComponent(reviewId)}/pages/${encodeURIComponent(page.pageId)}/preview?versionId=${encodeURIComponent(page.pageVersionId)}`}
                  alt={`${common.assembly.pagePreview} ${page.sourceOrdinal + 1}`}
                  loading="lazy"
                  style={{ transform: `rotate(${page.rotationDegrees}deg)` }}
                />
                <div className={styles.pageMeta}>
                  <strong>{common.assembly.pagePreview} {page.sourceOrdinal + 1}</strong>
                  <small><bdi>{page.assetId}</bdi> · {page.sourcePageNumber}</small>
                  <label>
                    {packageCopy.proposed}
                    <select
                      value={page.disposition}
                      disabled={!lease || busy}
                      onChange={(event) => {
                        const disposition = event.target.value as Disposition;
                        updatePage(page.pageId, {
                          disposition,
                          documentKey: disposition === "included"
                            ? page.documentKey ?? documents[0]?.documentKey ?? null
                            : null,
                        });
                      }}
                    >
                      <option value="included">{packageCopy.proposed}</option>
                      <option value="excluded_duplicate">{packageCopy.excludedPages} · 2×</option>
                      <option value="excluded_blank">{packageCopy.excludedPages} · —</option>
                      <option value="excluded_unreadable">{packageCopy.excludedPages} · ?</option>
                    </select>
                  </label>
                  {page.disposition === "included" && (
                    <label>
                      {common.assembly.documentTitle}
                      <select
                        value={page.documentKey ?? ""}
                        disabled={!lease || busy}
                        onChange={(event) => updatePage(page.pageId, { documentKey: event.target.value || null })}
                      >
                        <option value="">—</option>
                        {documents.map((document) => (
                          <option key={document.documentKey} value={document.documentKey}>{document.titlePl}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    {common.actions.rotate}
                    <select
                      value={page.rotationDegrees}
                      disabled={!lease || busy}
                      onChange={(event) => updatePage(page.pageId, { rotationDegrees: Number(event.target.value) })}
                    >
                      {[0, 90, 180, 270].map((degrees) => <option key={degrees} value={degrees}>{degrees}°</option>)}
                    </select>
                  </label>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className={styles.packageColumn}>
          <div className={styles.sectionTitle}>
            <h2>{packageCopy.proposed}</h2>
            <button type="button" disabled={!lease || busy} onClick={addDocument}>{common.assembly.startNewDocument}</button>
          </div>
          <ol className={styles.documents}>
            {documents.map((document, index) => (
              <li key={document.documentKey}>
                <label>
                  {common.assembly.documentTitle}
                  <input
                    value={document.titlePl}
                    maxLength={200}
                    disabled={!lease || busy}
                    onChange={(event) => setDocuments((current) => current.map((item) => item.documentKey === document.documentKey
                      ? { ...item, titlePl: event.target.value }
                      : item))}
                  />
                </label>
                <p>{common.common.itemsCount}: {assignedCounts.get(document.documentKey) ?? 0}</p>
                <small><bdi>{document.classificationKey}</bdi></small>
                <button
                  type="button"
                  disabled={!lease || busy || (assignedCounts.get(document.documentKey) ?? 0) > 0}
                  onClick={() => setDocuments((current) => current.filter((item) => item.documentKey !== document.documentKey)
                    .map((item, position) => ({ ...item, position })))}
                >
                  {common.actions.remove} {index + 1}
                </button>
              </li>
            ))}
          </ol>

          {detail.documentPackage.warnings.length > 0 && (
            <section className={styles.warnings}>
              <h2>{packageCopy.warningsTitle}</h2>
              <ul>{detail.documentPackage.warnings.map((warning) => (
                <li key={warning.id} data-severity={warning.severity}>
                  <strong><bdi>{warning.kind}</bdi></strong>
                  {warning.detail && <p>{warning.detail}</p>}
                </li>
              ))}</ul>
            </section>
          )}

          {detail.documentPackage.requests.length > 0 && (
            <section className={styles.requests}>
              <h2>{packageCopy.requestMaterial}</h2>
              <ul>{detail.documentPackage.requests.map((request) => (
                <li key={request.id}>
                  {request.kind === "question" ? supportCopy.requestAnswer : supportCopy.requestDocument}
                  {request.status === "answered_pending_review" && ` · ${common.actions.uploadComplete}`}
                  {request.text && <p>{request.text}</p>}
                  {request.responseText && <blockquote dir="auto">{request.responseText}</blockquote>}
                  {request.responseUploadSessionId && <p>{common.actions.uploadComplete}: <bdi>{request.responseUploadSessionId}</bdi></p>}
                  {request.responseReviewId && (
                    <Link href={`${reviewBasePath}/${encodeURIComponent(request.responseReviewId)}`}>{packageCopy.proposed}</Link>
                  )}
                </li>
              ))}</ul>
            </section>
          )}

          <form className={styles.requestForm} onSubmit={(event) => void requestMaterial(event)}>
            <h2>{packageCopy.requestMaterial}</h2>
            <label>
              {supportCopy.requestDocument}
              <select name="requestKind" disabled={!lease || busy}>
                <option value="document">{supportCopy.requestDocument}</option>
                <option value="readable_copy">{supportCopy.requestDocument} · {packageCopy.statusManual}</option>
                <option value="page">{common.assembly.pagePreview}</option>
                <option value="question">{supportCopy.requestAnswer}</option>
              </select>
            </label>
            <label>
              {common.assembly.documentTitle}
              <select name="documentKey" disabled={!lease || busy}>
                <option value="">—</option>
                {documents.map((document) => <option key={document.documentKey} value={document.documentKey}>{document.titlePl}</option>)}
              </select>
            </label>
            <label>
              {common.assembly.pagePreview}
              <select name="pageId" disabled={!lease || busy}>
                <option value="">—</option>
                {pages.map((page) => <option key={page.pageId} value={page.pageId}>{page.sourceOrdinal + 1}</option>)}
              </select>
            </label>
            <label>
              {common.common.due}
              <input name="dueOn" type="date" disabled={!lease || busy} />
            </label>
            <label className={styles.requestMessage}>
              {supportCopy.write}
              <textarea name="message" rows={4} maxLength={1200} required disabled={!lease || busy} />
            </label>
            <button type="submit" disabled={!lease || busy}>{packageCopy.requestMaterial}</button>
          </form>
        </div>
      </section>

      <section className={styles.actions}>
        <button type="button" disabled={!lease || busy} onClick={() => void saveCorrection()}>{packageCopy.saveCorrection}</button>
        <button type="button" disabled={!lease || busy} onClick={() => void reprocess()}>{packageCopy.reprocess}</button>
        {blockingWarnings.length > 0 && (
          <label className={styles.acknowledge}>
            <input type="checkbox" checked={acknowledgeWarnings} onChange={(event) => setAcknowledgeWarnings(event.target.checked)} />
            {packageCopy.warningsTitle}: {blockingWarnings.length}
          </label>
        )}
        <button
          className={styles.approve}
          type="button"
          disabled={!lease || busy || (blockingWarnings.length > 0 && !acknowledgeWarnings)}
          onClick={() => void approve()}
        >
          {packageCopy.approve}
        </button>
      </section>
    </div>
  );
}

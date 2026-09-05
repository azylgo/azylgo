"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../../lib/azylgo-locale";
import { cabinetMessages } from "../../../shared/i18n/cabinet";
import { documentPackageMessages } from "../../../shared/i18n/document-package";
import { cabinetGet } from "../../../shared/ui/cabinet-api";
import styles from "./DocumentPackageStatusScreen.module.css";

type PackageState =
  | "uploading" | "processing" | "in_review" | "needs_more" | "approved" | "manual_review";

type PackageStatus = {
  id: string;
  uploadSessionId: string;
  state: PackageState;
  fileCount: number;
  pageCount: number;
  documentCount: number;
  openRequestCount: number;
  receivedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
};

const REFRESH_MILLISECONDS = 20_000;

function localTime(value: string | null, locale: AzylGoLocale) {
  if (!value) return null;
  const parsed = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })
    .format(parsed);
}

/**
 * The applicant receipt and processing status. This screen deliberately offers
 * no page grouping, splitting, ordering or duplicate tooling: manual assembly
 * lives in the staff workspace, including when automatic sorting fails.
 */
export default function DocumentPackageStatusScreen({
  locale,
  sessionId,
}: {
  locale: AzylGoLocale;
  sessionId: string;
}) {
  const copy = cabinetMessages(locale);
  const packageCopy = documentPackageMessages(locale);
  const meta = AZYLGO_LOCALE_META[locale];
  const [status, setStatus] = useState<PackageStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const response = await cabinetGet<PackageStatus>(
      `/api/v2/me/dossier/document-packages/${encodeURIComponent(sessionId)}`,
      signal,
    );
    if (signal?.aborted) return;
    setStatus(response.data);
    setFailed(false);
  }, [sessionId]);

  useEffect(() => {
    const controller = new AbortController();
    const read = () => {
      if (document.visibilityState !== "visible") return;
      // A temporary read failure never hides the receipt that is already shown.
      void refresh(controller.signal).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    };
    read();
    const timer = window.setInterval(read, REFRESH_MILLISECONDS);
    window.addEventListener("focus", read);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [refresh]);

  const state = status?.state ?? "processing";
  const statusLabel = state === "uploading"
    ? packageCopy.statusUploading
    : state === "processing"
      ? packageCopy.statusReceived
      : state === "in_review"
        ? packageCopy.statusReview
        : state === "needs_more"
          ? packageCopy.statusNeedsMore
          : state === "approved"
            ? packageCopy.statusApproved
            : packageCopy.statusManual;
  const tone = state === "needs_more"
    ? styles.statusAction
    : state === "approved"
      ? styles.statusDone
      : styles.statusNeutral;
  const receivedAt = localTime(status?.receivedAt ?? status?.createdAt ?? null, locale);

  return (
    <div className={styles.page} lang={meta.htmlLang} dir={meta.direction}>
      <header className={styles.intro}>
        <p>{copy.applicantRoutes.documents.eyebrow}</p>
        <h1>{packageCopy.receiptTitle}</h1>
        <p>{packageCopy.receiptLead}</p>
      </header>

      <section className={styles.receipt} aria-label={packageCopy.receiptTitle}>
        <dl>
          <dt>{packageCopy.filesReceived.replace("{count}", "")}</dt>
          <dd>{status ? status.fileCount : copy.common.loading}</dd>
          {receivedAt && (
            <>
              <dt>{copy.common.updated}</dt>
              <dd>{receivedAt}</dd>
            </>
          )}
        </dl>
        <p>{packageCopy.noSorting}</p>
      </section>

      <section className={`${styles.status} ${tone}`} aria-live="polite">
        <strong>{statusLabel}</strong>
        {state === "needs_more" && (
          <Link className="button button-primary" href="/konto/wiadomosci">
            {copy.actions.addDocuments}
          </Link>
        )}
        {state === "approved" && (
          <Link className="button button-secondary" href="/konto/dokumenty">
            {packageCopy.openDocuments}
          </Link>
        )}
        {state !== "needs_more" && state !== "approved" && <p>{packageCopy.closePage}</p>}
      </section>

      {failed && (
        <p role="status">
          {copy.common.errorTitle}{" "}
          <button type="button" onClick={() => void refresh().catch(() => setFailed(true))}>
            {copy.common.retry}
          </button>
        </p>
      )}

      <div className={styles.actions}>
        <Link href="/konto/dokumenty/nowe">{copy.actions.addDocuments}</Link>
        <Link href="/konto">{copy.common.back}</Link>
      </div>
    </div>
  );
}

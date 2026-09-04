"use client";

import { useCallback, useEffect, useState } from "react";
import type { AzylGoLocale } from "../../../lib/azylgo-locale";
import type { CabinetItem, CabinetMeta, CabinetVersion } from "../../../shared/contracts/cabinet";
import { cabinetMessages } from "../../../shared/i18n/cabinet";
import { CabinetApiError, cabinetCommand, cabinetGet } from "../../../shared/ui/cabinet-api";
import { CabinetEmpty, CabinetFailure, CabinetLoading } from "../../../shared/ui/CabinetState";
import styles from "./DocumentViewerScreen.module.css";

type DocumentPage = {
  id: string;
  position: number;
  pageVersionId: string;
  version: number;
  widthPx: number;
  heightPx: number;
};

type DocumentItem = CabinetItem & {
  title?: string;
  status?: string;
  latestVersion?: {
    id?: string;
    version?: number;
    normalizedPdfReady?: boolean;
  } | null;
  pages?: DocumentPage[];
};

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

export default function DocumentViewerScreen({
  locale,
  documentId,
  mode = "applicant",
  dossierId,
}: {
  locale: AzylGoLocale;
  documentId: string;
  mode?: "applicant" | "professional";
  dossierId?: string;
}) {
  const copy = cabinetMessages(locale);
  const routeCopy = mode === "professional"
    ? copy.professionalRoutes.document
    : copy.applicantRoutes.document;
  const encodedDocumentId = encodeURIComponent(documentId);
  const professionalRoot = dossierId
    ? `/api/v2/work/dossiers/${encodeURIComponent(dossierId)}`
    : "";
  const endpoint = mode === "professional"
    ? `${professionalRoot}/documents/${encodedDocumentId}`
    : `/api/v2/me/dossier/documents/${encodedDocumentId}`;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; document: DocumentItem; meta: CabinetMeta; version: CabinetVersion | null }
    | { kind: "error"; error: CabinetApiError }
  >({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState((current) => current.kind === "ready" ? current : { kind: "loading" });
    cabinetGet<DocumentItem>(endpoint, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "ready",
          document: response.data,
          meta: response.meta,
          version: response.etag ?? response.meta.version ?? null,
        });
        if (response.data.status === "confirmed"
          && response.data.latestVersion?.normalizedPdfReady !== true) {
          timer = setTimeout(() => setAttempt((value) => value + 1), 2_000);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ kind: "error", error: safeError(error) });
      });
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [attempt, endpoint]);

  async function confirm() {
    if (mode !== "applicant" || state.kind !== "ready" || busy
      || state.document.status !== "draft") return;
    if (!state.version) {
      setState({
        kind: "error",
        error: new CabinetApiError({
          status: 409,
          code: "VERSION_REQUIRED",
          messageKey: "cabinet.version.required",
          retryable: true,
          requestId: state.meta.requestId,
          currentVersion: null,
          fieldErrors: [],
        }),
      });
      return;
    }
    setBusy(true);
    try {
      await cabinetCommand(endpoint, { action: "confirm" }, { version: state.version });
      load();
    } catch (error) {
      setState({ kind: "error", error: safeError(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p>{routeCopy.eyebrow}</p>
        <h1>{state.kind === "ready" ? state.document.title ?? routeCopy.title : routeCopy.title}</h1>
        <div>{routeCopy.lead}</div>
      </header>

      {state.kind === "loading" && <CabinetLoading copy={copy.common} />}
      {state.kind === "error" && (
        <CabinetFailure copy={copy.common} error={state.error} onRetry={load} />
      )}
      {state.kind === "ready" && (!state.document.pages || state.document.pages.length === 0) && (
        <CabinetEmpty title={routeCopy.emptyTitle} body={routeCopy.emptyBody} />
      )}
      {state.kind === "ready" && state.document.pages && state.document.pages.length > 0 && (
        <ol className={styles.pages} aria-label={routeCopy.title}>
          {state.document.pages.map((page, index) => (
            <li key={`${page.id}:${page.pageVersionId}`}>
              <figure className={styles.sheet}>
                <img
                  src={mode === "professional"
                    ? `${professionalRoot}/documents/${encodedDocumentId}/pages/${encodeURIComponent(page.id)}/preview?versionId=${encodeURIComponent(page.pageVersionId)}`
                    : `/api/v2/me/dossier/pages/${encodeURIComponent(page.id)}/preview?versionId=${encodeURIComponent(page.pageVersionId)}`}
                  alt={`${routeCopy.title} ${index + 1}`}
                  loading={index < 2 ? "eager" : "lazy"}
                  decoding="async"
                  width={page.widthPx}
                  height={page.heightPx}
                />
                <figcaption>{index + 1}</figcaption>
              </figure>
            </li>
          ))}
        </ol>
      )}

      {state.kind === "ready" && state.document.status === "confirmed"
        && state.document.latestVersion?.normalizedPdfReady !== true && (
          <p className={styles.processing} role="status" aria-live="polite">
            {copy.common.loading}: {copy.common.loadingDetail}
          </p>
        )}

      {state.kind === "ready" && (
        <div className={styles.actionBar}>
          {mode === "applicant" && state.document.status === "draft" && (
            <button type="button" disabled={busy} onClick={() => void confirm()}>
              {copy.actions.createDocument}
            </button>
          )}
          {state.document.latestVersion?.normalizedPdfReady === true && (
            <a href={`${endpoint}/download`} download>
              {copy.actions.downloadDocument}
            </a>
          )}
        </div>
      )}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { AzylGoLocale } from "../../../lib/azylgo-locale";
import type { CabinetItem, CabinetMeta, CabinetVersion } from "../../../shared/contracts/cabinet";
import { cabinetMessages } from "../../../shared/i18n/cabinet";
import { CabinetApiError, cabinetCommand, cabinetGet } from "../../../shared/ui/cabinet-api";
import { CabinetFailure, CabinetLoading } from "../../../shared/ui/CabinetState";
import styles from "./DraftWorkbench.module.css";

type DraftCitation = {
  key: string;
  position: number;
  sourceKind: "observation" | "legal_rule";
  observationKind?: string | null;
  excerpt?: string | null;
  legalRule?: {
    id: string;
    key: string;
    version: number;
    title: string;
    url: string;
    checkedAt: string;
    effectiveFrom: string;
    effectiveUntil?: string | null;
  } | null;
};

type DraftItem = CabinetItem & {
  title?: string;
  status: string;
  generation?: {
    jobId: string;
    stage: "grounded_draft";
    status: "queued" | "processing" | "completed" | "manual_required" | "failed" | "cancelled";
    failureCode: string;
  } | null;
  latestVersion?: {
    id: string;
    version: number;
    languageTag: string;
    body?: string | null;
    citations?: DraftCitation[];
  } | null;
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

export default function DraftWorkbenchScreen({
  locale,
  draftId,
}: {
  locale: AzylGoLocale;
  draftId: string;
}) {
  const router = useRouter();
  const copy = cabinetMessages(locale);
  const routeCopy = copy.applicantRoutes.draft;
  const endpoint = `/api/v2/me/dossier/drafts/${encodeURIComponent(draftId)}`;
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"review" | "export" | null>(null);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; draft: DraftItem; meta: CabinetMeta; version: CabinetVersion | null }
    | { kind: "error"; error: CabinetApiError }
  >({ kind: "loading" });

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    cabinetGet<DraftItem>(endpoint, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "ready",
          draft: response.data,
          meta: response.meta,
          version: response.etag ?? response.meta.version ?? null,
        });
        if (response.data.generation?.status === "queued"
          || response.data.generation?.status === "processing") {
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

  async function requestReview() {
    if (state.kind !== "ready" || !state.version || busy || !state.draft.latestVersion) return;
    setBusy("review");
    try {
      await cabinetCommand(endpoint, { action: "request-review" }, { version: state.version });
      reload();
    } catch (error) {
      setState({ kind: "error", error: safeError(error) });
    } finally {
      setBusy(null);
    }
  }

  async function createPdf() {
    if (state.kind !== "ready" || !state.version || busy || !state.draft.latestVersion) return;
    setBusy("export");
    try {
      const response = await cabinetCommand<{ export: { id: string } }>(
        "/api/v2/me/dossier/exports",
        {
          action: "create",
          exportKind: "draft_pdf",
          targetResourceId: state.draft.id,
        },
        { version: state.version },
      );
      router.push(`/konto/eksporty/${encodeURIComponent(response.data.export.id)}`);
    } catch (error) {
      setState({ kind: "error", error: safeError(error) });
    } finally {
      setBusy(null);
    }
  }

  const waiting = state.kind === "ready" && (state.draft.generation?.status === "queued"
    || state.draft.generation?.status === "processing");
  const failed = state.kind === "ready" && (state.draft.generation?.status === "manual_required"
    || state.draft.generation?.status === "failed"
    || state.draft.generation?.status === "cancelled");
  const citations = state.kind === "ready" ? state.draft.latestVersion?.citations ?? [] : [];

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p>{routeCopy.eyebrow}</p>
        <h1>{state.kind === "ready" ? state.draft.title ?? routeCopy.title : routeCopy.title}</h1>
        <div>{routeCopy.lead}</div>
      </header>

      <p className={styles.notSubmitted}>{copy.drafting.notSubmitted}</p>
      {state.kind === "loading" && <CabinetLoading copy={copy.common} />}
      {state.kind === "error" && (
        <CabinetFailure copy={copy.common} error={state.error} onRetry={reload} />
      )}
      {waiting && (
        <section className={styles.processing} role="status" aria-live="polite" aria-busy="true">
          <h2>{copy.drafting.waitingTitle}</h2>
          <p>{copy.drafting.waitingBody}</p>
        </section>
      )}
      {failed && (
        <section className={styles.failure} role="alert">
          <h2>{copy.drafting.failedTitle}</h2>
          <p>{copy.drafting.failedBody}</p>
        </section>
      )}
      {state.kind === "ready" && state.draft.latestVersion?.body && (
        <>
          <article className={styles.draftBody} aria-labelledby="draft-body-title">
            <h2 id="draft-body-title">{copy.drafting.bodyTitle}</h2>
            {state.draft.latestVersion.body
              .split(/\n\s*\n/)
              .map((paragraph) => paragraph.trim())
              .filter(Boolean)
              .map((paragraph, index) => <p key={`${index}:${paragraph.slice(0, 24)}`}>{paragraph}</p>)}
          </article>
          <section className={styles.sources} aria-labelledby="draft-sources-title">
            <h2 id="draft-sources-title">{copy.drafting.sourcesTitle}</h2>
            <ol>
              {citations.map((citation) => (
                <li key={`${citation.key}:${citation.position}`}>
                  <h3>{citation.key} {citation.sourceKind === "legal_rule"
                    ? copy.drafting.legalSource
                    : copy.drafting.observationSource}</h3>
                  {citation.excerpt && <blockquote>{citation.excerpt}</blockquote>}
                  {citation.legalRule && (
                    <p>
                      <strong>{citation.legalRule.title}</strong>{" "}
                      <a href={citation.legalRule.url} target="_blank" rel="noreferrer">
                        {copy.drafting.openLegalSource}
                      </a>
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </section>
          <div className={styles.actionBar}>
            {state.draft.status === "draft" && (
              <button
                type="button"
                disabled={busy !== null}
                aria-busy={busy === "review"}
                onClick={() => void requestReview()}
              >
                {busy === "review" ? copy.drafting.requestingReview : copy.drafting.requestReview}
              </button>
            )}
            {state.draft.status === "review_requested" && (
              <p className={styles.reviewStatus} role="status">{copy.drafting.reviewRequested}</p>
            )}
            <button
              type="button"
              disabled={busy !== null}
              aria-busy={busy === "export"}
              onClick={() => void createPdf()}
            >
              {busy === "export" ? copy.drafting.exportingPdf : copy.drafting.exportPdf}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

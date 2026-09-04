"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AzylGoLocale } from "../../../lib/azylgo-locale";
import {
  GROUNDED_DRAFT_ERROR_CODES,
  type ApplicantDossierSummary,
  type CabinetMeta,
  type CabinetVersion,
  type GroundedDraftErrorCode,
} from "../../../shared/contracts/cabinet";
import { cabinetMessages } from "../../../shared/i18n/cabinet";
import { CabinetApiError, cabinetCommand, cabinetGet } from "../../../shared/ui/cabinet-api";
import { CabinetFailure, CabinetLoading } from "../../../shared/ui/CabinetState";
import styles from "./DraftWorkbench.module.css";

type DraftKind = "application" | "appeal" | "statement" | "request";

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

function groundedError(code: string): code is GroundedDraftErrorCode {
  return (GROUNDED_DRAFT_ERROR_CODES as readonly string[]).includes(code);
}

export default function DraftCreationScreen({ locale }: { locale: AzylGoLocale }) {
  const router = useRouter();
  const copy = cabinetMessages(locale);
  const routeCopy = copy.applicantRoutes.drafts;
  const [kind, setKind] = useState<DraftKind>("application");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; meta: CabinetMeta; version: CabinetVersion | null }
    | { kind: "error"; error: CabinetApiError }
  >({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    cabinetGet<ApplicantDossierSummary>("/api/v2/me/dossier", controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setState({
            kind: "ready",
            meta: response.meta,
            version: response.etag ?? response.meta.version ?? null,
          });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ kind: "error", error: safeError(error) });
      });
    return () => controller.abort();
  }, [attempt]);

  async function generate() {
    if (state.kind !== "ready" || !state.version || busy) return;
    setBusy(true);
    try {
      const response = await cabinetCommand<{ draft: { id: string } }>(
        "/api/v2/me/dossier/drafts",
        { action: "generate", draftKind: kind, languageTag: locale },
        { version: state.version },
      );
      router.push(`/konto/pisma/${encodeURIComponent(response.data.draft.id)}`);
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
        <h1>{copy.drafting.createDraft}</h1>
        <div>{routeCopy.lead}</div>
      </header>

      <p className={styles.notice}>{copy.drafting.privacyNotice}</p>
      {state.kind === "loading" && <CabinetLoading copy={copy.common} />}
      {state.kind === "error" && (
        <>
          {groundedError(state.error.code) && (
            <p className={styles.specificError} role="alert">
              {copy.drafting.errors[state.error.code]}
            </p>
          )}
          <CabinetFailure
            copy={copy.common}
            error={state.error}
            onRetry={() => setAttempt((value) => value + 1)}
          />
        </>
      )}
      {state.kind === "ready" && (
        <section className={styles.createCard} aria-labelledby="draft-kind-label">
          <label id="draft-kind-label" htmlFor="draft-kind">{copy.drafting.kindLabel}</label>
          <select
            id="draft-kind"
            value={kind}
            onChange={(event) => setKind(event.currentTarget.value as DraftKind)}
            disabled={busy}
          >
            {(Object.keys(copy.drafting.kinds) as DraftKind[]).map((key) => (
              <option key={key} value={key}>{copy.drafting.kinds[key]}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void generate()}
          >
            {busy ? copy.drafting.creatingDraft : copy.drafting.createDraft}
          </button>
        </section>
      )}
    </div>
  );
}

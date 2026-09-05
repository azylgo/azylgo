"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type { CabinetCollection, CabinetVersion } from "../../shared/contracts/cabinet";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { CabinetApiError, cabinetCommand, cabinetGet } from "../../shared/ui/cabinet-api";
import { CabinetFailure, CabinetLoading } from "../../shared/ui/CabinetState";
import styles from "./documents/DocumentUploadScreen.module.css";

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

export default function GrantInviteScreen({ locale }: { locale: AzylGoLocale }) {
  const router = useRouter();
  const copy = cabinetMessages(locale);
  const routeCopy = copy.applicantRoutes.invite;
  const endpoint = "/api/v2/me/dossier/grants";
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState<CabinetVersion | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<CabinetApiError | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    cabinetGet<CabinetCollection>(endpoint, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setVersion(response.etag ?? response.meta.version ?? null);
          setLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(safeError(reason));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !version || !email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const validUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000).toISOString();
      const response = await cabinetCommand<{ grant?: { id?: string } }>(endpoint, {
        action: "create",
        granteeKind: "account",
        granteeEmail: email.trim().toLowerCase(),
        purposeKey: "case_support",
        validUntil,
        scopes: [
          { resourceKind: "dossier", resourceId: "*", action: "read" },
          { resourceKind: "document", resourceId: "*", action: "read" },
        ],
      }, { version });
      const grantId = response.data.grant?.id;
      router.push(grantId && /^[A-Za-z0-9_-]{1,128}$/.test(grantId)
        ? `/konto/wspolpraca/${encodeURIComponent(grantId)}`
        : "/konto/wspolpraca");
    } catch (reason) {
      setError(safeError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p>{routeCopy.eyebrow}</p>
        <h1>{routeCopy.title}</h1>
        <div>{routeCopy.lead}</div>
      </header>

      {loading && <CabinetLoading copy={copy.common} />}
      {error && <CabinetFailure copy={copy.common} error={error} onRetry={retry} />}

      {!loading && version && (
        <form className={styles.picker} aria-busy={busy} onSubmit={(event) => void submit(event)}>
          <label className={styles.choose}>
            <span>{copy.actions.invite}</span>
            <input
              type="email"
              autoComplete="email"
              required
              disabled={busy}
              value={email}
              aria-label={copy.actions.invite}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <div className={styles.actionBar}>
            <button type="submit" disabled={busy || !email.trim()}>{copy.actions.invite}</button>
          </div>
        </form>
      )}
    </div>
  );
}

"use client";

import { useRef, useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { verifiedAccountDeletionMessages } from "../content/account-deletion-r1";
import { authR1Messages } from "../content/auth-r1";
import styles from "./SelfAccountActionsDeletion.module.css";

async function safeResponseCode(response: Response) {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const mediaType = contentType.split(";", 1)[0].trim();
  if (mediaType !== "application/json"
    && !(mediaType.startsWith("application/") && mediaType.endsWith("+json"))) return null;
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > 8192) return null;
  try {
    const text = await response.clone().text();
    if (text.length > 8192) return null;
    const value = JSON.parse(text) as { code?: unknown };
    return typeof value.code === "string"
      && /^[A-Z][A-Z0-9_]{1,80}$/.test(value.code)
      ? value.code
      : null;
  } catch {
    return null;
  }
}

export default function SelfAccountActionsDeletion({
  locale,
  label,
}: {
  locale: AzylGoLocale;
  label: string;
}) {
  const copy = verifiedAccountDeletionMessages[locale];
  const authCopy = authR1Messages(locale).form;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [confirmationVisible, setConfirmationVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function openDialog() {
    setError("");
    setConfirmation("");
    setConfirmationVisible(false);
    dialogRef.current?.showModal();
    requestAnimationFrame(() => confirmationRef.current?.focus());
  }

  function closeDialog() {
    if (busy) return;
    dialogRef.current?.close();
  }

  function deletionError(code: string | null, status: number) {
    if (code === "INVALID_PASSWORD" || code === "CREDENTIAL_ACCOUNT_NOT_FOUND") {
      return copy.badPassword;
    }
    if (
      code === "SESSION_EXPIRED"
      || code === "SESSION_NOT_FRESH"
      || status === 401
      || status === 403
    ) {
      return copy.sessionExpired;
    }
    if (code === "ACCOUNT_DELETION_SCOPE_UNAVAILABLE") {
      return copy.scopeUnavailable;
    }
    return copy.unavailable;
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !confirmation) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/request-account-deletion", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      if (!response.ok) {
        setError(deletionError(await safeResponseCode(response), response.status));
        return;
      }
      setConfirmation("");
      window.location.replace("/?accountDeletion=pending&pickLanguage=1");
    } catch {
      setError(copy.unavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        className={styles.trigger}
        type="button"
        onClick={openDialog}
      >
        {label}
      </button>
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby="delete-account-title"
        aria-describedby="delete-account-description delete-account-retention"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          setError("");
          setConfirmation("");
          setConfirmationVisible(false);
          triggerRef.current?.focus();
        }}
      >
        <form className={styles.form} onSubmit={deleteAccount} aria-busy={busy}>
          <h2 id="delete-account-title">{label}</h2>
          <p id="delete-account-description">{copy.lead}</p>
          <p id="delete-account-retention" className={styles.retention}>
            {copy.retention}
          </p>
          <div className={styles.field}>
            <label htmlFor="delete-account-confirmation">{copy.password}</label>
            <input
              id="delete-account-confirmation"
              ref={confirmationRef}
              required
              type={confirmationVisible ? "text" : "password"}
              maxLength={320}
              autoComplete="current-password"
              aria-describedby="delete-account-confirmation-hint"
              value={confirmation}
              disabled={busy}
              onChange={(event) => setConfirmation(event.target.value)}
            />
            <button
              className={styles.visibilityToggle}
              type="button"
              aria-controls="delete-account-confirmation"
              disabled={busy}
              onClick={() => setConfirmationVisible((visible) => !visible)}
            >
              {confirmationVisible ? authCopy.hidePassword : authCopy.showPassword}
            </button>
            <small id="delete-account-confirmation-hint">{copy.passwordHint}</small>
          </div>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={closeDialog}>
              {copy.cancel}
            </button>
            <button
              className={styles.confirm}
              type="submit"
              disabled={busy || !confirmation}
            >
              {busy ? copy.deleting : copy.confirm}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

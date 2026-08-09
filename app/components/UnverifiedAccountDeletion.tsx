"use client";

import { useRef, useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { unverifiedAccountDeletionMessages } from "../content/account-deletion-r1";
import styles from "./UnverifiedAccountDeletion.module.css";

export default function UnverifiedAccountDeletion({
  locale,
  email,
  passwordLabel,
}: {
  locale: AzylGoLocale;
  email: string;
  passwordLabel: string;
}) {
  const copy = unverifiedAccountDeletionMessages[locale];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    if (!busy) dialogRef.current?.close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/delete-unverified-user", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) {
        setError(copy.failed);
        return;
      }
      setPassword("");
      window.location.replace("/?pickLanguage=1");
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.root}>
      <p>{copy.expiry}</p>
      <button
        ref={triggerRef}
        className={styles.open}
        type="button"
        onClick={() => {
          setError("");
          setPassword("");
          dialogRef.current?.showModal();
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        {copy.open}
      </button>
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby="delete-unverified-title"
        aria-describedby="delete-unverified-lead"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          setError("");
          setPassword("");
          triggerRef.current?.focus();
        }}
      >
        <form className={styles.form} onSubmit={submit} aria-busy={busy}>
          <h2 id="delete-unverified-title">{copy.title}</h2>
          <p id="delete-unverified-lead">{copy.lead}</p>
          <label>
            <span>{passwordLabel}</span>
            <input
              ref={inputRef}
              required
              type="password"
              maxLength={128}
              autoComplete="current-password"
              value={password}
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={close}>{copy.cancel}</button>
            <button
              className={styles.confirm}
              type="submit"
              disabled={busy || !password}
            >
              {busy ? copy.deleting : copy.confirm}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

"use client";

import { useRef, useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { unverifiedAccountDeletionMessages } from "../content/account-deletion-r1";
import styles from "./UnverifiedAccountDeletion.module.css";

export default function UnverifiedAccountDeletion({
  locale,
  email,
  passwordLabel,
  showPasswordLabel,
  hidePasswordLabel,
}: {
  locale: AzylGoLocale;
  email: string;
  passwordLabel: string;
  showPasswordLabel: string;
  hidePasswordLabel: string;
}) {
  const copy = unverifiedAccountDeletionMessages[locale];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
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
      setPasswordVisible(false);
      window.location.replace("/?pickLanguage=1");
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.root}>
      <details className={styles.details}>
        <summary>{copy.open}</summary>
        <div className={styles.danger}>
          <p>{copy.expiry}</p>
          <button
            ref={triggerRef}
            className={styles.open}
            type="button"
            onClick={() => {
              setError("");
              setPassword("");
              setPasswordVisible(false);
              dialogRef.current?.showModal();
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            {copy.title}
          </button>
        </div>
      </details>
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
          setPasswordVisible(false);
          triggerRef.current?.focus();
        }}
      >
        <form className={styles.form} onSubmit={submit} aria-busy={busy}>
          <h2 id="delete-unverified-title">{copy.title}</h2>
          <p id="delete-unverified-lead">{copy.lead}</p>
          <div className={styles.field}>
            <label htmlFor="delete-unverified-password">{passwordLabel}</label>
            <span className={styles.passwordControl}>
              <input
                id="delete-unverified-password"
                ref={inputRef}
                name="password"
                required
                type={passwordVisible ? "text" : "password"}
                maxLength={128}
                autoComplete="current-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                className={styles.passwordToggle}
                type="button"
                aria-pressed={passwordVisible}
                title={passwordVisible ? hidePasswordLabel : showPasswordLabel}
                disabled={busy}
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2.5 10.1a3.4 3.4 0 0 0 0 3.8C3.3 15.2 6.7 20 12 20s8.7-4.8 9.5-6.1a3.4 3.4 0 0 0 0-3.8C20.7 8.8 17.3 4 12 4S3.3 8.8 2.5 10.1Z" />
                  <circle cx="12" cy="12" r="3" />
                  {passwordVisible && <path d="M3 3l18 18" />}
                </svg>
                <span className="sr-only">{passwordVisible ? hidePasswordLabel : showPasswordLabel}</span>
              </button>
            </span>
          </div>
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

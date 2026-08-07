"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { handoverMessage, handoverPl } from "../../content/handover-pl";
import styles from "../ProfileHandover.module.css";

const c = handoverPl.claim;
const STORAGE_KEY = "azylgo.profile-handover-token";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

type Preview = {
  profileId: string;
  profileName: string;
  invitedByName: string;
  organizationName: string | null;
  email: string;
  expiresAt: string;
};

type ClaimResult = {
  profileId: string;
  profileName: string;
  helperAccessContinues: true;
};

type ApiError = { error?: string };

function dateTime(value: string) {
  const date = new Date(value.replace(" ", "T") + (value.includes("Z") ? "" : "Z"));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("pl-PL", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

async function handoverAction<T>(action: "preview" | "claim", token: string): Promise<T> {
  const response = await fetch("/api/portal/handover", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ action, token }),
  });
  const data = await response.json() as T & ApiError;
  if (!response.ok) throw new Error(data.error || c.generalError);
  return data;
}

export default function ProfileHandoverClaim({
  signedIn,
  accountEmail,
  displayName,
}: {
  signedIn: boolean;
  accountEmail: string;
  displayName: string;
}) {
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let active = true;

    async function initialize() {
      const fromHash = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : "";
      if (fromHash) {
        if (TOKEN_PATTERN.test(fromHash)) {
          window.sessionStorage.setItem(STORAGE_KEY, fromHash);
        } else {
          window.sessionStorage.removeItem(STORAGE_KEY);
        }
      }
      if (window.location.hash) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      }
      const stored = window.sessionStorage.getItem(STORAGE_KEY) ?? "";
      const currentToken = TOKEN_PATTERN.test(stored) ? stored : "";

      await Promise.resolve();
      if (!active) return;
      // The capability exists only in the browser fragment/session store, so hydration must happen after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(currentToken);

      if (!signedIn || !currentToken) {
        setLoading(false);
        return;
      }

      try {
        const result = await handoverAction<Preview>("preview", currentToken);
        if (active) setPreview(result);
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : c.generalError);
      } finally {
        if (active) setLoading(false);
      }
    }

    void initialize();
    return () => {
      active = false;
    };
  }, [signedIn]);

  async function claim() {
    if (!token || !preview) return;
    setBusy(true);
    setError("");
    try {
      const result = await handoverAction<ClaimResult>("claim", token);
      window.sessionStorage.removeItem(STORAGE_KEY);
      setSuccess(c.success.replace("…", ""));
      setPreview({ ...preview, profileId: result.profileId, profileName: result.profileName });
      window.setTimeout(() => window.location.replace("/konto"), 700);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy(false);
    }
  }

  const returnTo = encodeURIComponent("/konto/przejmij");

  return (
    <section className={styles.claimShell} aria-labelledby="claim-title">
      <div className={styles.claimHero}>
        <p className={styles.eyebrow}>{c.eyebrow}</p>
        <h1 id="claim-title">{c.title}</h1>
        <p>{c.lead}</p>
        {signedIn && (
          <span className={styles.identity}>
            {c.signedIn}: {displayName} · {accountEmail}
          </span>
        )}
      </div>

      {!token ? (
        <section className={styles.closed}>
          <h2>{c.missingTitle}</h2>
          <p>{c.missingLead}</p>
          <Link className={styles.primary} href="/konto">{c.back} →</Link>
        </section>
      ) : !signedIn ? (
        <section className={styles.closed}>
          <h2>{c.signInTitle}</h2>
          <p>{c.signInLead}</p>
          <div className={styles.claimActions}>
            <Link className={styles.primary} href={`/logowanie?returnTo=${returnTo}`}>{c.signIn} →</Link>
            <Link className={styles.linkButton} href={`/rejestracja?role=applicant&returnTo=${returnTo}`}>{c.register}</Link>
          </div>
        </section>
      ) : loading ? (
        <section className={`${styles.preview} ${styles.loading}`} aria-live="polite">{c.loading}</section>
      ) : preview ? (
        <section className={styles.preview}>
          <p className={styles.eyebrow}>{c.previewEyebrow}</p>
          <h2>{preview.profileName}</h2>
          <div className={styles.previewGrid}>
            <div className={styles.previewItem}>
              <small>{c.profileLabel}</small>
              <strong>{preview.profileName}</strong>
            </div>
            <div className={styles.previewItem}>
              <small>{c.helperLabel}</small>
              <strong>{preview.invitedByName}</strong>
              {preview.organizationName && <span>{preview.organizationName}</span>}
            </div>
            <div className={styles.previewItem}>
              <small>{c.organizationLabel}</small>
              <span>{preview.organizationName || "Konto indywidualne"}</span>
            </div>
            <div className={styles.previewItem}>
              <small>{handoverMessage(c.expires, { date: dateTime(preview.expiresAt) })}</small>
              <span>{preview.email}</span>
            </div>
          </div>

          <div className={styles.confirmation}>
            <h3>{c.confirmationTitle}</h3>
            <ul>{c.confirmationPoints.map((point) => <li key={point}>{point}</li>)}</ul>
            <p>{c.scopeLimit}</p>
          </div>

          {success && <p className={styles.feedback} aria-live="polite">{success}</p>}
          {error && <p className={`${styles.feedback} ${styles.error}`} role="alert">{error}</p>}
          <div className={styles.claimActions}>
            <button className={styles.primary} type="button" onClick={claim} disabled={busy || Boolean(success)}>
              {busy ? c.claiming : c.confirm}<span aria-hidden="true"> →</span>
            </button>
          </div>
        </section>
      ) : (
        <section className={styles.closed}>
          <h2>{error.includes("już własny profil") || error.includes("nie zostaną połączone") ? c.noMergeTitle : c.generalError}</h2>
          <p>{error || c.generalError}</p>
          {(error.includes("już własny profil") || error.includes("nie zostaną połączone")) && <p>{c.noMergeLead}</p>}
          <Link className={styles.primary} href="/konto">{c.back} →</Link>
        </section>
      )}
    </section>
  );
}

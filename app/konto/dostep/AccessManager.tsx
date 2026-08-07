"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { PortalDashboard } from "../../../db/portal";
import { accessMessage, accessPl as c } from "../../content/access-pl";
import SignOutButton from "../../components/SignOutButton";
import styles from "./Access.module.css";

type LookupResult = {
  displayName: string;
  organizationName: string | null;
  codeSuffix: string;
};

type ApiError = { error?: string };

type ActionPayload = Record<string, string>;

export default function AccessManager({ initialDashboard }: { initialDashboard: PortalDashboard }) {
  const [dashboard, setDashboard] = useState(initialDashboard);
  const [accountCode, setAccountCode] = useState("");
  const [candidate, setCandidate] = useState<LookupResult | null>(null);
  const [busy, setBusy] = useState<"" | "lookup" | "grant" | "revoke">("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const profile = dashboard.profiles[0];

  const activeEmailAccess = useMemo(
    () => profile?.emailAccess.filter((access) => access.status === "active") ?? [],
    [profile],
  );
  const representativeAccess = profile?.representativeAccess ?? [];
  const accessCount = activeEmailAccess.length + representativeAccess.length;

  async function post<T>(action: string, payload: ActionPayload): Promise<T> {
    const response = await fetch("/api/portal/access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, profileId: profile.id, ...payload }),
    });
    const data = await response.json() as T & ApiError;
    if (!response.ok) throw new Error(data.error || c.generalError);
    return data;
  }

  async function lookupRepresentative(event: React.FormEvent) {
    event.preventDefault();
    if (!profile) return;
    setBusy("lookup");
    setError("");
    setSuccess("");
    setCandidate(null);
    try {
      const result = await post<{ representative: LookupResult }>("lookup_representative", {
        accountCode,
      });
      setCandidate(result.representative);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function grantRepresentative() {
    if (!profile || !candidate) return;
    setBusy("grant");
    setError("");
    setSuccess("");
    try {
      const updated = await post<PortalDashboard>("grant_representative", { accountCode });
      setDashboard(updated);
      setCandidate(null);
      setAccountCode("");
      setSuccess(c.successGranted);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function revoke(accessId: string, accessType: "email" | "code") {
    if (!profile || !window.confirm(c.revokeQuestion)) return;
    setBusy("revoke");
    setError("");
    setSuccess("");
    try {
      const updated = await post<PortalDashboard>("revoke_access", { accessId, accessType });
      setDashboard(updated);
      setSuccess(c.successRevoked);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  function changeCode(value: string) {
    setAccountCode(value.toUpperCase());
    setCandidate(null);
    setError("");
    setSuccess("");
  }

  if (!profile) return null;

  return (
    <div className={styles.shell}>
      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>{c.eyebrow}</p>
          <h1>{c.title}</h1>
          <p className={styles.heroLead}>{c.lead}</p>
          <p className={styles.identity}>{c.signedIn}: <strong>{dashboard.account.displayName}</strong></p>
        </div>
        <div className={styles.trust}>
          <span aria-hidden="true">✓</span>
          <div>
            <strong>{c.trustTitle}</strong>
            <p>{c.trustText}</p>
          </div>
        </div>
      </section>

      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="add-access-title">
          <header className={styles.panelHeader}>
            <p className={styles.eyebrow}>{c.addEyebrow}</p>
            <h2 id="add-access-title">{c.addTitle}</h2>
            <p>{c.addLead}</p>
          </header>

          <form className={styles.form} onSubmit={lookupRepresentative}>
            <label className={styles.field}>
              <span>{c.accountCodeLabel}</span>
              <input
                required
                spellCheck={false}
                autoCapitalize="characters"
                maxLength={64}
                placeholder={c.accountCodePlaceholder}
                value={accountCode}
                onChange={(event) => changeCode(event.target.value)}
              />
            </label>
            {!candidate && (
              <button className={styles.primary} type="submit" disabled={Boolean(busy)}>
                {busy === "lookup" ? c.lookingUp : c.lookup}
              </button>
            )}
          </form>

          {candidate && (
            <div className={styles.candidate}>
              <div>
                <p className={styles.eyebrow}>{c.candidateEyebrow}</p>
                <div className={styles.candidateName}>
                  <strong>{candidate.displayName}</strong>
                  <span>{candidate.organizationName || c.candidateNoOrganization}</span>
                  <small>{accessMessage(c.candidateCode, { suffix: candidate.codeSuffix })}</small>
                </div>
              </div>
              <div className={styles.candidateActions}>
                <button
                  className={styles.secondary}
                  type="button"
                  onClick={() => {
                    setCandidate(null);
                    setAccountCode("");
                  }}
                  disabled={Boolean(busy)}
                >
                  {c.changeCode}
                </button>
                <button className={styles.primary} type="button" onClick={grantRepresentative} disabled={Boolean(busy)}>
                  {busy === "grant" ? c.granting : c.confirmGrant}
                </button>
              </div>
            </div>
          )}

          <div className={styles.scope}>
            <h3>{c.scopeTitle}</h3>
            <ul>{c.scopePoints.map((point) => <li key={point}>{point}</li>)}</ul>
            <p>{c.scopeLimit}</p>
          </div>

          <div aria-live="polite">
            {success && <p className={styles.feedback}>{success}</p>}
            {error && <p className={`${styles.feedback} ${styles.error}`}>{error}</p>}
          </div>
        </section>

        <section className={styles.listPanel} aria-labelledby="active-access-title">
          <header className={styles.listHeader}>
            <p className={styles.eyebrow}>{c.activeEyebrow}</p>
            <h2 id="active-access-title">{c.activeTitle}</h2>
            <p>{c.activeLead}</p>
          </header>

          {accessCount === 0 ? (
            <div className={styles.empty}>
              <strong>{c.emptyTitle}</strong>
              <p>{c.emptyLead}</p>
            </div>
          ) : (
            <div className={styles.accessList}>
              {representativeAccess.map((access) => (
                <article className={styles.accessItem} key={access.id}>
                  <div className={styles.accessIdentity}>
                    <small>{c.representativeLabel}</small>
                    <strong>{access.displayName}</strong>
                    <small>{accessMessage(c.candidateCode, { suffix: access.codeSuffix })}</small>
                    <span className={`${styles.status} ${access.status === "active" ? "" : styles.statusPending}`}>
                      <span aria-hidden="true">{access.status === "active" ? "✓" : "!"}</span>
                      {access.status === "active" ? c.statusActive : c.statusPending}
                    </span>
                  </div>
                  <button
                    className={styles.danger}
                    type="button"
                    onClick={() => revoke(access.id, "code")}
                    disabled={Boolean(busy)}
                  >
                    {c.revoke}
                  </button>
                </article>
              ))}

              {activeEmailAccess.map((access) => (
                <article className={styles.accessItem} key={access.id}>
                  <div className={styles.accessIdentity}>
                    <small>{c.emailLabel}</small>
                    <strong>{access.email}</strong>
                    <small>{access.role === "owner" ? c.emailOwner : c.emailHelper}</small>
                    <span className={styles.status}><span aria-hidden="true">✓</span>{c.statusActive}</span>
                  </div>
                  <button
                    className={styles.danger}
                    type="button"
                    onClick={() => revoke(access.id, "email")}
                    disabled={Boolean(busy)}
                  >
                    {c.revoke}
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className={styles.security}>
        <h2>{c.securityTitle}</h2>
        <ul>{c.securityPoints.map((point) => <li key={point}>{point}</li>)}</ul>
      </section>

      <div hidden>
        <Link href="/konto">{c.backToAccount}</Link>
        <SignOutButton />
      </div>
    </div>
  );
}

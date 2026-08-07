"use client";

import { useEffect, useMemo, useState } from "react";
import type { PortalDashboard } from "../../db/portal";
import type { V120HandoverInvitation } from "../../db/v120-handover";
import { handoverMessage, handoverPl } from "../content/handover-pl";
import styles from "./ProfileHandover.module.css";

const c = handoverPl.helper;

type ApiError = { error?: string };
type InvitationList = { invitations: V120HandoverInvitation[] };
type CreatedInvitation = {
  invitation: V120HandoverInvitation;
  claimPath: string;
};

function dateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value.replace(" ", "T") + (value.includes("Z") ? "" : "Z"));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("pl-PL", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

async function action<T>(payload: Record<string, string>): Promise<T> {
  const response = await fetch("/api/portal/handover", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(payload),
  });
  const data = await response.json() as T & ApiError;
  if (!response.ok) throw new Error(data.error || c.generalError);
  return data;
}

export default function ProfileHandoverManager({ initialDashboard }: { initialDashboard: PortalDashboard }) {
  const profiles = useMemo(
    () => initialDashboard.profiles.filter((profile) => profile.accessRole === "creator"),
    [initialDashboard.profiles],
  );
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? "");
  const [email, setEmail] = useState("");
  const [invitations, setInvitations] = useState<V120HandoverInvitation[]>([]);
  const [readyLink, setReadyLink] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialDashboard.account.mode !== "helper" || profiles.length === 0) return;
    let cancelled = false;
    action<InvitationList>({ action: "list" })
      .then((result) => {
        if (!cancelled) setInvitations(result.invitations);
      })
      .catch((requestError) => {
        if (!cancelled) setError(requestError instanceof Error ? requestError.message : c.generalError);
      });
    return () => {
      cancelled = true;
    };
  }, [initialDashboard.account.mode, profiles.length]);

  async function refresh() {
    const result = await action<InvitationList>({ action: "list" });
    setInvitations(result.invitations);
  }

  async function createInvitation(event: React.FormEvent) {
    event.preventDefault();
    if (!profileId) return;
    setBusy("create");
    setError("");
    setFeedback("");
    setReadyLink("");
    setCopied(false);
    try {
      const result = await action<CreatedInvitation>({
        action: "create",
        profileId,
        email,
      });
      const absolute = new URL(result.claimPath, window.location.origin).toString();
      setReadyLink(absolute);
      setFeedback(c.linkTitle);
      setEmail("");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function cancelInvitation(invitationId: string) {
    if (!window.confirm(c.cancel + "?")) return;
    setBusy(`cancel-${invitationId}`);
    setError("");
    setFeedback("");
    try {
      const result = await action<InvitationList>({
        action: "cancel",
        invitationId,
      });
      setInvitations(result.invitations);
      setFeedback(c.statuses.cancelled);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function copyLink() {
    if (!readyLink) return;
    try {
      await navigator.clipboard.writeText(readyLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(c.generalError);
    }
  }

  const selected = profiles.find((profile) => profile.id === profileId) ?? profiles[0];
  const mailBody = readyLink
    ? handoverMessage(c.emailBody, { link: readyLink })
    : "";
  const mailHref = readyLink
    ? `mailto:${encodeURIComponent(selected ? invitations.find((item) => item.profileId === selected.id && item.status === "pending")?.email ?? "" : "")}?subject=${encodeURIComponent(c.emailSubject)}&body=${encodeURIComponent(mailBody)}`
    : "";

  if (initialDashboard.account.mode !== "helper" || profiles.length === 0) return null;

  return (
    <section className={styles.shell} aria-labelledby="handover-title">
      <div className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>{c.eyebrow}</p>
          <h2 id="handover-title">{c.title}</h2>
          <p>{c.lead}</p>
        </div>
        <div className={styles.trust}>
          <span aria-hidden="true">✓</span>
          <div>
            <strong>{c.trustTitle}</strong>
            <p>{c.trustText}</p>
          </div>
        </div>
      </div>

      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="handover-form-title">
          <header>
            <p className={styles.eyebrow}>{c.formTitle}</p>
            <h3 id="handover-form-title">{c.formTitle}</h3>
            <p>{c.formLead}</p>
          </header>

          <form className={styles.form} onSubmit={createInvitation}>
            <label className={styles.field}>
              <span>{c.profileLabel}</span>
              <select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                {profiles.map((profile) => (
                  <option value={profile.id} key={profile.id}>{profile.fullName}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span>{c.emailLabel}</span>
              <input
                required
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                placeholder={c.emailPlaceholder}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <button className={styles.primary} type="submit" disabled={Boolean(busy)}>
              {busy === "create" ? c.creating : c.create}<span aria-hidden="true"> →</span>
            </button>
          </form>

          {readyLink && (
            <div className={styles.readyLink} aria-live="polite">
              <p className={styles.eyebrow}>{c.linkEyebrow}</p>
              <h3>{c.linkTitle}</h3>
              <p>{c.linkLead}</p>
              <code className={styles.linkValue}>{readyLink}</code>
              <div className={styles.linkActions}>
                <button className={styles.primary} type="button" onClick={copyLink}>
                  {copied ? c.copied : c.copy}
                </button>
                <a className={styles.linkButton} href={mailHref}>{c.emailAction}</a>
              </div>
            </div>
          )}

          {feedback && !readyLink && <p className={styles.feedback}>{feedback}</p>}
          {error && <p className={`${styles.feedback} ${styles.error}`} role="alert">{error}</p>}
        </section>

        <section className={styles.history} aria-labelledby="handover-history-title">
          <header>
            <p className={styles.eyebrow}>{c.listEyebrow}</p>
            <h3 id="handover-history-title">{c.listTitle}</h3>
            <p>{c.listLead}</p>
          </header>

          {invitations.length === 0 ? <p>{c.empty}</p> : (
            <div className={styles.invitationList}>
              {invitations.map((invitation) => {
                const pending = invitation.status === "pending";
                return (
                  <article className={styles.invitation} key={invitation.id}>
                    <div>
                      <strong>{invitation.profileName}</strong>
                      <span>{invitation.email}</span>
                      <small>{handoverMessage(c.created, { date: dateTime(invitation.createdAt) })}</small>
                      <small>{handoverMessage(c.expires, { date: dateTime(invitation.expiresAt) })}</small>
                      {invitation.claimedAt && <small>{handoverMessage(c.claimed, { date: dateTime(invitation.claimedAt) })}</small>}
                      <em className={`${styles.status} ${pending ? "" : styles.statusMuted}`}>
                        {c.statuses[invitation.status]}
                      </em>
                    </div>
                    {pending && (
                      <button
                        className={styles.danger}
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => cancelInvitation(invitation.id)}
                      >
                        {busy === `cancel-${invitation.id}` ? c.cancelling : c.cancel}
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className={styles.boundary}>
        <h3>{c.mergeBoundaryTitle}</h3>
        <p>{c.mergeBoundaryText}</p>
      </div>

      <section className={styles.security}>
        <h3>{c.trustTitle}</h3>
        <ul>{c.safetyPoints.map((point) => <li key={point}>{point}</li>)}</ul>
      </section>
    </section>
  );
}

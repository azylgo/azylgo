"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { staffAdminActionMessages } from "../../staff/i18n/admin-actions";
import { cabinetMessages } from "../i18n/cabinet";
import { documentPackageMessages } from "../i18n/document-package";
import { reviewActionMessages } from "../i18n/review-actions";
import type { CabinetVersion } from "../contracts/cabinet";
import { CabinetApiError, cabinetCommand } from "./cabinet-api";
import styles from "./ReviewOperations.module.css";

type UnknownRecord = Record<string, unknown>;
type Lease = { token: string; dossierRevision: number };
type MutationState =
  | { kind: "idle" }
  | { kind: "submitting"; reviewId: string }
  | { kind: "success"; reviewId: string }
  | { kind: "error"; reviewId: string; error: CabinetApiError };

const REASONS = [
  ["policy_verified", "reasonPolicy"],
  ["insufficient_evidence", "reasonEvidence"],
  ["conflict_of_interest", "reasonConflict"],
] as const;

function text(item: UnknownRecord, key: string) {
  const value = item[key];
  return typeof value === "string" ? value.slice(0, 240) : "";
}

function positiveInteger(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

function safeId(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{8,180}$/.test(value) ? value : null;
}

function version(value: number): CabinetVersion {
  return `rev-${value}`;
}

function commandError(error: unknown) {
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

export default function ReviewOperations({
  locale,
  reviews,
  onChanged,
  reviewBasePath = "/profesjonalista/przeglady",
}: {
  locale: AzylGoLocale;
  reviews: readonly UnknownRecord[];
  onChanged: () => void;
  reviewBasePath?: string;
}) {
  const adminCopy = staffAdminActionMessages(locale);
  const common = cabinetMessages(locale).common;
  const packageCopy = documentPackageMessages(locale);
  const copy = reviewActionMessages(locale);
  const [leases, setLeases] = useState<Record<string, Lease>>({});
  const [state, setState] = useState<MutationState>({ kind: "idle" });

  async function claim(reviewId: string, dossierRevision: number) {
    setState({ kind: "submitting", reviewId });
    try {
      const response = await cabinetCommand<{
        claim?: { leaseToken?: string };
        dossierRevision?: number;
      }>(`/api/v2/work/reviews/${encodeURIComponent(reviewId)}`, { action: "claim" }, {
        version: version(dossierRevision),
      });
      const token = response.data.claim?.leaseToken;
      const nextRevision = positiveInteger(response.data.dossierRevision);
      if (!token || token.length < 32 || !nextRevision) {
        throw new CabinetApiError({
          status: 502,
          code: "INVALID_REVIEW_LEASE",
          messageKey: "cabinet.response.invalid",
          retryable: true,
          requestId: response.meta.requestId,
          currentVersion: null,
          fieldErrors: [],
        });
      }
      setLeases((current) => ({
        ...current,
        [reviewId]: { token, dossierRevision: nextRevision },
      }));
      setState({ kind: "success", reviewId });
      onChanged();
    } catch (error) {
      setState({ kind: "error", reviewId, error: commandError(error) });
    }
  }

  async function decide(
    reviewId: string,
    lease: Lease,
    decision: "approved" | "changes_requested" | "rejected" | "escalated",
    reasonKey: string,
    note: string,
  ) {
    setState({ kind: "submitting", reviewId });
    try {
      await cabinetCommand(`/api/v2/work/reviews/${encodeURIComponent(reviewId)}`, {
        action: "decide",
        decision,
        reasonKey,
        leaseToken: lease.token,
        ...(note.trim() ? { note: note.trim() } : {}),
      }, { version: version(lease.dossierRevision) });
      setLeases((current) => {
        const next = { ...current };
        delete next[reviewId];
        return next;
      });
      setState({ kind: "success", reviewId });
      onChanged();
    } catch (error) {
      const safeError = commandError(error);
      if (safeError.status === 409 || safeError.status === 412 || safeError.status === 403) {
        setLeases((current) => {
          const next = { ...current };
          delete next[reviewId];
          return next;
        });
        onChanged();
      }
      setState({ kind: "error", reviewId, error: safeError });
    }
  }

  if (reviews.length === 0) return null;

  return (
    <section className={styles.panel} aria-labelledby="review-actions-title">
      <h2 id="review-actions-title">{adminCopy.pendingActions}</h2>
      <p className={styles.intro}>{copy.leaseHelp}</p>
      <ul className={styles.list}>
        {reviews.map((review) => {
          const reviewId = safeId(review.id);
          const dossierRevision = positiveInteger(review.dossierRevision ?? review.dossier_revision);
          if (!reviewId || !dossierRevision) return null;
          const lease = leases[reviewId];
          const busy = state.kind === "submitting" && state.reviewId === reviewId;
          const claimedBySelf = review.claimedBySelf === true || review.claimed_by_self === true;
          const packageReview = text(review, "targetKind") === "document_package"
            || text(review, "target_kind") === "document_package";
          return (
            <li className={styles.card} key={reviewId}>
              <div className={styles.cardHeader}>
                <h3><bdi>{text(review, "kind") || text(review, "review_kind") || text(review, "targetKind")}</bdi></h3>
                <span className={styles.identifier}><bdi>{reviewId}</bdi></span>
              </div>
              {state.kind === "success" && state.reviewId === reviewId && (
                <p className={styles.notice} role="status" aria-live="polite">{adminCopy.successBody}</p>
              )}
              {state.kind === "error" && state.reviewId === reviewId && (
                <p className={styles.notice} data-kind="error" role="alert">
                  {state.error.status === 409 || state.error.status === 412
                    ? adminCopy.conflictBody
                    : common.errorBody}
                  {state.error.requestId ? ` · ${common.requestReference}: ${state.error.requestId}` : ""}
                </p>
              )}
              {packageReview ? (
                <Link className={styles.openReview} href={`${reviewBasePath}/${encodeURIComponent(reviewId)}`}>
                  {packageCopy.proposed}
                </Link>
              ) : !lease ? (
                <button
                  className={styles.button}
                  type="button"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  onClick={() => void claim(reviewId, dossierRevision)}
                >
                  {claimedBySelf ? copy.renewClaim : copy.claim}
                </button>
              ) : (
                <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const submitter = (event.nativeEvent as SubmitEvent).submitter;
                  const decision = submitter instanceof HTMLButtonElement ? submitter.value : "";
                  if (!new Set(["approved", "changes_requested", "rejected", "escalated"]).has(decision)) return;
                  void decide(
                    reviewId,
                    lease,
                    decision as "approved" | "changes_requested" | "rejected" | "escalated",
                    String(data.get("reason") ?? ""),
                    String(data.get("note") ?? ""),
                  );
                }}>
                  <label className={styles.field}>
                    {adminCopy.reason}
                    <select name="reason" disabled={busy}>
                      {REASONS.map(([value, label]) => (
                        <option key={value} value={value}>{adminCopy[label]}</option>
                      ))}
                    </select>
                  </label>
                  <label className={`${styles.field} ${styles.note}`}>
                    {copy.note}
                    <textarea name="note" maxLength={4000} rows={3} disabled={busy} />
                  </label>
                  <div className={styles.controls}>
                    <button className={styles.button} name="decision" value="approved" type="submit" disabled={busy}>{adminCopy.approve}</button>
                    <button className={`${styles.button} ${styles.buttonSecondary}`} name="decision" value="changes_requested" type="submit" disabled={busy}>{copy.requestChanges}</button>
                    <button className={`${styles.button} ${styles.buttonDanger}`} name="decision" value="rejected" type="submit" disabled={busy}>{adminCopy.reject}</button>
                    <button className={`${styles.button} ${styles.buttonSecondary}`} name="decision" value="escalated" type="submit" disabled={busy}>{copy.escalate}</button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

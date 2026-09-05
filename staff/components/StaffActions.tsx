"use client";

import { useRef, useState, type FormEvent } from "react";
import type { CabinetVersion } from "../../shared/contracts/cabinet";
import ReviewOperations from "../../shared/ui/ReviewOperations";
import { staffAdminActionMessages } from "../i18n/admin-actions";
import { staffMessages, type StaffRouteKey } from "../i18n/staff";
import { CabinetApiError, staffCommand, staffError } from "../lib/api";
import { useStaffApp } from "./StaffAppContext";
import AssignmentOperations from "./AssignmentOperations";
import GovernanceReleaseOperations from "./GovernanceReleaseOperations";
import styles from "./StaffActions.module.css";

export type StaffEndpointPayload = Readonly<{ endpoint: string; data: unknown }>;

type UnknownRecord = Record<string, unknown>;
type MutationState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "success" }
  | { kind: "error"; error: CabinetApiError };

const ASSIGNABLE_CAPABILITIES = [
  "dossier.read",
  "dossier.review",
  "deadline.confirm",
  "draft.review",
  "dossier.export",
  "dossier.grant.admin",
  "operations.manage",
  "staff.manage",
  "governance.manage",
  "audit.read",
  "privacy.manage",
] as const;

const REASONS = [
  ["policy_verified", "reasonPolicy"],
  ["insufficient_evidence", "reasonEvidence"],
  ["conflict_of_interest", "reasonConflict"],
] as const;

function object(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function items(value: unknown, key = "items") {
  const source = object(value)?.[key];
  return Array.isArray(source)
    ? source.map(object).filter((entry): entry is UnknownRecord => entry !== null).slice(0, 500)
    : [];
}

function text(item: UnknownRecord, ...keys: string[]) {
  for (const key of keys) {
    if (typeof item[key] === "string" && item[key]) return String(item[key]).slice(0, 240);
  }
  return "";
}

function revision(item: UnknownRecord): number | null {
  const value = Number(item.revision);
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function version(value: number): CabinetVersion {
  return `rev-${value}`;
}

function safeId(value: string) {
  return /^[A-Za-z0-9:_-]{8,180}$/.test(value) ? value : null;
}

function payload(records: readonly StaffEndpointPayload[], endpoint: string) {
  return records.find((entry) => entry.endpoint === endpoint)?.data;
}

function routeAcceptsAction(routeKey: StaffRouteKey, action: UnknownRecord) {
  const kind = text(action, "action_kind", "actionKind");
  const target = text(action, "target_kind", "targetKind");
  if (routeKey === "staff") return kind.startsWith("staff.capability.");
  if (routeKey === "organizations") return kind === "organization.status";
  if (routeKey === "privacyDeletions") return kind === "dossier.delete";
  if (routeKey === "aiRuntime") return kind.startsWith("governance.") && target === "ai_model_release";
  if (routeKey === "localization") return kind.startsWith("governance.") && target === "localization_release";
  return routeKey === "governance" && kind.startsWith("governance.");
}

function governanceTargets(routeKey: StaffRouteKey, records: readonly StaffEndpointPayload[]) {
  const result: Array<UnknownRecord & { resourceKind: string; contentSha256: string }> = [];
  const add = (source: unknown, resourceKind: string, hashKey: string) => {
    for (const entry of Array.isArray(source) ? source : []) {
      const item = object(entry);
      if (!item) continue;
      const hash = text(item, hashKey);
      if (hash && revision(item) !== null) result.push({ ...item, resourceKind, contentSha256: hash });
    }
  };
  if (routeKey === "aiRuntime") {
    add(object(payload(records, "/api/v2/internal/ai-runtime"))?.releases, "ai_model_release", "release_sha256");
  } else if (routeKey === "localization") {
    add(object(payload(records, "/api/v2/internal/localization"))?.items, "localization_release", "messages_sha256");
  } else if (routeKey === "governance") {
    const source = object(payload(records, "/api/v2/internal/governance")) ?? {};
    add(source.modelReleases, "ai_model_release", "release_sha256");
    add(source.promptReleases, "ai_prompt_release", "template_sha256");
    add(source.schemaReleases, "extraction_schema_release", "schema_sha256");
    add(source.legalRules, "legal_rule_version", "rule_sha256");
    add(source.localizationReleases, "localization_release", "messages_sha256");
    add(source.retentionPolicies, "retention_policy", "policy_sha256");
  }
  return result;
}

export function StaffActions({
  routeKey,
  records,
  onChanged,
}: {
  routeKey: StaffRouteKey;
  records: readonly StaffEndpointPayload[];
  onChanged: () => void;
}) {
  const { locale, session } = useStaffApp();
  const copy = staffAdminActionMessages(locale);
  const common = staffMessages(locale).common;
  const [state, setState] = useState<MutationState>({ kind: "idle" });
  const retryKeys = useRef(new Map<string, string>());
  const busy = state.kind === "submitting";
  const staffId = session.kind === "ready" ? session.staffId : "";

  if (routeKey === "reviews") {
    return (
      <ReviewOperations
        locale={locale}
        reviews={items(payload(records, "/api/v2/work/reviews"))}
        onChanged={onChanged}
        reviewBasePath="/reviews"
      />
    );
  }

  async function mutate(endpoint: string, body: Record<string, unknown> & { action: string }, current: number) {
    const signature = `${endpoint}:${current}:${JSON.stringify(body)}`;
    const idempotencyKey = retryKeys.current.get(signature) ?? crypto.randomUUID();
    retryKeys.current.set(signature, idempotencyKey);
    setState({ kind: "submitting" });
    try {
      await staffCommand(endpoint, body, { version: version(current), idempotencyKey });
      retryKeys.current.delete(signature);
      setState({ kind: "success" });
      onChanged();
    } catch (caught) {
      const error = staffError(caught);
      if (error.status === 409 || error.status === 412 || error.code === "VERSION_CONFLICT") {
        retryKeys.current.delete(signature);
        onChanged();
      }
      setState({ kind: "error", error });
    }
  }

  const fourEye = items(payload(records, "/api/v2/internal/four-eye/actions"))
    .filter((entry) => routeAcceptsAction(routeKey, entry));
  const hasMutationSurface = [
    "staff", "organizations", "privacyDeletions", "governance", "aiRuntime", "localization",
  ].includes(routeKey);
  if (!hasMutationSurface) return null;

  const staffRows = routeKey === "staff" ? items(payload(records, "/api/v2/internal/staff")) : [];
  const assignmentRows = routeKey === "staff" ? items(payload(records, "/api/v2/internal/assignments")) : [];
  const assignableDossiers = routeKey === "staff" ? items(payload(records, "/api/v2/internal/assignable-dossiers")) : [];
  const jitRows = routeKey === "staff" ? items(payload(records, "/api/v2/internal/jit")) : [];
  const organizations = routeKey === "organizations"
    ? items(payload(records, "/api/v2/internal/organizations")) : [];
  const deletions = routeKey === "privacyDeletions"
    ? items(payload(records, "/api/v2/internal/privacy/deletions")) : [];
  const governed = governanceTargets(routeKey, records);

  return (
    <section className={styles.panel} aria-labelledby="staff-actions-title">
      <h2 id="staff-actions-title">{copy.title}</h2>
      <p className={styles.intro}>{copy.intro}</p>
      {state.kind === "submitting" && <p className={styles.notice} role="status" aria-live="polite">{copy.working}</p>}
      {state.kind === "success" && <p className={styles.notice} role="status" aria-live="polite"><strong>{copy.success}.</strong> {copy.successBody}</p>}
      {state.kind === "error" && (
        <p className={styles.notice} data-kind="error" role="alert">
          <strong>{state.error.status === 409 || state.error.status === 412 ? copy.conflict : common.errorTitle}.</strong>{" "}
          {state.error.status === 409 || state.error.status === 412 ? copy.conflictBody : common.errorBody}
          {state.error.requestId ? ` · ${common.requestReference}: ${state.error.requestId}` : ""}
        </p>
      )}

      {routeKey === "governance" && (
        <GovernanceReleaseOperations
          locale={locale}
          governance={payload(records, "/api/v2/internal/governance")}
          busy={busy}
          onSubmit={(endpoint, body, current) => void mutate(endpoint, body, current)}
        />
      )}

      {routeKey === "staff" && (
        <AssignmentOperations
          locale={locale}
          staff={staffRows}
          dossiers={assignableDossiers}
          assignments={assignmentRows}
          busy={busy}
          onSubmit={(endpoint, body, current) => void mutate(endpoint, body, current)}
        />
      )}

      {staffRows.length > 0 && (
        <ul className={styles.list} aria-label={copy.capability}>
          {staffRows.map((entry) => {
            const id = safeId(text(entry, "id"));
            const current = revision(entry);
            if (!id || current === null) return null;
            return (
              <li className={styles.card} key={id}>
                <div className={styles.cardHeader}><h3>{copy.capability}</h3><span className={styles.identifier}><bdi>{id}</bdi></span></div>
                <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void mutate("/api/v2/internal/staff/capabilities", {
                    action: "request-change",
                    staffId: id,
                    change: data.get("change"),
                    capability: data.get("capability"),
                  }, current);
                }}>
                  <label className={styles.field}>{copy.capability}<select name="capability" disabled={busy}>{ASSIGNABLE_CAPABILITIES.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                  <label className={styles.field}>{copy.change}<select name="change" disabled={busy}><option value="grant">{copy.grant}</option><option value="revoke">{copy.revoke}</option></select></label>
                  <button className={styles.button} type="submit" disabled={busy}>{copy.submitRequest}</button>
                </form>
              </li>
            );
          })}
        </ul>
      )}

      {jitRows.length > 0 && (
        <ul className={styles.list} aria-label={copy.pendingActions}>
          {jitRows.map((entry) => {
            const id = safeId(text(entry, "id"));
            const current = revision(entry);
            const status = text(entry, "status");
            const ownsRequest = text(entry, "staff_id", "staffId") === staffId;
            if (!id || current === null || ownsRequest || !["pending", "approved"].includes(status)) return null;
            const actions = status === "pending" ? [["approve", copy.approve], ["deny", copy.deny]] : [["revoke", copy.revoke]];
            return <li className={styles.card} key={id}><div className={styles.cardHeader}><h3>{copy.pendingActions}</h3><span className={styles.identifier}><bdi>{id}</bdi></span></div><div className={styles.controls}>{actions.map(([action, label]) => <button className={`${styles.button} ${action === "approve" ? "" : styles.buttonSecondary}`} type="button" disabled={busy} key={action} onClick={() => void mutate(`/api/v2/internal/jit/${encodeURIComponent(id)}`, { action }, current)}>{label}</button>)}</div></li>;
          })}
        </ul>
      )}

      {organizations.length > 0 && (
        <ul className={styles.list} aria-label={copy.change}>
          {organizations.map((entry) => {
            const id = safeId(text(entry, "id"));
            const current = revision(entry);
            if (!id || current === null) return null;
            const choices = [["verified", copy.verified], ["suspended", copy.suspended], ["revoked", copy.revokedStatus]];
            return <li className={styles.card} key={id}><div className={styles.cardHeader}><h3><bdi>{text(entry, "display_name", "id")}</bdi></h3><span className={styles.identifier}><bdi>{id}</bdi></span></div><div className={styles.controls}>{choices.map(([status, label]) => <button className={`${styles.button} ${status === "verified" ? "" : styles.buttonSecondary}`} type="button" disabled={busy || text(entry, "status") === status} key={status} onClick={() => void mutate(`/api/v2/internal/organizations/${encodeURIComponent(id)}`, { action: "request-state-change", status }, current)}>{label}</button>)}</div></li>;
          })}
        </ul>
      )}

      {deletions.length > 0 && (
        <ul className={styles.list} aria-label={copy.requestApproval}>
          {deletions.map((entry) => {
            const id = safeId(text(entry, "id"));
            const current = revision(entry);
            if (!id || current === null) return null;
            const hold = Number(entry.legal_hold_active) === 1 || entry.legal_hold_active === true;
            const status = text(entry, "status");
            const approvalId = text(entry, "approval_action_id");
            const executionStatus = text(entry, "execution_status");
            return (
              <li className={styles.card} key={id}>
                <div className={styles.cardHeader}><h3><bdi>{id}</bdi></h3><span>{status}</span></div>
                {hold ? <p>{copy.legalHold}</p> : status === "requested" ? (
                  <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    void mutate(`/api/v2/internal/privacy/deletions/${encodeURIComponent(id)}`, {
                      action: "verify-identity",
                      verificationMethod: data.get("verificationMethod"),
                    }, current);
                  }}>
                    <p>{copy.identityRequired}</p>
                    <label className={styles.field}>{copy.verificationMethod}<input name="verificationMethod" required minLength={3} maxLength={64} pattern="[a-z0-9._-]+" autoComplete="off" disabled={busy} /></label>
                    <button className={styles.button} type="submit" disabled={busy}>{copy.recordVerification}</button>
                  </form>
                ) : status === "identity_verified" && !approvalId ? (
                  <button className={styles.button} type="button" disabled={busy} onClick={() => void mutate(`/api/v2/internal/privacy/deletions/${encodeURIComponent(id)}`, { action: "request-approval" }, current)}>{copy.requestApproval}</button>
                ) : ["failed", "blocked_legal_hold"].includes(status) && executionStatus === "manual_required" && approvalId ? (
                  <button className={styles.button} type="button" disabled={busy} onClick={() => void mutate(`/api/v2/internal/privacy/deletions/${encodeURIComponent(id)}`, { action: "retry-execution" }, current)}>{copy.retryExecution}</button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {governed.length > 0 && (
        <ul className={styles.list} aria-label={copy.change}>
          {governed.map((entry) => {
            const id = safeId(text(entry, "id"));
            const current = revision(entry);
            if (!id || current === null) return null;
            const change = text(entry, "status") === "active" ? "deactivate" : "activate";
            return <li className={styles.card} key={`${entry.resourceKind}-${id}`}><div className={styles.cardHeader}><h3><bdi>{text(entry, "model_key", "prompt_key", "schema_key", "rule_key", "locale", "id")}</bdi></h3><span className={styles.identifier}>{entry.resourceKind}</span></div><button className={styles.button} type="button" disabled={busy} onClick={() => void mutate("/api/v2/internal/governance/releases", { action: "request-state-change", resourceKind: entry.resourceKind, resourceId: id, change, contentSha256: entry.contentSha256 }, current)}>{change === "activate" ? copy.activate : copy.deactivate}</button></li>;
          })}
        </ul>
      )}

      {fourEye.length > 0 && (
        <div>
          <h3>{copy.pendingActions}</h3>
          <ul className={styles.list}>
            {fourEye.map((entry) => {
              const id = safeId(text(entry, "id"));
              const current = revision(entry);
              if (!id || current === null) return null;
              const status = text(entry, "status");
              const requester = text(entry, "requested_by_staff_id", "requestedByStaffId");
              return (
                <li className={styles.card} key={id}>
                  <div className={styles.cardHeader}><h3><bdi>{text(entry, "action_kind", "actionKind")}</bdi></h3><span>{status}</span></div>
                  {status === "pending" && requester !== staffId && (
                    <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      const submitter = (event.nativeEvent as SubmitEvent).submitter;
                      const action = submitter instanceof HTMLButtonElement ? submitter.value : "";
                      if (action !== "approve" && action !== "reject") return;
                      void mutate(`/api/v2/internal/four-eye/actions/${encodeURIComponent(id)}`, { action, reasonKey: data.get("reason") }, current);
                    }}>
                      <label className={styles.field}>{copy.reason}<select name="reason" disabled={busy}>{REASONS.map(([value, label]) => <option key={value} value={value}>{copy[label]}</option>)}</select></label>
                      <button className={styles.button} name="decision" value="approve" type="submit" disabled={busy}>{copy.approve}</button>
                      <button className={`${styles.button} ${styles.buttonDanger}`} name="decision" value="reject" type="submit" disabled={busy}>{copy.reject}</button>
                    </form>
                  )}
                  {status === "approved" && <button className={styles.button} type="button" disabled={busy} onClick={() => void mutate(`/api/v2/internal/four-eye/actions/${encodeURIComponent(id)}`, { action: "execute" }, current)}>{copy.execute}</button>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

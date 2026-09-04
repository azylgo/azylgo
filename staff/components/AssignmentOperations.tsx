"use client";

import type { FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { staffAdminActionMessages } from "../i18n/admin-actions";
import { assignmentActionMessages } from "../i18n/assignment-actions";
import styles from "./AssignmentOperations.module.css";

type UnknownRecord = Record<string, unknown>;
type SubmitAssignmentMutation = (
  endpoint: string,
  body: Record<string, unknown> & { action: string },
  revision: number,
) => void;

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function revision(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

function safeId(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{8,180}$/.test(value) ? value : null;
}

export default function AssignmentOperations({
  locale,
  staff,
  dossiers,
  assignments,
  busy,
  onSubmit,
}: {
  locale: AzylGoLocale;
  staff: readonly UnknownRecord[];
  dossiers: readonly UnknownRecord[];
  assignments: readonly UnknownRecord[];
  busy: boolean;
  onSubmit: SubmitAssignmentMutation;
}) {
  const copy = assignmentActionMessages(locale);
  const adminCopy = staffAdminActionMessages(locale);
  const common = cabinetMessages(locale).common;
  const activeStaff = staff.filter((row) => text(row.status) === "active");

  return (
    <section className={styles.panel} aria-labelledby="assignment-actions-title">
      <h2 id="assignment-actions-title">{copy.title}</h2>
      <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const dossier = dossiers.find((row) => row.id === data.get("dossierId"));
        const current = revision(dossier?.revision);
        if (!current) return;
        onSubmit("/api/v2/internal/assignments", {
          action: "assign",
          dossierId: data.get("dossierId"),
          staffId: data.get("staffId"),
          queueKey: data.get("queueKey"),
        }, current);
      }}>
        <label>{copy.dossier}<select name="dossierId" required disabled={busy}><option value="">{common.unknown}</option>{dossiers.map((row) => <option key={text(row.id)} value={text(row.id)}>{text(row.id)} · {common.status}: {text(row.status)}</option>)}</select></label>
        <label>{copy.staffMember}<select name="staffId" required disabled={busy}><option value="">{common.unknown}</option>{activeStaff.map((row) => <option key={text(row.id)} value={text(row.id)}>{text(row.id)}</option>)}</select></label>
        <label>{copy.queue}<input name="queueKey" maxLength={120} required disabled={busy} /></label>
        <button type="submit" disabled={busy || dossiers.length === 0 || activeStaff.length === 0}>{copy.assign}</button>
      </form>

      {assignments.length > 0 && (
        <ul className={styles.list}>
          {assignments.map((row) => {
            const id = safeId(row.id);
            const current = revision(row.dossier_revision);
            const status = text(row.status);
            if (!id || !current) return null;
            const actions = status === "active"
              ? [["pause", copy.pause], ["complete", copy.complete], ["revoke", adminCopy.revoke]]
              : status === "paused"
                ? [["resume", copy.resume], ["complete", copy.complete], ["revoke", adminCopy.revoke]]
                : [];
            return (
              <li className={styles.card} key={id}>
                <div><strong><bdi>{text(row.dossier_id)}</bdi></strong><span><bdi>{text(row.staff_id)}</bdi> · {status}</span></div>
                <div className={styles.controls}>{actions.map(([action, label]) => (
                  <button
                    type="button"
                    key={action}
                    disabled={busy}
                    data-kind={action === "revoke" ? "danger" : undefined}
                    onClick={() => onSubmit(`/api/v2/internal/assignments/${encodeURIComponent(id)}`, { action }, current)}
                  >{label}</button>
                ))}</div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

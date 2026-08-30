"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { getLegacyWorkspaceMessages } from "../content";
import type { PortalProfile } from "../../db/portal";
import { availableTriageProblems, type TriageProblemKey } from "../../lib/triage-catalog";

const c = getLegacyWorkspaceMessages().account.intake;
const issueCopy = c.issues as Record<TriageProblemKey, { title: string; text: string }>;

const GROUPS: Array<{
  key: keyof typeof c.groups;
  problems: TriageProblemKey[];
}> = [
  {
    key: "urgent",
    problems: ["deportation_risk", "negative_decision", "urgent_health", "no_safe_place_today", "violence_or_safety", "detention_legal"],
  },
  {
    key: "procedure",
    problems: ["asylum_application_not_accepted", "decision_or_letter", "interview_or_summons", "no_procedure_response", "lost_or_expiring_documents", "address_change"],
  },
  {
    key: "daily",
    problems: ["payments_missing", "housing_problem", "food_medicine_basics", "work_problem", "health_care", "detention_conditions"],
  },
  {
    key: "practical",
    problems: ["phone_or_internet", "travel_ticket", "send_letter", "contact_office_lawyer", "other_problem"],
  },
];

const IMMEDIATE_WARNING_KEYS = new Set<TriageProblemKey>([
  "deportation_risk",
  "urgent_health",
  "violence_or_safety",
]);

function withCount(template: string, count: number) {
  return template.replace("{count}", String(count));
}

export default function ProfileIntake({
  profile,
  self,
  busy,
  onSubmit,
}: {
  profile: PortalProfile;
  self: boolean;
  busy: boolean;
  onSubmit: (payload: { profileId: string; problemKeys: string[]; knownDeadline: string; notes: string }) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(!profile.latestIntake);
  const [selected, setSelected] = useState<Set<TriageProblemKey>>(new Set());
  const [knownDeadline, setKnownDeadline] = useState("");
  const [notes, setNotes] = useState("");
  const available = useMemo(() => new Set(availableTriageProblems({
    currentLocation: profile.currentLocation === "detained" ? "detained" : "at_liberty",
    protectionStatus: profile.protectionStatus === "not_in_procedure" ? "not_in_procedure" : "in_procedure",
  })), [profile.currentLocation, profile.protectionStatus]);
  const groups = GROUPS.map((group) => ({ ...group, problems: group.problems.filter((key) => available.has(key)) }));
  const showImmediateWarning = [...selected].some((key) => IMMEDIATE_WARNING_KEYS.has(key));

  function toggle(problemKey: TriageProblemKey) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(problemKey)) next.delete(problemKey);
      else next.add(problemKey);
      return next;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected.size) return;
    const saved = await onSubmit({ profileId: profile.id, problemKeys: [...selected], knownDeadline, notes });
    if (saved) {
      setSelected(new Set());
      setKnownDeadline("");
      setNotes("");
      setEditing(false);
    }
  }

  if (!editing && profile.latestIntake) {
    return (
      <section className="intake-saved-card">
        <div className="intake-saved-heading">
          <div><p className="navigator-eyebrow">{c.eyebrow}</p><h3>{c.savedTitle}</h3><p>{c.savedLead}</p></div>
          <button className="case-secondary" type="button" onClick={() => setEditing(true)}>{c.update}</button>
        </div>
        <strong>{c.savedProblems}</strong>
        <div className="intake-result-list">
          {profile.latestIntake.items.map((item) => (
            <Link href={`/konto/sprawa/${item.caseId}`} key={`${item.problemKey}-${item.caseId}`}>
              <span>{issueCopy[item.problemKey].title}</span>
              <em>{item.reusedExisting ? c.reusedCase : c.createdCase}</em>
              <b>→</b>
            </Link>
          ))}
        </div>
      </section>
    );
  }

  return (
    <form className="profile-intake" onSubmit={submit}>
      <div className="profile-intake-heading">
        <div><p className="navigator-eyebrow">{c.eyebrow}</p><h3>{self ? c.selfTitle : c.helperTitle}</h3><p>{c.lead}</p></div>
        {profile.latestIntake && <button className="case-secondary" type="button" onClick={() => setEditing(false)}>{c.cancel}</button>}
      </div>

      <div className="intake-groups">
        {groups.map((group, groupIndex) => (
          <fieldset className="intake-group" key={group.key}>
            <legend><span>{groupIndex + 1}</span><strong>{c.groups[group.key].title}</strong></legend>
            <p>{c.groups[group.key].lead}</p>
            <div className="intake-problem-grid">
              {group.problems.map((problemKey) => (
                <label className={selected.has(problemKey) ? "selected" : ""} key={problemKey}>
                  <input type="checkbox" checked={selected.has(problemKey)} onChange={() => toggle(problemKey)} />
                  <span aria-hidden="true">✓</span>
                  <strong>{issueCopy[problemKey].title}</strong>
                  <small>{issueCopy[problemKey].text}</small>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      {showImmediateWarning && <div className="intake-immediate-warning"><span aria-hidden="true">!</span><p>{c.urgentWarning}</p></div>}

      <section className="intake-details">
        <label className="case-field"><span>{c.deadline}</span><small>{c.deadlineLead}</small><input type="date" min="2020-01-01" max="2200-12-31" value={knownDeadline} onChange={(event) => setKnownDeadline(event.target.value)} /></label>
        <label className="case-field"><span>{c.notes}</span><textarea maxLength={2000} placeholder={c.notesPlaceholder} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      </section>

      <div className="intake-submit-row">
        <p>{selected.size ? withCount(c.selected, selected.size) : c.selectAtLeastOne}</p>
        <button className="case-primary" type="submit" disabled={busy || !selected.size}>{busy ? c.saving : c.save}<span>→</span></button>
      </div>
    </form>
  );
}


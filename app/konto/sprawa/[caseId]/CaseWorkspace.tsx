"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getLegacyWorkspaceMessages } from "../../../content";
import type { PortalCaseDetail } from "../../../../db/portal";
import { privateAiFailureAllowsRetry } from "../../../../lib/private-ai-document-analysis";
import CaseInterview from "./CaseInterview";

const messages = getLegacyWorkspaceMessages();
const c = messages.caseWorkspace;
const account = messages.account;
const caseTypeLabels: Record<string, string> = account.caseTypes;
const caseStatusLabels: Record<string, string> = account.caseStatuses;
const casePriorityLabels: Record<string, string> = account.casePriorities;
const requirementStatusLabels: Record<string, string> = c.requirementStatuses;
const documentCategoryLabels: Record<string, string> = c.documentCategories;
const eventTypeLabels: Record<string, string> = c.eventTypes;
const systemEventTitles: Record<string, string> = c.systemEvents;
const defaultRequirementLabels: Record<string, string> = c.defaultRequirements;
const interviewRequirementLabels: Record<string, string> = c.interview.plan.documents;
const requirementDisplayLabels = { ...defaultRequirementLabels, ...interviewRequirementLabels };
const interviewTaskLabels: Record<string, string> = c.interview.plan.tasks;
const analysisStatusLabels: Record<string, string> = c.analysisStatuses;
const detectedDocumentTypeLabels: Record<string, string> = c.detectedDocumentTypes;
const moduleLabels: Record<string, { title: string; lead: string }> = c.modules;
const deadlineSourceLabels: Record<string, string> = c.deadlineSources;
const deadlineReminderLabels: Record<string, string> = c.deadlineReminderTitles;
const modulePaths: Record<string, string> = {
  complex: "/sprawa/kompleksowa",
  payments: "/sprawa/pieniadze",
  negative_decision: "/sprawa/negatywna-decyzja",
  detention: "/sprawa/detencja",
  correspondence: "/sprawa/pismo-ogolne",
};

function withValue(template: string, key: string, value: string | number) {
  return template.replace(`{${key}}`, String(value));
}

function daysUntil(value: string | null) {
  if (!value) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${value}T00:00:00Z`) - today) / 86_400_000);
}

function deadlineMessage(value: string | null, verified: boolean) {
  if (!verified) return value ? c.deadlineUnverified : c.deadlineUnknown;
  const days = daysUntil(value);
  if (days === null) return c.deadlineUnknown;
  if (days < 0) return withValue(c.deadlineOverdue, "days", Math.abs(days));
  if (days === 0) return c.deadlineToday;
  if (days <= 14) return withValue(c.deadlineDays, "days", days);
  return withValue(c.deadlineLater, "date", value ?? "");
}

function automaticReminderTitle(reminder: PortalCaseDetail["reminders"][number]) {
  if (!reminder.sourceKey?.startsWith("deadline.auto.")) return reminder.title;
  const match = /\.(\d+d)$/.exec(reminder.sourceKey);
  return match ? deadlineReminderLabels[match[1]] ?? reminder.title : reminder.title;
}

function formatBytes(value: number) {
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function displayTimestamp(value: string) {
  return value.replace("T", " ").replace(/\.\d+Z?$/, "").slice(0, 16);
}

function taskDisplayTitle(task: PortalCaseDetail["tasks"][number]) {
  if (!task.sourceKey?.startsWith("interview.")) return task.title;
  return interviewTaskLabels[task.sourceKey.slice("interview.".length)] ?? task.title;
}

export default function CaseWorkspace({ initialCase }: { initialCase: PortalCaseDetail }) {
  const [portalCase, setPortalCase] = useState(initialCase);
  const [form, setForm] = useState({
    title: initialCase.title,
    status: initialCase.status,
    priority: initialCase.priority,
    deadlineDate: initialCase.deadlineDate ?? "",
    deadlineBasis: initialCase.deadlineBasis ?? "",
    institution: initialCase.institution ?? "",
    caseNumber: initialCase.caseNumber ?? "",
    summary: initialCase.summary,
  });
  const [taskForm, setTaskForm] = useState({ title: "", dueDate: "" });
  const [reminderForm, setReminderForm] = useState({ title: "", remindOn: "" });
  const [deadlineVerification, setDeadlineVerification] = useState({ source: initialCase.deadlineSource ?? "", confirmed: false });
  const [requirementLabel, setRequirementLabel] = useState("");
  const [eventForm, setEventForm] = useState({ eventType: "note", title: "", description: "", occurredOn: new Date().toISOString().slice(0, 10) });
  const [assignmentChoices, setAssignmentChoices] = useState<Record<string, string>>(() => Object.fromEntries(
    initialCase.teamAssignments.map((assignment) => [assignment.organizationId, assignment.assignedToAccountId ?? ""]),
  ));
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const analysisPollRef = useRef<AbortController | null>(null);

  useEffect(() => () => analysisPollRef.current?.abort(), []);

  async function send(action: string, payload: Record<string, string | boolean>) {
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/portal/case", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, caseId: portalCase.id, ...payload }),
      });
      const data = await response.json() as PortalCaseDetail & { error?: string };
      if (!response.ok) throw new Error(data.error || c.generalError);
      setPortalCase(data);
      setAssignmentChoices(Object.fromEntries(data.teamAssignments.map((assignment) => [assignment.organizationId, assignment.assignedToAccountId ?? ""])));
      return data;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const updated = await send("update_case", form);
    if (updated) {
      setDeadlineVerification({ source: updated.deadlineSource ?? "", confirmed: false });
      setNotice(c.saved);
    }
  }

  async function assignTeamCase(event: React.FormEvent, organizationId: string) {
    event.preventDefault();
    const updated = await send("assign_organization_case", {
      organizationId,
      assigneeAccountId: assignmentChoices[organizationId] ?? "",
    });
    if (updated) setNotice(c.teamAssignment.saved);
  }

  async function takeTeamCase(organizationId: string, accountId: string) {
    const updated = await send("assign_organization_case", { organizationId, assigneeAccountId: accountId });
    if (updated) setNotice(c.teamAssignment.taken);
  }

  async function verifyDeadline(event: React.FormEvent) {
    event.preventDefault();
    const updated = await send("verify_deadline", {
      deadlineDate: form.deadlineDate,
      deadlineBasis: form.deadlineBasis,
      deadlineSource: deadlineVerification.source,
      confirmed: deadlineVerification.confirmed,
    });
    if (updated) {
      setForm((current) => ({ ...current, priority: updated.priority, deadlineDate: updated.deadlineDate ?? "", deadlineBasis: updated.deadlineBasis ?? "" }));
      setDeadlineVerification({ source: updated.deadlineSource ?? "", confirmed: false });
      setNotice(c.deadlineVerifiedNotice);
    }
  }

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    if (await send("add_task", taskForm)) setTaskForm({ title: "", dueDate: "" });
  }

  async function setTaskStatus(taskId: string, status: "open" | "done") {
    await send("set_task_status", { taskId, status });
  }

  async function addReminder(event: React.FormEvent) {
    event.preventDefault();
    if (await send("add_reminder", reminderForm)) setReminderForm({ title: "", remindOn: "" });
  }

  async function setReminderStatus(reminderId: string, status: "active" | "done") {
    await send("set_reminder_status", { reminderId, status });
  }

  async function addRequirement(event: React.FormEvent) {
    event.preventDefault();
    if (await send("add_requirement", { label: requirementLabel })) setRequirementLabel("");
  }

  async function setRequirementStatus(requirementId: string, status: string) {
    await send("set_requirement_status", { requirementId, status });
  }

  async function addEvent(event: React.FormEvent) {
    event.preventDefault();
    if (await send("add_event", eventForm)) setEventForm({ eventType: "note", title: "", description: "", occurredOn: new Date().toISOString().slice(0, 10) });
  }

  async function uploadDocument(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy("upload_document");
    setError("");
    setNotice("");
    try {
      const formData = new FormData(formElement);
      formData.set("caseId", portalCase.id);
      const response = await fetch("/api/portal/case/document", { method: "POST", body: formData });
      const data = await response.json() as PortalCaseDetail & { error?: string };
      if (!response.ok) throw new Error(data.error || c.generalError);
      setPortalCase(data);
      formElement.reset();
      setNotice(c.documentUploaded);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function analyzeDocument(documentId: string) {
    const action = `analyze_document:${documentId}`;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/portal/case/document/analysis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ documentId }),
      });
      const data = await response.json() as {
        operationId?: string;
        code?: string;
        error?: string;
        state?: PortalCaseDetail;
      };
      if (!response.ok) {
        if (data.state) setPortalCase(data.state);
        throw new Error(data.error || c.generalError);
      }
      if (!data.state) throw new Error(c.generalError);
      setPortalCase(data.state);
      if (response.status === 202) {
        setNotice(c.analysisPending);
        analysisPollRef.current?.abort();
        const controller = new AbortController();
        analysisPollRef.current = controller;
        void pollDocumentAnalysis(documentId, controller);
      } else {
        setNotice(c.analysisHumanReview);
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function pollDocumentAnalysis(documentId: string, controller: AbortController) {
    try {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 5_000));
        if (controller.signal.aborted) return;
        const refreshResponse = await fetch(`/api/portal/case?caseId=${encodeURIComponent(portalCase.id)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const refreshed = await refreshResponse.json() as PortalCaseDetail & { error?: string };
        if (!refreshResponse.ok) throw new Error(refreshed.error || c.generalError);
        setPortalCase(refreshed);
        const analysis = refreshed.documents.find((document) => document.id === documentId)?.analysis;
        if (!analysis || analysis.status !== "processing") {
          if (analysis?.status === "needs_review" || analysis?.status === "ready") setNotice(c.analysisHumanReview);
          return;
        }
      }
      setNotice(c.analysisPollingStopped);
    } catch {
      if (!controller.signal.aborted) setNotice(c.analysisPollingStopped);
    } finally {
      if (analysisPollRef.current === controller) analysisPollRef.current = null;
    }
  }

  const completeness = portalCase.requirementCount
    ? Math.round((portalCase.satisfiedRequirementCount / portalCase.requirementCount) * 100)
    : 0;
  const moduleOrder = [portalCase.caseType, "complex", "payments", "negative_decision", "detention", "correspondence"]
    .filter((value, index, values) => modulePaths[value] && values.indexOf(value) === index);
  const verifiedDeadline = portalCase.deadlineStatus === "verified";
  const verifiedDaysLeft = daysUntil(verifiedDeadline ? portalCase.deadlineDate : null);
  const deadlineUrgent = verifiedDaysLeft !== null && verifiedDaysLeft <= 2;
  const automaticReminders = portalCase.reminders.filter((reminder) => reminder.sourceKey?.startsWith("deadline.auto."));

  return (
    <div className="case-workspace">
      <aside className="case-workspace-side">
        <Link className="navigator-home-link" href="/konto"><span aria-hidden="true">←</span> {c.backToAccount}</Link>
        <div className="case-profile-card"><span>{c.profileLabel}</span><h2>{portalCase.profile.fullName}</h2><p>{portalCase.profile.birthDate} · {portalCase.profile.nationality}</p><strong>{portalCase.profile.identifierKind}: {portalCase.profile.identifierValue}</strong><small>{portalCase.profile.procedureStage}</small></div>
        <div className={`case-deadline-card deadline-${portalCase.deadlineStatus}${deadlineUrgent ? " urgent" : ""}`}><span>{verifiedDeadline ? c.deadlineVerified : casePriorityLabels[form.priority]}</span><strong>{deadlineMessage(portalCase.deadlineDate, verifiedDeadline)}</strong><p>{verifiedDeadline && portalCase.deadlineSource ? deadlineSourceLabels[portalCase.deadlineSource] : c.deadlineWarning}</p></div>
        <div className="case-side-stats"><div><strong>{portalCase.documents.length}</strong><span>{c.documentsShort}</span></div><div><strong>{portalCase.missingDocumentCount}</strong><span>{c.missingShort}</span></div><div><strong>{portalCase.dueReminderCount}</strong><span>{c.remindersDueShort}</span></div></div>
      </aside>

      <section className="case-workspace-main">
        <header className="case-workspace-heading"><p className="navigator-eyebrow">{c.caseLabel}</p><span>{caseTypeLabels[portalCase.caseType]}</span><h1>{form.title}</h1><div><em>{caseStatusLabels[form.status]}</em><strong>{portalCase.teamAssignments.length > 0 ? c.teamAssignment.scopedSummary : portalCase.assignedToName ? `${c.assignedTo}: ${portalCase.assignedToName}` : c.unassigned}</strong></div></header>

        {error && <p className="case-error">{error}</p>}
        {notice && <p className="case-success">{notice}</p>}

        {portalCase.teamAssignments.length > 0 && (
          <section className="case-team-panel">
            <header><div><p className="navigator-eyebrow">{c.teamAssignment.eyebrow}</p><h2>{c.teamAssignment.title}</h2><p>{c.teamAssignment.lead}</p></div><span>{portalCase.teamAssignments.length}</span></header>
            <div className="case-team-list">
              {portalCase.teamAssignments.map((assignment) => (
                <article key={assignment.organizationId}>
                  <div><small>{account.organization.roles[assignment.role]}</small><strong>{assignment.organizationName}</strong><p>{assignment.assignedToName ? `${c.teamAssignment.responsible}: ${assignment.assignedToName}` : c.teamAssignment.unassigned}</p></div>
                  {assignment.canManage ? (
                    <form onSubmit={(event) => assignTeamCase(event, assignment.organizationId)}>
                      <label className="case-field"><span>{c.teamAssignment.choose}</span><select value={assignmentChoices[assignment.organizationId] ?? ""} onChange={(event) => setAssignmentChoices((current) => ({ ...current, [assignment.organizationId]: event.target.value }))}><option value="">{c.teamAssignment.unassignedOption}</option>{assignment.members.map((member) => <option key={member.accountId} value={member.accountId}>{member.displayName} · {account.organization.roles[member.role]}</option>)}</select></label>
                      <button className="case-secondary" disabled={Boolean(busy)}>{c.teamAssignment.save}</button>
                    </form>
                  ) : assignment.canTake ? (
                    <button className="case-secondary" type="button" disabled={Boolean(busy)} onClick={() => void takeTeamCase(assignment.organizationId, assignment.currentAccountId)}>{c.teamAssignment.take}</button>
                  ) : <span className={assignment.isMine ? "mine" : "assigned"}>{assignment.isMine ? c.teamAssignment.yours : c.teamAssignment.assigned}</span>}
                </article>
              ))}
            </div>
            <p className="case-team-note">{c.teamAssignment.scopeNote}</p>
          </section>
        )}

        <CaseInterview portalCase={portalCase} onUpdate={setPortalCase} />

        <section className={`deadline-control-panel ${verifiedDeadline ? "verified" : "unverified"}`}>
          <header><div><p className="navigator-eyebrow">{c.deadlineEyebrow}</p><h2>{c.deadlineControlTitle}</h2><p>{c.deadlineControlLead}</p></div><span>{verifiedDeadline ? c.deadlineVerified : c.deadlineUnverified}</span></header>
          {verifiedDeadline && portalCase.deadlineVerifiedByName && portalCase.deadlineVerifiedAt && <p className="deadline-verified-meta">✓ {withValue(withValue(c.deadlineVerifiedMeta, "name", portalCase.deadlineVerifiedByName), "date", displayTimestamp(portalCase.deadlineVerifiedAt))}</p>}
          <form onSubmit={verifyDeadline}>
            <div className="case-form-grid two">
              <label className="case-field"><span>{c.deadlineWorkingDate} *</span><input required type="date" value={form.deadlineDate} onChange={(event) => setForm({ ...form, deadlineDate: event.target.value })} /></label>
              <label className="case-field"><span>{c.deadlineSource} *</span><select required value={deadlineVerification.source} onChange={(event) => setDeadlineVerification({ ...deadlineVerification, source: event.target.value })}><option value="">{c.deadlineSourcePlaceholder}</option>{Object.entries(deadlineSourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="case-field case-summary-field"><span>{c.deadlineBasis} *</span><small>{c.deadlineBasisHelp}</small><textarea required minLength={5} maxLength={240} value={form.deadlineBasis} onChange={(event) => setForm({ ...form, deadlineBasis: event.target.value })} /></label>
            </div>
            <label className="deadline-confirmation"><input required type="checkbox" checked={deadlineVerification.confirmed} onChange={(event) => setDeadlineVerification({ ...deadlineVerification, confirmed: event.target.checked })} /><span>{c.deadlineConfirmation}</span></label>
            <button className="case-primary" type="submit" disabled={Boolean(busy)}>{busy === "verify_deadline" ? c.verifyingDeadline : c.verifyDeadline}<span>✓</span></button>
          </form>
          <div className="deadline-automation"><div><strong>{c.deadlineAutomationTitle}</strong><p>{c.deadlineAutomationLead}</p></div>{automaticReminders.length > 0 && <ul>{automaticReminders.map((reminder) => <li key={reminder.id} className={reminder.status}><span>{reminder.status === "done" ? "✓" : "◷"}</span><strong>{automaticReminderTitle(reminder)}</strong><time>{reminder.remindOn}</time></li>)}</ul>}</div>
          <p className="deadline-legal-warning"><span>!</span>{c.deadlineLegalWarning}</p>
        </section>

        <form className="case-edit-panel" onSubmit={save}>
          <h2>{c.detailsTitle}</h2>
          <div className="case-form-grid two">
            <label className="case-field"><span>{c.title} *</span><input required maxLength={180} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
            <label className="case-field"><span>{c.status} *</span><select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>{Object.entries(caseStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="case-field"><span>{c.priority} *</span><select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}>{Object.entries(casePriorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="case-field"><span>{c.deadlineDate}</span><input type="date" value={form.deadlineDate} onChange={(event) => setForm({ ...form, deadlineDate: event.target.value })} /></label>
            <label className="case-field"><span>{c.deadlineBasis}</span><input maxLength={240} value={form.deadlineBasis} onChange={(event) => setForm({ ...form, deadlineBasis: event.target.value })} /></label>
            <label className="case-field"><span>{c.institution}</span><input maxLength={160} value={form.institution} onChange={(event) => setForm({ ...form, institution: event.target.value })} /></label>
            <label className="case-field"><span>{c.caseNumber}</span><input maxLength={100} value={form.caseNumber} onChange={(event) => setForm({ ...form, caseNumber: event.target.value })} /></label>
            <label className="case-field case-summary-field"><span>{c.summary}</span><textarea maxLength={3000} value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })} /></label>
          </div>
          <button className="case-primary" type="submit" disabled={Boolean(busy)}>{busy === "update_case" ? c.saving : c.save}<span>→</span></button>
        </form>

        <section className="case-modules-panel">
          <header><p className="navigator-eyebrow">{c.toolsEyebrow}</p><h2>{c.toolsTitle}</h2><p>{c.toolsLead}</p></header>
          <div className="case-module-links">
            {moduleOrder.map((moduleType) => <Link key={moduleType} href={`${modulePaths[moduleType]}?caseId=${encodeURIComponent(portalCase.id)}`}><span>→</span><div><strong>{moduleLabels[moduleType].title}</strong><p>{moduleLabels[moduleType].lead}</p></div></Link>)}
          </div>
          <div className="case-saved-results">
            <div><h3>{c.savedResultsTitle}</h3><p>{c.savedResultsLead}</p></div>
            {portalCase.moduleResults.length === 0
              ? <p className="case-tasks-empty">{c.noSavedResults}</p>
              : portalCase.moduleResults.map((result) => <article key={result.id}><span aria-hidden="true">✓</span><div><small>{moduleLabels[result.moduleType]?.title ?? result.moduleType} · {displayTimestamp(result.createdAt)}</small><strong>{result.title}</strong><p>{result.summary}</p><em>{c.savedBy}: {result.createdByName}</em></div></article>)}
          </div>
        </section>

        <div className="case-operations-grid">
          <section className="case-tasks-panel">
            <div><h2>{c.tasksTitle}</h2><p>{c.tasksLead}</p></div>
            <form onSubmit={addTask}><label className="case-field"><span>{c.taskTitle}</span><input required maxLength={220} placeholder={c.taskPlaceholder} value={taskForm.title} onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })} /></label><label className="case-field"><span>{c.taskDueDate}</span><input type="date" value={taskForm.dueDate} onChange={(event) => setTaskForm({ ...taskForm, dueDate: event.target.value })} /></label><button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.addTask}</button></form>
            {portalCase.tasks.length === 0 ? <p className="case-tasks-empty">{c.noTasks}</p> : <div className="case-task-list">{portalCase.tasks.map((task) => <article className={task.status === "done" ? "done" : ""} key={task.id}><span aria-hidden="true">{task.status === "done" ? "✓" : "→"}</span><div><strong>{taskDisplayTitle(task)}</strong><small>{task.dueDate ? `${c.taskDueDate}: ${task.dueDate}` : c.deadlineUnknown}{task.assignedToName ? ` · ${task.assignedToName}` : ""}</small></div><button type="button" onClick={() => setTaskStatus(task.id, task.status === "done" ? "open" : "done")} disabled={Boolean(busy)}>{task.status === "done" ? c.taskOpen : c.taskDone}</button></article>)}</div>}
          </section>

          <section className="case-reminders-panel">
            <div><h2>{c.remindersTitle}</h2><p>{c.remindersLead}</p></div>
            <form onSubmit={addReminder}><label className="case-field"><span>{c.reminderTitle}</span><input required maxLength={220} placeholder={c.reminderPlaceholder} value={reminderForm.title} onChange={(event) => setReminderForm({ ...reminderForm, title: event.target.value })} /></label><label className="case-field"><span>{c.reminderDate}</span><input required type="date" value={reminderForm.remindOn} onChange={(event) => setReminderForm({ ...reminderForm, remindOn: event.target.value })} /></label><button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.addReminder}</button></form>
            {portalCase.reminders.length === 0 ? <p className="case-tasks-empty">{c.noReminders}</p> : <div className="case-reminder-list">{portalCase.reminders.map((reminder) => <article className={reminder.status === "done" ? "done" : daysUntil(reminder.remindOn)! <= 0 ? "due" : ""} key={reminder.id}><span aria-hidden="true">{reminder.status === "done" ? "✓" : "◷"}</span><div><strong>{automaticReminderTitle(reminder)}</strong><small>{reminder.remindOn}</small></div><button type="button" onClick={() => setReminderStatus(reminder.id, reminder.status === "done" ? "active" : "done")} disabled={Boolean(busy)}>{reminder.status === "done" ? c.reminderRestore : c.reminderDone}</button></article>)}</div>}
          </section>
        </div>

        <section className="case-documents-panel">
          <header><div><p className="navigator-eyebrow">{c.documentsEyebrow}</p><h2>{c.documentsTitle}</h2><p>{c.documentsLead}</p></div><div className="case-completeness"><strong>{completeness}%</strong><span>{withValue(c.completeness, "done", portalCase.satisfiedRequirementCount)} / {portalCase.requirementCount}</span><i style={{ width: `${completeness}%` }} /></div></header>
          <div className="case-documents-grid">
            <div className="case-requirements">
              <h3>{c.requirementsTitle}</h3>
              {portalCase.requirements.length === 0 ? <p className="case-tasks-empty">{c.noRequirements}</p> : portalCase.requirements.map((requirement) => <label key={requirement.id}><span>{requirement.templateKey ? requirementDisplayLabels[requirement.templateKey] ?? requirement.templateKey : requirement.label}</span><select value={requirement.status} onChange={(event) => setRequirementStatus(requirement.id, event.target.value)} disabled={Boolean(busy)}>{Object.entries(requirementStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>)}
              <form onSubmit={addRequirement}><label className="case-field"><span>{c.customRequirement}</span><input required maxLength={180} value={requirementLabel} onChange={(event) => setRequirementLabel(event.target.value)} placeholder={c.customRequirementPlaceholder} /></label><button className="case-secondary" disabled={Boolean(busy)}>{c.addRequirement}</button></form>
            </div>

            <form className="case-upload-form" onSubmit={uploadDocument}>
              <h3>{c.uploadTitle}</h3><p>{c.uploadLead}</p>
              <label className="case-field"><span>{c.documentFile}</span><input required name="document" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" /></label>
              <label className="case-field"><span>{c.documentCategory}</span><select name="category" defaultValue="other">{Object.entries(documentCategoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="case-field"><span>{c.linkRequirement}</span><select name="requirementId" defaultValue=""><option value="">{c.noLinkedRequirement}</option>{portalCase.requirements.map((requirement) => <option key={requirement.id} value={requirement.id}>{requirement.templateKey ? requirementDisplayLabels[requirement.templateKey] ?? requirement.templateKey : requirement.label}</option>)}</select></label>
              <label className="case-field"><span>{c.documentNote}</span><input name="note" maxLength={500} placeholder={c.documentNotePlaceholder} /></label>
              <button className="case-primary" type="submit" disabled={Boolean(busy)}>{busy === "upload_document" ? c.uploading : c.uploadDocument}<span>↑</span></button>
            </form>
          </div>
          {portalCase.documents.length === 0 ? <p className="case-documents-empty">{c.noDocuments}</p> : (
            <div className="case-document-list">
              {portalCase.documents.map((document) => {
                const analysis = document.analysis;
                const isAnalyzing = busy === `analyze_document:${document.id}` || analysis?.status === "processing";
                const showResult = analysis && ["ready", "needs_review"].includes(analysis.status);
                return (
                  <article className="case-document-card" key={document.id}>
                    <div className="case-document-heading">
                      <span aria-hidden="true">▤</span>
                      <div>
                        <strong>{document.originalFilename}</strong>
                        <small>{documentCategoryLabels[document.category]} · {formatBytes(document.sizeBytes)} · {document.uploadedByName}</small>
                        {document.note && <p>{document.note}</p>}
                      </div>
                      <a href={`/api/portal/case/document?documentId=${encodeURIComponent(document.id)}`} download>{c.downloadDocument}</a>
                    </div>

                    <div className="case-analysis-action">
                      <div>
                        <strong>{c.analysisTitle}</strong>
                        <p>{c.analysisConsent}</p>
                      </div>
                      <button className="case-secondary" type="button" onClick={() => analyzeDocument(document.id)} disabled={Boolean(busy) || analysis?.status === "processing" || !privateAiFailureAllowsRetry(analysis?.failureCode ?? null)}>
                        {isAnalyzing ? c.analyzingDocument : c.analyzeDocument}
                      </button>
                    </div>

                    {analysis && (
                      <div className={`case-analysis-status status-${analysis.status}`}>
                        <strong>{analysisStatusLabels[analysis.status] ?? analysis.status}</strong>
                        {analysis.failureReason && <p>{analysis.failureReason}</p>}
                      </div>
                    )}

                    {showResult && analysis && (
                      <section className="case-analysis-result">
                        <p className="case-analysis-warning"><span aria-hidden="true">!</span>{c.analysisHumanReview}</p>
                        <div className="case-analysis-facts">
                          <div><span>{c.analysisDetectedType}</span><strong>{detectedDocumentTypeLabels[analysis.detectedType] ?? analysis.detectedType}</strong></div>
                          {analysis.detectedTitle && <div><span>{c.title}</span><strong>{analysis.detectedTitle}</strong></div>}
                          {analysis.authority && <div><span>{c.analysisAuthority}</span><strong>{analysis.authority}</strong></div>}
                          {analysis.caseNumber && <div><span>{c.analysisCaseNumber}</span><strong>{analysis.caseNumber}</strong></div>}
                          {analysis.documentDate && <div><span>{c.analysisDocumentDate}</span><strong>{analysis.documentDate}</strong></div>}
                          {analysis.deadlineText && <div className="wide"><span>{c.analysisDeadlineText}</span><strong>{analysis.deadlineText}</strong></div>}
                        </div>
                        <div className="case-analysis-section"><h4>{c.analysisSummary}</h4><p>{analysis.summary}</p></div>
                        {analysis.importantDates.length > 0 && <div className="case-analysis-section"><h4>{c.analysisImportantDates}</h4><ul>{analysis.importantDates.map((date, index) => <li key={`${date.date}-${index}`}><strong>{date.date}</strong> — {date.label}{date.sourceText && <small>„{date.sourceText}”</small>}</li>)}</ul></div>}
                        {analysis.missingPageWarnings.length > 0 && <div className="case-analysis-section alert"><h4>{c.analysisMissingPages}</h4><ul>{analysis.missingPageWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div>}
                        {analysis.warnings.length > 0 && <div className="case-analysis-section alert"><h4>{c.analysisWarnings}</h4><ul>{analysis.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div>}
                        {analysis.textPreview && <div className="case-analysis-section preview"><h4>{c.analysisTextPreview}</h4><p>{analysis.textPreview}</p></div>}
                        {analysis.extractedTextAvailable && <a className="case-analysis-download" href={`/api/portal/case/document/analysis?documentId=${encodeURIComponent(document.id)}`} download>{c.downloadRecognizedText}</a>}
                      </section>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          <p className="case-private-file-note"><span>✓</span>{c.privateDocuments}</p>
        </section>

        <section className="case-timeline-panel">
          <div className="case-timeline-heading"><div><p className="navigator-eyebrow">{c.timelineEyebrow}</p><h2>{c.timelineTitle}</h2><p>{c.timelineLead}</p></div><form onSubmit={addEvent}><label className="case-field"><span>{c.eventType}</span><select value={eventForm.eventType} onChange={(event) => setEventForm({ ...eventForm, eventType: event.target.value })}>{Object.entries(eventTypeLabels).filter(([key]) => ["note", "contact", "deadline"].includes(key)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="case-field"><span>{c.eventDate}</span><input required type="date" value={eventForm.occurredOn} onChange={(event) => setEventForm({ ...eventForm, occurredOn: event.target.value })} /></label><label className="case-field"><span>{c.eventTitle}</span><input required maxLength={180} value={eventForm.title} onChange={(event) => setEventForm({ ...eventForm, title: event.target.value })} /></label><label className="case-field"><span>{c.eventDescription}</span><textarea maxLength={2000} value={eventForm.description} onChange={(event) => setEventForm({ ...eventForm, description: event.target.value })} /></label><button className="case-secondary" disabled={Boolean(busy)}>{c.addEvent}</button></form></div>
          {portalCase.events.length === 0 ? <p className="case-tasks-empty">{c.noEvents}</p> : <div className="case-timeline">{portalCase.events.map((event) => <article key={event.id}><span aria-hidden="true">{event.eventType === "document" ? "▤" : event.eventType === "contact" ? "↔" : event.eventType === "deadline" ? "!" : "•"}</span><div><small>{eventTypeLabels[event.eventType] ?? event.eventType} · {displayTimestamp(event.occurredAt)}</small><strong>{systemEventTitles[event.title] ?? event.title}</strong>{event.description && <p>{event.description}</p>}<em>{event.actorName}</em></div></article>)}</div>}
          <p className="case-audit-note">{c.auditNote}</p>
        </section>
      </section>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { getMessages } from "../../../content";
import type { PortalCaseDetail } from "../../../../db/portal";

const messages = getMessages("pl");
const c = messages.caseWorkspace;
const account = messages.account;
const caseTypeLabels: Record<string, string> = account.caseTypes;
const caseStatusLabels: Record<string, string> = account.caseStatuses;
const casePriorityLabels: Record<string, string> = account.casePriorities;

function withValue(template: string, key: string, value: string | number) {
  return template.replace(`{${key}}`, String(value));
}

function daysUntil(value: string | null) {
  if (!value) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${value}T00:00:00Z`) - today) / 86_400_000);
}

function deadlineMessage(value: string | null) {
  const days = daysUntil(value);
  if (days === null) return c.deadlineUnknown;
  if (days < 0) return withValue(c.deadlineOverdue, "days", Math.abs(days));
  if (days === 0) return c.deadlineToday;
  if (days <= 14) return withValue(c.deadlineDays, "days", days);
  return withValue(c.deadlineLater, "date", value ?? "");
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
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function send(action: string, payload: Record<string, string>) {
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
    if (await send("update_case", form)) setNotice(c.saved);
  }

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    if (await send("add_task", taskForm)) setTaskForm({ title: "", dueDate: "" });
  }

  async function setTaskStatus(taskId: string, status: "open" | "done") {
    await send("set_task_status", { taskId, status });
  }

  return (
    <div className="case-workspace">
      <aside className="case-workspace-side">
        <Link className="navigator-home-link" href="/konto"><span aria-hidden="true">←</span> {c.backToAccount}</Link>
        <div className="case-profile-card"><span>{c.profileLabel}</span><h2>{portalCase.profile.fullName}</h2><p>{portalCase.profile.birthDate} · {portalCase.profile.nationality}</p><strong>{portalCase.profile.identifierKind}: {portalCase.profile.identifierValue}</strong><small>{portalCase.profile.procedureStage}</small></div>
        <div className={`case-deadline-card priority-${form.priority}`}><span>{casePriorityLabels[form.priority]}</span><strong>{deadlineMessage(form.deadlineDate || null)}</strong><p>{c.deadlineWarning}</p></div>
      </aside>

      <section className="case-workspace-main">
        <header className="case-workspace-heading"><p className="navigator-eyebrow">{c.caseLabel}</p><span>{caseTypeLabels[portalCase.caseType]}</span><h1>{form.title}</h1><div><em>{caseStatusLabels[form.status]}</em><strong>{portalCase.assignedToName ? `${c.assignedTo}: ${portalCase.assignedToName}` : c.unassigned}</strong></div></header>

        {error && <p className="case-error">{error}</p>}
        {notice && <p className="case-success">{notice}</p>}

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

        <section className="case-tasks-panel">
          <div><h2>{c.tasksTitle}</h2><p>{c.tasksLead}</p></div>
          <form onSubmit={addTask}><label className="case-field"><span>{c.taskTitle}</span><input required maxLength={220} placeholder={c.taskPlaceholder} value={taskForm.title} onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })} /></label><label className="case-field"><span>{c.taskDueDate}</span><input type="date" value={taskForm.dueDate} onChange={(event) => setTaskForm({ ...taskForm, dueDate: event.target.value })} /></label><button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.addTask}</button></form>
          {portalCase.tasks.length === 0 ? <p className="case-tasks-empty">{c.noTasks}</p> : <div className="case-task-list">{portalCase.tasks.map((task) => <article className={task.status === "done" ? "done" : ""} key={task.id}><span aria-hidden="true">{task.status === "done" ? "✓" : "→"}</span><div><strong>{task.title}</strong><small>{task.dueDate ? `${c.taskDueDate}: ${task.dueDate}` : c.deadlineUnknown}{task.assignedToName ? ` · ${task.assignedToName}` : ""}</small></div><button type="button" onClick={() => setTaskStatus(task.id, task.status === "done" ? "open" : "done")} disabled={Boolean(busy)}>{task.status === "done" ? c.taskOpen : c.taskDone}</button></article>)}</div>}
          <p className="case-audit-note">{c.auditNote}</p>
        </section>
      </section>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { getLegacyWorkspaceMessages } from "../../../content";
import type { PortalCaseDetail } from "../../../../db/portal";
import {
  interviewDefinition,
  interviewTemplateForCase,
  isInterviewQuestionVisible,
  type InterviewQuestion,
  type InterviewTemplateKey,
} from "../../../../lib/interview-catalog";

const messages = getLegacyWorkspaceMessages();
const i = messages.caseWorkspace.interview;
const questionLabels = i.questions as Record<string, string>;
const sectionLabels = i.sections as Record<string, { title: string; lead: string }>;
const templateLabels = i.templates as Record<InterviewTemplateKey, { title: string; lead: string }>;
const nextStepLabels = i.nextSteps as Record<string, string>;
const optionSets = i.optionSets as Record<string, Record<string, string>>;
const planTaskLabels = i.plan.tasks as Record<string, string>;
const planDocumentLabels = i.plan.documents as Record<string, string>;
const requirementStatusLabels = messages.caseWorkspace.requirementStatuses as Record<string, string>;
const resolvedRequirementStatuses = new Set(["received", "verified", "not_applicable"]);

function withProgress(template: string, current: number, total: number) {
  return template.replace("{current}", String(current)).replace("{total}", String(total));
}

function answerLabel(question: InterviewQuestion, value: string) {
  if (question.optionSet) return optionSets[question.optionSet]?.[value] ?? value;
  return value;
}

export default function CaseInterview({
  portalCase,
  onUpdate,
}: {
  portalCase: PortalCaseDetail;
  onUpdate: (updated: PortalCaseDetail) => void;
}) {
  const selectedTemplate = portalCase.interview?.templateKey ?? interviewTemplateForCase({
    problemKey: portalCase.problemKey,
    caseType: portalCase.caseType,
    currentLocation: portalCase.profile.currentLocation,
    protectionStatus: portalCase.profile.protectionStatus,
  });
  const definition = useMemo(() => interviewDefinition(selectedTemplate), [selectedTemplate]);
  const initialSection = Math.max(0, definition.sections.findIndex((section) => section.key === portalCase.interview?.currentSection));
  const [mode, setMode] = useState<"intro" | "form" | "result">(portalCase.interview?.status === "completed" ? "result" : "intro");
  const [activeSection, setActiveSection] = useState(initialSection);
  const [answers, setAnswers] = useState<Record<string, string>>(portalCase.interview?.answers ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const section = definition.sections[activeSection];
  const visibleQuestions = section.questions.filter((question) => isInterviewQuestionVisible(question, answers));
  const urgentSignals = portalCase.interview?.urgentSignals ?? [];

  function setAnswer(key: string, value: string) {
    setAnswers((current) => ({ ...current, [key]: value }));
    setError("");
    setNotice("");
  }

  async function saveSection(intent: "close" | "next" | "complete") {
    const shouldValidate = intent !== "close";
    if (shouldValidate && visibleQuestions.some((question) => question.required && !answers[question.key]?.trim())) {
      setError(i.validation);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const sectionAnswers = Object.fromEntries(section.questions.map((question) => [question.key, answers[question.key] ?? ""]));
      const response = await fetch("/api/portal/case", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "save_interview",
          caseId: portalCase.id,
          sectionKey: section.key,
          answers: sectionAnswers,
          advance: intent === "next" || intent === "complete",
          complete: intent === "complete",
        }),
      });
      const data = await response.json() as PortalCaseDetail & { error?: string };
      if (!response.ok) throw new Error(data.error || i.generalError);
      if (!data.interview) throw new Error(i.generalError);
      onUpdate(data);
      setAnswers(data.interview.answers);
      const nextIndex = definition.sections.findIndex((candidate) => candidate.key === data.interview?.currentSection);
      if (nextIndex >= 0) setActiveSection(nextIndex);
      if (intent === "close") setMode("intro");
      else if (data.interview.status === "completed") setMode("result");
      setNotice(intent === "complete" ? i.completed : i.saved);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : i.generalError);
    } finally {
      setBusy(false);
    }
  }

  function renderQuestion(question: InterviewQuestion) {
    const label = questionLabels[question.key] ?? question.key;
    const value = answers[question.key] ?? "";
    return (
      <label className="interview-question" key={question.key}>
        <span>{label}<em>{question.required ? i.required : i.optional}</em></span>
        {question.type === "textarea" && (
          <textarea value={value} maxLength={question.maxLength ?? 3000} onChange={(event) => setAnswer(question.key, event.target.value)} />
        )}
        {question.type === "text" && (
          <input value={value} maxLength={question.maxLength ?? 300} onChange={(event) => setAnswer(question.key, event.target.value)} />
        )}
        {question.type === "date" && (
          <input type="date" min="1900-01-01" max="2200-12-31" value={value} onChange={(event) => setAnswer(question.key, event.target.value)} />
        )}
        {question.type === "select" && question.optionSet && (
          <span className="interview-options">
            {Object.entries(optionSets[question.optionSet]).map(([optionValue, optionLabel]) => (
              <span className={value === optionValue ? "selected" : ""} key={optionValue}>
                <input
                  type="radio"
                  name={question.key}
                  checked={value === optionValue}
                  onChange={() => setAnswer(question.key, optionValue)}
                />
                <b aria-hidden="true" />{optionLabel}
              </span>
            ))}
          </span>
        )}
      </label>
    );
  }

  if (mode === "result" && portalCase.interview) {
    const workPlan = portalCase.interview.workPlan;
    const plannedTasks = workPlan?.tasks.map((planTask) => ({
      ...planTask,
      title: planTaskLabels[planTask.key] ?? planTask.key,
      record: portalCase.tasks.find((taskItem) => taskItem.sourceKey === planTask.sourceKey
        || taskItem.title === (planTaskLabels[planTask.key] ?? planTask.key)),
    })) ?? [];
    const plannedRequirements = workPlan?.requirementKeys.map((requirementKey) => ({
      key: requirementKey,
      title: planDocumentLabels[requirementKey] ?? requirementKey,
      record: portalCase.requirements.find((requirementItem) => requirementItem.templateKey === requirementKey
        || requirementItem.label === (planDocumentLabels[requirementKey] ?? requirementKey)),
    })) ?? [];
    return (
      <section className="case-interview-panel completed">
        <header className="interview-heading">
          <div><p className="navigator-eyebrow">{i.eyebrow}</p><h2>{i.completedTitle}</h2><p>{i.completedLead}</p></div>
          <button className="case-secondary" type="button" onClick={() => { setMode("form"); setNotice(""); }}>{i.edit}</button>
        </header>
        {urgentSignals.length > 0 && <div className="interview-urgent"><strong>!</strong><div><h3>{i.urgentTitle}</h3><p>{i.urgentLead}</p></div></div>}
        <div className="interview-result-grid">
          <div className="interview-summary">
            <h3>{i.summaryTitle}</h3>
            {definition.sections.map((resultSection) => {
              const answered = resultSection.questions
                .filter((question) => isInterviewQuestionVisible(question, portalCase.interview!.answers) && portalCase.interview!.answers[question.key])
                .map((question) => ({ question, value: portalCase.interview!.answers[question.key] }));
              if (!answered.length) return null;
              return <article key={resultSection.key}><h4>{sectionLabels[resultSection.key].title}</h4>{answered.map(({ question, value }) => <div key={question.key}><span>{questionLabels[question.key]}</span><p>{answerLabel(question, value)}</p></div>)}</article>;
            })}
          </div>
          <aside className="interview-next-steps">
            <h3>{i.nextStepsTitle}</h3>
            <ol>{portalCase.interview.nextStepKeys.map((key) => <li key={key}>{nextStepLabels[key] ?? key}</li>)}</ol>
            <h3>{i.gapsTitle}</h3>
            {portalCase.interview.missingKeys.length
              ? <ul>{portalCase.interview.missingKeys.map((key) => <li key={key}>{questionLabels[key] ?? key}</li>)}</ul>
              : <p>{i.noGaps}</p>}
          </aside>
        </div>
        {workPlan && (
          <section className="interview-work-plan">
            <header><div><p className="navigator-eyebrow">{i.plan.eyebrow}</p><h3>{i.plan.title}</h3><p>{i.plan.lead}</p></div><span>{plannedTasks.length + plannedRequirements.length}</span></header>
            <div className="interview-work-plan-grid">
              <div><h4>{i.plan.tasksTitle}</h4>{plannedTasks.map((planTask) => <article key={planTask.sourceKey}><span aria-hidden="true">{planTask.record?.status === "done" ? "✓" : "→"}</span><div><strong>{planTask.title}</strong>{planTask.dueDate && <small>{i.plan.dueDate}: {planTask.dueDate}</small>}</div><em className={planTask.record?.status === "done" ? "done" : "open"}>{planTask.record?.status === "done" ? i.plan.done : i.plan.open}</em></article>)}</div>
              <div><h4>{i.plan.documentsTitle}</h4>{plannedRequirements.map((planRequirement) => <article key={planRequirement.key}><span aria-hidden="true">{resolvedRequirementStatuses.has(planRequirement.record?.status ?? "") ? "✓" : "▤"}</span><div><strong>{planRequirement.title}</strong></div><em className={resolvedRequirementStatuses.has(planRequirement.record?.status ?? "") ? "done" : "open"}>{requirementStatusLabels[planRequirement.record?.status ?? "missing"] ?? i.plan.missing}</em></article>)}</div>
            </div>
            <p className="interview-plan-warning"><span>!</span>{i.plan.dateWarning}</p>
            <p className="interview-plan-safety"><span>✓</span>{i.plan.safeUpdate}</p>
          </section>
        )}
        <p className="interview-privacy"><span>✓</span>{i.privacy}</p>
      </section>
    );
  }

  if (mode === "intro") {
    const template = templateLabels[selectedTemplate];
    return (
      <section className="case-interview-panel intro">
        <div className="interview-intro-icon" aria-hidden="true">?</div>
        <div><p className="navigator-eyebrow">{i.eyebrow}</p><h2>{template.title}</h2><p>{template.lead}</p><small>{portalCase.interview ? i.draftLead : i.lead}</small></div>
        <button className="case-primary" type="button" onClick={() => setMode("form")}>{portalCase.interview ? i.resume : i.start}<span>→</span></button>
      </section>
    );
  }

  return (
    <section className="case-interview-panel active">
      <header className="interview-heading">
        <div><p className="navigator-eyebrow">{i.eyebrow}</p><span>{withProgress(i.progress, activeSection + 1, definition.sections.length)}</span><h2>{sectionLabels[section.key].title}</h2><p>{sectionLabels[section.key].lead}</p></div>
        <div className="interview-progress" aria-hidden="true"><i style={{ width: `${((activeSection + 1) / definition.sections.length) * 100}%` }} /></div>
      </header>
      <nav className="interview-steps" aria-label={i.progress.replace("{current}", "").replace("{total}", "")}>
        {definition.sections.map((candidate, index) => <button className={index === activeSection ? "active" : index < activeSection ? "done" : ""} type="button" key={candidate.key} onClick={() => index <= activeSection && setActiveSection(index)}><span>{index < activeSection ? "✓" : index + 1}</span>{sectionLabels[candidate.key].title}</button>)}
      </nav>
      <div className="interview-question-list">{visibleQuestions.map(renderQuestion)}</div>
      {error && <p className="case-error">{error}</p>}
      {notice && <p className="case-success">{notice}</p>}
      <div className="interview-actions">
        <button className="case-secondary" type="button" disabled={busy || activeSection === 0} onClick={() => setActiveSection((current) => Math.max(0, current - 1))}>{i.back}</button>
        <button className="case-secondary" type="button" disabled={busy} onClick={() => saveSection("close")}>{i.saveClose}</button>
        <button className="case-primary" type="button" disabled={busy} onClick={() => saveSection(activeSection === definition.sections.length - 1 ? "complete" : "next")}>{busy ? i.saving : activeSection === definition.sections.length - 1 ? i.complete : i.next}<span>→</span></button>
      </div>
      <p className="interview-privacy"><span>✓</span>{i.privacy}</p>
    </section>
  );
}


"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { getMessages } from "../content";
import type { NavigatorIssueId as IssueId, NavigatorResultLevel as ResultLevel } from "../content/navigator-pl";

type Option = { value: string; label: string };
type Question = { id: string; label: string; hint?: string; options: readonly Option[] };
type NavigatorResult = { level: ResultLevel; title: string; lead: string; findings: string[]; actions: string[]; documents: string[] };

const c = getMessages("pl").navigator;
const issues = c.issues;
const questions = c.questions as Record<IssueId, readonly Question[]>;
const r = c.results;

function unique(items: string[]) {
  return Array.from(new Set(items));
}

function buildResult(issue: IssueId, answers: Record<string, string>): NavigatorResult {
  if (issue === "money") {
    const findings: string[] = [];
    const actions: string[] = [];
    if (answers.application === "no") { findings.push(r.noApplication); actions.push(r.apply); }
    else if (answers.application === "unknown") { findings.push(r.applicationUnknown); actions.push(r.apply); }
    if (answers.moved === "yes" && answers.addressReported !== "yes") { findings.push(r.addressRisk); actions.push(r.reportAddress); }
    if (answers.letters === "yes") { findings.push(r.letterRisk); actions.push(r.checkLetter); }
    if (findings.length === 0) findings.push(r.unclearCause);
    actions.push(r.arrears);
    if (answers.basicNeeds === "yes") { findings.unshift(r.urgentNeeds); actions.unshift(r.emergencySupport); }
    return { level: answers.basicNeeds === "yes" ? "urgent" : "important", title: r.moneyTitle, lead: r.moneyLead, findings: unique(findings), actions: unique(actions), documents: [...r.moneyDocs] };
  }

  if (issue === "decision") {
    const findings: string[] = [];
    const actions = [r.photographDecision, r.preserveEnvelope, r.lawyerToday];
    if (answers.receivedWhen === "older") findings.push(r.oldDecision);
    if (answers.receivedWhen === "unknown") findings.push(r.dateUnknown);
    if (answers.allPages !== "yes") findings.push(r.missingPages);
    if (answers.envelope !== "yes") findings.push(r.missingEnvelope);
    if (answers.removal === "yes") { findings.unshift(r.removalRisk); actions.unshift(r.removalAction); }
    return { level: "urgent", title: r.decisionTitle, lead: r.decisionLead, findings: unique(findings.length ? findings : [r.decisionLead]), actions: unique(actions), documents: [...r.decisionDocs] };
  }

  if (issue === "detention") {
    const findings: string[] = [];
    const actions: string[] = [];
    if (answers.medical === "yes") { findings.push(r.medicalRisk); actions.push(r.tellStaff, r.immediateDanger); }
    if (answers.selfHarm === "yes") { findings.push(r.selfHarmRisk); actions.push(r.tellStaff, r.immediateDanger); }
    if (answers.contact !== "yes") { findings.push(r.noContact); actions.push(r.contactTrusted); }
    if (answers.documents !== "yes") findings.push(r.noDocuments);
    actions.push(r.collectDetentionDocs);
    return { level: "urgent", title: r.detentionTitle, lead: r.detentionLead, findings: unique(findings.length ? findings : [r.detentionLead]), actions: unique(actions), documents: [...r.detentionDocs] };
  }

  const findings: string[] = [];
  const actions: string[] = [];
  if (answers.housing !== "yes") { findings.push(r.noHousing); actions.push(r.secureHousing); }
  if (answers.essentials !== "yes") { findings.push(r.noEssentials); actions.push(r.secureFood); }
  if (answers.officialLetter === "yes") { findings.push(r.officialLetter); actions.push(r.inspectLetter); }
  if (answers.documents === "lost") { findings.push(r.lostDocuments); actions.push(r.recoverDocuments); }
  if (answers.documents === "expiring") { findings.push(r.expiringDocuments); actions.push(r.renewDocuments); }
  if (answers.work === "yes") { findings.push(r.lostWork); actions.push(r.workPlan); }
  if (answers.payments === "stopped") { findings.push(r.stoppedPayments); actions.push(r.paymentPlan); }
  return {
    level: answers.housing === "no" || answers.essentials === "no" ? "urgent" : "important",
    title: r.complexTitle,
    lead: r.complexLead,
    findings: unique(findings.length ? findings : [r.complexLead]),
    actions: unique(actions.length ? actions : [r.inspectLetter]),
    documents: [...r.complexDocs],
  };
}

function findOptionLabel(question: Question, value: string) {
  return question.options.find((option) => option.value === value)?.label ?? value;
}

export default function NavigatorPage() {
  const searchParams = useSearchParams();
  const issueFromUrl = searchParams.get("issue");
  const initialIssue = issueFromUrl && issueFromUrl in issues ? (issueFromUrl as IssueId) : null;
  const [issue, setIssue] = useState<IssueId | null>(initialIssue);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [screen, setScreen] = useState<"start" | "questions" | "result">(initialIssue ? "questions" : "start");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const activeQuestions = issue ? questions[issue] : [];
  const currentQuestion = activeQuestions[step];
  const result = useMemo(() => issue ? buildResult(issue, answers) : null, [answers, issue]);

  function startIssue(nextIssue: IssueId) {
    setIssue(nextIssue); setAnswers({}); setStep(0); setCopyStatus("idle"); setScreen("questions");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function chooseAnswer(value: string) {
    if (!currentQuestion) return;
    setAnswers((current) => ({ ...current, [currentQuestion.id]: value }));
    if (step + 1 >= activeQuestions.length) setScreen("result");
    else setStep((current) => current + 1);
  }

  function goBack() {
    if (screen === "result") { setScreen("questions"); setStep(Math.max(0, activeQuestions.length - 1)); return; }
    if (step > 0) setStep((current) => current - 1);
    else { setScreen("start"); setIssue(null); }
  }

  function restart() {
    setIssue(null); setStep(0); setAnswers({}); setCopyStatus("idle"); setScreen("start");
    window.history.replaceState({}, "", "/navigator");
  }

  function createSummary() {
    if (!issue || !result) return "";
    const answerLines = questions[issue].filter((question) => answers[question.id]).map((question) => `• ${question.label} ${findOptionLabel(question, answers[question.id])}`);
    const actionLines = result.actions.map((action, index) => `${index + 1}. ${action}`);
    return [c.ui.summaryTitle, issues[issue].label, "", `${c.ui.answers}:`, ...answerLines, "", `${c.ui.summaryActions}:`, ...actionLines, "", c.ui.humanNote].join("\n");
  }

  async function copySummary() {
    try { await navigator.clipboard.writeText(createSummary()); setCopyStatus("copied"); }
    catch { setCopyStatus("failed"); }
  }

  const progress = activeQuestions.length ? ((step + 1) / activeQuestions.length) * 100 : 0;

  return <main className="navigator-page">
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>{c.ui.status}</span><span className="language-static">{c.ui.languageShort}</span></div>
    </header>
    <section className="navigator-workspace" aria-live="polite">
      <div className="navigator-side">
        <Link href="/" className="navigator-home-link"><span aria-hidden="true">←</span> {c.ui.backHome}</Link>
        <p className="navigator-version">{c.ui.version}</p>
        <div className="navigator-privacy"><span aria-hidden="true">✓</span><div><strong>{c.ui.privacyTitle}</strong><p>{c.ui.privacyText}</p></div></div>
        <p className="navigator-human-note">{c.ui.humanNote}</p>
      </div>
      <div className="navigator-card">
        {screen === "start" && <div className="navigator-start">
          <p className="navigator-eyebrow">{c.ui.status}</p><h1>{c.ui.startTitle}</h1><p className="navigator-lead">{c.ui.startLead}</p>
          <div className="navigator-issue-grid">{(Object.keys(issues) as IssueId[]).map((issueId) => {
            const item = issues[issueId];
            return <button type="button" className={`navigator-issue-card ${item.tone}`} key={issueId} onClick={() => startIssue(issueId)}>
              <span className="navigator-issue-mark" aria-hidden="true">{item.mark}</span><span><strong>{item.label}</strong><small>{item.description}</small></span><span className="navigator-arrow" aria-hidden="true">→</span>
            </button>;
          })}</div>
        </div>}

        {screen === "questions" && issue && currentQuestion && <div className="navigator-question-screen">
          <div className="navigator-progress-meta"><span>{issues[issue].label}</span><span>{c.ui.question} {step + 1} {c.ui.of} {activeQuestions.length}</span></div>
          <div className="navigator-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
          <button type="button" className="navigator-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
          <p className="navigator-eyebrow">{c.ui.choose}</p><h1>{currentQuestion.label}</h1>{currentQuestion.hint && <p className="navigator-lead">{currentQuestion.hint}</p>}
          <div className="navigator-options" role="group" aria-label={currentQuestion.label}>{currentQuestion.options.map((option) => <button type="button" key={option.value} className={answers[currentQuestion.id] === option.value ? "selected" : ""} onClick={() => chooseAnswer(option.value)}><span>{option.label}</span><span aria-hidden="true">→</span></button>)}</div>
        </div>}

        {screen === "result" && issue && result && <div className={`navigator-result ${result.level}`}>
          <div className="result-topline"><span>{result.level === "urgent" ? c.ui.urgent : result.level === "important" ? c.ui.important : c.ui.standard}</span><button type="button" onClick={restart}>{c.ui.restart}</button></div>
          <p className="navigator-eyebrow">{c.ui.result}</p><h1>{result.title}</h1><p className="navigator-lead">{result.lead}</p>
          <div className="result-columns"><section><h2>{c.ui.findings}</h2><ul>{result.findings.map((finding) => <li key={finding}>{finding}</li>)}</ul></section><section className="result-actions"><h2>{c.ui.actions}</h2><ol>{result.actions.map((action) => <li key={action}>{action}</li>)}</ol></section></div>
          <section className="result-documents"><h2>{c.ui.documents}</h2><div>{result.documents.map((document) => <span key={document}>{document}</span>)}</div></section>
          <div className="result-share">
            {issue === "money" && <Link className="result-prepare" href="/sprawa/pieniadze">{c.ui.prepareDocuments} <span aria-hidden="true">→</span></Link>}
            {issue === "decision" && <Link className="result-prepare result-prepare-urgent" href="/sprawa/negatywna-decyzja">{c.ui.prepareAppeal} <span aria-hidden="true">→</span></Link>}
            {issue === "detention" && <Link className="result-prepare result-prepare-urgent" href="/sprawa/detencja">{c.ui.detentionAction} <span aria-hidden="true">→</span></Link>}
            {issue === "complex" && <Link className="result-prepare" href="/sprawa/kompleksowa">{c.ui.complexAction} <span aria-hidden="true">→</span></Link>}
            <button type="button" className="result-copy" onClick={copySummary}>{copyStatus === "copied" ? c.ui.copied : copyStatus === "failed" ? c.ui.copyFailed : c.ui.copy}</button>
            <a className="result-whatsapp" href={`https://wa.me/?text=${encodeURIComponent(createSummary())}`} target="_blank" rel="noreferrer">{c.ui.share} <span aria-hidden="true">↗</span></a>
          </div>
          <button type="button" className="navigator-back result-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
        </div>}
      </div>
    </section>
  </main>;
}

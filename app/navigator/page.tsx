"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  evaluateGuestSafety,
  ISSUE_SOURCE_IDS,
  type GuestSafetyActionKey,
  type GuestSafetyAnswer,
  type GuestSafetyAnswers,
  type GuestSafetyKey,
  type GuestSafetySignalKey,
  type NavigatorSourceId,
} from "../../lib/guest-triage";
import { availableNavigatorLocales, getNavigatorLocale, type NavigatorLocale } from "../content";
import type { navigatorPl, NavigatorIssueId as IssueId, NavigatorResultLevel as ResultLevel } from "../content/navigator-pl";

type Option = { value: string; label: string };
type Question = { id: string; label: string; hint?: string; options: readonly Option[] };
type SafetyQuestion = { id: GuestSafetyKey; label: string; hint?: string; options: readonly Option[] };
type NavigatorResult = { level: ResultLevel; title: string; lead: string; findings: string[]; actions: string[]; documents: string[] };
type NavigatorResultsCopy = {
  [Key in keyof (typeof navigatorPl)["results"]]: (typeof navigatorPl)["results"][Key] extends readonly string[]
    ? readonly string[]
    : string;
};
type Screen = "welcome" | "safety" | "safetyResult" | "start" | "questions" | "result";

const issueRoutes: Record<IssueId, string> = {
  money: "/sprawa/pieniadze",
  decision: "/sprawa/negatywna-decyzja",
  detention: "/sprawa/detencja",
  complex: "/sprawa/kompleksowa",
};

function unique(items: string[]) {
  return Array.from(new Set(items));
}

function buildResult(issue: IssueId, answers: Record<string, string>, r: NavigatorResultsCopy): NavigatorResult {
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
  const [locale, setLocale] = useState<NavigatorLocale | null>(null);

  if (!locale) {
    return <main className="navigator-page language-gate-page">
      <header className="navigator-header">
        <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      </header>
      <section className="language-gate" aria-labelledby="language-gate-title">
        <div className="language-gate-wave" aria-hidden="true">👋</div>
        <p className="navigator-eyebrow">AzylGo Navigator</p>
        <h1 id="language-gate-title">Wybierz język · اختر اللغة</h1>
        <p>Wybierz język krótkiego rozpoznania sytuacji. لا نستخدم الأعلام لاختيار اللغة.</p>
        <div className="language-gate-options">
          {availableNavigatorLocales.map((item) => {
            const option = getNavigatorLocale(item);
            return <button key={item} type="button" lang={option.htmlLang} dir={option.direction} onClick={() => setLocale(item)}>
              <strong>{option.label}</strong>
              <span>{item === "pl" ? "Przejdź dalej" : "متابعة"}</span>
            </button>;
          })}
        </div>
        <p className="language-gate-note">Nazwy języków są pokazane bez flag. Wybór nie jest zapisywany na urządzeniu.</p>
      </section>
    </main>;
  }

  return <NavigatorExperience key={locale} locale={locale} onChangeLanguage={() => setLocale(null)} />;
}

function NavigatorExperience({ locale, onChangeLanguage }: { locale: NavigatorLocale; onChangeLanguage: () => void }) {
  const localeConfig = getNavigatorLocale(locale);
  const c = localeConfig.messages;
  const issues = c.issues;
  const questions = c.questions as Record<IssueId, readonly Question[]>;
  const safetyQuestions = c.safety.questions as readonly SafetyQuestion[];
  const r = c.results;
  const [screen, setScreen] = useState<Screen>("welcome");
  const [safetyStep, setSafetyStep] = useState(0);
  const [safetyAnswers, setSafetyAnswers] = useState<GuestSafetyAnswers>({});
  const [issue, setIssue] = useState<IssueId | null>(null);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const activeQuestions = issue ? questions[issue] : [];
  const currentQuestion = activeQuestions[step];
  const currentSafetyQuestion = safetyQuestions[safetyStep];
  const safetyResult = useMemo(() => evaluateGuestSafety(safetyAnswers), [safetyAnswers]);
  const result = issue ? buildResult(issue, answers, r) : null;

  useEffect(() => {
    const root = document.documentElement;
    const previousLang = root.lang;
    const previousDir = root.dir;
    root.lang = localeConfig.htmlLang;
    root.dir = localeConfig.direction;
    return () => {
      root.lang = previousLang;
      root.dir = previousDir;
    };
  }, [localeConfig.direction, localeConfig.htmlLang]);

  function moveToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startSafety() {
    setScreen("safety");
    moveToTop();
  }

  function chooseSafetyAnswer(value: GuestSafetyAnswer) {
    if (!currentSafetyQuestion) return;
    const nextAnswers = { ...safetyAnswers, [currentSafetyQuestion.id]: value };
    setSafetyAnswers(nextAnswers);
    if (currentSafetyQuestion.id === "immediateDanger" && value === "yes") {
      setScreen("safetyResult");
      moveToTop();
      return;
    }
    if (safetyStep + 1 >= safetyQuestions.length) {
      setScreen("safetyResult");
      moveToTop();
    } else {
      setSafetyStep((current) => current + 1);
    }
  }

  function startIssue(nextIssue: IssueId) {
    setIssue(nextIssue);
    setAnswers({});
    setStep(0);
    setCopyStatus("idle");
    setScreen("questions");
    moveToTop();
  }

  function chooseAnswer(value: string) {
    if (!currentQuestion) return;
    setAnswers((current) => ({ ...current, [currentQuestion.id]: value }));
    if (step + 1 >= activeQuestions.length) setScreen("result");
    else setStep((current) => current + 1);
  }

  function goBack() {
    if (screen === "safety") {
      if (safetyStep > 0) setSafetyStep((current) => current - 1);
      else setScreen("welcome");
      return;
    }
    if (screen === "safetyResult") {
      setSafetyStep(safetyResult.level === "critical" ? 0 : Math.max(0, safetyQuestions.length - 1));
      setScreen("safety");
      return;
    }
    if (screen === "start") {
      setScreen("safetyResult");
      return;
    }
    if (screen === "result") {
      setScreen("questions");
      setStep(Math.max(0, activeQuestions.length - 1));
      return;
    }
    if (step > 0) setStep((current) => current - 1);
    else { setScreen("start"); setIssue(null); }
  }

  function restart() {
    setScreen("welcome");
    setSafetyStep(0);
    setSafetyAnswers({});
    setIssue(null);
    setStep(0);
    setAnswers({});
    setCopyStatus("idle");
    moveToTop();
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

  function renderSources(sourceIds: readonly NavigatorSourceId[]) {
    if (sourceIds.length === 0) return null;
    return <section className="result-sources" aria-labelledby="navigator-sources-title">
      <h2 id="navigator-sources-title">{c.ui.sources}</h2>
      <ul>{sourceIds.map((sourceId) => {
        const source = c.sources[sourceId];
        return <li key={sourceId}>
          <a href={source.href} target="_blank" rel="noreferrer">{source.label} <span aria-hidden="true">↗</span></a>
          <time dateTime={source.reviewedAt}>{c.ui.sourceReviewed}: {source.reviewedAt}</time>
        </li>;
      })}</ul>
    </section>;
  }

  const questionProgress = activeQuestions.length ? ((step + 1) / activeQuestions.length) * 100 : 0;
  const safetyProgress = ((safetyStep + 1) / safetyQuestions.length) * 100;
  const safetyCopy = c.safety.result;
  const safetyTitle = safetyResult.level === "critical" ? safetyCopy.criticalTitle : safetyResult.level === "urgent" ? safetyCopy.urgentTitle : safetyCopy.clearTitle;
  const safetyLead = safetyResult.level === "critical" ? safetyCopy.criticalLead : safetyResult.level === "urgent" ? safetyCopy.urgentLead : safetyCopy.clearLead;
  const safetyTone = safetyResult.level === "clear" ? "standard" : "urgent";
  const safetyActionHref = safetyResult.primaryAction === "callEmergency"
    ? "tel:112"
    : safetyResult.primaryAction === "contactLegalHelp"
      ? c.sources.freeLegalHelp.href
      : safetyResult.primaryAction === "contactSocialHelp"
        ? c.sources.socialAssistance.href
        : null;

  return <main className="navigator-page" lang={localeConfig.htmlLang} dir={localeConfig.direction}>
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>{c.ui.status}</span><button type="button" className="language-static language-change" onClick={onChangeLanguage} aria-label={c.ui.changeLanguage}>{c.ui.languageShort}<span aria-hidden="true">⌄</span></button></div>
    </header>
    <section className="navigator-workspace" aria-live="polite">
      <div className="navigator-side">
        <Link href="/" className="navigator-home-link"><span aria-hidden="true">←</span> {c.ui.backHome}</Link>
        <p className="navigator-version">{c.ui.version}</p>
        <div className="navigator-privacy"><span aria-hidden="true">✓</span><div><strong>{c.ui.privacyTitle}</strong><p>{c.ui.privacyText}</p></div></div>
        <p className="navigator-human-note">{c.ui.humanNote}</p>
        {locale !== "pl" && <p className="navigator-language-boundary">{c.ui.officialDocumentsPolish}</p>}
      </div>
      <div className="navigator-card">
        {screen === "welcome" && <div className="navigator-welcome">
          <p className="navigator-eyebrow">{c.ui.welcomeEyebrow}</p>
          <h1>{c.ui.welcomeTitle}</h1>
          <p className="navigator-lead">{c.ui.welcomeLead}</p>
          <ul className="navigator-trust-list">{c.ui.welcomeTrust.map((item) => <li key={item}>{item}</li>)}</ul>
          <button type="button" className="navigator-primary-action" onClick={startSafety}>{c.ui.startSafety} <span aria-hidden="true">→</span></button>
          <p className="navigator-service-note">{c.ui.notEmergencyService}</p>
        </div>}

        {screen === "safety" && currentSafetyQuestion && <div className="navigator-question-screen">
          <div className="navigator-progress-meta"><span>{c.safety.questionEyebrow}</span><span>{c.ui.question} {safetyStep + 1} {c.ui.of} {safetyQuestions.length}</span></div>
          <div className="navigator-progress" aria-hidden="true"><span style={{ width: `${safetyProgress}%` }} /></div>
          <button type="button" className="navigator-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
          <p className="navigator-eyebrow">{c.safety.questionEyebrow}</p>
          <h1>{currentSafetyQuestion.label}</h1>
          {currentSafetyQuestion.hint && <p className="navigator-lead">{currentSafetyQuestion.hint}</p>}
          <div className="navigator-options" role="group" aria-label={currentSafetyQuestion.label}>{currentSafetyQuestion.options.map((option) => <button type="button" key={option.value} className={safetyAnswers[currentSafetyQuestion.id] === option.value ? "selected" : ""} onClick={() => chooseSafetyAnswer(option.value as GuestSafetyAnswer)}><span>{option.label}</span><span aria-hidden="true">→</span></button>)}</div>
        </div>}

        {screen === "safetyResult" && <div className={`navigator-result navigator-safety-result ${safetyTone}`} role={safetyResult.level === "critical" ? "alert" : undefined}>
          <div className="result-topline"><span>{safetyResult.level === "clear" ? c.ui.standard : c.ui.urgent}</span><button type="button" onClick={restart}>{c.ui.restart}</button></div>
          <p className="navigator-eyebrow">{c.ui.result}</p>
          <h1>{safetyTitle}</h1>
          <p className="navigator-lead">{safetyLead}</p>
          <section className="safety-primary-step">
            <h2>{c.ui.actions}</h2>
            <p>{safetyCopy.actions[safetyResult.primaryAction as GuestSafetyActionKey]}</p>
          </section>
          <section className="safety-signals">
            <h2>{safetyCopy.signalsTitle}</h2>
            <ul>{safetyResult.signals.map((signal) => <li key={signal}>{safetyCopy.signals[signal as GuestSafetySignalKey]}</li>)}</ul>
          </section>
          {renderSources(safetyResult.sourceIds)}
          {safetyActionHref
            ? <a className="navigator-primary-action safety-continue" href={safetyActionHref} target={safetyActionHref.startsWith("http") ? "_blank" : undefined} rel={safetyActionHref.startsWith("http") ? "noreferrer" : undefined}>
                {safetyCopy.actionCtas[safetyResult.primaryAction]} <span aria-hidden="true">→</span>
              </a>
            : <button type="button" className="navigator-primary-action safety-continue" onClick={() => { setScreen("start"); moveToTop(); }}>
                {safetyCopy.actionCtas.continueDiagnosis} <span aria-hidden="true">→</span>
              </button>}
          {safetyActionHref && <button type="button" className="navigator-secondary-action" onClick={() => { setScreen("start"); moveToTop(); }}>
            {safetyResult.level === "critical" ? safetyCopy.continueAfterEmergency : safetyCopy.continue}
          </button>}
          <button type="button" className="navigator-back result-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
        </div>}

        {screen === "start" && <div className="navigator-start">
          <button type="button" className="navigator-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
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
          <div className="navigator-progress" aria-hidden="true"><span style={{ width: `${questionProgress}%` }} /></div>
          <button type="button" className="navigator-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
          <p className="navigator-eyebrow">{c.ui.choose}</p><h1>{currentQuestion.label}</h1>{currentQuestion.hint && <p className="navigator-lead">{currentQuestion.hint}</p>}
          <div className="navigator-options" role="group" aria-label={currentQuestion.label}>{currentQuestion.options.map((option) => <button type="button" key={option.value} className={answers[currentQuestion.id] === option.value ? "selected" : ""} onClick={() => chooseAnswer(option.value)}><span>{option.label}</span><span aria-hidden="true">→</span></button>)}</div>
        </div>}

        {screen === "result" && issue && result && <div className={`navigator-result ${result.level}`}>
          <div className="result-topline"><span>{result.level === "urgent" ? c.ui.urgent : result.level === "important" ? c.ui.important : c.ui.standard}</span><button type="button" onClick={restart}>{c.ui.restart}</button></div>
          <p className="navigator-eyebrow">{c.ui.result}</p><h1>{result.title}</h1><p className="navigator-lead">{result.lead}</p>
          <div className="result-columns"><section><h2>{c.ui.findings}</h2><ul>{result.findings.map((finding) => <li key={finding}>{finding}</li>)}</ul></section><section className="result-actions"><h2>{c.ui.actions}</h2><ol>{result.actions.map((action) => <li key={action}>{action}</li>)}</ol></section></div>
          <section className="result-documents"><h2>{c.ui.documents}</h2><div>{result.documents.map((document) => <span key={document}>{document}</span>)}</div></section>
          {renderSources(ISSUE_SOURCE_IDS[issue])}
          <p className="result-account-note">{c.ui.accountNote}</p>
          <div className="result-share">
            <Link className="result-prepare" href={`/logowanie?returnTo=${encodeURIComponent(issueRoutes[issue])}`}>{c.ui.continueInAccount} <span aria-hidden="true">→</span></Link>
            <Link className="result-register" href="/rejestracja">{c.ui.createAccount}</Link>
            <button type="button" className="result-copy" onClick={copySummary}>{copyStatus === "copied" ? c.ui.copied : copyStatus === "failed" ? c.ui.copyFailed : c.ui.copy}</button>
          </div>
          <button type="button" className="navigator-back result-back" onClick={goBack}><span aria-hidden="true">←</span> {c.ui.back}</button>
        </div>}
      </div>
    </section>
  </main>;
}


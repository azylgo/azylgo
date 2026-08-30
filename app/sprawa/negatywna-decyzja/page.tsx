"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";
import { LegalAssuranceNotice } from "../../components/LegalAssuranceNotice";
import {
  formatMessage,
  getLegacyWorkspaceMessages,
  legacyWorkspaceLocale,
} from "../../content";
import { LEGAL_SOURCES } from "../../../lib/legal-assurance";

type Screen = "start" | "identity" | "decision" | "completeness" | "story" | "result";

type DecisionData = {
  firstName: string;
  lastName: string;
  birthDate: string;
  nationality: string;
  tztc: string;
  caseNumber: string;
  address: string;
  phone: string;
  email: string;
  authority: "udsc" | "rada" | "sg" | "court" | "other" | "unknown" | "";
  documentType: "decision" | "order" | "letter" | "unknown" | "";
  outcome: "refusal" | "discontinuance" | "inadmissible" | "dublin" | "other" | "unknown" | "";
  decisionDate: string;
  deliveryDate: string;
  deliveryMethod: "post" | "person" | "centre" | "representative" | "awizo" | "unknown" | "";
  deadlineKind: "5" | "14" | "other" | "unknown" | "";
  otherDays: string;
  obvious: "yes" | "no" | "unknown" | "";
  allPages: "yes" | "no" | "unknown" | "";
  instruction: "yes" | "no" | "unknown" | "";
  envelope: "yes" | "no" | "na" | "unknown" | "";
  attachments: "yes" | "no" | "unknown" | "";
  detention: "yes" | "no" | "";
  removal: "yes" | "no" | "unknown" | "";
  removalDate: string;
  lawyer: "yes" | "no" | "";
  safeMail: "yes" | "no" | "unknown" | "";
  emergency: "yes" | "no" | "";
  understood: "yes" | "partly" | "no" | "unknown" | "";
  interpreterProblems: "yes" | "no" | "unknown" | "";
  transcriptErrors: "yes" | "no" | "unknown" | "";
  newFacts: "yes" | "no" | "unknown" | "";
  newEvidence: "yes" | "no" | "unknown" | "";
  returnRisk: string;
  decisionErrors: string;
  newFactsDetails: string;
  evidenceList: string;
};

const t = getLegacyWorkspaceMessages().negativeDecision;
const h = t.handoff;
const a = t.appeal;

const initialData: DecisionData = {
  firstName: "", lastName: "", birthDate: "", nationality: "", tztc: "", caseNumber: "", address: "", phone: "", email: "",
  authority: "", documentType: "", outcome: "", decisionDate: "", deliveryDate: "", deliveryMethod: "", deadlineKind: "", otherDays: "", obvious: "",
  allPages: "", instruction: "", envelope: "", attachments: "", detention: "", removal: "", removalDate: "", lawyer: "", safeMail: "", emergency: "",
  understood: "", interpreterProblems: "", transcriptErrors: "", newFacts: "", newEvidence: "", returnRisk: "", decisionErrors: "", newFactsDetails: "", evidenceList: "",
};

const order: Screen[] = ["identity", "decision", "completeness", "story", "result"];

function parseDate(value: string) {
  return new Date(`${value}T12:00:00Z`);
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function polishHolidays(year: number) {
  const fixed = ["01-01", "01-06", "05-01", "05-03", "08-15", "11-01", "11-11", "12-24", "12-25", "12-26"];
  const easter = easterSunday(year);
  return new Set([
    ...fixed.map((value) => `${year}-${value}`),
    dateKey(easter),
    dateKey(addDays(easter, 1)),
    dateKey(addDays(easter, 49)),
    dateKey(addDays(easter, 60)),
  ]);
}

function calculateDeadline(deliveryDate: string, days: number) {
  let deadline = addDays(parseDate(deliveryDate), days);
  while (deadline.getUTCDay() === 0 || deadline.getUTCDay() === 6 || polishHolidays(deadline.getUTCFullYear()).has(dateKey(deadline))) {
    deadline = addDays(deadline, 1);
  }
  return deadline;
}

function formatDate(value: string | Date) {
  if (!value) return "—";
  const date = typeof value === "string" ? parseDate(value) : value;
  return new Intl.DateTimeFormat("pl-PL", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

function polishDate(value: string) {
  return value ? new Intl.DateTimeFormat("pl-PL", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(parseDate(value)) : "................................";
}

export default function NegativeDecisionPage() {
  const [screen, setScreen] = useState<Screen>("start");
  const [data, setData] = useState<DecisionData>(initialData);
  const [error, setError] = useState("");
  const stepNumber = order.indexOf(screen) + 1;
  const progress = stepNumber > 0 ? (stepNumber / order.length) * 100 : 0;

  const deadlineDays = data.deadlineKind === "5" ? 5 : data.deadlineKind === "14" ? 14 : data.deadlineKind === "other" ? Number(data.otherDays) : 0;
  const ambiguousDelivery = ["awizo", "representative", "unknown"].includes(data.deliveryMethod) || !data.deliveryDate;
  const deadline = useMemo(() => deadlineDays > 0 && !ambiguousDelivery ? calculateDeadline(data.deliveryDate, deadlineDays) : null, [ambiguousDelivery, data.deliveryDate, deadlineDays]);
  const daysLeft = deadline ? Math.ceil((deadline.getTime() - parseDate(new Date().toISOString().slice(0, 10)).getTime()) / 86400000) : null;
  const canDraft = data.authority === "udsc" && data.documentType === "decision" && Boolean(data.firstName && data.lastName && data.caseNumber && data.decisionDate && deadlineDays);

  function setField<K extends keyof DecisionData>(field: K, value: DecisionData[K]) {
    setData((current) => ({ ...current, [field]: value }));
    setError("");
  }

  function go(next: Screen) {
    if (screen === "identity" && (!data.firstName || !data.lastName || (!data.tztc && !data.caseNumber))) return setError(data.tztc || data.caseNumber ? t.required : t.oneNumber);
    if (screen === "decision" && (!data.authority || !data.documentType || !data.outcome || !data.decisionDate || !data.deliveryMethod || !data.deadlineKind || !data.obvious || (data.deadlineKind === "other" && (!deadlineDays || deadlineDays < 1)))) return setError(t.required);
    if (screen === "completeness" && (!data.allPages || !data.instruction || !data.envelope || !data.attachments || !data.detention || !data.removal || !data.lawyer || !data.safeMail || !data.emergency)) return setError(t.required);
    if (screen === "story" && (!data.understood || !data.interpreterProblems || !data.transcriptErrors || !data.newFacts || !data.newEvidence)) return setError(t.required);
    setError(""); setScreen(next); window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goBack() {
    const previous: Record<Screen, Screen> = { start: "start", identity: "start", decision: "identity", completeness: "decision", story: "completeness", result: "story" };
    setError(""); setScreen(previous[screen]); window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function reset() {
    setData(initialData); setError(""); setScreen("start"); window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const input = (field: keyof DecisionData, label: string, type = "text", required = false) => (
    <label className="case-field"><span>{label}{required && <b aria-hidden="true"> *</b>}</span><input type={type} value={data[field]} onChange={(event) => setField(field, event.target.value as never)} autoComplete="off" /></label>
  );

  const textarea = (field: keyof DecisionData, label: string) => (
    <label className="case-field"><span>{label}</span><textarea value={data[field]} onChange={(event) => setField(field, event.target.value as never)} rows={4} placeholder={t.optional} /></label>
  );

  const choices = <K extends keyof DecisionData>(field: K, items: Array<{ value: DecisionData[K]; label: string }>) => (
    <div className="case-choices">{items.map((item) => <button type="button" key={String(item.value)} className={data[field] === item.value ? "selected" : ""} onClick={() => setField(field, item.value)}><span>{item.label}</span><span aria-hidden="true">{data[field] === item.value ? "✓" : "→"}</span></button>)}</div>
  );

  const yesNoUnknown = [{ value: "yes" as const, label: t.yes }, { value: "no" as const, label: t.no }, { value: "unknown" as const, label: t.unknown }];
  const missing = [
    data.allPages !== "yes" ? t.allPages : "",
    data.instruction !== "yes" ? t.instruction : "",
    data.envelope === "no" || data.envelope === "unknown" ? t.envelope : "",
    data.attachments !== "yes" ? t.attachments : "",
    !data.deliveryDate ? t.deliveryDate : "",
  ].filter(Boolean);

  const actions = [
    missing.length ? t.actions.missing : "",
    data.removal === "yes" ? t.actions.removal : "",
    data.lawyer === "no" ? t.actions.lawyer : "",
    t.actions.handoff,
  ].filter(Boolean);

  const outcomeLabel = data.outcome === "refusal" ? t.refusal : data.outcome === "discontinuance" ? t.discontinuance : data.outcome === "inadmissible" ? t.inadmissible : data.outcome === "dublin" ? t.dublin : data.outcome === "other" ? t.otherOutcome : t.unknown;
  const authorityLabel = data.authority === "udsc" ? t.udsc : data.authority === "rada" ? t.rada : data.authority === "sg" ? t.sg : data.authority === "court" ? t.court : data.authority === "other" ? t.other : t.unknown;
  const relief = data.outcome === "refusal"
    ? t.relief.refusal
    : t.relief.other;
  const deadlineSummary = deadline ? `${formatDate(deadline)} (${daysLeft ?? "?"} ${t.daysLeft})` : t.noCalculation;
  const resultSummary = formatMessage(t.resultSummary, { authority: authorityLabel, outcome: outcomeLabel, deadline: deadlineSummary, missing: missing.length ? missing.join(" · ") : t.declaredComplete, actions: actions.join(" · ") });

  return (
    <main className="case-page decision-case-page" lang={legacyWorkspaceLocale}>
      <header className="navigator-header case-header no-print">
        <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <div className="navigator-header-meta"><span>{t.status}</span><span className="language-static">{t.languageShort}</span></div>
      </header>

      <div className="case-layout no-print">
        <aside className="case-side">
          <Link href="/navigator?issue=decision" className="navigator-home-link"><span aria-hidden="true">←</span> {t.home}</Link>
          <div className="navigator-privacy case-privacy"><span aria-hidden="true">✓</span><div><strong>{t.privacy}</strong><p>{t.privacyText}</p></div></div>
          <a className="case-source" href={LEGAL_SOURCES.boardAppeal.url} target="_blank" rel="noreferrer">{t.source} ↗</a>
        </aside>

        <section className="case-card">
          {screen !== "start" && <div className="case-progress-wrap"><div className="navigator-progress-meta"><span>{t.status}</span><span>{t.step} {stepNumber} {t.of} {order.length}</span></div><div className="navigator-progress"><span style={{ width: `${progress}%` }} /></div></div>}

          {screen === "start" && <div className="case-start"><p className="navigator-eyebrow">{t.startEyebrow}</p><h1>{t.startTitle}</h1><p className="case-lead">{t.startLead}</p><div className="case-alert"><strong>{t.warningLabel}</strong> {t.limitation}</div><div className="case-output-list"><h2>{t.creates}</h2><div><span>01</span><p>{t.outputOne}</p></div><div><span>02</span><p>{t.outputTwo}</p></div><div><span>03</span><p>{t.outputThree}</p></div></div><button type="button" className="case-primary" onClick={() => setScreen("identity")}>{t.start}<span aria-hidden="true">→</span></button></div>}

          {screen === "identity" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">01</p><h1>{t.identityTitle}</h1><p className="case-lead">{t.identityLead}</p><div className="case-form-grid two">{input("firstName", t.firstName, "text", true)}{input("lastName", t.lastName, "text", true)}{input("birthDate", t.birthDate, "date")}{input("nationality", t.nationality)}{input("tztc", t.tztc)}{input("caseNumber", t.caseNumber)}{input("address", t.address)}{input("phone", t.phone, "tel")}{input("email", t.email, "email")}</div>{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("decision")}>{t.next}<span aria-hidden="true">→</span></button></div>}

          {screen === "decision" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">02</p><h1>{t.decisionTitle}</h1><p className="case-lead">{t.decisionLead}</p><div className="case-question-stack">
            <fieldset className="case-fieldset"><legend>{t.authority} *</legend>{choices("authority", [{ value: "udsc", label: t.udsc }, { value: "rada", label: t.rada }, { value: "sg", label: t.sg }, { value: "court", label: t.court }, { value: "other", label: t.other }, { value: "unknown", label: t.unknown }])}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.documentType} *</legend>{choices("documentType", [{ value: "decision", label: t.decision }, { value: "order", label: t.order }, { value: "letter", label: t.letter }, { value: "unknown", label: t.unknown }])}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.outcome} *</legend>{choices("outcome", [{ value: "refusal", label: t.refusal }, { value: "discontinuance", label: t.discontinuance }, { value: "inadmissible", label: t.inadmissible }, { value: "dublin", label: t.dublin }, { value: "other", label: t.otherOutcome }, { value: "unknown", label: t.unknown }])}</fieldset>
            <div className="case-form-grid two">{input("decisionDate", t.decisionDate, "date", true)}{input("deliveryDate", t.deliveryDate, "date")}</div>
            <fieldset className="case-fieldset"><legend>{t.deliveryMethod} *</legend>{choices("deliveryMethod", [{ value: "post", label: t.post }, { value: "person", label: t.person }, { value: "centre", label: t.centre }, { value: "representative", label: t.representative }, { value: "awizo", label: t.awizo }, { value: "unknown", label: t.unknown }])}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.deadlineKind} *</legend>{choices("deadlineKind", [{ value: "5", label: t.five }, { value: "14", label: t.fourteen }, { value: "other", label: t.otherDeadline }, { value: "unknown", label: t.noInstructionGuess }])}</fieldset>
            {data.deadlineKind === "other" && <div className="case-form-grid two">{input("otherDays", t.otherDays, "number", true)}</div>}
            <fieldset className="case-fieldset"><legend>{t.obvious} *</legend>{choices("obvious", yesNoUnknown)}</fieldset>
          </div>{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("completeness")}>{t.next}<span aria-hidden="true">→</span></button></div>}

          {screen === "completeness" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">03</p><h1>{t.completenessTitle}</h1><p className="case-lead">{t.completenessLead}</p><div className="case-question-stack">
            <fieldset className="case-fieldset"><legend>{t.allPages} *</legend>{choices("allPages", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.instruction} *</legend>{choices("instruction", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.envelope} *</legend>{choices("envelope", [...yesNoUnknown, { value: "na", label: t.notApplicable }])}</fieldset><fieldset className="case-fieldset"><legend>{t.attachments} *</legend>{choices("attachments", yesNoUnknown)}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.detention} *</legend>{choices("detention", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset><fieldset className="case-fieldset"><legend>{t.removal} *</legend>{choices("removal", yesNoUnknown)}</fieldset>{data.removal === "yes" && input("removalDate", t.removalDate, "date")}<fieldset className="case-fieldset"><legend>{t.lawyer} *</legend>{choices("lawyer", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset><fieldset className="case-fieldset"><legend>{t.safeMail} *</legend>{choices("safeMail", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.emergency} *</legend>{choices("emergency", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset>
          </div>{data.emergency === "yes" && <p className="case-alert" role="alert">{t.emergencyCall}</p>}{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("story")}>{t.next}<span aria-hidden="true">→</span></button></div>}

          {screen === "story" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">04</p><h1>{t.storyTitle}</h1><p className="case-lead">{t.storyLead}</p><div className="case-question-stack"><fieldset className="case-fieldset"><legend>{t.understood} *</legend>{choices("understood", [{ value: "yes", label: t.yes }, { value: "partly", label: t.partly }, { value: "no", label: t.no }, { value: "unknown", label: t.unknown }])}</fieldset><fieldset className="case-fieldset"><legend>{t.interpreterProblems} *</legend>{choices("interpreterProblems", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.transcriptErrors} *</legend>{choices("transcriptErrors", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.newFacts} *</legend>{choices("newFacts", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.newEvidence} *</legend>{choices("newEvidence", yesNoUnknown)}</fieldset>{textarea("returnRisk", t.returnRisk)}{textarea("decisionErrors", t.decisionErrors)}{textarea("newFactsDetails", t.newFactsDetails)}{textarea("evidenceList", t.evidenceList)}</div>{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("result")}>{t.analyse}<span aria-hidden="true">→</span></button></div>}

          {screen === "result" && <div className="case-complete"><p className="navigator-eyebrow">05 · {t.status}</p><h1>{t.resultTitle}</h1><p className="case-lead">{t.resultLead}</p>
            <LegalAssuranceNotice policyId="negativeDecision" />
            <section className={`deadline-card ${daysLeft !== null && daysLeft <= 2 ? "urgent" : ""}`}><p>{t.deadline}</p>{deadline ? <><strong>{formatDate(deadline)}</strong><span>{daysLeft === 0 ? t.dueToday : daysLeft !== null && daysLeft < 0 ? t.likelyLate : `${daysLeft} ${t.daysLeft}`}</span><small>{t.deadlineRule}</small></> : <><strong>{t.noCalculation}</strong><span>{t.ambiguousDelivery}</span></>}<small>{t.verifyDeadline}</small>{daysLeft !== null && daysLeft < 0 && <small>{t.restoration}</small>}</section>
            <div className="case-final-grid decision-final-grid"><section><h2>{t.missingTitle}</h2>{missing.length ? <ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul> : <p>{t.completeDeclared}</p>}</section><section className="case-warning-final"><h2>{t.actionsTitle}</h2><ol>{actions.map((item) => <li key={item}>{item}</li>)}</ol></section></div>
            <div className="case-complete-actions"><button type="button" className="case-primary" onClick={() => window.print()}>{t.print}<span aria-hidden="true">↗</span></button><button type="button" className="case-secondary" onClick={goBack}>← {t.back}</button></div>
            <div className="decision-sources"><a href={LEGAL_SOURCES.udscFreeLegalAid.url} target="_blank" rel="noreferrer">{t.freeHelp} ↗</a><a href={LEGAL_SOURCES.boardAppeal.url} target="_blank" rel="noreferrer">{t.officialAppeal} ↗</a></div>
            {!canDraft && <p className="case-alert amber">{t.draftUnavailable}</p>}<SaveCaseResult moduleType="negative_decision" title={t.saveTitle} summary={resultSummary} result={{ answers: data, missing, actions, deadline: deadline ? dateKey(deadline) : null, daysLeft, canDraft }} /><button type="button" className="case-reset" onClick={reset}>{t.restart}</button>
          </div>}
        </section>
      </div>

      {screen === "result" && <div className="generated-documents decision-documents">
        <article className="sending-instruction lawyer-handoff"><p className="document-warning">{h.warning}</p><h2>{t.lawyerPack}</h2><div className="handoff-grid"><p><strong>{h.person}:</strong><br />{data.firstName} {data.lastName}<br />{h.born} {polishDate(data.birthDate)}<br />{h.nationality}: {data.nationality || "—"}</p><p><strong>{h.identifiers}:</strong><br />{t.tztcShort} {data.tztc || "—"}<br />{h.reference}: {data.caseNumber || "—"}</p><p><strong>{h.contact}:</strong><br />{data.address || "—"}<br />{data.phone || "—"}<br />{data.email || "—"}</p><p><strong>{h.document}:</strong><br />{authorityLabel}<br />{outcomeLabel}<br />{h.date}: {polishDate(data.decisionDate)}</p><p><strong>{h.delivery}:</strong><br />{data.deliveryDate ? polishDate(data.deliveryDate) : h.unknownDate}<br />{h.method}: {data.deliveryMethod || "—"}<br />{h.instruction}: {deadlineDays ? formatMessage(h.days, { days: deadlineDays }) : h.notSet}</p><p><strong>{h.provisionalDeadline}:</strong><br />{deadline ? polishDate(dateKey(deadline)) : h.notCalculated}<br />{daysLeft !== null ? formatMessage(h.remaining, { days: daysLeft }) : h.verification}</p></div>
          <h3>{h.urgentRisks}</h3><ul><li>{h.detention}: {data.detention}</li><li>{h.removal}: {data.removal}{data.removalDate ? ` — ${polishDate(data.removalDate)}` : ""}</li><li>{h.safeMail}: {data.safeMail}</li><li>{h.health}: {data.emergency}</li><li>{h.lawyer}: {data.lawyer}</li></ul>
          <h3>{h.interview}</h3><ul><li>{h.understood}: {data.understood}</li><li>{h.interpreter}: {data.interpreterProblems}</li><li>{h.transcript}: {data.transcriptErrors}</li><li>{h.newFacts}: {data.newFacts}</li><li>{h.newEvidence}: {data.newEvidence}</li></ul>
          <h3>{h.returnRisk}</h3><p className="preserve-lines">{data.returnRisk || h.noReturnRisk}</p><h3>{h.errors}</h3><p className="preserve-lines">{data.decisionErrors || h.noErrors}</p><h3>{h.facts}</h3><p className="preserve-lines">{data.newFactsDetails || h.noFacts}</p><h3>{h.evidence}</h3><p className="preserve-lines">{data.evidenceList || h.noEvidence}</p><h3>{h.missing}</h3>{missing.length ? <ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul> : <p>{h.complete}</p>}
        </article>

        {canDraft && <article className="official-letter appeal-draft"><p className="document-warning">{a.warning}</p><div className="letter-sender"><strong>{data.firstName} {data.lastName}</strong>{data.address && <span>{data.address}</span>}<span>{a.reference}: {data.caseNumber}</span>{data.phone && <span>{a.phone} {data.phone}</span>}{data.email && <span>{data.email}</span>}</div><div className="letter-place-date">{data.address ? data.address.split(",").at(-1)?.trim() : "........................"}, {a.day} ........................</div><div className="letter-recipient"><strong>{a.board}</strong><span>{a.through}</span><strong>{a.authority}</strong><span>{a.street}</span><span>{a.city}</span></div><h2>{a.title}</h2><p>{formatMessage(a.opening, { date: polishDate(data.decisionDate), reference: data.caseNumber, delivery: data.deliveryDate ? formatMessage(a.delivered, { date: polishDate(data.deliveryDate) }) : "" })}</p><p>{formatMessage(a.relief, { relief })}</p><p>{a.reasoning}</p>{data.returnRisk && <p><strong>{a.risk}</strong> {data.returnRisk}</p>}{data.decisionErrors && <p><strong>{a.claims}</strong> {data.decisionErrors}</p>}{data.newFactsDetails && <p><strong>{a.facts}</strong> {data.newFactsDetails}</p>}<p>{a.evidence}</p><div className="letter-signature"><span>............................................................</span><small>{a.signature}</small></div><p className="letter-attachments">{a.attachments}</p><p className="draft-footer-warning">{t.lawyerWarning}</p></article>}
      </div>}
    </main>
  );
}

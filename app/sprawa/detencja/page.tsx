"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";
import { LegalAssuranceNotice } from "../../components/LegalAssuranceNotice";
import { formatMessage, getMessages } from "../../content";
import { LEGAL_SOURCES } from "../../../lib/legal-assurance";

type Step = "start" | "situation" | "risk" | "result";
type Answer = "yes" | "no" | "unknown" | "";

type Form = {
  place: string;
  caseNumber: string;
  courtOrder: Answer;
  removal: Answer;
  removalDate: string;
  lawyer: Exclude<Answer, "unknown">;
  health: Exclude<Answer, "unknown">;
  emergency: Exclude<Answer, "unknown">;
  documents: Answer;
  note: string;
};

const empty: Form = { place: "", caseNumber: "", courtOrder: "", removal: "", removalDate: "", lawyer: "", health: "", emergency: "", documents: "", note: "" };
const c = getMessages("pl").detention;

export default function DetentionPage() {
  const [step, setStep] = useState<Step>("start");
  const [form, setForm] = useState<Form>(empty);
  const [error, setError] = useState("");

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setError("");
  };

  const choose = (key: keyof Form, value: Exclude<Answer, "">) => (
    <button type="button" className={form[key] === value ? "selected" : ""} onClick={() => set(key, value as never)}>
      <span>{c.choices[value]}</span><span aria-hidden="true">{form[key] === value ? "✓" : "→"}</span>
    </button>
  );

  const alerts = useMemo(() => [
    form.emergency === "yes" && c.alerts.emergency,
    form.removal === "yes" && c.alerts.removal,
    form.health === "yes" && c.alerts.health,
    form.documents !== "yes" && c.alerts.documents,
    form.lawyer === "no" && c.alerts.lawyer,
  ].filter(Boolean) as string[], [form]);

  const nextSituation = () => {
    if (!form.place.trim() || !form.courtOrder || !form.removal || !form.lawyer) return setError(c.situation.error);
    setError("");
    setStep("risk");
  };

  const nextRisk = () => {
    if (!form.health || !form.emergency || !form.documents) return setError(c.risk.error);
    setError("");
    setStep("result");
  };

  const highestPriority = form.emergency === "yes" ? c.priorities.medical : form.removal === "yes" ? c.priorities.removal : c.priorities.documents;
  const resultSummary = formatMessage(c.summary, {
    priority: highestPriority,
    place: form.place,
    actions: alerts.join(" · "),
    note: form.note ? formatMessage(c.summaryNote, { note: form.note }) : "",
  });
  const courtOrderValue = form.courtOrder === "yes" ? c.result.exists : form.courtOrder === "no" ? c.result.missing : c.result.unknown;
  const removalValue = form.removal === "yes" ? c.choices.yes : form.removal === "no" ? c.choices.no : c.result.unknown;
  const handoffRemovalValue = form.removal === "yes" ? c.result.planned : form.removal === "no" ? c.result.notPlanned : c.result.unknown;

  return <main className="case-page decision-case-page">
    <header className="navigator-header case-header no-print">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>{c.version}</span></div>
    </header>
    <div className="case-layout no-print">
      <aside className="case-side">
        <Link href="/navigator?issue=detention" className="navigator-home-link"><span>←</span> {c.navigator}</Link>
        <div className="navigator-privacy case-privacy"><span>✓</span><div><strong>{c.privacyTitle}</strong><p>{c.privacyText}</p></div></div>
        <a className="case-source" href={LEGAL_SOURCES.udscRights.url} target="_blank" rel="noreferrer">{c.source}</a>
      </aside>
      <section className="case-card">
        {step === "start" && <div className="case-start">
          <p className="navigator-eyebrow">{c.start.eyebrow}</p><h1>{c.start.title}</h1><p className="case-lead">{c.start.lead}</p>
          <div className="case-alert"><strong>{c.start.alertTitle}</strong> {c.start.alertText}</div>
          <div className="case-output-list"><h2>{c.start.creates}</h2>{c.start.outputs.map((output, index) => <div key={output}><span>{String(index + 1).padStart(2, "0")}</span><p>{output}</p></div>)}</div>
          <button className="case-primary" onClick={() => setStep("situation")}>{c.start.action} <span>→</span></button>
        </div>}

        {step === "situation" && <div className="case-form-screen">
          <button className="navigator-back" onClick={() => setStep("start")}>← {getMessages("pl").common.back}</button><p className="navigator-eyebrow">01</p><h1>{c.situation.title}</h1><p className="case-lead">{c.situation.lead}</p>
          <div className="case-form-grid">
            <label className="case-field"><span>{c.situation.place} <b>*</b></span><input value={form.place} onChange={(event) => set("place", event.target.value)} /></label>
            <label className="case-field"><span>{c.situation.caseNumber}</span><input value={form.caseNumber} onChange={(event) => set("caseNumber", event.target.value)} /></label>
          </div>
          <div className="case-question-stack">
            <fieldset className="case-fieldset"><legend>{c.situation.courtOrder} *</legend><div className="case-choices">{choose("courtOrder", "yes")}{choose("courtOrder", "no")}{choose("courtOrder", "unknown")}</div></fieldset>
            <fieldset className="case-fieldset"><legend>{c.situation.removal} *</legend><div className="case-choices">{choose("removal", "yes")}{choose("removal", "no")}{choose("removal", "unknown")}</div></fieldset>
            {form.removal === "yes" && <label className="case-field"><span>{c.situation.removalDate}</span><input type="date" value={form.removalDate} onChange={(event) => set("removalDate", event.target.value)} /></label>}
            <fieldset className="case-fieldset"><legend>{c.situation.lawyer} *</legend><div className="case-choices">{choose("lawyer", "yes")}{choose("lawyer", "no")}</div></fieldset>
          </div>
          {error && <p className="case-error">{error}</p>}<button className="case-primary" onClick={nextSituation}>{getMessages("pl").common.next} <span>→</span></button>
        </div>}

        {step === "risk" && <div className="case-form-screen">
          <button className="navigator-back" onClick={() => setStep("situation")}>← {getMessages("pl").common.back}</button><p className="navigator-eyebrow">02</p><h1>{c.risk.title}</h1><p className="case-lead">{c.risk.lead}</p>
          <div className="case-question-stack">
            <fieldset className="case-fieldset"><legend>{c.risk.health} *</legend><div className="case-choices">{choose("health", "yes")}{choose("health", "no")}</div></fieldset>
            <fieldset className="case-fieldset"><legend>{c.risk.emergency} *</legend><div className="case-choices">{choose("emergency", "yes")}{choose("emergency", "no")}</div></fieldset>
            <fieldset className="case-fieldset"><legend>{c.risk.documents} *</legend><div className="case-choices">{choose("documents", "yes")}{choose("documents", "no")}{choose("documents", "unknown")}</div></fieldset>
            <label className="case-field"><span>{c.risk.note}</span><textarea value={form.note} onChange={(event) => set("note", event.target.value)} placeholder={c.risk.notePlaceholder} /></label>
          </div>
          {error && <p className="case-error">{error}</p>}<button className="case-primary" onClick={nextRisk}>{c.risk.action} <span>→</span></button>
        </div>}

        {step === "result" && <div className="case-review">
          <p className="navigator-eyebrow">{c.result.eyebrow}</p><h1>{c.result.title}</h1><p className="case-lead">{c.result.lead}</p>
          <LegalAssuranceNotice policyId="detention" />
          <div className="deadline-card urgent"><p>{c.result.highestPriority}</p><strong>{highestPriority}</strong>{form.removalDate && <span>{formatMessage(c.result.knownDate, { date: form.removalDate })}</span>}</div>
          <div className="decision-final-grid"><section><h2>{c.result.actNow}</h2><ol>{alerts.map((alert) => <li key={alert}>{alert}</li>)}<li>{c.result.confirmReports}</li></ol></section><section><h2>{c.result.lawyerPack}</h2><ul><li>{c.result.place}: {form.place}</li><li>{c.result.caseNumber}: {form.caseNumber || c.result.missing}</li><li>{c.result.courtOrder}: {courtOrderValue}</li><li>{c.result.removal}: {removalValue}</li><li>{c.result.note}: {form.note || c.result.missing}</li></ul></section></div>
          <div className="decision-sources"><a href={LEGAL_SOURCES.udscRights.url} target="_blank" rel="noreferrer">{c.result.udscSource}</a><a href={LEGAL_SOURCES.ombudsmanDetention.url} target="_blank" rel="noreferrer">{c.result.ombudsmanSource}</a></div>
          <button className="case-primary" onClick={() => window.print()}>{c.result.print}</button>
          <SaveCaseResult moduleType="detention" title={c.result.saveTitle} summary={resultSummary} result={{ answers: form, alerts, highestPriority }} />
          <button className="navigator-back result-back" onClick={() => { setForm(empty); setStep("start"); }}>← {c.result.restart}</button>
        </div>}
      </section>
    </div>

    {step === "result" && <div className="generated-documents"><article className="sending-instruction lawyer-handoff">
      <p className="document-warning">{c.handoff.warning}</p><h2>{c.handoff.title}</h2>
      <div className="handoff-grid">
        <p><strong>{c.handoff.place}:</strong><br />{form.place}</p><p><strong>{c.handoff.caseNumber}:</strong><br />{form.caseNumber || c.result.missing}</p>
        <p><strong>{c.handoff.courtOrder}:</strong><br />{courtOrderValue}</p><p><strong>{c.handoff.removal}:</strong><br />{handoffRemovalValue}{form.removalDate && <><br />{formatMessage(c.handoff.date, { date: form.removalDate })}</>}</p>
        <p><strong>{c.handoff.health}:</strong><br />{form.health === "yes" ? c.handoff.yes : c.handoff.no}</p><p><strong>{c.handoff.emergency}:</strong><br />{form.emergency === "yes" ? c.handoff.emergencyYes : c.handoff.emergencyNone}</p>
      </div>
      <h3>{c.handoff.actions}</h3><ol>{alerts.map((alert) => <li key={alert}>{alert}</li>)}<li>{c.result.confirmReports}</li></ol>
      <h3>{c.handoff.note}</h3><p className="preserve-lines">{form.note || c.handoff.noNote}</p><p className="draft-footer-warning">{c.handoff.warningFooter}</p>
    </article></div>}
  </main>;
}

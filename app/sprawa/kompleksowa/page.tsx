"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";
import {
  formatMessage,
  getLegacyWorkspaceMessages,
  legacyWorkspaceLocale,
} from "../../content";

type Answer = "yes" | "no" | "unknown" | "";
type Step = "start" | "safety" | "procedure" | "support" | "result";

type Form = {
  housing: Answer;
  food: Answer;
  emergency: Answer;
  detention: Answer;
  removal: Answer;
  stage: string;
  officialLetter: Answer;
  deadline: Answer;
  documentState: string;
  work: string;
  payments: string;
  address: Answer;
  note: string;
};

const emptyForm: Form = {
  housing: "",
  food: "",
  emergency: "",
  detention: "",
  removal: "",
  stage: "",
  officialLetter: "",
  deadline: "",
  documentState: "",
  work: "",
  payments: "",
  address: "",
  note: "",
};

const messages = getLegacyWorkspaceMessages();
const c = messages.complex;
const common = messages.common;

function answerLabel(value: Answer) {
  if (value === "yes") return common.yes;
  if (value === "no") return common.no;
  return common.unknown;
}

export default function ComplexCasePage() {
  const searchParams = useSearchParams();
  const linkedCaseId = searchParams.get("caseId");
  const [step, setStep] = useState<Step>("start");
  const [form, setForm] = useState<Form>(emptyForm);
  const [error, setError] = useState("");

  const set = <Key extends keyof Form>(key: Key, value: Form[Key]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError("");
  };

  const choose = (key: keyof Form, value: string, label: string) => (
    <button
      type="button"
      className={form[key] === value ? "selected" : ""}
      onClick={() => set(key, value)}
    >
      <span>{label}</span>
      <span aria-hidden="true">{form[key] === value ? "✓" : "→"}</span>
    </button>
  );

  const answerChoices = (key: keyof Form) => (
    <div className="case-choices">
      {choose(key, "yes", common.yes)}
      {choose(key, "no", common.no)}
      {choose(key, "unknown", common.unknown)}
    </div>
  );

  const plan = useMemo(() => {
    const today: string[] = [];
    const next48: string[] = [];
    const later: string[] = [c.documentsLater, c.trustedContactLater];

    if (form.emergency === "yes") today.push(c.emergencyAction);
    if (form.housing === "no") today.push(c.housingAction);
    if (form.food === "no") today.push(c.foodAction);
    if (form.removal === "yes") today.push(c.removalAction);
    if (form.detention === "yes") today.push(c.detentionAction);
    if (form.deadline === "yes") today.push(c.deadlineAction);
    if (form.stage === "refusal") today.push(c.refusalAction);

    if (form.officialLetter !== "no") next48.push(c.letterAction);
    if (form.payments === "stopped" || form.payments === "never") next48.push(c.paymentAction);
    if (["lost", "expiring", "none", "unknown"].includes(form.documentState)) {
      next48.push(c.documentAction);
    }
    if (form.address !== "yes") next48.push(c.addressAction);
    if (["lost", "searching"].includes(form.work)) next48.push(c.workAction);
    if (form.officialLetter === "no" && form.deadline !== "yes") next48.push(c.genericLetterAction);

    if (!today.length) today.push(c.noImmediateAction);
    if (!next48.length) next48.push(c.documentsLater);

    return { today: [...new Set(today)], next48: [...new Set(next48)], later: [...new Set(later)] };
  }, [form]);

  function validateAndGo(keys: (keyof Form)[], next: Step) {
    if (keys.some((key) => !form[key])) {
      setError(c.validation);
      return;
    }
    setError("");
    setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function restart() {
    setForm(emptyForm);
    setError("");
    setStep("start");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const summaryRows = [
    [c.summaryLabels.housing, answerLabel(form.housing)],
    [c.summaryLabels.food, answerLabel(form.food)],
    [c.summaryLabels.emergency, answerLabel(form.emergency)],
    [c.summaryLabels.detention, answerLabel(form.detention)],
    [c.summaryLabels.removal, answerLabel(form.removal)],
    [c.summaryLabels.procedure, c.stages[form.stage as keyof typeof c.stages] || common.unknown],
    [c.summaryLabels.letter, answerLabel(form.officialLetter)],
    [c.summaryLabels.deadline, answerLabel(form.deadline)],
    [c.summaryLabels.documents, c.documents[form.documentState as keyof typeof c.documents] || common.unknown],
    [c.summaryLabels.work, c.workOptions[form.work as keyof typeof c.workOptions] || common.unknown],
    [c.summaryLabels.payments, c.paymentOptions[form.payments as keyof typeof c.paymentOptions] || common.unknown],
    [c.summaryLabels.address, answerLabel(form.address)],
  ];
  const moduleHref = (path: string) => linkedCaseId ? `${path}?caseId=${encodeURIComponent(linkedCaseId)}` : path;
  const resultSummary = formatMessage(c.resultSummary, { today: c.today, todayItems: plan.today.join(" · "), next: c.next48, nextItems: plan.next48.join(" · "), note: form.note ? formatMessage(c.resultNote, { note: form.note }) : "" });

  return (
    <main className="case-page complex-case-page" lang={legacyWorkspaceLocale}>
      <header className="navigator-header case-header no-print">
        <Link href="/" className="navigator-brand" aria-label="AzylGo">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </Link>
        <div className="navigator-header-meta">
          <span>{common.version}</span>
          <span className="language-static">{common.languageShort}</span>
        </div>
      </header>

      <div className="case-layout no-print">
        <aside className="case-side">
          <Link href="/navigator?issue=complex" className="navigator-home-link">
            <span aria-hidden="true">←</span> {common.navigator}
          </Link>
          <div className="navigator-privacy case-privacy">
            <span aria-hidden="true">✓</span>
            <div>
              <strong>{common.privacyTitle}</strong>
              <p>{common.privacyText}</p>
            </div>
          </div>
          <Link className="case-source" href="/pomoc">{common.practicalHelp} →</Link>
        </aside>

        <section className="case-card">
          {step === "start" && (
            <div className="case-start">
              <p className="navigator-eyebrow">{c.eyebrow}</p>
              <h1>{c.title}</h1>
              <p className="case-lead">{c.lead}</p>
              <div className="case-audience-note">
                <span aria-hidden="true">i</span>
                <p>{c.audience}</p>
              </div>
              <div className="case-output-list">
                <h2>{c.creates}</h2>
                {c.outputs.map((output, index) => (
                  <div key={output}><span>0{index + 1}</span><p>{output}</p></div>
                ))}
              </div>
              <button type="button" className="case-primary" onClick={() => setStep("safety")}>{c.start}<span>→</span></button>
            </div>
          )}

          {step === "safety" && (
            <div className="case-form-screen">
              <button type="button" className="navigator-back" onClick={() => setStep("start")}>← {common.back}</button>
              <p className="navigator-eyebrow">{c.stepLabels.safety}</p>
              <h1>{c.safetyTitle}</h1>
              <p className="case-lead">{c.safetyLead}</p>
              <div className="case-question-stack">
                <fieldset className="case-fieldset"><legend>{c.housing} *</legend>{answerChoices("housing")}</fieldset>
                <fieldset className="case-fieldset"><legend>{c.food} *</legend>{answerChoices("food")}</fieldset>
                <fieldset className="case-fieldset"><legend>{c.emergency} *</legend>{answerChoices("emergency")}</fieldset>
                <fieldset className="case-fieldset"><legend>{c.detention} *</legend>{answerChoices("detention")}</fieldset>
                <fieldset className="case-fieldset"><legend>{c.removal} *</legend>{answerChoices("removal")}</fieldset>
              </div>
              {error && <p className="case-error">{error}</p>}
              <button type="button" className="case-primary" onClick={() => validateAndGo(["housing", "food", "emergency", "detention", "removal"], "procedure")}>{common.next}<span>→</span></button>
            </div>
          )}

          {step === "procedure" && (
            <div className="case-form-screen">
              <button type="button" className="navigator-back" onClick={() => setStep("safety")}>← {common.back}</button>
              <p className="navigator-eyebrow">{c.stepLabels.procedure}</p>
              <h1>{c.procedureTitle}</h1>
              <p className="case-lead">{c.procedureLead}</p>
              <div className="case-question-stack">
                <fieldset className="case-fieldset"><legend>{c.stage} *</legend><div className="case-choices">{Object.entries(c.stages).map(([value, label]) => choose("stage", value, label))}</div></fieldset>
                <fieldset className="case-fieldset"><legend>{c.officialLetter} *</legend>{answerChoices("officialLetter")}</fieldset>
                <fieldset className="case-fieldset"><legend>{c.deadline} *</legend>{answerChoices("deadline")}</fieldset>
                <fieldset className="case-fieldset"><legend>{c.documentState} *</legend><div className="case-choices">{Object.entries(c.documents).map(([value, label]) => choose("documentState", value, label))}</div></fieldset>
              </div>
              {error && <p className="case-error">{error}</p>}
              <button type="button" className="case-primary" onClick={() => validateAndGo(["stage", "officialLetter", "deadline", "documentState"], "support")}>{common.next}<span>→</span></button>
            </div>
          )}

          {step === "support" && (
            <div className="case-form-screen">
              <button type="button" className="navigator-back" onClick={() => setStep("procedure")}>← {common.back}</button>
              <p className="navigator-eyebrow">{c.stepLabels.support}</p>
              <h1>{c.supportTitle}</h1>
              <p className="case-lead">{c.supportLead}</p>
              <div className="case-question-stack">
                <fieldset className="case-fieldset"><legend>{c.work} *</legend><div className="case-choices">{Object.entries(c.workOptions).map(([value, label]) => choose("work", value, label))}</div></fieldset>
                <fieldset className="case-fieldset"><legend>{c.payments} *</legend><div className="case-choices">{Object.entries(c.paymentOptions).map(([value, label]) => choose("payments", value, label))}</div></fieldset>
                <fieldset className="case-fieldset"><legend>{c.address} *</legend>{answerChoices("address")}</fieldset>
                <label className="case-field"><span>{c.note}</span><textarea value={form.note} onChange={(event) => set("note", event.target.value)} placeholder={c.notePlaceholder} /></label>
              </div>
              {error && <p className="case-error">{error}</p>}
              <button type="button" className="case-primary" onClick={() => validateAndGo(["work", "payments", "address"], "result")}>{c.build}<span>→</span></button>
            </div>
          )}

          {step === "result" && (
            <div className="case-review">
              <p className="navigator-eyebrow">{c.resultEyebrow}</p>
              <h1>{c.resultTitle}</h1>
              <p className="case-lead">{c.resultLead}</p>
              <div className="priority-plan">
                <section className="priority-card priority-today"><p>{c.today}</p><ol>{plan.today.map((item) => <li key={item}>{item}</li>)}</ol></section>
                <section className="priority-card priority-next"><p>{c.next48}</p><ol>{plan.next48.map((item) => <li key={item}>{item}</li>)}</ol></section>
                <section className="priority-card priority-later"><p>{c.later}</p><ol>{plan.later.map((item) => <li key={item}>{item}</li>)}</ol></section>
              </div>
              <div className="module-links">
                {(form.detention === "yes" || form.removal === "yes") && <Link href={moduleHref("/sprawa/detencja")} className="result-prepare result-prepare-urgent">{c.moduleLinks.detention} →</Link>}
                {form.stage === "refusal" && <Link href={moduleHref("/sprawa/negatywna-decyzja")} className="result-prepare result-prepare-urgent">{c.moduleLinks.decision} →</Link>}
                {["stopped", "never"].includes(form.payments) && <Link href={moduleHref("/sprawa/pieniadze")} className="result-prepare">{c.moduleLinks.payments} →</Link>}
                <Link href={moduleHref("/sprawa/pismo-ogolne")} className="result-prepare">{c.moduleLinks.letter} →</Link>
                <Link href="/pomoc" className="result-prepare result-help">{c.moduleLinks.help} →</Link>
              </div>
              <div className="case-complete-actions"><button type="button" className="case-primary" onClick={() => window.print()}>{common.print}</button></div>
              <SaveCaseResult moduleType="complex" title={c.saveTitle} summary={resultSummary} result={{ answers: form, plan }} />
              <button type="button" className="case-reset" onClick={restart}>{common.restart}</button>
            </div>
          )}
        </section>
      </div>

      {step === "result" && (
        <div className="generated-documents">
          <article className="sending-instruction lawyer-handoff">
            <p className="document-warning">{c.handoff.toUpperCase()}</p>
            <h2>{c.documentTitle}</h2>
            <h3>{c.today}</h3><ol>{plan.today.map((item) => <li key={item}>{item}</li>)}</ol>
            <h3>{c.next48}</h3><ol>{plan.next48.map((item) => <li key={item}>{item}</li>)}</ol>
            <h3>{c.answersTitle}</h3><div className="handoff-grid">{summaryRows.map(([label, value]) => <p key={label}><strong>{label}:</strong><br />{value}</p>)}</div>
            <h3>{c.additionalTitle}</h3><p className="preserve-lines">{form.note || c.noNote}</p>
            <p className="draft-footer-warning">{c.footerWarning}</p>
          </article>
        </div>
      )}
    </main>
  );
}


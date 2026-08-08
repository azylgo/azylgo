"use client";

import { useMemo, useRef, useState } from "react";
import { v122LegalCorePl } from "../content/v122-legal-core-pl";
import {
  normalizeV122LegalCoreAnswers,
  type V122Finality,
  type V122LegalCoreAnswers,
  type V122LegalCoreState,
  type V122ReturnDecisionStatus,
} from "../../lib/v122-legal-core";
import type { V118Location } from "../../lib/v118-case-reconstruction";
import styles from "./V122LegalCore.module.css";

const c = v122LegalCorePl.form;

type StepKey = "return_status" | "return_finality" | "detention_date" | "detention_finality" | "summary";
type Choice = { value: string; title: string; text: string };

type ApiResponse = V122LegalCoreState & { error?: string };

function RadioChoices({
  name,
  value,
  choices,
  onChange,
}: {
  name: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <div className={styles.choiceGrid}>
      {choices.map((choice) => (
        <label className={styles.choice} key={choice.value}>
          <input
            type="radio"
            name={name}
            value={choice.value}
            checked={value === choice.value}
            onChange={() => onChange(choice.value)}
          />
          <span><strong>{choice.title}</strong><small>{choice.text}</small></span>
        </label>
      ))}
    </div>
  );
}

function choices(record: Readonly<Record<string, { readonly title: string; readonly text: string }>>) {
  return Object.entries(record).map(([value, copy]) => ({ value, ...copy }));
}

function returnStatusLabel(value: V122ReturnDecisionStatus) {
  return c.returnStatus.options[value]?.title ?? value;
}

function finalityLabel(value: V122Finality) {
  return value === "not_applicable" ? "Nie dotyczy" : c.finalityOptions[value]?.title ?? value;
}

export default function V122LegalFactsForm({
  initialState,
  location,
}: {
  initialState: V122LegalCoreState;
  location: V118Location;
}) {
  const [answers, setAnswers] = useState<V122LegalCoreAnswers>(initialState.answers);
  const [step, setStep] = useState<StepKey>("return_status");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const detentionApplies = location === "detained" || location === "recently_released";
  const steps = useMemo<StepKey[]>(() => {
    const result: StepKey[] = ["return_status"];
    if (answers.returnDecisionStatus === "issued") result.push("return_finality");
    if (detentionApplies) result.push("detention_date", "detention_finality");
    result.push("summary");
    return result;
  }, [answers.returnDecisionStatus, detentionApplies]);
  const activeStep = steps.includes(step) ? step : steps[0];
  const index = Math.max(0, steps.indexOf(activeStep));
  const progress = c.progress
    .replace("{current}", String(index + 1))
    .replace("{total}", String(steps.length));

  function update<K extends keyof V122LegalCoreAnswers>(key: K, value: V122LegalCoreAnswers[K]) {
    setAnswers((current) => normalizeV122LegalCoreAnswers({ ...current, [key]: value }, { location }));
    setError("");
    setSaved("");
  }

  async function persist(nextStep: StepKey, complete = false) {
    setBusy(true);
    setError("");
    try {
      const normalized = normalizeV122LegalCoreAnswers(answers, { location });
      const response = await fetch("/api/portal/v122/legal-core", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: complete ? "complete" : "save", answers: normalized }),
      });
      const data = await response.json() as ApiResponse;
      if (!response.ok) throw new Error(data.error || c.saveFailed);
      setAnswers(data.answers);
      setSaved(complete ? "" : c.saved);
      if (complete) window.location.assign("/konto#legal-map");
      else setStep(nextStep);
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return false;
    } finally {
      setBusy(false);
    }
  }

  function goBack() {
    if (index === 0) {
      window.location.assign("/konto#legal-map");
      return;
    }
    setStep(steps[index - 1]);
    setError("");
  }

  function goNext() {
    const next = steps[index + 1] ?? "summary";
    void persist(next, activeStep === "summary");
  }

  return (
    <section className={styles.formShell} aria-labelledby="legal-form-title">
      <header className={styles.formHeader}>
        <p className={styles.eyebrow}>{c.eyebrow}</p>
        <h1 id="legal-form-title">{c.title}</h1>
        <p>{c.lead}</p>
      </header>
      <div className={styles.progress} aria-label={progress}>
        <span>{progress}</span>
        <div><i style={{ inlineSize: `${((index + 1) / steps.length) * 100}%` }} /></div>
      </div>
      <div className={styles.questionCard}>
        {activeStep === "return_status" && (
          <>
            <h2>{c.returnStatus.title}</h2><p>{c.returnStatus.lead}</p>
            <RadioChoices
              name="return-status"
              value={answers.returnDecisionStatus}
              choices={choices(c.returnStatus.options)}
              onChange={(value) => update("returnDecisionStatus", value as V122ReturnDecisionStatus)}
            />
          </>
        )}
        {activeStep === "return_finality" && (
          <>
            <h2>{c.returnFinality.title}</h2><p>{c.returnFinality.lead}</p>
            <RadioChoices
              name="return-finality"
              value={answers.returnDecisionFinality}
              choices={choices(c.finalityOptions)}
              onChange={(value) => update("returnDecisionFinality", value as V122Finality)}
            />
          </>
        )}
        {activeStep === "detention_date" && (
          <>
            <h2>{c.detentionDate.title}</h2><p>{c.detentionDate.lead}</p>
            <label className={styles.field}>
              <span>{c.detentionDate.label}</span>
              <input
                type="date"
                min="1900-01-01"
                max={new Date().toISOString().slice(0, 10)}
                value={answers.detentionLastOrderDate}
                onChange={(event) => update("detentionLastOrderDate", event.target.value)}
              />
            </label>
            <button className={styles.unknownButton} type="button" onClick={() => update("detentionLastOrderDate", "")}>{c.detentionDate.unknown}</button>
          </>
        )}
        {activeStep === "detention_finality" && (
          <>
            <h2>{c.detentionFinality.title}</h2><p>{c.detentionFinality.lead}</p>
            <RadioChoices
              name="detention-finality"
              value={answers.detentionOrderFinality}
              choices={choices(c.finalityOptions)}
              onChange={(value) => update("detentionOrderFinality", value as V122Finality)}
            />
          </>
        )}
        {activeStep === "summary" && (
          <>
            <h2>{c.summary.title}</h2><p>{c.summary.lead}</p>
            <dl className={styles.summary}>
              <div><dt>{c.returnStatus.title}</dt><dd>{returnStatusLabel(answers.returnDecisionStatus)}</dd></div>
              {answers.returnDecisionStatus === "issued" && <div><dt>{c.returnFinality.title}</dt><dd>{finalityLabel(answers.returnDecisionFinality)}</dd></div>}
              {detentionApplies && <div><dt>{c.detentionDate.title}</dt><dd>{answers.detentionLastOrderDate || c.detentionDate.unknown}</dd></div>}
              {detentionApplies && <div><dt>{c.detentionFinality.title}</dt><dd>{finalityLabel(answers.detentionOrderFinality)}</dd></div>}
            </dl>
          </>
        )}
        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : undefined} role="alert">{error}</div>
        <div className={styles.saved} aria-live="polite">{saved}</div>
        <div className={styles.actions}>
          <button className={styles.secondaryButton} type="button" onClick={goBack} disabled={busy}>{c.back}</button>
          <button className={styles.primaryButton} type="button" onClick={goNext} disabled={busy}>
            {busy ? c.saving : activeStep === "summary" ? c.finish : c.next}
          </button>
        </div>
      </div>
    </section>
  );
}

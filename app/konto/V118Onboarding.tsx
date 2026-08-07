"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { v118Pl } from "../content/v118-pl";
import { v118BenefitPl } from "../content/v118-benefit-pl";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import {
  benefitsQuestionApplies,
  lawyerQuestionApplies,
  type V118OnboardingInput,
  type V118UrgentFlag,
} from "../../lib/v118-case-reconstruction";
import type { V118WorkspaceState } from "../../db/v118";
import styles from "./V118.module.css";

const c = v118Pl.onboarding;
const benefit = v118BenefitPl;
const navigation = v118NavigationPl;

type StepKey =
  | "urgent"
  | "birth_date"
  | "nationality"
  | "location"
  | "application"
  | "protection_stage"
  | "accommodation"
  | "benefit"
  | "lawyer"
  | "identity"
  | "summary";

type Choice = { value: string; title: string; text: string };

function defaultInput(state: V118WorkspaceState): V118OnboardingInput {
  if (state.onboarding) {
    const { id: _id, profileId: _profileId, status: _status, completedAt: _completedAt, updatedAt: _updatedAt, ...input } = state.onboarding;
    return input;
  }
  return {
    birthDate: "",
    nationality: "",
    location: "unknown",
    applicationStatus: "unknown",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "unknown",
    currentStep: "urgent",
  };
}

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
        <label className={`${styles.choiceCard} ${value === choice.value ? styles.selected : ""}`} key={choice.value}>
          <input
            type="radio"
            name={name}
            value={choice.value}
            checked={value === choice.value}
            onChange={() => onChange(choice.value)}
          />
          <span className={styles.choiceMark} aria-hidden="true" />
          <span>
            <strong>{choice.title}</strong>
            <small>{choice.text}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

function optionChoices(record: Record<string, { title: string; text: string }>) {
  return Object.entries(record).map(([value, copy]) => ({ value, ...copy }));
}

function optionTitle(record: Record<string, { title: string }>, value: string) {
  return record[value]?.title ?? value;
}

export default function V118Onboarding({ initialState }: { initialState: V118WorkspaceState }) {
  const [input, setInput] = useState<V118OnboardingInput>(() => defaultInput(initialState));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);

  const steps = useMemo<StepKey[]>(() => {
    const result: StepKey[] = ["urgent", "birth_date", "nationality", "location", "application"];
    if (input.applicationStatus === "accepted") result.push("protection_stage");
    if (input.location !== "detained") result.push("accommodation");
    if (benefitsQuestionApplies(input)) result.push("benefit");
    if (lawyerQuestionApplies(input)) result.push("lawyer");
    result.push("identity", "summary");
    return result;
  }, [input]);

  const initialStep = steps.includes(input.currentStep as StepKey) ? input.currentStep as StepKey : steps[0];
  const [step, setStep] = useState<StepKey>(initialStep);
  const stepIndex = Math.max(0, steps.indexOf(step));

  function update<K extends keyof V118OnboardingInput>(key: K, value: V118OnboardingInput[K]) {
    setInput((current) => ({ ...current, [key]: value }));
    setError("");
    setSaved("");
  }

  function validateCurrent() {
    if (step === "birth_date" && !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) return c.required;
    if (step === "nationality" && input.nationality.trim().length < 2) return c.required;
    if (step === "benefit" && input.householdSize !== null && (input.householdSize < 1 || input.householdSize > 20)) return c.required;
    return "";
  }

  async function persist(nextStep: StepKey, complete = false) {
    const validation = validateCurrent();
    if (validation) {
      setError(validation);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return false;
    }
    const nextInput = { ...input, currentStep: nextStep };
    setInput(nextInput);
    if (!nextInput.birthDate || nextInput.nationality.trim().length < 2) return true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/portal/v118", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: complete ? "complete_onboarding" : "save_onboarding",
          input: nextInput,
        }),
      });
      const data = await response.json() as V118WorkspaceState & { error?: string };
      if (!response.ok) throw new Error(data.error || c.saveFailed);
      setSaved(complete ? "" : c.autosave);
      if (complete) window.location.assign("/konto");
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function goNext() {
    const next = steps[stepIndex + 1] ?? "summary";
    if (await persist(next, step === "summary")) setStep(next);
  }

  function goBack() {
    const previous = steps[Math.max(0, stepIndex - 1)];
    setStep(previous);
    setInput((current) => ({ ...current, currentStep: previous }));
    setError("");
  }

  function toggleUrgent(flag: V118UrgentFlag) {
    const current = new Set(input.urgentFlags);
    if (current.has(flag)) current.delete(flag);
    else current.add(flag);
    update("urgentFlags", [...current]);
  }

  const immediate = input.urgentFlags.some((flag) => ["immediate_danger", "urgent_medical", "self_harm_risk", "violence_or_threat"].includes(flag));

  return (
    <section className={styles.onboardingShell} aria-labelledby="v118-onboarding-title">
      <div className={styles.onboardingIntro}>
        <p className={styles.eyebrow}>{c.eyebrow}</p>
        <h1 id="v118-onboarding-title">{c.title}</h1>
        <p>{c.lead}</p>
        <div className={styles.trustBox}>
          <span aria-hidden="true">✓</span>
          <div><strong>{c.privacyTitle}</strong><p>{c.privacyText}</p></div>
        </div>
      </div>

      <div className={styles.progress} aria-label={c.progress.replace("{current}", String(stepIndex + 1)).replace("{total}", String(steps.length))}>
        <span>{c.progress.replace("{current}", String(stepIndex + 1)).replace("{total}", String(steps.length))}</span>
        <div><i style={{ inlineSize: `${((stepIndex + 1) / steps.length) * 100}%` }} /></div>
      </div>

      <div className={styles.questionCard}>
        {step === "urgent" && (
          <>
            <h2>{c.steps.urgent.title}</h2><p>{c.steps.urgent.lead}</p>
            <div className={styles.checkGrid}>
              {Object.entries(c.steps.urgent.options).map(([flag, label]) => (
                <label className={`${styles.checkCard} ${input.urgentFlags.includes(flag as V118UrgentFlag) ? styles.selected : ""}`} key={flag}>
                  <input type="checkbox" checked={input.urgentFlags.includes(flag as V118UrgentFlag)} onChange={() => toggleUrgent(flag as V118UrgentFlag)} />
                  <span aria-hidden="true">✓</span><strong>{label}</strong>
                </label>
              ))}
            </div>
            <button className={styles.textButton} type="button" onClick={() => update("urgentFlags", [])}>{c.steps.urgent.none}</button>
            {immediate && <div className={styles.urgentBox} role="alert"><strong>!</strong><p>{c.steps.urgent.emergency}</p></div>}
          </>
        )}
        {step === "birth_date" && (
          <>
            <h2>{c.steps.birthDate.title}</h2><p>{c.steps.birthDate.lead}</p>
            <label className={styles.field}><span>{c.steps.birthDate.label}</span><input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={input.birthDate} onChange={(event) => update("birthDate", event.target.value)} autoFocus /></label>
          </>
        )}
        {step === "nationality" && (
          <>
            <h2>{c.steps.nationality.title}</h2><p>{c.steps.nationality.lead}</p>
            <label className={styles.field}><span>{c.steps.nationality.label}</span><input type="text" maxLength={80} value={input.nationality} placeholder={c.steps.nationality.placeholder} onChange={(event) => update("nationality", event.target.value)} autoFocus /></label>
          </>
        )}
        {step === "location" && (
          <><h2>{c.steps.location.title}</h2><p>{c.steps.location.lead}</p><RadioChoices name="v118-location" value={input.location} choices={optionChoices(c.steps.location.options)} onChange={(value) => update("location", value as V118OnboardingInput["location"])} /></>
        )}
        {step === "application" && (
          <><h2>{c.steps.application.title}</h2><p>{c.steps.application.lead}</p><RadioChoices name="v118-application" value={input.applicationStatus} choices={optionChoices(c.steps.application.options)} onChange={(value) => update("applicationStatus", value as V118OnboardingInput["applicationStatus"])} /></>
        )}
        {step === "protection_stage" && (
          <><h2>{c.steps.protectionStage.title}</h2><p>{c.steps.protectionStage.lead}</p><RadioChoices name="v118-stage" value={input.protectionStage} choices={optionChoices(c.steps.protectionStage.options)} onChange={(value) => update("protectionStage", value as V118OnboardingInput["protectionStage"])} /></>
        )}
        {step === "accommodation" && (
          <><h2>{c.steps.accommodation.title}</h2><p>{c.steps.accommodation.lead}</p><RadioChoices name="v118-accommodation" value={input.accommodation} choices={optionChoices(c.steps.accommodation.options)} onChange={(value) => update("accommodation", value as V118OnboardingInput["accommodation"])} /></>
        )}
        {step === "benefit" && (
          <>
            <h2>{c.steps.benefit.title}</h2><p>{c.steps.benefit.lead}</p>
            <div className={styles.trustBox}>
              <span aria-hidden="true">i</span>
              <div>
                <strong>{benefit.amountTitle}</strong>
                <p>{benefit.amountText}</p>
                <a href={benefit.sourceHref} target="_blank" rel="noreferrer">{benefit.sourceLabel}</a>
                <small>{benefit.reviewedAt}</small>
                <p>{benefit.limitation}</p>
              </div>
            </div>
            <RadioChoices name="v118-benefit" value={input.benefitStatus} choices={optionChoices(c.steps.benefit.options)} onChange={(value) => update("benefitStatus", value as V118OnboardingInput["benefitStatus"])} />
            <label className={styles.field}><span>{c.steps.benefit.householdLabel}</span><small>{c.steps.benefit.householdHint}</small><input type="number" min={1} max={20} inputMode="numeric" value={input.householdSize ?? ""} onChange={(event) => update("householdSize", event.target.value ? Number(event.target.value) : null)} /></label>
          </>
        )}
        {step === "lawyer" && (
          <>
            <h2>{c.steps.lawyer.title}</h2><p>{c.steps.lawyer.lead}</p>
            <RadioChoices name="v118-lawyer" value={input.lawyerStatus} choices={optionChoices(c.steps.lawyer.options)} onChange={(value) => update("lawyerStatus", value as V118OnboardingInput["lawyerStatus"])} />
            <label className={styles.field}><span>{c.steps.lawyer.detailsLabel}</span><textarea maxLength={1000} rows={5} value={input.lawyerDetails} placeholder={c.steps.lawyer.detailsPlaceholder} onChange={(event) => update("lawyerDetails", event.target.value)} /></label>
          </>
        )}
        {step === "identity" && (
          <><h2>{c.steps.identity.title}</h2><p>{c.steps.identity.lead}</p><RadioChoices name="v118-identity" value={input.idDocumentStatus} choices={optionChoices(c.steps.identity.options)} onChange={(value) => update("idDocumentStatus", value as V118OnboardingInput["idDocumentStatus"])} /></>
        )}
        {step === "summary" && (
          <>
            <h2>{c.steps.summary.title}</h2><p>{c.steps.summary.lead}</p>
            <dl className={styles.summaryList}>
              <div><dt>{c.steps.urgent.title}</dt><dd>{input.urgentFlags.length ? input.urgentFlags.map((flag) => c.steps.urgent.options[flag]).join("; ") : c.steps.urgent.none}</dd></div>
              <div><dt>{c.steps.location.title}</dt><dd>{optionTitle(c.steps.location.options, input.location)}</dd></div>
              <div><dt>{c.steps.application.title}</dt><dd>{optionTitle(c.steps.application.options, input.applicationStatus)}</dd></div>
              {input.applicationStatus === "accepted" && <div><dt>{c.steps.protectionStage.title}</dt><dd>{optionTitle(c.steps.protectionStage.options, input.protectionStage)}</dd></div>}
              {input.location !== "detained" && <div><dt>{c.steps.accommodation.title}</dt><dd>{optionTitle(c.steps.accommodation.options, input.accommodation)}</dd></div>}
              {benefitsQuestionApplies(input) && <div><dt>{c.steps.benefit.title}</dt><dd>{optionTitle(c.steps.benefit.options, input.benefitStatus)}</dd></div>}
              <div><dt>{c.steps.identity.title}</dt><dd>{optionTitle(c.steps.identity.options, input.idDocumentStatus)}</dd></div>
            </dl>
          </>
        )}

        <p className={styles.unknownHint}>{c.unknownHint}</p>
        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
        <div className={styles.savedMessage} aria-live="polite">{saved}</div>
        <div className={styles.actions}>
          {stepIndex > 0 && <button type="button" className={styles.secondaryButton} onClick={goBack} disabled={busy}>{c.back}</button>}
          {step === "urgent" && immediate && (
            <Link className={styles.primaryButton} href="/pomoc">{navigation.urgentAction}<span aria-hidden="true">→</span></Link>
          )}
          <button type="button" className={step === "urgent" && immediate ? styles.secondaryButton : styles.primaryButton} onClick={goNext} disabled={busy}>
            {busy ? c.saving : step === "summary" ? c.steps.summary.confirm : step === "urgent" && immediate ? navigation.continueAfterUrgent : c.next}<span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </section>
  );
}

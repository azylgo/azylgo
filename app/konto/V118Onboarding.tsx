"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { v118Pl } from "../content/v118-pl";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import { v118OnboardingExtensionPl } from "../content/v118-onboarding-extension-pl";
import {
  benefitsQuestionApplies,
  lawyerQuestionApplies,
  type V118OnboardingInput,
  type V118UrgentFlag,
} from "../../lib/v118-case-reconstruction";
import {
  normalizeV118OnboardingDraft,
  onboardingDraftFromBase,
  type V118OnboardingDraftInput,
  type V118TriStateWithNa,
} from "../../lib/v118-onboarding-draft";
import type { V118WorkspaceState } from "../../db/v118";
import styles from "./V118.module.css";

const c = v118Pl.onboarding;
const extension = v118OnboardingExtensionPl;
const navigation = v118NavigationPl;

type StepKey =
  | "urgent"
  | "location"
  | "application"
  | "protection_stage"
  | "accommodation"
  | "benefit_application"
  | "benefit_payment"
  | "benefit_household"
  | "benefit_last_payment"
  | "benefit_address_changed"
  | "benefit_address_notified"
  | "birth_date"
  | "nationality"
  | "lawyer"
  | "identity"
  | "summary";

const STEP_ORDER: StepKey[] = [
  "urgent",
  "location",
  "application",
  "protection_stage",
  "accommodation",
  "benefit_application",
  "benefit_payment",
  "benefit_household",
  "benefit_last_payment",
  "benefit_address_changed",
  "benefit_address_notified",
  "birth_date",
  "nationality",
  "lawyer",
  "identity",
  "summary",
];

type Choice = { value: string; title: string; text: string };

type DraftResponse = {
  input: V118OnboardingDraftInput;
  status: "draft" | "completed";
  updatedAt: string;
};

type SaveResponse = {
  draft?: DraftResponse;
  state?: V118WorkspaceState;
  error?: string;
};

function baseInput(state: V118WorkspaceState): V118OnboardingInput {
  const onboarding = state.onboarding;
  if (onboarding) {
    return {
      birthDate: onboarding.birthDate,
      nationality: onboarding.nationality,
      location: onboarding.location,
      applicationStatus: onboarding.applicationStatus,
      protectionStage: onboarding.protectionStage,
      accommodation: onboarding.accommodation,
      benefitStatus: onboarding.benefitStatus,
      householdSize: onboarding.householdSize,
      lawyerStatus: onboarding.lawyerStatus,
      lawyerDetails: onboarding.lawyerDetails,
      urgentFlags: onboarding.urgentFlags,
      idDocumentStatus: onboarding.idDocumentStatus,
      currentStep: onboarding.currentStep,
    };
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

function defaultInput(state: V118WorkspaceState) {
  return onboardingDraftFromBase(baseInput(state));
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
            {choice.text && <small>{choice.text}</small>}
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

function normalizedStep(value: string): StepKey {
  if (value === "benefit") return "benefit_application";
  if (value === "benefit_stopped") return "benefit_last_payment";
  return STEP_ORDER.includes(value as StepKey) ? value as StepKey : "urgent";
}

function stepsForInput(input: V118OnboardingDraftInput): StepKey[] {
  const result: StepKey[] = ["urgent", "location", "application"];
  if (input.applicationStatus === "accepted") result.push("protection_stage");
  if (input.location !== "detained") result.push("accommodation");
  if (benefitsQuestionApplies(input)) {
    result.push("benefit_application");
    if (input.benefitApplicationStatus === "submitted") {
      result.push("benefit_payment", "benefit_household");
    }
    if (input.benefitPaymentStatus === "stopped") {
      result.push("benefit_last_payment", "benefit_address_changed");
      if (input.benefitAddressChanged === "yes") result.push("benefit_address_notified");
    }
  }
  result.push("birth_date", "nationality");
  if (lawyerQuestionApplies(input)) result.push("lawyer");
  result.push("identity", "summary");
  return result;
}

function availableStep(step: StepKey, steps: StepKey[]) {
  if (steps.includes(step)) return step;
  const requestedIndex = STEP_ORDER.indexOf(step);
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    if (steps.includes(STEP_ORDER[index])) return STEP_ORDER[index];
  }
  return steps[0] ?? "urgent";
}

export default function V118Onboarding({ initialState }: { initialState: V118WorkspaceState }) {
  const [input, setInput] = useState<V118OnboardingDraftInput>(() => defaultInput(initialState));
  const [step, setStep] = useState<StepKey>(() => normalizedStep(defaultInput(initialState).currentStep));
  const [busy, setBusy] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);

  const steps = useMemo(() => stepsForInput(input), [input]);
  const activeStep = availableStep(step, steps);
  const stepIndex = Math.max(0, steps.indexOf(activeStep));

  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const response = await fetch("/api/portal/v118/onboarding", {
          cache: "no-store",
          headers: { accept: "application/json" },
        });
        const data = await response.json() as DraftResponse & { error?: string };
        if (!response.ok) throw new Error(data.error || c.saveFailed);
        if (!active) return;
        const restored = normalizeV118OnboardingDraft(data.input);
        setInput(restored);
        setStep(normalizedStep(restored.currentStep));
        if (data.updatedAt) setSaved(extension.draftRestored);
      } catch (requestError) {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : c.saveFailed);
          window.requestAnimationFrame(() => errorRef.current?.focus());
        }
      } finally {
        if (active) setDraftLoaded(true);
      }
    }
    void restore();
    return () => { active = false; };
  }, []);

  function update<K extends keyof V118OnboardingDraftInput>(key: K, value: V118OnboardingDraftInput[K]) {
    setInput((current) => normalizeV118OnboardingDraft({ ...current, [key]: value }));
    setError("");
    setSaved("");
  }

  function validateCurrent() {
    if (activeStep === "birth_date" && !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) return c.required;
    if (activeStep === "nationality" && input.nationality.trim().length < 2) return c.required;
    if (activeStep === "benefit_application" && input.benefitApplicationStatus === "not_applicable") return c.required;
    if (activeStep === "benefit_payment" && input.benefitPaymentStatus === "not_applicable") return c.required;
    if (activeStep === "benefit_household"
      && input.householdSize !== null
      && (input.householdSize < 1 || input.householdSize > 20)) return c.required;
    if (activeStep === "benefit_address_changed" && input.benefitAddressChanged === "not_applicable") return c.required;
    if (activeStep === "benefit_address_notified" && input.benefitAuthorityNotified === "not_applicable") return c.required;
    return "";
  }

  async function persist(nextStep: StepKey, complete = false, validate = true) {
    const validation = validate ? validateCurrent() : "";
    if (validation) {
      setError(validation);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return false;
    }
    const nextInput = normalizeV118OnboardingDraft({ ...input, currentStep: nextStep });
    setInput(nextInput);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/portal/v118/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: complete ? "complete" : "save", input: nextInput }),
      });
      const data = await response.json() as SaveResponse;
      if (!response.ok) throw new Error(data.error || c.saveFailed);
      if (data.draft?.input) setInput(normalizeV118OnboardingDraft(data.draft.input));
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
    if (await persist(next, activeStep === "summary")) setStep(next);
  }

  async function goBack() {
    const previous = steps[Math.max(0, stepIndex - 1)];
    if (previous === activeStep) return;
    if (await persist(previous, false, false)) setStep(previous);
  }

  function toggleUrgent(flag: V118UrgentFlag) {
    const current = new Set(input.urgentFlags);
    if (current.has(flag)) current.delete(flag);
    else current.add(flag);
    update("urgentFlags", [...current]);
  }

  const immediate = input.urgentFlags.some((flag) =>
    ["immediate_danger", "urgent_medical", "self_harm_risk", "violence_or_threat"].includes(flag));

  if (!draftLoaded) {
    return (
      <section className={styles.onboardingShell} aria-busy="true" aria-live="polite">
        <div className={styles.questionCard}><p>{extension.loadingDraft}</p></div>
      </section>
    );
  }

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
        {activeStep === "urgent" && (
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

        {activeStep === "location" && (
          <><h2>{c.steps.location.title}</h2><p>{c.steps.location.lead}</p><RadioChoices name="v118-location" value={input.location} choices={optionChoices(c.steps.location.options)} onChange={(value) => update("location", value as V118OnboardingInput["location"])} /></>
        )}

        {activeStep === "application" && (
          <><h2>{c.steps.application.title}</h2><p>{c.steps.application.lead}</p><RadioChoices name="v118-application" value={input.applicationStatus} choices={optionChoices(c.steps.application.options)} onChange={(value) => update("applicationStatus", value as V118OnboardingInput["applicationStatus"])} /></>
        )}

        {activeStep === "protection_stage" && (
          <><h2>{c.steps.protectionStage.title}</h2><p>{c.steps.protectionStage.lead}</p><RadioChoices name="v118-stage" value={input.protectionStage} choices={optionChoices(c.steps.protectionStage.options)} onChange={(value) => update("protectionStage", value as V118OnboardingInput["protectionStage"])} /></>
        )}

        {activeStep === "accommodation" && (
          <><h2>{c.steps.accommodation.title}</h2><p>{c.steps.accommodation.lead}</p><RadioChoices name="v118-accommodation" value={input.accommodation} choices={optionChoices(c.steps.accommodation.options)} onChange={(value) => update("accommodation", value as V118OnboardingInput["accommodation"])} /></>
        )}

        {activeStep === "benefit_application" && (
          <>
            <h2>{extension.benefitApplication.title}</h2><p>{extension.benefitApplication.lead}</p>
            <RadioChoices
              name="v118-benefit-application"
              value={input.benefitApplicationStatus}
              choices={optionChoices(extension.benefitApplication.options)}
              onChange={(value) => update("benefitApplicationStatus", value as V118OnboardingDraftInput["benefitApplicationStatus"])}
            />
          </>
        )}

        {activeStep === "benefit_payment" && (
          <>
            <h2>{extension.benefitPayment.title}</h2><p>{extension.benefitPayment.lead}</p>
            <RadioChoices
              name="v118-benefit-payment"
              value={input.benefitPaymentStatus}
              choices={optionChoices(extension.benefitPayment.options)}
              onChange={(value) => update("benefitPaymentStatus", value as V118OnboardingDraftInput["benefitPaymentStatus"])}
            />
          </>
        )}

        {activeStep === "benefit_household" && (
          <>
            <h2>{extension.benefitApplication.householdLabel}</h2>
            <p>{extension.benefitApplication.householdHint}</p>
            <label className={styles.field}>
              <span>{extension.benefitApplication.householdLabel}</span>
              <input type="number" min={1} max={20} inputMode="numeric" value={input.householdSize ?? ""} onChange={(event) => update("householdSize", event.target.value ? Number(event.target.value) : null)} />
            </label>
          </>
        )}

        {activeStep === "benefit_last_payment" && (
          <>
            <h2>{extension.benefitStopped.title}</h2><p>{extension.benefitStopped.lead}</p>
            <label className={styles.field}>
              <span>{extension.benefitStopped.lastPaymentLabel}</span>
              <small>{extension.benefitStopped.lastPaymentHint}</small>
              <input type="date" max={new Date().toISOString().slice(0, 10)} value={input.benefitLastPaymentDate} onChange={(event) => update("benefitLastPaymentDate", event.target.value)} />
            </label>
          </>
        )}

        {activeStep === "benefit_address_changed" && (
          <>
            <h2>{extension.benefitStopped.addressChangedTitle}</h2>
            <RadioChoices
              name="v118-benefit-address"
              value={input.benefitAddressChanged}
              choices={optionChoices({
                yes: extension.benefitStopped.yes,
                no: extension.benefitStopped.no,
                unknown: extension.benefitStopped.unknown,
              })}
              onChange={(value) => update("benefitAddressChanged", value as V118TriStateWithNa)}
            />
          </>
        )}

        {activeStep === "benefit_address_notified" && (
          <>
            <h2>{extension.benefitStopped.notifiedTitle}</h2>
            <RadioChoices
              name="v118-benefit-notified"
              value={input.benefitAuthorityNotified}
              choices={optionChoices({
                yes: extension.benefitStopped.yes,
                no: extension.benefitStopped.no,
                unknown: extension.benefitStopped.unknown,
              })}
              onChange={(value) => update("benefitAuthorityNotified", value as V118TriStateWithNa)}
            />
          </>
        )}

        {activeStep === "birth_date" && (
          <>
            <h2>{c.steps.birthDate.title}</h2><p>{c.steps.birthDate.lead}</p>
            <label className={styles.field}><span>{c.steps.birthDate.label}</span><input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={input.birthDate} onChange={(event) => update("birthDate", event.target.value)} autoFocus /></label>
          </>
        )}

        {activeStep === "nationality" && (
          <>
            <h2>{c.steps.nationality.title}</h2><p>{c.steps.nationality.lead}</p>
            <label className={styles.field}><span>{c.steps.nationality.label}</span><input type="text" maxLength={80} value={input.nationality} placeholder={c.steps.nationality.placeholder} onChange={(event) => update("nationality", event.target.value)} autoFocus /></label>
          </>
        )}

        {activeStep === "lawyer" && (
          <>
            <h2>{c.steps.lawyer.title}</h2><p>{c.steps.lawyer.lead}</p>
            <RadioChoices name="v118-lawyer" value={input.lawyerStatus} choices={optionChoices(c.steps.lawyer.options)} onChange={(value) => update("lawyerStatus", value as V118OnboardingInput["lawyerStatus"])} />
            <label className={styles.field}><span>{c.steps.lawyer.detailsLabel}</span><textarea maxLength={1000} rows={5} value={input.lawyerDetails} placeholder={c.steps.lawyer.detailsPlaceholder} onChange={(event) => update("lawyerDetails", event.target.value)} /></label>
          </>
        )}

        {activeStep === "identity" && (
          <><h2>{c.steps.identity.title}</h2><p>{c.steps.identity.lead}</p><RadioChoices name="v118-identity" value={input.idDocumentStatus} choices={optionChoices(c.steps.identity.options)} onChange={(value) => update("idDocumentStatus", value as V118OnboardingInput["idDocumentStatus"])} /></>
        )}

        {activeStep === "summary" && (
          <>
            <h2>{c.steps.summary.title}</h2><p>{c.steps.summary.lead}</p>
            <dl className={styles.summaryList}>
              <div><dt>{c.steps.urgent.title}</dt><dd>{input.urgentFlags.length ? input.urgentFlags.map((flag) => c.steps.urgent.options[flag]).join("; ") : c.steps.urgent.none}</dd></div>
              <div><dt>{c.steps.location.title}</dt><dd>{optionTitle(c.steps.location.options, input.location)}</dd></div>
              <div><dt>{c.steps.application.title}</dt><dd>{optionTitle(c.steps.application.options, input.applicationStatus)}</dd></div>
              {input.applicationStatus === "accepted" && <div><dt>{c.steps.protectionStage.title}</dt><dd>{optionTitle(c.steps.protectionStage.options, input.protectionStage)}</dd></div>}
              {input.location !== "detained" && <div><dt>{c.steps.accommodation.title}</dt><dd>{optionTitle(c.steps.accommodation.options, input.accommodation)}</dd></div>}
              {benefitsQuestionApplies(input) && (
                <>
                  <div><dt>{extension.benefitApplication.title}</dt><dd>{optionTitle(extension.benefitApplication.options, input.benefitApplicationStatus)}</dd></div>
                  {input.benefitApplicationStatus === "submitted" && <div><dt>{extension.benefitPayment.title}</dt><dd>{optionTitle(extension.benefitPayment.options, input.benefitPaymentStatus)}</dd></div>}
                  {input.benefitApplicationStatus === "submitted" && <div><dt>{extension.benefitApplication.householdLabel}</dt><dd>{input.householdSize ?? c.unknownHint}</dd></div>}
                  {input.benefitPaymentStatus === "stopped" && <div><dt>{extension.benefitStopped.lastPaymentLabel}</dt><dd>{input.benefitLastPaymentDate || c.unknownHint}</dd></div>}
                  {input.benefitPaymentStatus === "stopped" && <div><dt>{extension.benefitStopped.addressChangedTitle}</dt><dd>{optionTitle({ yes: extension.benefitStopped.yes, no: extension.benefitStopped.no, unknown: extension.benefitStopped.unknown }, input.benefitAddressChanged)}</dd></div>}
                  {input.benefitAddressChanged === "yes" && <div><dt>{extension.benefitStopped.notifiedTitle}</dt><dd>{optionTitle({ yes: extension.benefitStopped.yes, no: extension.benefitStopped.no, unknown: extension.benefitStopped.unknown }, input.benefitAuthorityNotified)}</dd></div>}
                </>
              )}
              <div><dt>{c.steps.identity.title}</dt><dd>{optionTitle(c.steps.identity.options, input.idDocumentStatus)}</dd></div>
            </dl>
          </>
        )}

        <p className={styles.unknownHint}>{c.unknownHint}</p>
        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
        <div className={styles.savedMessage} aria-live="polite">{saved}</div>
        <div className={styles.actions}>
          {stepIndex > 0 && <button type="button" className={styles.secondaryButton} onClick={goBack} disabled={busy}>{c.back}</button>}
          {activeStep === "urgent" && immediate && (
            <Link className={styles.primaryButton} href="/pomoc">{navigation.urgentAction}<span aria-hidden="true">→</span></Link>
          )}
          <button type="button" className={activeStep === "urgent" && immediate ? styles.secondaryButton : styles.primaryButton} onClick={goNext} disabled={busy}>
            {busy ? c.saving : activeStep === "summary" ? c.steps.summary.confirm : activeStep === "urgent" && immediate ? navigation.continueAfterUrgent : c.next}<span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </section>
  );
}

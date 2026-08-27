"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { v118OnboardingRuntimeMessages } from "../content/v118-onboarding-runtime-locales";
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
import {
  V118_LOCALE_META,
  V118_LOCALE_VALUES,
  type V118Locale,
} from "../../lib/v118-locale";
import type { V118WorkspaceState } from "../../db/v118";
import styles from "./V118.module.css";
import localStyles from "./V118Onboarding.module.css";

const defaultMessages = v118OnboardingRuntimeMessages("pl");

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

function optionChoices(record: Readonly<Record<string, { readonly title: string; readonly text: string }>>) {
  return Object.entries(record).map(([value, copy]) => ({ value, ...copy }));
}

function optionTitle(record: Readonly<Record<string, { readonly title: string }>>, value: string) {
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

  const messages = v118OnboardingRuntimeMessages(input.locale);
  const localeMeta = V118_LOCALE_META[input.locale];
  const steps = useMemo(() => stepsForInput(input), [input]);
  const activeStep = availableStep(step, steps);
  const stepIndex = Math.max(0, steps.indexOf(activeStep));
  const progressText = messages.progress
    .replace("{current}", String(stepIndex + 1))
    .replace("{total}", String(steps.length));

  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const response = await fetch("/api/portal/v118/onboarding", {
          cache: "no-store",
          headers: { accept: "application/json" },
        });
        const data = await response.json() as DraftResponse & { error?: string };
        if (!response.ok) throw new Error(data.error || defaultMessages.saveFailed);
        if (!active) return;
        const restored = normalizeV118OnboardingDraft(data.input);
        const restoredMessages = v118OnboardingRuntimeMessages(restored.locale);
        setInput(restored);
        setStep(normalizedStep(restored.currentStep));
        if (data.updatedAt) setSaved(restoredMessages.draftRestored);
      } catch (requestError) {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : defaultMessages.saveFailed);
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
    if (activeStep === "birth_date" && !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) return messages.required;
    if (activeStep === "nationality" && input.nationality.trim().length < 2) return messages.required;
    if (activeStep === "benefit_application" && input.benefitApplicationStatus === "not_applicable") return messages.required;
    if (activeStep === "benefit_payment" && input.benefitPaymentStatus === "not_applicable") return messages.required;
    if (activeStep === "benefit_household"
      && input.householdSize !== null
      && (input.householdSize < 1 || input.householdSize > 20)) return messages.required;
    if (activeStep === "benefit_address_changed" && input.benefitAddressChanged === "not_applicable") return messages.required;
    if (activeStep === "benefit_address_notified" && input.benefitAuthorityNotified === "not_applicable") return messages.required;
    return "";
  }

  async function persist(
    nextStep: StepKey,
    complete = false,
    validate = true,
    sourceInput: V118OnboardingDraftInput = input,
  ) {
    const validation = validate ? validateCurrent() : "";
    if (validation) {
      setError(validation);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return false;
    }
    const nextInput = normalizeV118OnboardingDraft({ ...sourceInput, currentStep: nextStep });
    const nextMessages = v118OnboardingRuntimeMessages(nextInput.locale);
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
      if (!response.ok) throw new Error(data.error || nextMessages.saveFailed);
      if (data.draft?.input) setInput(normalizeV118OnboardingDraft(data.draft.input));
      setSaved(complete ? "" : nextMessages.autosave);
      if (complete) window.location.assign("/konto");
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : nextMessages.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function changeLocale(locale: V118Locale) {
    if (locale === input.locale || busy) return;
    const previous = input;
    const nextInput = normalizeV118OnboardingDraft({ ...input, locale, currentStep: activeStep });
    setInput(nextInput);
    setSaved("");
    if (!(await persist(activeStep, false, false, nextInput))) setInput(previous);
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
  const visibleUrgentLabels = input.urgentFlags.flatMap((flag) => {
    const label = (messages.steps.urgent.options as Partial<Record<V118UrgentFlag, string>>)[flag];
    return label ? [label] : [];
  });

  if (!draftLoaded) {
    return (
      <section className={styles.onboardingShell} aria-busy="true" aria-live="polite">
        <div className={styles.questionCard}><p>{messages.loadingDraft}</p></div>
      </section>
    );
  }

  return (
    <section
      className={styles.onboardingShell}
      aria-labelledby="v118-onboarding-title"
      dir={localeMeta.direction}
      lang={localeMeta.htmlLang}
    >
      <div className={styles.onboardingIntro}>
        <label className={localStyles.localeBar}>
          <span>{messages.languageLabel}</span>
          <select
            value={input.locale}
            onChange={(event) => void changeLocale(event.target.value as V118Locale)}
            disabled={busy}
          >
            {V118_LOCALE_VALUES.map((locale) => (
              <option key={locale} value={locale}>{V118_LOCALE_META[locale].label}</option>
            ))}
          </select>
        </label>
        <p className={styles.eyebrow}>{messages.eyebrow}</p>
        <h1 id="v118-onboarding-title">{messages.title}</h1>
        <p>{messages.lead}</p>
        <div className={styles.trustBox}>
          <span aria-hidden="true">✓</span>
          <div><strong>{messages.privacyTitle}</strong><p>{messages.privacyText}</p></div>
        </div>
      </div>

      <div className={styles.progress} aria-label={progressText}>
        <span>{progressText}</span>
        <div><i style={{ inlineSize: `${((stepIndex + 1) / steps.length) * 100}%` }} /></div>
      </div>

      <div className={styles.questionCard}>
        {activeStep === "urgent" && (
          <>
            <h2>{messages.steps.urgent.title}</h2><p>{messages.steps.urgent.lead}</p>
            <div className={styles.checkGrid}>
              {Object.entries(messages.steps.urgent.options).map(([flag, label]) => (
                <label className={`${styles.checkCard} ${input.urgentFlags.includes(flag as V118UrgentFlag) ? styles.selected : ""}`} key={flag}>
                  <input type="checkbox" checked={input.urgentFlags.includes(flag as V118UrgentFlag)} onChange={() => toggleUrgent(flag as V118UrgentFlag)} />
                  <span aria-hidden="true">✓</span><strong>{label}</strong>
                </label>
              ))}
            </div>
            <button className={styles.textButton} type="button" onClick={() => update("urgentFlags", [])}>{messages.steps.urgent.none}</button>
            {immediate && <div className={styles.urgentBox} role="alert"><strong>!</strong><p>{messages.steps.urgent.emergency}</p></div>}
          </>
        )}

        {activeStep === "location" && (
          <><h2>{messages.steps.location.title}</h2><p>{messages.steps.location.lead}</p><RadioChoices name="v118-location" value={input.location} choices={optionChoices(messages.steps.location.options)} onChange={(value) => update("location", value as V118OnboardingInput["location"])} /></>
        )}

        {activeStep === "application" && (
          <><h2>{messages.steps.application.title}</h2><p>{messages.steps.application.lead}</p><RadioChoices name="v118-application" value={input.applicationStatus} choices={optionChoices(messages.steps.application.options)} onChange={(value) => update("applicationStatus", value as V118OnboardingInput["applicationStatus"])} /></>
        )}

        {activeStep === "protection_stage" && (
          <><h2>{messages.steps.protectionStage.title}</h2><p>{messages.steps.protectionStage.lead}</p><RadioChoices name="v118-stage" value={input.protectionStage} choices={optionChoices(messages.steps.protectionStage.options)} onChange={(value) => update("protectionStage", value as V118OnboardingInput["protectionStage"])} /></>
        )}

        {activeStep === "accommodation" && (
          <><h2>{messages.steps.accommodation.title}</h2><p>{messages.steps.accommodation.lead}</p><RadioChoices name="v118-accommodation" value={input.accommodation} choices={optionChoices(messages.steps.accommodation.options)} onChange={(value) => update("accommodation", value as V118OnboardingInput["accommodation"])} /></>
        )}

        {activeStep === "benefit_application" && (
          <>
            <h2>{messages.draftBenefit.application.title}</h2><p>{messages.draftBenefit.application.lead}</p>
            <RadioChoices
              name="v118-benefit-application"
              value={input.benefitApplicationStatus}
              choices={optionChoices(messages.draftBenefit.application.options)}
              onChange={(value) => update("benefitApplicationStatus", value as V118OnboardingDraftInput["benefitApplicationStatus"])}
            />
          </>
        )}

        {activeStep === "benefit_payment" && (
          <>
            <h2>{messages.draftBenefit.payment.title}</h2><p>{messages.draftBenefit.payment.lead}</p>
            <RadioChoices
              name="v118-benefit-payment"
              value={input.benefitPaymentStatus}
              choices={optionChoices(messages.draftBenefit.payment.options)}
              onChange={(value) => update("benefitPaymentStatus", value as V118OnboardingDraftInput["benefitPaymentStatus"])}
            />
          </>
        )}

        {activeStep === "benefit_household" && (
          <>
            <h2>{messages.draftBenefit.household.title}</h2>
            <p>{messages.draftBenefit.household.lead}</p>
            <label className={styles.field}>
              <span>{messages.draftBenefit.household.label}</span>
              <input type="number" min={1} max={20} inputMode="numeric" value={input.householdSize ?? ""} onChange={(event) => update("householdSize", event.target.value ? Number(event.target.value) : null)} />
            </label>
            <div className={localStyles.optionalRow}>
              <small>{messages.unknownHint}</small>
              <button className={styles.textButton} type="button" onClick={() => update("householdSize", null)}>{messages.skip}</button>
            </div>
          </>
        )}

        {activeStep === "benefit_last_payment" && (
          <>
            <h2>{messages.draftBenefit.lastPayment.title}</h2><p>{messages.draftBenefit.lastPayment.lead}</p>
            <label className={styles.field}>
              <span>{messages.draftBenefit.lastPayment.label}</span>
              <input type="date" max={new Date().toISOString().slice(0, 10)} value={input.benefitLastPaymentDate} onChange={(event) => update("benefitLastPaymentDate", event.target.value)} />
            </label>
            <div className={localStyles.optionalRow}>
              <small>{messages.unknownHint}</small>
              <button className={styles.textButton} type="button" onClick={() => update("benefitLastPaymentDate", "")}>{messages.skip}</button>
            </div>
          </>
        )}

        {activeStep === "benefit_address_changed" && (
          <>
            <h2>{messages.draftBenefit.addressChanged.title}</h2><p>{messages.draftBenefit.addressChanged.lead}</p>
            <RadioChoices
              name="v118-benefit-address"
              value={input.benefitAddressChanged}
              choices={optionChoices(messages.draftBenefit.addressChanged.options)}
              onChange={(value) => update("benefitAddressChanged", value as V118TriStateWithNa)}
            />
          </>
        )}

        {activeStep === "benefit_address_notified" && (
          <>
            <h2>{messages.draftBenefit.addressNotified.title}</h2><p>{messages.draftBenefit.addressNotified.lead}</p>
            <RadioChoices
              name="v118-benefit-notified"
              value={input.benefitAuthorityNotified}
              choices={optionChoices(messages.draftBenefit.addressNotified.options)}
              onChange={(value) => update("benefitAuthorityNotified", value as V118TriStateWithNa)}
            />
          </>
        )}

        {activeStep === "birth_date" && (
          <>
            <h2>{messages.steps.birthDate.title}</h2><p>{messages.steps.birthDate.lead}</p>
            <label className={styles.field}><span>{messages.steps.birthDate.label}</span><input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={input.birthDate} onChange={(event) => update("birthDate", event.target.value)} autoFocus /></label>
          </>
        )}

        {activeStep === "nationality" && (
          <>
            <h2>{messages.steps.nationality.title}</h2><p>{messages.steps.nationality.lead}</p>
            <label className={styles.field}><span>{messages.steps.nationality.label}</span><input type="text" maxLength={80} value={input.nationality} placeholder={messages.steps.nationality.placeholder} onChange={(event) => update("nationality", event.target.value)} autoFocus /></label>
          </>
        )}

        {activeStep === "lawyer" && (
          <>
            <h2>{messages.steps.lawyer.title}</h2><p>{messages.steps.lawyer.lead}</p>
            <RadioChoices name="v118-lawyer" value={input.lawyerStatus} choices={optionChoices(messages.steps.lawyer.options)} onChange={(value) => update("lawyerStatus", value as V118OnboardingInput["lawyerStatus"])} />
            <label className={styles.field}><span>{messages.steps.lawyer.detailsLabel}</span><textarea maxLength={1000} rows={5} value={input.lawyerDetails} placeholder={messages.steps.lawyer.detailsPlaceholder} onChange={(event) => update("lawyerDetails", event.target.value)} /></label>
          </>
        )}

        {activeStep === "identity" && (
          <><h2>{messages.steps.identity.title}</h2><p>{messages.steps.identity.lead}</p><RadioChoices name="v118-identity" value={input.idDocumentStatus} choices={optionChoices(messages.steps.identity.options)} onChange={(value) => update("idDocumentStatus", value as V118OnboardingInput["idDocumentStatus"])} /></>
        )}

        {activeStep === "summary" && (
          <>
            <h2>{messages.steps.summary.title}</h2><p>{messages.steps.summary.lead}</p>
            <dl className={styles.summaryList}>
              <div><dt>{messages.steps.urgent.title}</dt><dd>{visibleUrgentLabels.length ? visibleUrgentLabels.join("; ") : messages.steps.urgent.none}</dd></div>
              <div><dt>{messages.steps.location.title}</dt><dd>{optionTitle(messages.steps.location.options, input.location)}</dd></div>
              <div><dt>{messages.steps.application.title}</dt><dd>{optionTitle(messages.steps.application.options, input.applicationStatus)}</dd></div>
              {input.applicationStatus === "accepted" && <div><dt>{messages.steps.protectionStage.title}</dt><dd>{optionTitle(messages.steps.protectionStage.options, input.protectionStage)}</dd></div>}
              {input.location !== "detained" && <div><dt>{messages.steps.accommodation.title}</dt><dd>{optionTitle(messages.steps.accommodation.options, input.accommodation)}</dd></div>}
              {benefitsQuestionApplies(input) && (
                <>
                  <div><dt>{messages.draftBenefit.application.title}</dt><dd>{optionTitle(messages.draftBenefit.application.options, input.benefitApplicationStatus)}</dd></div>
                  {input.benefitApplicationStatus === "submitted" && <div><dt>{messages.draftBenefit.payment.title}</dt><dd>{optionTitle(messages.draftBenefit.payment.options, input.benefitPaymentStatus)}</dd></div>}
                  {input.benefitApplicationStatus === "submitted" && <div><dt>{messages.draftBenefit.household.title}</dt><dd>{input.householdSize ?? messages.skip}</dd></div>}
                  {input.benefitPaymentStatus === "stopped" && <div><dt>{messages.draftBenefit.lastPayment.title}</dt><dd>{input.benefitLastPaymentDate || messages.skip}</dd></div>}
                  {input.benefitPaymentStatus === "stopped" && <div><dt>{messages.draftBenefit.addressChanged.title}</dt><dd>{optionTitle(messages.draftBenefit.addressChanged.options, input.benefitAddressChanged)}</dd></div>}
                  {input.benefitAddressChanged === "yes" && <div><dt>{messages.draftBenefit.addressNotified.title}</dt><dd>{optionTitle(messages.draftBenefit.addressNotified.options, input.benefitAuthorityNotified)}</dd></div>}
                </>
              )}
              <div><dt>{messages.steps.identity.title}</dt><dd>{optionTitle(messages.steps.identity.options, input.idDocumentStatus)}</dd></div>
            </dl>
          </>
        )}

        <p className={styles.unknownHint}>{messages.unknownHint}</p>
        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
        <div className={styles.savedMessage} aria-live="polite">{saved}</div>
        <div className={styles.actions}>
          {stepIndex > 0 && <button type="button" className={styles.secondaryButton} onClick={goBack} disabled={busy}>{messages.back}</button>}
          {activeStep === "urgent" && immediate && (
            <Link className={styles.primaryButton} href="/pomoc">{messages.steps.urgent.urgentAction}<span className={localStyles.arrow} aria-hidden="true">→</span></Link>
          )}
          <button type="button" className={activeStep === "urgent" && immediate ? styles.secondaryButton : styles.primaryButton} onClick={goNext} disabled={busy}>
            {busy ? messages.saving : activeStep === "summary" ? messages.steps.summary.confirm : activeStep === "urgent" && immediate ? messages.steps.urgent.continueAction : messages.next}<span className={localStyles.arrow} aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </section>
  );
}

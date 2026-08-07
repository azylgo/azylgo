"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { v118OnboardingMessages } from "../content/v118-onboarding-locales";
import {
  benefitAddressNotificationQuestionApplies,
  benefitHouseholdQuestionApplies,
  benefitPaymentQuestionApplies,
  benefitsQuestionApplies,
  benefitStoppedDetailsApply,
  isValidPastDate,
  lawyerQuestionApplies,
  normalizeConditionalAnswers,
  type V118OnboardingInput,
  type V118UrgentFlag,
} from "../../lib/v118-case-reconstruction";
import {
  V118_LOCALE_META,
  V118_LOCALE_VALUES,
  type V118Locale,
} from "../../lib/v118-locale";
import type { V118WorkspaceState } from "../../db/v118";
import styles from "./V118.module.css";
import localStyles from "./V118Onboarding.module.css";

type StepKey =
  | "urgent"
  | "birth_date"
  | "nationality"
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
  | "lawyer"
  | "identity"
  | "summary";

type Choice = { value: string; title: string; text: string };

function defaultInput(state: V118WorkspaceState): V118OnboardingInput {
  if (state.onboarding) {
    const {
      id: _id,
      profileId: _profileId,
      status: _status,
      completedAt: _completedAt,
      updatedAt: _updatedAt,
      ...input
    } = state.onboarding;
    return normalizeConditionalAnswers(input);
  }
  return {
    birthDate: "",
    nationality: "",
    location: "unknown",
    applicationStatus: "unknown",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    benefitApplicationStatus: "not_applicable",
    benefitPaymentStatus: "not_applicable",
    householdSize: null,
    benefitLastPaymentDate: "",
    benefitAddressChanged: "not_applicable",
    benefitAddressNotified: "not_applicable",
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

function optionChoices(record: Record<string, { readonly title: string; readonly text: string }>) {
  return Object.entries(record).map(([value, copy]) => ({ value, ...copy }));
}

function optionTitle(record: Record<string, { readonly title: string }>, value: string) {
  return record[value]?.title ?? value;
}

function resolvedInitialStep(value: string): StepKey {
  if (value === "benefit") return "benefit_application";
  const allowed: StepKey[] = [
    "urgent", "birth_date", "nationality", "location", "application", "protection_stage",
    "accommodation", "benefit_application", "benefit_payment", "benefit_household",
    "benefit_last_payment", "benefit_address_changed", "benefit_address_notified",
    "lawyer", "identity", "summary",
  ];
  return allowed.includes(value as StepKey) ? value as StepKey : "urgent";
}

export default function V118Onboarding({
  initialState,
  initialLocale = "pl",
}: {
  initialState: V118WorkspaceState;
  initialLocale?: V118Locale;
}) {
  const [input, setInput] = useState<V118OnboardingInput>(() => defaultInput(initialState));
  const [locale, setLocale] = useState<V118Locale>(initialLocale);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const c = v118OnboardingMessages(locale);
  const localeMeta = V118_LOCALE_META[locale];

  const steps = useMemo<StepKey[]>(() => {
    const result: StepKey[] = ["urgent", "birth_date", "nationality", "location", "application"];
    if (input.applicationStatus === "accepted") result.push("protection_stage");
    if (input.location !== "detained") result.push("accommodation");
    if (benefitsQuestionApplies(input)) {
      result.push("benefit_application");
      if (benefitPaymentQuestionApplies(input)) {
        result.push("benefit_payment", "benefit_household");
        if (benefitStoppedDetailsApply(input)) {
          result.push("benefit_last_payment", "benefit_address_changed");
          if (benefitAddressNotificationQuestionApplies(input)) result.push("benefit_address_notified");
        }
      }
    }
    if (lawyerQuestionApplies(input)) result.push("lawyer");
    result.push("identity", "summary");
    return result;
  }, [input]);

  const requestedInitialStep = resolvedInitialStep(input.currentStep);
  const [step, setStep] = useState<StepKey>(steps.includes(requestedInitialStep) ? requestedInitialStep : steps[0]);
  const stepIndex = Math.max(0, steps.indexOf(step));
  const progressText = c.progress
    .replace("{current}", String(stepIndex + 1))
    .replace("{total}", String(steps.length));

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  }

  function update<K extends keyof V118OnboardingInput>(key: K, value: V118OnboardingInput[K]) {
    setInput((current) => ({ ...current, [key]: value }));
    setError("");
    setSaved("");
  }

  function validateCurrent() {
    if (step === "birth_date" && !isValidPastDate(input.birthDate)) return c.required;
    if (step === "nationality" && input.nationality.trim().length < 2) return c.required;
    if (step === "benefit_application" && input.benefitApplicationStatus === "not_applicable") return c.required;
    if (step === "benefit_payment" && input.benefitPaymentStatus === "not_applicable") return c.required;
    if (step === "benefit_household" && input.householdSize !== null && (input.householdSize < 1 || input.householdSize > 20)) return c.required;
    if (step === "benefit_last_payment" && input.benefitLastPaymentDate && !isValidPastDate(input.benefitLastPaymentDate)) return c.required;
    if (step === "benefit_address_changed" && input.benefitAddressChanged === "not_applicable") return c.required;
    if (step === "benefit_address_notified" && input.benefitAddressNotified === "not_applicable") return c.required;
    return "";
  }

  async function persist(nextStep: StepKey, complete = false, validate = true) {
    const validation = validate ? validateCurrent() : "";
    if (validation) {
      showError(validation);
      return false;
    }
    const nextInput = normalizeConditionalAnswers({ ...input, currentStep: nextStep });
    setInput(nextInput);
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
      if (data.onboarding) setInput(defaultInput(data));
      setSaved(complete ? "" : c.autosave);
      if (complete) window.location.assign("/konto");
      return true;
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.saveFailed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function goNext() {
    const next = steps[stepIndex + 1] ?? "summary";
    if (await persist(next, step === "summary")) setStep(next);
  }

  async function goBack() {
    const previous = steps[Math.max(0, stepIndex - 1)];
    if (validateCurrent()) {
      setStep(previous);
      setInput((current) => ({ ...current, currentStep: previous }));
      setError("");
      return;
    }
    if (await persist(previous, false, false)) setStep(previous);
  }

  async function changeLocale(nextLocale: V118Locale) {
    const previous = locale;
    setLocale(nextLocale);
    setError("");
    try {
      const response = await fetch("/api/portal/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "set_locale", locale: nextLocale }),
      });
      if (!response.ok) throw new Error(v118OnboardingMessages(nextLocale).saveFailed);
    } catch (requestError) {
      setLocale(previous);
      showError(requestError instanceof Error ? requestError.message : c.saveFailed);
    }
  }

  function toggleUrgent(flag: V118UrgentFlag) {
    const current = new Set(input.urgentFlags);
    if (current.has(flag)) current.delete(flag);
    else current.add(flag);
    update("urgentFlags", [...current]);
  }

  const immediate = input.urgentFlags.some((flag) => ["immediate_danger", "urgent_medical", "self_harm_risk", "violence_or_threat"].includes(flag));

  return (
    <section
      className={styles.onboardingShell}
      aria-labelledby="v118-onboarding-title"
      dir={localeMeta.direction}
      lang={localeMeta.htmlLang}
    >
      <div className={styles.onboardingIntro}>
        <div className={localStyles.localeBar}>
          <span>{c.languageLabel}</span>
          <select value={locale} onChange={(event) => void changeLocale(event.target.value as V118Locale)}>
            {V118_LOCALE_VALUES.map((value) => <option value={value} key={value}>{V118_LOCALE_META[value].label}</option>)}
          </select>
        </div>
        <p className={styles.eyebrow}>{c.eyebrow}</p>
        <h1 id="v118-onboarding-title">{c.title}</h1>
        <p>{c.lead}</p>
        <div className={styles.trustBox}>
          <span aria-hidden="true">✓</span>
          <div><strong>{c.privacyTitle}</strong><p>{c.privacyText}</p></div>
        </div>
      </div>

      <div className={styles.progress} aria-label={progressText}>
        <span>{progressText}</span>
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
            {immediate && <div className={styles.urgentBox} role="alert"><strong aria-hidden="true">!</strong><p>{c.steps.urgent.emergency}</p></div>}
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
        {step === "benefit_application" && (
          <><h2>{c.steps.benefitApplication.title}</h2><p>{c.steps.benefitApplication.lead}</p><RadioChoices name="v118-benefit-application" value={input.benefitApplicationStatus ?? "not_applicable"} choices={optionChoices(c.steps.benefitApplication.options)} onChange={(value) => update("benefitApplicationStatus", value as NonNullable<V118OnboardingInput["benefitApplicationStatus"]>)} /></>
        )}
        {step === "benefit_payment" && (
          <><h2>{c.steps.benefitPayment.title}</h2><p>{c.steps.benefitPayment.lead}</p><RadioChoices name="v118-benefit-payment" value={input.benefitPaymentStatus ?? "not_applicable"} choices={optionChoices(c.steps.benefitPayment.options)} onChange={(value) => update("benefitPaymentStatus", value as NonNullable<V118OnboardingInput["benefitPaymentStatus"]>)} /></>
        )}
        {step === "benefit_household" && (
          <>
            <h2>{c.steps.benefitHousehold.title}</h2><p>{c.steps.benefitHousehold.lead}</p>
            <label className={styles.field}><span>{c.steps.benefitHousehold.label}</span><input type="number" min={1} max={20} inputMode="numeric" value={input.householdSize ?? ""} onChange={(event) => update("householdSize", event.target.value ? Number(event.target.value) : null)} /></label>
            <div className={localStyles.optionalRow}><small>{c.unknownHint}</small><button className={styles.textButton} type="button" onClick={() => update("householdSize", null)}>{c.skip}</button></div>
          </>
        )}
        {step === "benefit_last_payment" && (
          <>
            <h2>{c.steps.benefitLastPayment.title}</h2><p>{c.steps.benefitLastPayment.lead}</p>
            <label className={styles.field}><span>{c.steps.benefitLastPayment.label}</span><input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={input.benefitLastPaymentDate ?? ""} onChange={(event) => update("benefitLastPaymentDate", event.target.value)} /></label>
            <div className={localStyles.optionalRow}><small>{c.unknownHint}</small><button className={styles.textButton} type="button" onClick={() => update("benefitLastPaymentDate", "")}>{c.skip}</button></div>
          </>
        )}
        {step === "benefit_address_changed" && (
          <><h2>{c.steps.benefitAddressChanged.title}</h2><p>{c.steps.benefitAddressChanged.lead}</p><RadioChoices name="v118-benefit-address-changed" value={input.benefitAddressChanged ?? "not_applicable"} choices={optionChoices(c.steps.benefitAddressChanged.options)} onChange={(value) => update("benefitAddressChanged", value as NonNullable<V118OnboardingInput["benefitAddressChanged"]>)} /></>
        )}
        {step === "benefit_address_notified" && (
          <><h2>{c.steps.benefitAddressNotified.title}</h2><p>{c.steps.benefitAddressNotified.lead}</p><RadioChoices name="v118-benefit-address-notified" value={input.benefitAddressNotified ?? "not_applicable"} choices={optionChoices(c.steps.benefitAddressNotified.options)} onChange={(value) => update("benefitAddressNotified", value as NonNullable<V118OnboardingInput["benefitAddressNotified"]>)} /></>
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
              {benefitsQuestionApplies(input) && <div><dt>{c.steps.benefitApplication.title}</dt><dd>{optionTitle(c.steps.benefitApplication.options, input.benefitApplicationStatus ?? "unknown")}</dd></div>}
              {benefitPaymentQuestionApplies(input) && <div><dt>{c.steps.benefitPayment.title}</dt><dd>{optionTitle(c.steps.benefitPayment.options, input.benefitPaymentStatus ?? "unknown")}</dd></div>}
              {benefitHouseholdQuestionApplies(input) && <div><dt>{c.steps.benefitHousehold.title}</dt><dd>{input.householdSize ?? c.skip}</dd></div>}
              {benefitStoppedDetailsApply(input) && <div><dt>{c.steps.benefitLastPayment.title}</dt><dd>{input.benefitLastPaymentDate || c.skip}</dd></div>}
              {benefitStoppedDetailsApply(input) && <div><dt>{c.steps.benefitAddressChanged.title}</dt><dd>{optionTitle(c.steps.benefitAddressChanged.options, input.benefitAddressChanged ?? "unknown")}</dd></div>}
              {benefitAddressNotificationQuestionApplies(input) && <div><dt>{c.steps.benefitAddressNotified.title}</dt><dd>{optionTitle(c.steps.benefitAddressNotified.options, input.benefitAddressNotified ?? "unknown")}</dd></div>}
              <div><dt>{c.steps.identity.title}</dt><dd>{optionTitle(c.steps.identity.options, input.idDocumentStatus)}</dd></div>
            </dl>
          </>
        )}

        <p className={styles.unknownHint}>{c.unknownHint}</p>
        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
        <div className={styles.savedMessage} aria-live="polite">{saved}</div>
        <div className={styles.actions}>
          {stepIndex > 0 && <button type="button" className={styles.secondaryButton} onClick={() => void goBack()} disabled={busy}>{c.back}</button>}
          {step === "urgent" && immediate && (
            <Link className={styles.primaryButton} href="/pomoc">{c.steps.urgent.urgentAction}<span className={localStyles.arrow} aria-hidden="true">→</span></Link>
          )}
          <button type="button" className={step === "urgent" && immediate ? styles.secondaryButton : styles.primaryButton} onClick={() => void goNext()} disabled={busy}>
            {busy ? c.saving : step === "summary" ? c.steps.summary.confirm : step === "urgent" && immediate ? c.steps.urgent.continueAction : c.next}<span className={localStyles.arrow} aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </section>
  );
}

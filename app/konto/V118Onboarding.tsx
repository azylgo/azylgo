"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { v118OnboardingRuntimeMessages } from "../content/v118-onboarding-runtime-locales";
import { isValidPastDate, type V118OnboardingInput } from "../../lib/v118-case-reconstruction";
import {
  normalizeV118OnboardingDraft,
  onboardingDraftFromBase,
  type V118OnboardingDraftInput,
  type V118ProfileIdentifierKind,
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

const minimalCopy: Record<V118Locale, {
  fullNameTitle: string;
  fullNameLead: string;
  fullNameLabel: string;
  procedureTitle: string;
  inProcedure: string;
  outsideProcedure: string;
  unknown: string;
  identifierTitle: string;
  identifierValueTitle: string;
  identifierValueLabel: string;
  identifierLabels: Record<V118ProfileIdentifierKind, string>;
}> = {
  pl: {
    fullNameTitle: "Jak masz na imię i nazwisko?",
    fullNameLead: "Wpisz dane tak, jak są zapisane w dokumencie.",
    fullNameLabel: "Imię i nazwisko",
    procedureTitle: "Czy jesteś teraz w procedurze ochrony międzynarodowej?",
    inProcedure: "Tak, jestem w procedurze",
    outsideProcedure: "Nie, jestem poza procedurą",
    unknown: "Nie wiem",
    identifierTitle: "Jaki numer lub dokument masz teraz?",
    identifierValueTitle: "Wpisz numer dokładnie tak, jak w dokumencie",
    identifierValueLabel: "Numer identyfikatora",
    identifierLabels: { TZTC: "Numer TZTC", CASE_NUMBER: "Numer sprawy", DETENTION_INTERNAL: "Numer wewnętrzny w detencji", PASSPORT: "Numer paszportu", OTHER: "Inny numer lub dokument", NONE: "Nie mam jeszcze numeru" },
  },
  ru: {
    fullNameTitle: "Как вас зовут?", fullNameLead: "Введите имя и фамилию как в документе.", fullNameLabel: "Имя и фамилия",
    procedureTitle: "Вы сейчас в процедуре международной защиты?", inProcedure: "Да, я в процедуре", outsideProcedure: "Нет, я вне процедуры", unknown: "Не знаю",
    identifierTitle: "Какой номер или документ у вас сейчас есть?", identifierValueTitle: "Введите номер точно как в документе", identifierValueLabel: "Идентификационный номер",
    identifierLabels: { TZTC: "Номер TZTC", CASE_NUMBER: "Номер дела", DETENTION_INTERNAL: "Внутренний номер в детенции", PASSPORT: "Номер паспорта", OTHER: "Другой номер или документ", NONE: "У меня пока нет номера" },
  },
  uk: {
    fullNameTitle: "Як вас звати?", fullNameLead: "Введіть ім’я та прізвище як у документі.", fullNameLabel: "Ім’я та прізвище",
    procedureTitle: "Ви зараз у процедурі міжнародного захисту?", inProcedure: "Так, я у процедурі", outsideProcedure: "Ні, я поза процедурою", unknown: "Не знаю",
    identifierTitle: "Який номер або документ у вас зараз є?", identifierValueTitle: "Введіть номер точно як у документі", identifierValueLabel: "Ідентифікаційний номер",
    identifierLabels: { TZTC: "Номер TZTC", CASE_NUMBER: "Номер справи", DETENTION_INTERNAL: "Внутрішній номер у детенції", PASSPORT: "Номер паспорта", OTHER: "Інший номер або документ", NONE: "У мене ще немає номера" },
  },
  ar: {
    fullNameTitle: "ما اسمك الكامل؟", fullNameLead: "اكتب الاسم كما هو في وثيقتك.", fullNameLabel: "الاسم الكامل",
    procedureTitle: "هل أنت الآن في إجراءات الحماية الدولية؟", inProcedure: "نعم، أنا في الإجراء", outsideProcedure: "لا، أنا خارج الإجراء", unknown: "لا أعرف",
    identifierTitle: "ما الرقم أو الوثيقة التي لديك الآن؟", identifierValueTitle: "أدخل الرقم كما هو في الوثيقة", identifierValueLabel: "رقم التعريف",
    identifierLabels: { TZTC: "رقم TZTC", CASE_NUMBER: "رقم القضية", DETENTION_INTERNAL: "الرقم الداخلي في الاحتجاز", PASSPORT: "رقم جواز السفر", OTHER: "رقم أو وثيقة أخرى", NONE: "ليس لدي رقم بعد" },
  },
  fa: {
    fullNameTitle: "نام کامل شما چیست؟", fullNameLead: "نام را مانند مدرک خود وارد کنید.", fullNameLabel: "نام کامل",
    procedureTitle: "آیا اکنون در روند حمایت بین‌المللی هستید؟", inProcedure: "بله، در روند هستم", outsideProcedure: "نه، خارج از روند هستم", unknown: "نمی‌دانم",
    identifierTitle: "اکنون کدام شماره یا مدرک را دارید؟", identifierValueTitle: "شماره را دقیقاً مانند مدرک وارد کنید", identifierValueLabel: "شماره شناسایی",
    identifierLabels: { TZTC: "شماره TZTC", CASE_NUMBER: "شماره پرونده", DETENTION_INTERNAL: "شماره داخلی بازداشت", PASSPORT: "شماره گذرنامه", OTHER: "شماره یا مدرک دیگر", NONE: "هنوز شماره ندارم" },
  },
  ps: {
    fullNameTitle: "ستاسې بشپړ نوم څه دی؟", fullNameLead: "نوم لکه په سند کې ولیکئ.", fullNameLabel: "بشپړ نوم",
    procedureTitle: "ایا اوس د نړیوال خوندیتوب په پروسه کې یاست؟", inProcedure: "هو، په پروسه کې یم", outsideProcedure: "نه، له پروسې بهر یم", unknown: "نه پوهېږم",
    identifierTitle: "اوس کومه شمېره یا سند لرئ؟", identifierValueTitle: "شمېره لکه په سند کې ولیکئ", identifierValueLabel: "د پېژندنې شمېره",
    identifierLabels: { TZTC: "د TZTC شمېره", CASE_NUMBER: "د قضیې شمېره", DETENTION_INTERNAL: "د توقیف داخلي شمېره", PASSPORT: "د پاسپورټ شمېره", OTHER: "بله شمېره یا سند", NONE: "تر اوسه شمېره نه لرم" },
  },
  ur: {
    fullNameTitle: "آپ کا پورا نام کیا ہے؟", fullNameLead: "نام ویسے لکھیں جیسے دستاویز میں ہے۔", fullNameLabel: "پورا نام",
    procedureTitle: "کیا آپ اس وقت بین الاقوامی تحفظ کے عمل میں ہیں؟", inProcedure: "ہاں، میں عمل میں ہوں", outsideProcedure: "نہیں، میں عمل سے باہر ہوں", unknown: "معلوم نہیں",
    identifierTitle: "آپ کے پاس ابھی کون سا نمبر یا دستاویز ہے؟", identifierValueTitle: "نمبر دستاویز کے مطابق درج کریں", identifierValueLabel: "شناختی نمبر",
    identifierLabels: { TZTC: "TZTC نمبر", CASE_NUMBER: "کیس نمبر", DETENTION_INTERNAL: "حراست کا داخلی نمبر", PASSPORT: "پاسپورٹ نمبر", OTHER: "دوسرا نمبر یا دستاویز", NONE: "ابھی کوئی نمبر نہیں" },
  },
};

type StepKey =
  | "location"
  | "application"
  | "full_name"
  | "birth_date"
  | "nationality"
  | "identifier_kind"
  | "identifier_value"
  | "summary";

const STEP_ORDER: StepKey[] = [
  "location",
  "application",
  "full_name",
  "birth_date",
  "nationality",
  "identifier_kind",
  "identifier_value",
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
    currentStep: "location",
  };
}

function defaultInput(state: V118WorkspaceState) {
  const input = onboardingDraftFromBase(baseInput(state));
  input.profileFullName = state.profileName;
  return input;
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
    <div className={styles.choiceGrid + " " + localStyles.conversationChoices}>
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

function optionTitle(record: Readonly<Record<string, { readonly title: string }>>, value: string) {
  return record[value]?.title ?? value;
}

function normalizedStep(value: string): StepKey {
  return STEP_ORDER.includes(value as StepKey) ? value as StepKey : "location";
}

function stepsForInput(input: V118OnboardingDraftInput): StepKey[] {
  return input.identifierKind === "NONE"
    ? STEP_ORDER.filter((step) => step !== "identifier_value")
    : STEP_ORDER;
}

function availableStep(step: StepKey, steps: StepKey[]) {
  if (steps.includes(step)) return step;
  const requestedIndex = STEP_ORDER.indexOf(step);
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    if (steps.includes(STEP_ORDER[index])) return STEP_ORDER[index];
  }
  return steps[0] ?? "location";
}

function identifierChoices(input: V118OnboardingDraftInput, copy: (typeof minimalCopy)[V118Locale]): Choice[] {
  const kinds: V118ProfileIdentifierKind[] = input.location === "detained"
    ? ["DETENTION_INTERNAL", "TZTC", "CASE_NUMBER", "PASSPORT", "OTHER", "NONE"]
    : input.applicationStatus === "accepted"
      ? ["TZTC", "CASE_NUMBER", "PASSPORT", "OTHER", "NONE"]
      : ["PASSPORT", "OTHER", "NONE"];
  return kinds.map((kind) => ({ value: kind, title: copy.identifierLabels[kind], text: "" }));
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
    setInput((current) => ({ ...current, [key]: value }));
    setError("");
    setSaved("");
  }

  function validateCurrent() {
    if (activeStep === "location" && input.location === "unknown") return messages.required;
    if (activeStep === "full_name" && input.profileFullName.trim().length < 2) return messages.required;
    if (activeStep === "birth_date" && !isValidPastDate(input.birthDate)) return messages.required;
    if (activeStep === "nationality" && input.nationality.trim().length < 2) return messages.required;
    if (activeStep === "identifier_kind" && !identifierChoices(input, minimalCopy[input.locale]).some((choice) => choice.value === input.identifierKind)) return messages.required;
    if (activeStep === "identifier_value" && input.identifierValue.trim().length < 2) return messages.required;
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
    const nextInput = normalizeV118OnboardingDraft({
      ...sourceInput,
      currentStep: nextStep,
      idDocumentStatus: sourceInput.identifierKind === "NONE" ? "none" : "have_current",
    });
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
    if (busy) return;
    const next = steps[stepIndex + 1] ?? "summary";
    if (await persist(next, activeStep === "summary")) setStep(next);
  }

  async function goBack() {
    if (busy) return;
    const previous = steps[Math.max(0, stepIndex - 1)];
    if (previous === activeStep) return;
    if (await persist(previous, false, false)) setStep(previous);
  }

  const copy = minimalCopy[input.locale];
  const locationChoices: Choice[] = [
    { value: "at_liberty", title: messages.steps.location.options.at_liberty.title, text: messages.steps.location.options.at_liberty.text },
    { value: "detained", title: messages.steps.location.options.detained.title, text: messages.steps.location.options.detained.text },
  ];
  const applicationChoices: Choice[] = [
    { value: "accepted", title: copy.inProcedure, text: "" },
    { value: "not_applied", title: copy.outsideProcedure, text: "" },
    { value: "unknown", title: copy.unknown, text: "" },
  ];

  if (!draftLoaded) {
    return <section className={styles.onboardingShell + " " + localStyles.minimalFlow} aria-busy="true" aria-live="polite"><div className={styles.questionCard}><p>{messages.loadingDraft}</p></div></section>;
  }

  return (
    <section className={styles.onboardingShell + " " + localStyles.minimalFlow} aria-labelledby="v118-onboarding-title" dir={localeMeta.direction} lang={localeMeta.htmlLang}>
      <div className={localStyles.flowHeader}>
        <img src="/azylgo-logo.svg" alt="AzylGo" />
        <label className={localStyles.localeBar}>
          <span>{messages.languageLabel}</span>
          <select value={input.locale} onChange={(event) => void changeLocale(event.target.value as V118Locale)} disabled={busy}>
            {V118_LOCALE_VALUES.map((locale) => <option key={locale} value={locale}>{V118_LOCALE_META[locale].label}</option>)}
          </select>
        </label>
      </div>

      <div className={styles.onboardingIntro + " " + localStyles.conversationIntro}>
        <p className={styles.eyebrow}>{messages.eyebrow}</p>
        <h1 id="v118-onboarding-title">{messages.title}</h1>
        <p>{messages.lead}</p>
        <div className={styles.trustBox + " " + localStyles.trustNote}><div><strong>{messages.privacyTitle}</strong><p>{messages.privacyText}</p></div></div>
      </div>

      <div className={styles.progress + " " + localStyles.conversationProgress} aria-label={progressText}>
        <span>{progressText}</span>
        <div><i style={{ inlineSize: (((stepIndex + 1) / steps.length) * 100) + "%" }} /></div>
      </div>

      <div className={styles.questionCard + " " + localStyles.conversationCard}>
        <div className={localStyles.assistantLabel}>AzylGo</div>

        {activeStep === "location" && (
          <><h2>{messages.steps.location.title}</h2><p>{messages.steps.location.lead}</p>
          <RadioChoices name="v118-location" value={input.location} choices={locationChoices} onChange={(value) => {
            setInput((current) => ({ ...current, location: value as V118OnboardingInput["location"], identifierKind: "NONE", identifierValue: "" }));
            setError(""); setSaved("");
          }} /></>
        )}

        {activeStep === "application" && (
          <><h2>{copy.procedureTitle}</h2>
          <RadioChoices name="v118-application" value={input.applicationStatus} choices={applicationChoices} onChange={(value) => {
            setInput((current) => ({ ...current, applicationStatus: value as V118OnboardingInput["applicationStatus"], identifierKind: "NONE", identifierValue: "" }));
            setError(""); setSaved("");
          }} /></>
        )}

        {activeStep === "full_name" && (
          <><h2>{copy.fullNameTitle}</h2><p>{copy.fullNameLead}</p>
          <label className={styles.field}><span>{copy.fullNameLabel}</span><input type="text" autoComplete="name" maxLength={160} value={input.profileFullName} onChange={(event) => update("profileFullName", event.target.value)} autoFocus /></label></>
        )}

        {activeStep === "birth_date" && (
          <><h2>{messages.steps.birthDate.title}</h2><p>{messages.steps.birthDate.lead}</p>
          <label className={styles.field}><span>{messages.steps.birthDate.label}</span><input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={input.birthDate} onChange={(event) => update("birthDate", event.target.value)} autoFocus /></label></>
        )}

        {activeStep === "nationality" && (
          <><h2>{messages.steps.nationality.title}</h2><p>{messages.steps.nationality.lead}</p>
          <label className={styles.field}><span>{messages.steps.nationality.label}</span><input type="text" autoComplete="country-name" maxLength={80} value={input.nationality} placeholder={messages.steps.nationality.placeholder} onChange={(event) => update("nationality", event.target.value)} autoFocus /></label></>
        )}

        {activeStep === "identifier_kind" && (
          <><h2>{copy.identifierTitle}</h2>
          <RadioChoices name="v118-identifier-kind" value={input.identifierKind} choices={identifierChoices(input, copy)} onChange={(value) => {
            setInput((current) => ({ ...current, identifierKind: value as V118ProfileIdentifierKind, identifierValue: value === "NONE" ? "" : current.identifierValue }));
            setError(""); setSaved("");
          }} /></>
        )}

        {activeStep === "identifier_value" && (
          <><h2>{copy.identifierValueTitle}</h2>
          <label className={styles.field}><span>{copy.identifierValueLabel}</span><input type="text" autoCapitalize="characters" maxLength={120} value={input.identifierValue} onChange={(event) => update("identifierValue", event.target.value)} autoFocus /></label></>
        )}

        {activeStep === "summary" && (
          <><h2>{messages.steps.summary.title}</h2><p>{messages.steps.summary.lead}</p>
          <dl className={styles.summaryList}>
            <div><dt>{copy.fullNameLabel}</dt><dd>{input.profileFullName}</dd></div>
            <div><dt>{messages.steps.location.title}</dt><dd>{optionTitle(messages.steps.location.options, input.location)}</dd></div>
            <div><dt>{copy.procedureTitle}</dt><dd>{applicationChoices.find((choice) => choice.value === input.applicationStatus)?.title ?? copy.unknown}</dd></div>
            <div><dt>{messages.steps.birthDate.label}</dt><dd>{input.birthDate}</dd></div>
            <div><dt>{messages.steps.nationality.label}</dt><dd>{input.nationality}</dd></div>
            <div><dt>{copy.identifierTitle}</dt><dd>{copy.identifierLabels[input.identifierKind] + (input.identifierValue ? ": " + input.identifierValue : "")}</dd></div>
          </dl></>
        )}

        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
        <div className={styles.savedMessage} aria-live="polite">{saved}</div>
        <div className={styles.actions + " " + localStyles.conversationActions}>
          {stepIndex > 0 && <button type="button" className={styles.secondaryButton} onClick={goBack} disabled={busy}>{messages.back}</button>}
          <button type="button" className={styles.primaryButton} onClick={goNext} disabled={busy}>{busy ? messages.saving : activeStep === "summary" ? messages.steps.summary.confirm : messages.next}</button>
        </div>
      </div>
    </section>
  );
}

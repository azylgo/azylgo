"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { intakeR1Messages, type IntakeR1Messages } from "../content/intake-r1";
import {
  INTAKE_R1_COUNTRY_CODES,
  INTAKE_R1_MAX_CITIZENSHIPS,
  emptyIntakeR1Input,
  mergeIntakeR1ConflictInput,
  normalizeIntakeR1Input,
  validateIntakeR1,
  type IntakeR1Input,
  type IntakeR1State,
  type IntakeR1Step,
  type IntakeR1ValidationIssue,
} from "../../lib/intake-r1";
import {
  AZYLGO_LOCALE_META,
  resolveAzylGoLocale,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import styles from "./V118.module.css";
import localStyles from "./intake-r1.module.css";
import DetentionSessionGuard from "./DetentionSessionGuard";
import TztcPhotoCapture from "./TztcPhotoCapture";

const INTAKE_ENDPOINT = "/api/portal/intake";
const DETENTION_STEPS: IntakeR1Step[] = [
  "location",
  "protection",
  "return_decision",
  "identity",
  "citizenship",
  "phone",
  "summary",
];
const LIBERTY_STEPS: IntakeR1Step[] = [
  "location",
  "housing",
  "protection",
  "return_decision",
  "identity_method",
  "identity",
  "citizenship",
  "phone",
  "summary",
];

type ApiErrorPayload = {
  code?: string;
  error?: { code?: string; message?: string };
  state?: unknown;
};

type IntakeR1Props = {
  initialState?: IntakeR1State | null;
  initialLocale?: AzylGoLocale;
  documentsView?: ReactNode;
  onExit?: (state: IntakeR1State) => void;
  exitLabel?: string;
  exitSavingLabel?: string;
};

type Choice = {
  value: string;
  title: string;
  help?: string;
  disabled?: boolean;
};

function format(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function isIntakeState(value: unknown): value is IntakeR1State {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<IntakeR1State>;
  return candidate.schemaVersion === 1
    && typeof candidate.version === "number"
    && (candidate.status === "draft" || candidate.status === "documents")
    && Boolean(candidate.input)
    && typeof candidate.currentStep === "string";
}

async function readPayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function stateFromError(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const state = (value as ApiErrorPayload).state;
  return isIntakeState(state) ? state : null;
}

function errorCode(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const payload = value as ApiErrorPayload;
  return typeof payload.code === "string"
    ? payload.code
    : typeof payload.error?.code === "string"
      ? payload.error.code
      : "";
}

function localizedApiError(messages: IntakeR1Messages, code: string) {
  if (code === "VERSION_CONFLICT") return messages.changedElsewhere;
  if (code === "INTAKE_INCOMPLETE" || code === "INVALID_INPUT") return messages.required;
  return messages.saveFailed;
}

function stepsFor(input: IntakeR1Input) {
  return input.location === "detention" ? DETENTION_STEPS : LIBERTY_STEPS;
}

function safeStep(step: IntakeR1Step, steps: IntakeR1Step[]) {
  if (steps.includes(step)) return step;
  if (step === "documents") return "summary";
  return steps[0] ?? "location";
}

function inferNoPhone(state: IntakeR1State | null | undefined) {
  if (!state || state.input.phone) return false;
  return state.status === "documents"
    || state.currentStep === "summary"
    || state.currentStep === "documents";
}


function issueFor(issues: IntakeR1ValidationIssue[], field: string) {
  return issues.find((issue) => issue.field === field);
}

function focusFirstIssue(container: HTMLElement | null, issue: IntakeR1ValidationIssue | undefined) {
  if (!container || !issue) return;
  const field = issue.field === "citizenships" ? "citizenshipSearch" : issue.field;
  const target = container.querySelector<HTMLElement>(`[name="${field}"]`);
  window.requestAnimationFrame(() => (target ?? container).focus());
}

function countryLabel(code: string, locale: AzylGoLocale) {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function ChoiceCards({
  name,
  value,
  choices,
  disabled,
  labelledBy,
  describedBy,
  onChange,
}: {
  name: string;
  value: string | null;
  choices: Choice[];
  disabled: boolean;
  labelledBy: string;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div
      className={styles.choiceGrid}
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={Boolean(describedBy)}
    >
      {choices.map((choice) => (
        <label
          className={`${styles.choiceCard} ${value === choice.value ? styles.selected : ""} ${choice.disabled ? localStyles.disabledChoice : ""}`}
          key={choice.value}
        >
          <input
            type="radio"
            name={name}
            value={choice.value}
            checked={value === choice.value}
            disabled={disabled || choice.disabled}
            onChange={() => onChange(choice.value)}
          />
          <span className={styles.choiceMark} aria-hidden="true" />
          <span>
            <strong>{choice.title}</strong>
            {choice.help && <small>{choice.help}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}

function FieldError({
  field,
  issues,
  messages,
}: {
  field: string;
  issues: IntakeR1ValidationIssue[];
  messages: IntakeR1Messages;
}) {
  const found = issueFor(issues, field);
  if (!found) return null;
  const text = found.code === "INVALID_PHONE_E164" ? messages.phone.invalid : messages.required;
  return <p className={localStyles.fieldError} id={`intake-error-${field}`}>{text}</p>;
}

function CountrySelector({
  input,
  locale,
  messages,
  issues,
  busy,
  onChange,
}: {
  input: IntakeR1Input;
  locale: AzylGoLocale;
  messages: IntakeR1Messages;
  issues: IntakeR1ValidationIssue[];
  busy: boolean;
  onChange: (patch: Partial<IntakeR1Input>) => void;
}) {
  const [query, setQuery] = useState("");
  const countries = useMemo(() => INTAKE_R1_COUNTRY_CODES
    .map((code) => ({ code, label: countryLabel(code, locale) }))
    .sort((left, right) => left.label.localeCompare(right.label, locale)), [locale]);
  const normalizedQuery = query.trim().toLocaleLowerCase(locale);
  const results = normalizedQuery.length < 2
    ? []
    : countries
      .filter((country) => !input.citizenships.includes(country.code))
      .filter((country) => country.label.toLocaleLowerCase(locale).includes(normalizedQuery)
        || country.code.toLocaleLowerCase(locale).includes(normalizedQuery))
      .slice(0, 50);
  const citizenshipError = issueFor(issues, "citizenships");

  function add(code: string) {
    if (input.citizenships.length >= INTAKE_R1_MAX_CITIZENSHIPS) return;
    onChange({ stateless: false, citizenships: [...input.citizenships, code] });
    setQuery("");
  }

  return (
    <div className={localStyles.citizenshipArea}>
      <label className={`${styles.checkCard} ${input.stateless ? styles.selected : ""}`}>
        <input
          type="checkbox"
          name="stateless"
          checked={input.stateless}
          disabled={busy}
          onChange={(event) => onChange({
            stateless: event.target.checked,
            citizenships: event.target.checked ? [] : input.citizenships,
          })}
        />
        <span aria-hidden="true">V</span>
        <strong>{messages.citizenship.stateless}</strong>
      </label>

      {!input.stateless && (
        <>
          <label className={styles.field}>
            <span>{messages.citizenship.search}</span>
            <input
              type="search"
              name="citizenshipSearch"
              value={query}
              disabled={busy}
              autoComplete="off"
              aria-invalid={Boolean(citizenshipError)}
              aria-describedby={citizenshipError ? "intake-error-citizenships" : undefined}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <FieldError field="citizenships" issues={issues} messages={messages} />

          <ul className={localStyles.countryResults}>
            {results.map((country) => (
              <li key={country.code}>
                <button type="button" disabled={busy} onClick={() => add(country.code)}>
                  {country.label}
                </button>
              </li>
            ))}
            {normalizedQuery.length >= 2 && results.length === 0 && <li>{messages.citizenship.noneFound}</li>}
          </ul>

          {input.citizenships.length > 0 && (
            <>
              <p className={localStyles.selectedLabel}>{messages.citizenship.selected}</p>
              <ul className={localStyles.selectedCitizenships}>
                {input.citizenships.map((code) => {
                  const label = countryLabel(code, locale);
                  return (
                    <li key={code}>
                      <span>{label}</span>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={format(messages.citizenship.remove, { country: label })}
                        onClick={() => onChange({
                          citizenships: input.citizenships.filter((item) => item !== code),
                        })}
                      >
                        {format(messages.citizenship.remove, { country: label })}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

function SummaryRow({
  label,
  value,
  editLabel,
  onEdit,
}: {
  label: string;
  value: string;
  editLabel: string;
  onEdit: () => void;
}) {
  return (
    <div className={localStyles.summaryRow}>
      <dt>{label}</dt>
      <dd>{value}</dd>
      <button className={localStyles.summaryEdit} type="button" onClick={onEdit}>
        {editLabel}
      </button>
    </div>
  );
}

export default function IntakeR1({
  initialState = null,
  initialLocale,
  documentsView,
  onExit,
  exitLabel,
  exitSavingLabel,
}: IntakeR1Props) {
  const [locale, setLocale] = useState<AzylGoLocale>(initialLocale ?? "en");
  const [remoteState, setRemoteState] = useState<IntakeR1State | null>(initialState);
  const [input, setInput] = useState<IntakeR1Input>(() => initialState?.input ?? emptyIntakeR1Input());
  const [step, setStep] = useState<IntakeR1Step>(() => initialState?.currentStep ?? "location");
  const [issues, setIssues] = useState<IntakeR1ValidationIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [exitBusy, setExitBusy] = useState(false);
  const [loaded, setLoaded] = useState(Boolean(initialState));
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [noPhone, setNoPhone] = useState(() => inferNoPhone(initialState));
  const panelRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const locationSavingRef = useRef(false);
  const phonePrefilledRef = useRef(Boolean(initialState?.input.phone));

  const messages = useMemo(
    () => intakeR1Messages(locale),
    [locale],
  );
  const localeMeta = AZYLGO_LOCALE_META[locale];
  const steps = useMemo(() => stepsFor(input), [input]);
  const activeStep = safeStep(step, steps);
  const stepIndex = Math.max(0, steps.indexOf(activeStep));
  const progressText = format(messages.progress, {
    current: stepIndex + 1,
    total: steps.length,
  });

  useEffect(() => {
    if (initialLocale) return;
    const frame = window.requestAnimationFrame(() => {
      setLocale(resolveAzylGoLocale(document.documentElement.lang || navigator.language));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialLocale]);

  useEffect(() => {
    let active = true;

    async function restore() {
      try {
        const response = await fetch(INTAKE_ENDPOINT, {
          cache: "no-store",
          headers: { accept: "application/json" },
        });
        const payload = await readPayload(response);
        if (!response.ok || !isIntakeState(payload)) {
          if (active) setError(localizedApiError(messages, errorCode(payload)));
          return;
        }
        if (!active) return;
        setRemoteState(payload);
        setInput(payload.input);
        setStep(safeStep(payload.currentStep, stepsFor(payload.input)));
        if (payload.input.phone) phonePrefilledRef.current = true;
        setNoPhone(inferNoPhone(payload));
        setError("");
      } catch {
        if (active) setError(messages.saveFailed);
      } finally {
        if (active) setLoaded(true);
      }
    }

    void restore();
    return () => {
      active = false;
    };
    // Locale changes must not re-fetch or overwrite the in-progress draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  useEffect(() => {
    if (!loaded || activeStep !== "phone" || noPhone || input.phone || phonePrefilledRef.current) return;
    phonePrefilledRef.current = true;
    setInput((current) => current.phone
      ? current
      : normalizeIntakeR1Input({ ...current, phone: "+48" }));
  }, [activeStep, input.phone, loaded, noPhone]);

  useEffect(() => {
    if (!loaded || remoteState?.status === "documents") return;
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }, [activeStep, loaded, remoteState?.status]);

  function applyRemoteState(nextState: IntakeR1State, moveToServerStep = true) {
    setRemoteState(nextState);
    setInput(nextState.input);
    if (moveToServerStep) setStep(safeStep(nextState.currentStep, stepsFor(nextState.input)));
    if (nextState.input.phone) phonePrefilledRef.current = true;
    setNoPhone(inferNoPhone(nextState));
  }

  async function showRequestError(payload: unknown) {
    const code = errorCode(payload);
    const recoverable = code === "VERSION_CONFLICT"
      || code === "INTAKE_INCOMPLETE"
      || code === "INTAKE_ALREADY_SUBMITTED";
    let newest = stateFromError(payload);
    if (!newest && recoverable) {
      try {
        const response = await fetch(INTAKE_ENDPOINT, {
          cache: "no-store",
          credentials: "same-origin",
          headers: { accept: "application/json" },
        });
        const recovered = await readPayload(response);
        if (response.ok && isIntakeState(recovered)) newest = recovered;
      } catch {
        // Keep the localized problem message when the protected recovery read fails.
      }
    }
    if (newest && recoverable) {
      applyRemoteState(newest);
      if (code === "INTAKE_INCOMPLETE") {
        setIssues(newest.validation.issues);
        setStep(safeStep(newest.validation.nextStep, stepsFor(newest.input)));
      }
    }
    setError(localizedApiError(messages, code));
    window.requestAnimationFrame(() => errorRef.current?.focus());
    return newest && recoverable ? newest : null;
  }

  function updateInput(patch: Partial<IntakeR1Input>) {
    setInput((current) => normalizeIntakeR1Input({ ...current, ...patch }));
    setIssues([]);
    setError("");
    setSaved("");
  }

  async function updateLocation(value: "liberty" | "detention") {
    if (!remoteState || remoteState.status === "documents" || locationSavingRef.current) return;
    const previousState = remoteState;
    const nextInput = normalizeIntakeR1Input({
      ...input,
      location: value,
      housing: value === "detention" ? null : input.housing,
      identityMethod: value === "detention"
        ? "manual"
        : input.location === "detention" ? null : input.identityMethod,
      tztcNumber: value === "detention" ? "" : input.tztcNumber,
      tztcIssuedAt: value === "detention" ? "" : input.tztcIssuedAt,
      tztcExpiresAt: value === "detention" ? "" : input.tztcExpiresAt,
    });

    setInput(nextInput);
    setIssues([]);
    setError("");
    setSaved("");
    setBusy(true);
    locationSavingRef.current = true;
    try {
      const response = await fetch(INTAKE_ENDPOINT, {
        method: "PUT",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          expectedVersion: previousState.version,
          currentStep: "location",
          input: nextInput,
        }),
      });
      const payload = await readPayload(response);
      if (!response.ok || !isIntakeState(payload)) {
        const recovered = await showRequestError(payload);
        if (!recovered) applyRemoteState(previousState, false);
        return;
      }
      applyRemoteState(payload, false);
      setStep(value === "detention" ? "protection" : "housing");
    } catch {
      applyRemoteState(previousState, false);
      setError(messages.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      locationSavingRef.current = false;
      setBusy(false);
    }
  }

  function validationForCurrentStep() {
    const validation = validateIntakeR1(input);
    const nextIssues = activeStep === "summary"
      ? validation.issues
      : validation.issues.filter((issue) => issue.step === activeStep);

    if (activeStep === "phone" && !input.phone && !noPhone) {
      nextIssues.push({
        field: "phone",
        code: "REQUIRED_PHONE_CHOICE",
        step: "phone",
      });
    }
    return nextIssues;
  }

  async function saveDraft(nextStep: IntakeR1Step) {
    if (!remoteState) return null;
    setBusy(true);
    setError("");
    setSaved("");

    try {
      const response = await fetch(INTAKE_ENDPOINT, {
        method: "PUT",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          expectedVersion: remoteState.version,
          currentStep: nextStep,
          input,
        }),
      });
      const payload = await readPayload(response);
      if (!response.ok || !isIntakeState(payload)) {
        await showRequestError(payload);
        return null;
      }

      let nextState = payload;
      if (nextStep === "summary") {
        const summaryResponse = await fetch(INTAKE_ENDPOINT, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            action: "summary",
            expectedVersion: nextState.version,
          }),
        });
        const summaryPayload = await readPayload(summaryResponse);
        if (!summaryResponse.ok || !isIntakeState(summaryPayload)) {
          await showRequestError(summaryPayload);
          return null;
        }
        nextState = summaryPayload;
      }

      applyRemoteState(nextState, false);
      setSaved(messages.saved);
      return nextState;
    } catch {
      setError(messages.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function saveAndExit() {
    if (!remoteState || !onExit || busy || exitBusy) return;
    if (remoteState.status === "documents") {
      onExit(remoteState);
      return;
    }

    const baselineInput = remoteState.input;
    const localInput = input;
    setExitBusy(true);
    setError("");
    setSaved("");
    try {
      const response = await fetch(INTAKE_ENDPOINT, {
        method: "PUT",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          expectedVersion: remoteState.version,
          currentStep: activeStep,
          input: localInput,
        }),
      });
      const payload = await readPayload(response);
      if (!response.ok || !isIntakeState(payload)) {
        const code = errorCode(payload);
        const newest = await showRequestError(payload);
        if (newest && code === "VERSION_CONFLICT") {
          setInput(mergeIntakeR1ConflictInput(
            baselineInput,
            localInput,
            newest.input,
          ));
          setStep(activeStep);
        } else if (newest && code === "INTAKE_ALREADY_SUBMITTED") {
          onExit(newest);
        }
        return;
      }
      applyRemoteState(payload, false);
      setIssues([]);
      onExit(payload);
    } catch {
      setError(messages.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setExitBusy(false);
    }
  }

  async function submitOnboarding() {
    if (!remoteState) return;
    const nextIssues = validationForCurrentStep();
    if (nextIssues.length > 0) {
      setIssues(nextIssues);
      setError(messages.required);
      focusFirstIssue(panelRef.current, nextIssues[0]);
      return;
    }

    setBusy(true);
    setError("");
    setSaved("");
    try {
      const response = await fetch(INTAKE_ENDPOINT, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          action: "submit",
          expectedVersion: remoteState.version,
        }),
      });
      const payload = await readPayload(response);
      if (!response.ok || !isIntakeState(payload)) {
        await showRequestError(payload);
        return;
      }
      applyRemoteState(payload);
      setIssues([]);
    } catch {
      setError(messages.saveFailed);
      window.requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  async function goNext() {
    if (activeStep === "summary") {
      await submitOnboarding();
      return;
    }

    const nextIssues = validationForCurrentStep();
    if (nextIssues.length > 0) {
      setIssues(nextIssues);
      setError(messages.required);
      focusFirstIssue(panelRef.current, nextIssues[0]);
      return;
    }

    const nextStep = steps[stepIndex + 1] ?? "summary";
    const nextState = await saveDraft(nextStep);
    if (!nextState) return;
    setIssues([]);
    setStep(safeStep(nextState.currentStep, stepsFor(nextState.input)));
    setSaved("");
  }

  function goBack() {
    const previous = steps[Math.max(0, stepIndex - 1)];
    if (!previous || previous === activeStep || busy) return;
    setIssues([]);
    setError("");
    setSaved("");
    setStep(previous);
  }

  function edit(stepToEdit: IntakeR1Step) {
    if (busy) return;
    setIssues([]);
    setError("");
    setSaved("");
    setStep(safeStep(stepToEdit, steps));
  }

  const locationValue = input.location === "detention"
    ? messages.location.detention
    : messages.location.liberty;
  const housingValue = input.housing === "open_centre"
    ? messages.housing.openCentre
    : input.housing === "private_accommodation"
      ? messages.housing.privateAccommodation
      : messages.housing.noStableHousing;
  const protectionValue = input.protectionAccepted === "yes"
    ? messages.protection.yes
    : messages.protection.no;
  const returnDecisionValue = input.returnDecision === "yes"
    ? messages.returnDecision.yes
    : input.returnDecision === "no"
      ? messages.returnDecision.no
      : messages.returnDecision.unknown;
  const identityValue = [
    [input.givenNames, input.familyName].filter(Boolean).join(" "),
    input.birthDate,
    input.location === "liberty" && input.identityMethod !== "no_tztc"
      ? [input.tztcNumber, input.tztcIssuedAt, input.tztcExpiresAt].filter(Boolean).join(" | ")
      : "",
  ].filter(Boolean).join(" | ");
  const citizenshipValue = input.stateless
    ? messages.citizenship.stateless
    : input.citizenships.map((code) => countryLabel(code, locale)).join(", ");
  const detentionGuardActive = remoteState?.input.location === "detention"
    && input.location === "detention";

  if (!loaded) {
    return (
      <section className={styles.onboardingShell} aria-live="polite" aria-busy="true">
        <div className={`${styles.questionCard} ${localStyles.loadingCard}`}>
          <p>{messages.title}</p>
        </div>
      </section>
    );
  }

  if (remoteState?.status === "documents") {
    if (documentsView) {
      return <>
        {detentionGuardActive && <DetentionSessionGuard locale={locale} />}
        {documentsView}
      </>;
    }
    const handoff = locale === "pl"
      ? {
        eyebrow: "DOKUMENTY",
        title: "Dodaj wszystkie dokumenty, ktore masz",
        lead: "Przeslij teraz caly pakiet. Jesli nie mozesz dodac wszystkiego, wyslij to, co masz, a kolejne dokumenty dodasz pozniej.",
      }
      : {
        eyebrow: "DOCUMENTS",
        title: "Add every document you have",
        lead: "Upload the whole package now. If you cannot add everything, submit what you have and add more documents later.",
      };
    return (
      <>
      {detentionGuardActive && <DetentionSessionGuard locale={locale} />}
      <section
        className={localStyles.documentsHandoff}
        lang={localeMeta.htmlLang}
        dir={localeMeta.direction}
        data-intake-stage="documents"
      >
        <div>
          <p className={styles.eyebrow}>{handoff.eyebrow}</p>
          <h1>{handoff.title}</h1>
          <p>{handoff.lead}</p>
        </div>
      </section>
      </>
    );
  }

  if (!remoteState) {
    return (
      <section
        className={styles.onboardingShell}
        lang={localeMeta.htmlLang}
        dir={localeMeta.direction}
      >
        <div className={styles.questionCard}>
          <div className={styles.error} role="alert">{error || messages.saveFailed}</div>
          <div className={styles.actions}>
            <button className={styles.primaryButton} type="button" onClick={() => window.location.reload()}>
              {messages.retry}
            </button>
          </div>
        </div>
      </section>
    );
  }

  const currentIssue = (field: string) => issueFor(issues, field);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <section
      className={styles.onboardingShell}
      lang={localeMeta.htmlLang}
      dir={localeMeta.direction}
      aria-labelledby="intake-r1-title"
    >
      {detentionGuardActive && <DetentionSessionGuard locale={locale} />}
      <div className={styles.onboardingIntro}>
        <p className={styles.eyebrow}>{messages.eyebrow}</p>
        <h1 id="intake-r1-title">{messages.title}</h1>
        <p>{messages.lead}</p>
      </div>

      <div className={styles.progress} aria-label={progressText}>
        <span>{progressText}</span>
        <div aria-hidden="true">
          <i style={{ inlineSize: `${((stepIndex + 1) / steps.length) * 100}%` }} />
        </div>
      </div>

      <div
        className={styles.questionCard}
        ref={panelRef}
        aria-busy={busy}
      >
        {activeStep === "location" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-location"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.location.title}
            </h2>
            <p>{messages.location.lead}</p>
            <ChoiceCards
              name="location"
              value={input.location}
              disabled={busy}
              labelledBy="intake-heading-location"
              describedBy={currentIssue("location") ? "intake-error-location" : undefined}
              choices={[
                {
                  value: "detention",
                  title: messages.location.detention,
                  help: messages.location.detentionHelp,
                },
                {
                  value: "liberty",
                  title: messages.location.liberty,
                  help: messages.location.libertyHelp,
                },
              ]}
              onChange={(value) => void updateLocation(value as "liberty" | "detention")}
            />
            <FieldError field="location" issues={issues} messages={messages} />
          </>
        )}

        {activeStep === "housing" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-housing"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.housing.title}
            </h2>
            <p>{messages.housing.lead}</p>
            <ChoiceCards
              name="housing"
              value={input.housing}
              disabled={busy}
              labelledBy="intake-heading-housing"
              describedBy={currentIssue("housing") ? "intake-error-housing" : undefined}
              choices={[
                { value: "open_centre", title: messages.housing.openCentre },
                { value: "private_accommodation", title: messages.housing.privateAccommodation },
                { value: "no_stable_housing", title: messages.housing.noStableHousing },
              ]}
              onChange={(value) => updateInput({
                housing: value as IntakeR1Input["housing"],
              })}
            />
            <FieldError field="housing" issues={issues} messages={messages} />
          </>
        )}

        {activeStep === "protection" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-protection"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.protection.title}
            </h2>
            <p>{messages.protection.lead}</p>
            <ChoiceCards
              name="protectionAccepted"
              value={input.protectionAccepted}
              disabled={busy}
              labelledBy="intake-heading-protection"
              describedBy={currentIssue("protectionAccepted")
                ? "intake-error-protectionAccepted"
                : undefined}
              choices={[
                { value: "yes", title: messages.protection.yes },
                { value: "no", title: messages.protection.no },
              ]}
              onChange={(value) => updateInput({
                protectionAccepted: value as IntakeR1Input["protectionAccepted"],
              })}
            />
            <FieldError field="protectionAccepted" issues={issues} messages={messages} />
          </>
        )}

        {activeStep === "return_decision" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-return"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.returnDecision.title}
            </h2>
            <p>{messages.returnDecision.lead}</p>
            <ChoiceCards
              name="returnDecision"
              value={input.returnDecision}
              disabled={busy}
              labelledBy="intake-heading-return"
              describedBy={currentIssue("returnDecision")
                ? "intake-error-returnDecision"
                : undefined}
              choices={[
                { value: "yes", title: messages.returnDecision.yes },
                { value: "no", title: messages.returnDecision.no },
                { value: "unknown", title: messages.returnDecision.unknown },
              ]}
              onChange={(value) => updateInput({
                returnDecision: value as IntakeR1Input["returnDecision"],
              })}
            />
            <FieldError field="returnDecision" issues={issues} messages={messages} />
          </>
        )}

        {activeStep === "identity_method" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-identity-method"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.identityMethod.title}
            </h2>
            <p>{messages.identityMethod.lead}</p>
            <ChoiceCards
              name="identityMethod"
              value={input.identityMethod}
              disabled={busy}
              labelledBy="intake-heading-identity-method"
              describedBy={currentIssue("identityMethod")
                ? "intake-error-identityMethod"
                : undefined}
              choices={[
                {
                  value: "photo",
                  title: messages.identityMethod.photo,
                  help: messages.identityMethod.photoHelp,
                },
                {
                  value: "manual",
                  title: messages.identityMethod.manual,
                  help: messages.identityMethod.manualHelp,
                },
                {
                  value: "no_tztc",
                  title: messages.identityMethod.noTztc,
                  help: messages.identityMethod.noTztcHelp,
                },
              ]}
              onChange={(value) => updateInput({
                identityMethod: value as IntakeR1Input["identityMethod"],
              })}
            />
            <FieldError field="identityMethod" issues={issues} messages={messages} />
          </>
        )}

        {activeStep === "identity" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-identity"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.identity.title}
            </h2>
            <p>{input.location === "detention"
              && input.protectionAccepted === "yes"
              ? messages.identityMethod.detentionLead
              : messages.identity.lead}</p>

            {input.location === "liberty" && input.identityMethod === "photo" ? (
              <TztcPhotoCapture
                locale={locale}
                state={remoteState}
                disabled={busy}
                onState={(next) => applyRemoteState(next, false)}
              />
            ) : (
              <>
                <label className={styles.field}>
              <span>{messages.identity.givenNames}</span>
              <input
                type="text"
                name="givenNames"
                value={input.givenNames}
                disabled={busy}
                autoComplete="given-name"
                maxLength={160}
                aria-invalid={Boolean(currentIssue("givenNames"))}
                aria-describedby={currentIssue("givenNames")
                  ? "intake-error-givenNames"
                  : undefined}
                onChange={(event) => updateInput({ givenNames: event.target.value })}
              />
            </label>
            <FieldError field="givenNames" issues={issues} messages={messages} />

            <label className={styles.field}>
              <span>{messages.identity.familyName}</span>
              <input
                type="text"
                name="familyName"
                value={input.familyName}
                disabled={busy}
                autoComplete="family-name"
                maxLength={160}
                aria-invalid={Boolean(currentIssue("familyName"))}
                aria-describedby={currentIssue("familyName")
                  ? "intake-error-familyName"
                  : undefined}
                onChange={(event) => updateInput({ familyName: event.target.value })}
              />
            </label>
            <FieldError field="familyName" issues={issues} messages={messages} />

            <label className={styles.field}>
              <span>{messages.identity.birthDate}</span>
              <input
                type="date"
                name="birthDate"
                value={input.birthDate}
                disabled={busy}
                autoComplete="bday"
                min="1900-01-01"
                max={today}
                aria-invalid={Boolean(currentIssue("birthDate"))}
                aria-describedby={currentIssue("birthDate")
                  ? "intake-error-birthDate"
                  : undefined}
                onChange={(event) => updateInput({ birthDate: event.target.value })}
              />
            </label>
            <FieldError field="birthDate" issues={issues} messages={messages} />

            {input.location === "liberty" && input.identityMethod !== "no_tztc" && (
              <>
                <label className={styles.field}>
                  <span>{messages.identity.tztcNumber}</span>
                  <input
                    type="text"
                    name="tztcNumber"
                    value={input.tztcNumber}
                    disabled={busy}
                    maxLength={80}
                    aria-invalid={Boolean(currentIssue("tztcNumber"))}
                    aria-describedby={currentIssue("tztcNumber")
                      ? "intake-error-tztcNumber"
                      : undefined}
                    onChange={(event) => updateInput({ tztcNumber: event.target.value })}
                  />
                </label>
                <FieldError field="tztcNumber" issues={issues} messages={messages} />

                <div className={localStyles.fieldRow}>
                  <div>
                    <label className={styles.field}>
                      <span>{messages.identity.issuedAt}</span>
                      <input
                        type="date"
                        name="tztcIssuedAt"
                        value={input.tztcIssuedAt}
                        disabled={busy}
                        max={today}
                        aria-invalid={Boolean(currentIssue("tztcIssuedAt"))}
                        aria-describedby={currentIssue("tztcIssuedAt")
                          ? "intake-error-tztcIssuedAt"
                          : undefined}
                        onChange={(event) => updateInput({ tztcIssuedAt: event.target.value })}
                      />
                    </label>
                    <FieldError field="tztcIssuedAt" issues={issues} messages={messages} />
                  </div>
                  <div>
                    <label className={styles.field}>
                      <span>{messages.identity.expiresAt}</span>
                      <input
                        type="date"
                        name="tztcExpiresAt"
                        value={input.tztcExpiresAt}
                        disabled={busy}
                        aria-invalid={Boolean(currentIssue("tztcExpiresAt"))}
                        aria-describedby={currentIssue("tztcExpiresAt")
                          ? "intake-error-tztcExpiresAt"
                          : undefined}
                        onChange={(event) => updateInput({ tztcExpiresAt: event.target.value })}
                      />
                    </label>
                    <FieldError field="tztcExpiresAt" issues={issues} messages={messages} />
                  </div>
                </div>
              </>
            )}
              </>
            )}
          </>
        )}

        {activeStep === "citizenship" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-citizenship"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.citizenship.title}
            </h2>
            <p>{messages.citizenship.lead}</p>
            <CountrySelector
              input={input}
              locale={locale}
              messages={messages}
              issues={issues}
              busy={busy}
              onChange={updateInput}
            />
          </>
        )}

        {activeStep === "phone" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-phone"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.phone.title}
            </h2>
            <p>{messages.phone.lead}</p>


            {!noPhone && (
              <>
                <label className={styles.field}>
                  <span>{messages.phone.label}</span>
                  <input
                    type="tel"
                    name="phone"
                    value={input.phone}
                    disabled={busy}
                    autoComplete="tel"
                    inputMode="tel"
                    placeholder={messages.phone.placeholder}
                    aria-invalid={Boolean(currentIssue("phone"))}
                    aria-describedby={currentIssue("phone")
                      ? "intake-error-phone"
                      : undefined}
                    onChange={(event) => {
                      setNoPhone(false);
                      updateInput({ phone: event.target.value });
                    }}
                  />
                </label>
                <FieldError field="phone" issues={issues} messages={messages} />
              </>
            )}
            <label className={`${styles.checkCard} ${noPhone ? styles.selected : ""}`}>
              <input
                type="checkbox"
                name="noPhone"
                checked={noPhone}
                disabled={busy}
                onChange={(event) => {
                  setNoPhone(event.target.checked);
                  if (event.target.checked) updateInput({ phone: "" });
                  else {
                    phonePrefilledRef.current = true;
                    updateInput({ phone: "+48" });
                  }
                }}
              />
              <span aria-hidden="true">V</span>
              <strong>{messages.phone.noPhone}</strong>
            </label>
          </>
        )}

        {activeStep === "summary" && (
          <>
            <h2
              className={localStyles.stepHeading}
              id="intake-heading-summary"
              ref={headingRef}
              tabIndex={-1}
            >
              {messages.summary.title}
            </h2>
            <p>{messages.summary.lead}</p>
            <dl className={styles.summaryList}>
              <SummaryRow
                label={messages.summary.location}
                value={locationValue}
                editLabel={messages.summary.edit}
                onEdit={() => edit("location")}
              />
              {input.location === "liberty" && (
                <SummaryRow
                  label={messages.summary.housing}
                  value={housingValue}
                  editLabel={messages.summary.edit}
                  onEdit={() => edit("housing")}
                />
              )}
              <SummaryRow
                label={messages.summary.protection}
                value={protectionValue}
                editLabel={messages.summary.edit}
                onEdit={() => edit("protection")}
              />
              <SummaryRow
                label={messages.summary.returnDecision}
                value={returnDecisionValue}
                editLabel={messages.summary.edit}
                onEdit={() => edit("return_decision")}
              />
              <SummaryRow
                label={messages.summary.identity}
                value={identityValue}
                editLabel={messages.summary.edit}
                onEdit={() => edit("identity")}
              />
              <SummaryRow
                label={messages.summary.citizenship}
                value={citizenshipValue}
                editLabel={messages.summary.edit}
                onEdit={() => edit("citizenship")}
              />
              <SummaryRow
                label={messages.summary.phone}
                value={input.phone || messages.summary.noPhone}
                editLabel={messages.summary.edit}
                onEdit={() => edit("phone")}
              />
            </dl>
          </>
        )}

        {error && (
          <div
            className={styles.error}
            role="alert"
            ref={errorRef}
            tabIndex={-1}
          >
            {error}
          </div>
        )}

        <div className={localStyles.statusLine} aria-live="polite" aria-atomic="true">
          {saved && !error && <p className={styles.savedMessage}>{saved}</p>}
        </div>

        <div className={styles.actions}>
          {onExit && (
            <button
              className={styles.secondaryButton}
              type="button"
              disabled={busy || exitBusy}
              onClick={() => void saveAndExit()}
            >
              {exitBusy
                ? exitSavingLabel ?? messages.saving
                : exitLabel ?? messages.back}
            </button>
          )}
          {stepIndex > 0 && (
            <button
              className={styles.secondaryButton}
              type="button"
              disabled={busy || exitBusy}
              onClick={goBack}
            >
              {messages.back}
            </button>
          )}
          <button
            className={styles.primaryButton}
            type="button"
            disabled={busy || exitBusy}
            onClick={() => void goNext()}
          >
            {busy
              ? messages.saving
              : activeStep === "summary" ? messages.summary.confirm : messages.next}
          </button>
        </div>
      </div>
    </section>
  );
}

"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  v122ProtectionInterviewMessages,
} from "../content/v122-protection-interview-locales";
import {
  normalizeV122ProtectionInterviewInput,
  stepsForV122ProtectionInterview,
  v122ProtectionInterviewSummary,
  type V122ProtectionInterviewAnswers,
  type V122ProtectionInterviewInput,
  type V122ProtectionInterviewStep,
} from "../../lib/v122-protection-interview";
import {
  V118_LOCALE_META,
  V118_LOCALE_VALUES,
  type V118Locale,
} from "../../lib/v118-locale";
import type { V122ProtectionInterviewState } from "../../db/v122-protection-interview";
import styles from "./V118.module.css";
import localStyles from "./V122ProtectionInterview.module.css";

type Choice = { value: string; title: string; text: string };

type SaveResponse = V122ProtectionInterviewState & { error?: string };

const ANSWER_STEP: Record<keyof V122ProtectionInterviewAnswers, V122ProtectionInterviewStep> = {
  safetyNow: "safety_now",
  safeContact: "safe_contact",
  preferredLanguage: "language",
  interviewStatus: "interview_status",
  interviewDate: "interview_date",
  storyOverview: "story_overview",
  firstEvent: "first_event",
  laterEvents: "later_events",
  detentionTorture: "detention_torture",
  detentionTortureDetails: "detention_torture_details",
  actorsReason: "actors_reason",
  stateProtection: "state_protection",
  internalRelocation: "internal_relocation",
  departureRoute: "departure_route",
  returnRisk: "return_risk",
  priorStatements: "prior_statements",
  omissionsContradictions: "omissions_contradictions",
  evidenceWitnesses: "evidence_witnesses",
  sensitiveTopics: "sensitive_topics",
  helpNeeded: "help_needed",
};

const STEP_ANSWER = Object.fromEntries(
  Object.entries(ANSWER_STEP).map(([answer, step]) => [step, answer]),
) as Partial<Record<V122ProtectionInterviewStep, keyof V122ProtectionInterviewAnswers>>;

const TEXT_LIMITS: Partial<Record<keyof V122ProtectionInterviewAnswers, number>> = {
  preferredLanguage: 160,
  storyOverview: 5_000,
  firstEvent: 6_000,
  laterEvents: 8_000,
  detentionTortureDetails: 8_000,
  actorsReason: 5_000,
  stateProtection: 5_000,
  internalRelocation: 5_000,
  departureRoute: 6_000,
  returnRisk: 6_000,
  omissionsContradictions: 6_000,
  evidenceWitnesses: 5_000,
  sensitiveTopics: 5_000,
  helpNeeded: 3_000,
};

const OPTIONAL_STEPS = new Set<V122ProtectionInterviewStep>([
  "interview_date",
  "story_overview",
  "first_event",
  "later_events",
  "detention_torture_details",
  "actors_reason",
  "state_protection",
  "internal_relocation",
  "departure_route",
  "return_risk",
  "omissions_contradictions",
  "evidence_witnesses",
  "sensitive_topics",
  "help_needed",
]);

function choices(
  record: Readonly<Record<string, { readonly title: string; readonly text: string }>> | undefined,
): Choice[] {
  return Object.entries(record ?? {}).map(([value, copy]) => ({ value, ...copy }));
}

function RadioChoices({
  name,
  value,
  choices: items,
  onChange,
}: {
  name: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <div className={styles.choiceGrid}>
      {items.map((choice) => (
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

function answerText(
  step: V122ProtectionInterviewStep,
  value: string,
  messages: ReturnType<typeof v122ProtectionInterviewMessages>,
) {
  return messages.steps[step].options?.[value]?.title ?? value;
}

export default function V122ProtectionInterview({
  initialState,
}: {
  initialState: V122ProtectionInterviewState;
}) {
  const [input, setInput] = useState<V122ProtectionInterviewInput>(() => initialState.input);
  const [status, setStatus] = useState(initialState.status);
  const [caseId, setCaseId] = useState(initialState.caseId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const errorRef = useRef<HTMLDivElement | null>(null);

  const messages = v122ProtectionInterviewMessages(input.locale);
  const localeMeta = V118_LOCALE_META[input.locale];
  const steps = useMemo(() => stepsForV122ProtectionInterview(input), [input]);
  const activeStep = steps.includes(input.currentStep) ? input.currentStep : steps[0];
  const stepIndex = Math.max(0, steps.indexOf(activeStep));
  const currentCopy = messages.steps[activeStep];
  const summary = useMemo(() => v122ProtectionInterviewSummary(input), [input]);
  const progressText = messages.progress
    .replace("{current}", String(stepIndex + 1))
    .replace("{total}", String(steps.length));
  const immediateDanger = input.answers.safetyNow === "yes" || input.answers.safeContact === "no";

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  }

  function updateAnswer<K extends keyof V122ProtectionInterviewAnswers>(
    key: K,
    value: V122ProtectionInterviewAnswers[K],
  ) {
    setInput((current) => normalizeV122ProtectionInterviewInput({
      ...current,
      answers: { ...current.answers, [key]: value },
    }));
    setError("");
    setSaved("");
  }

  async function persist(
    nextStep: V122ProtectionInterviewStep,
    complete = false,
    override?: V122ProtectionInterviewInput,
  ) {
    const nextInput = normalizeV122ProtectionInterviewInput({
      ...(override ?? input),
      currentStep: nextStep,
    });
    if (activeStep === "interview_date"
      && nextInput.answers.interviewDate
      && !/^\d{4}-\d{2}-\d{2}$/.test(nextInput.answers.interviewDate)) {
      showError(messages.saveFailed);
      return false;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/portal/v122/protection-interview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: complete ? "complete" : "save",
          input: nextInput,
        }),
      });
      const data = await response.json() as SaveResponse;
      if (!response.ok) throw new Error(data.error || messages.saveFailed);
      setInput(data.input);
      setStatus(data.status);
      setCaseId(data.caseId);
      setSaved(complete ? "" : messages.saved);
      return true;
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : messages.saveFailed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function goNext() {
    if (activeStep === "summary") {
      await persist("summary", true);
      return;
    }
    const next = steps[stepIndex + 1] ?? "summary";
    await persist(next);
  }

  async function goBack() {
    const previous = steps[Math.max(0, stepIndex - 1)] ?? steps[0];
    await persist(previous);
  }

  async function skipCurrent() {
    const key = STEP_ANSWER[activeStep];
    if (!key) return;
    const next = steps[stepIndex + 1] ?? "summary";
    const nextInput = normalizeV122ProtectionInterviewInput({
      ...input,
      answers: { ...input.answers, [key]: "" },
    });
    await persist(next, false, nextInput);
  }

  async function changeLocale(locale: V118Locale) {
    const nextInput = normalizeV122ProtectionInterviewInput({ ...input, locale });
    setInput(nextInput);
    await persist(activeStep, false, nextInput);
  }

  async function editCompleted() {
    await persist("safety_now", false);
  }

  function renderQuestion() {
    const key = STEP_ANSWER[activeStep];
    if (!key) return null;
    const value = input.answers[key];
    if (currentCopy.options) {
      return (
        <RadioChoices
          name={`v122-${activeStep}`}
          value={value}
          choices={choices(currentCopy.options)}
          onChange={(nextValue) => updateAnswer(key, nextValue as never)}
        />
      );
    }
    if (activeStep === "interview_date") {
      return (
        <label className={styles.field}>
          <span>{currentCopy.title}</span>
          {currentCopy.hint && <small>{currentCopy.hint}</small>}
          <input
            type="date"
            min="1900-01-01"
            max="2200-12-31"
            value={value}
            onChange={(event) => updateAnswer(key, event.target.value as never)}
          />
        </label>
      );
    }
    if (activeStep === "language") {
      return (
        <label className={styles.field}>
          <span>{currentCopy.title}</span>
          <input
            type="text"
            maxLength={TEXT_LIMITS[key]}
            value={value}
            placeholder={currentCopy.placeholder}
            onChange={(event) => updateAnswer(key, event.target.value as never)}
            autoComplete="language"
            autoFocus
          />
        </label>
      );
    }
    return (
      <label className={`${styles.field} ${localStyles.narrativeField}`}>
        <span>{currentCopy.title}</span>
        <textarea
          rows={8}
          maxLength={TEXT_LIMITS[key]}
          value={value}
          placeholder={currentCopy.placeholder}
          onChange={(event) => updateAnswer(key, event.target.value as never)}
          spellCheck
        />
      </label>
    );
  }

  if (status === "completed") {
    return (
      <section
        className={styles.onboardingShell}
        aria-labelledby="v122-completed-title"
        dir={localeMeta.direction}
        lang={localeMeta.htmlLang}
      >
        <div className={`${styles.questionCard} ${localStyles.completedCard}`}>
          <div className={localStyles.completedMark} aria-hidden="true">✓</div>
          <p className={styles.eyebrow}>{messages.eyebrow}</p>
          <h1 id="v122-completed-title">{messages.completedTitle}</h1>
          <p>{messages.completedLead}</p>
          <div className={styles.actions}>
            <button type="button" className={styles.secondaryButton} onClick={() => void editCompleted()} disabled={busy}>
              {busy ? messages.saving : messages.edit}
            </button>
            {caseId && <Link className={styles.primaryButton} href={`/konto/sprawa/${caseId}`}>{messages.openCase}<span aria-hidden="true">→</span></Link>}
            {!caseId && <Link className={styles.primaryButton} href="/konto">{messages.returnAccount}<span aria-hidden="true">→</span></Link>}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      className={styles.onboardingShell}
      aria-labelledby="v122-interview-title"
      dir={localeMeta.direction}
      lang={localeMeta.htmlLang}
    >
      <div className={styles.onboardingIntro}>
        <div className={localStyles.localeBar}>
          <label>
            <span>{messages.languageLabel}</span>
            <select
              value={input.locale}
              onChange={(event) => void changeLocale(event.target.value as V118Locale)}
              disabled={busy}
            >
              {V118_LOCALE_VALUES.map((locale) => (
                <option value={locale} key={locale}>{V118_LOCALE_META[locale].label}</option>
              ))}
            </select>
          </label>
        </div>
        <p className={styles.eyebrow}>{messages.eyebrow}</p>
        <h1 id="v122-interview-title">{messages.title}</h1>
        <p>{messages.lead}</p>
        <div className={styles.trustBox}>
          <span aria-hidden="true">✓</span>
          <div><strong>{messages.privacyTitle}</strong><p>{messages.privacyText}</p></div>
        </div>
        <div className={localStyles.honestyBox}>
          <strong>{messages.honestyTitle}</strong>
          <p>{messages.honestyText}</p>
        </div>
      </div>

      <div className={styles.progress} aria-label={progressText}>
        <span>{progressText}</span>
        <div><i style={{ inlineSize: `${((stepIndex + 1) / steps.length) * 100}%` }} /></div>
      </div>

      <div className={styles.questionCard}>
        {activeStep !== "summary" && (
          <>
            <h2>{currentCopy.title}</h2>
            <p>{currentCopy.lead}</p>
            {renderQuestion()}
            {OPTIONAL_STEPS.has(activeStep) && <p className={styles.unknownHint}>{messages.optional}</p>}
          </>
        )}

        {activeStep === "summary" && (
          <>
            <h2>{messages.summaryTitle}</h2>
            <p>{messages.summaryLead}</p>
            <dl className={styles.summaryList}>
              {(Object.entries(input.answers) as Array<[keyof V122ProtectionInterviewAnswers, string]>)
                .filter(([, value]) => value !== "")
                .map(([key, value]) => {
                  const answerStep = ANSWER_STEP[key];
                  return (
                    <div key={key}>
                      <dt>{messages.steps[answerStep].title}</dt>
                      <dd>{answerText(answerStep, value, messages)}</dd>
                    </div>
                  );
                })}
            </dl>
            <div className={localStyles.missingBox}>
              <strong>{messages.missingTitle}</strong>
              {summary.missingKeys.length ? (
                <ul>
                  {summary.missingKeys.map((key) => {
                    const step = ANSWER_STEP[key as keyof V122ProtectionInterviewAnswers];
                    return <li key={key}>{step ? messages.steps[step].title : key}</li>;
                  })}
                </ul>
              ) : <p>{messages.noMissing}</p>}
            </div>
          </>
        )}

        {immediateDanger && (
          <div className={styles.urgentBox} role="alert">
            <strong aria-hidden="true">!</strong>
            <div><h3>{messages.urgentTitle}</h3><p>{messages.urgentText}</p></div>
          </div>
        )}

        <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
        <div className={styles.savedMessage} aria-live="polite">{saved}</div>
        <div className={styles.actions}>
          {stepIndex > 0 && (
            <button type="button" className={styles.secondaryButton} onClick={() => void goBack()} disabled={busy}>
              {messages.back}
            </button>
          )}
          {OPTIONAL_STEPS.has(activeStep) && activeStep !== "summary" && (
            <button type="button" className={styles.textButton} onClick={() => void skipCurrent()} disabled={busy}>
              {messages.skip}
            </button>
          )}
          {immediateDanger && (
            <Link className={styles.primaryButton} href="/pomoc">{messages.urgentAction}<span aria-hidden="true">→</span></Link>
          )}
          <button
            type="button"
            className={immediateDanger ? styles.secondaryButton : styles.primaryButton}
            onClick={() => void goNext()}
            disabled={busy}
          >
            {busy ? messages.saving : activeStep === "summary" ? messages.complete : messages.next}
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </section>
  );
}

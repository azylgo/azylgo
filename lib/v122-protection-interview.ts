import type { V118NextActionKey, V118OnboardingInput } from "./v118-case-reconstruction";
import {
  isV118Locale,
  resolveV118Locale,
  type V118Locale,
} from "./v118-locale";

export const V122_INTERVIEW_STEP_VALUES = [
  "safety_now",
  "safe_contact",
  "language",
  "interview_status",
  "interview_date",
  "story_overview",
  "first_event",
  "later_events",
  "detention_torture",
  "detention_torture_details",
  "actors_reason",
  "state_protection",
  "internal_relocation",
  "departure_route",
  "return_risk",
  "prior_statements",
  "omissions_contradictions",
  "evidence_witnesses",
  "sensitive_topics",
  "help_needed",
  "summary",
] as const;

export const V122_YES_NO_UNKNOWN_VALUES = ["yes", "no", "unknown"] as const;
export const V122_INTERVIEW_STATUS_VALUES = ["scheduled", "completed", "not_scheduled", "unknown"] as const;
export const V122_TORTURE_VALUES = ["yes", "no", "unknown", "prefer_not_to_answer"] as const;
export const V122_PRIOR_STATEMENT_VALUES = ["none", "application", "interview", "both", "unknown"] as const;

export type V122ProtectionInterviewStep = (typeof V122_INTERVIEW_STEP_VALUES)[number];
export type V122YesNoUnknown = (typeof V122_YES_NO_UNKNOWN_VALUES)[number];
export type V122InterviewStatus = (typeof V122_INTERVIEW_STATUS_VALUES)[number];
export type V122TortureAnswer = (typeof V122_TORTURE_VALUES)[number];
export type V122PriorStatements = (typeof V122_PRIOR_STATEMENT_VALUES)[number];

export type V122ProtectionInterviewAnswers = {
  safetyNow: V122YesNoUnknown;
  safeContact: V122YesNoUnknown;
  preferredLanguage: string;
  interviewStatus: V122InterviewStatus;
  interviewDate: string;
  storyOverview: string;
  firstEvent: string;
  laterEvents: string;
  detentionTorture: V122TortureAnswer;
  detentionTortureDetails: string;
  actorsReason: string;
  stateProtection: string;
  internalRelocation: string;
  departureRoute: string;
  returnRisk: string;
  priorStatements: V122PriorStatements;
  omissionsContradictions: string;
  evidenceWitnesses: string;
  sensitiveTopics: string;
  helpNeeded: string;
};

export type V122ProtectionInterviewInput = {
  locale: V118Locale;
  currentStep: V122ProtectionInterviewStep;
  answers: V122ProtectionInterviewAnswers;
};

export type V122ProtectionInterviewSummary = {
  answerCount: number;
  answeredKeys: string[];
  missingKeys: string[];
  riskSignals: string[];
  reviewLevel: "R3";
  sourceType: "user";
};

const ANSWER_LIMITS: Record<keyof V122ProtectionInterviewAnswers, number> = {
  safetyNow: 32,
  safeContact: 32,
  preferredLanguage: 160,
  interviewStatus: 32,
  interviewDate: 10,
  storyOverview: 5_000,
  firstEvent: 6_000,
  laterEvents: 8_000,
  detentionTorture: 32,
  detentionTortureDetails: 8_000,
  actorsReason: 5_000,
  stateProtection: 5_000,
  internalRelocation: 5_000,
  departureRoute: 6_000,
  returnRisk: 6_000,
  priorStatements: 32,
  omissionsContradictions: 6_000,
  evidenceWitnesses: 5_000,
  sensitiveTopics: 5_000,
  helpNeeded: 3_000,
};

const CHOICE_KEYS = new Set<keyof V122ProtectionInterviewAnswers>([
  "safetyNow",
  "safeContact",
  "interviewStatus",
  "detentionTorture",
  "priorStatements",
]);

function inList<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}

function cleanText(value: unknown, maximum: number) {
  return typeof value === "string"
    ? value
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .trim()
      .slice(0, maximum)
    : "";
}

function validCalendarDate(value: string) {
  if (!value) return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year <= 2200
    && parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

export function defaultV122ProtectionInterviewAnswers(): V122ProtectionInterviewAnswers {
  return {
    safetyNow: "unknown",
    safeContact: "unknown",
    preferredLanguage: "",
    interviewStatus: "unknown",
    interviewDate: "",
    storyOverview: "",
    firstEvent: "",
    laterEvents: "",
    detentionTorture: "unknown",
    detentionTortureDetails: "",
    actorsReason: "",
    stateProtection: "",
    internalRelocation: "",
    departureRoute: "",
    returnRisk: "",
    priorStatements: "unknown",
    omissionsContradictions: "",
    evidenceWitnesses: "",
    sensitiveTopics: "",
    helpNeeded: "",
  };
}

export function defaultV122ProtectionInterviewInput(locale: V118Locale = "pl"): V122ProtectionInterviewInput {
  return {
    locale,
    currentStep: "safety_now",
    answers: defaultV122ProtectionInterviewAnswers(),
  };
}

export function stepsForV122ProtectionInterview(
  input: Pick<V122ProtectionInterviewInput, "answers">,
): V122ProtectionInterviewStep[] {
  const steps: V122ProtectionInterviewStep[] = [
    "safety_now",
    "safe_contact",
    "language",
    "interview_status",
  ];
  if (input.answers.interviewStatus === "scheduled" || input.answers.interviewStatus === "completed") {
    steps.push("interview_date");
  }
  steps.push(
    "story_overview",
    "first_event",
    "later_events",
    "detention_torture",
  );
  if (input.answers.detentionTorture === "yes") steps.push("detention_torture_details");
  steps.push(
    "actors_reason",
    "state_protection",
    "internal_relocation",
    "departure_route",
    "return_risk",
    "prior_statements",
  );
  if (["application", "interview", "both"].includes(input.answers.priorStatements)) {
    steps.push("omissions_contradictions");
  }
  steps.push("evidence_witnesses", "sensitive_topics", "help_needed", "summary");
  return steps;
}

export function normalizeV122ProtectionInterviewInput(
  input: V122ProtectionInterviewInput,
): V122ProtectionInterviewInput {
  const defaults = defaultV122ProtectionInterviewAnswers();
  const answers = { ...defaults, ...input.answers };
  const normalized: V122ProtectionInterviewAnswers = {
    safetyNow: inList(V122_YES_NO_UNKNOWN_VALUES, answers.safetyNow) ? answers.safetyNow : "unknown",
    safeContact: inList(V122_YES_NO_UNKNOWN_VALUES, answers.safeContact) ? answers.safeContact : "unknown",
    preferredLanguage: cleanText(answers.preferredLanguage, ANSWER_LIMITS.preferredLanguage),
    interviewStatus: inList(V122_INTERVIEW_STATUS_VALUES, answers.interviewStatus) ? answers.interviewStatus : "unknown",
    interviewDate: cleanText(answers.interviewDate, ANSWER_LIMITS.interviewDate),
    storyOverview: cleanText(answers.storyOverview, ANSWER_LIMITS.storyOverview),
    firstEvent: cleanText(answers.firstEvent, ANSWER_LIMITS.firstEvent),
    laterEvents: cleanText(answers.laterEvents, ANSWER_LIMITS.laterEvents),
    detentionTorture: inList(V122_TORTURE_VALUES, answers.detentionTorture) ? answers.detentionTorture : "unknown",
    detentionTortureDetails: cleanText(answers.detentionTortureDetails, ANSWER_LIMITS.detentionTortureDetails),
    actorsReason: cleanText(answers.actorsReason, ANSWER_LIMITS.actorsReason),
    stateProtection: cleanText(answers.stateProtection, ANSWER_LIMITS.stateProtection),
    internalRelocation: cleanText(answers.internalRelocation, ANSWER_LIMITS.internalRelocation),
    departureRoute: cleanText(answers.departureRoute, ANSWER_LIMITS.departureRoute),
    returnRisk: cleanText(answers.returnRisk, ANSWER_LIMITS.returnRisk),
    priorStatements: inList(V122_PRIOR_STATEMENT_VALUES, answers.priorStatements) ? answers.priorStatements : "unknown",
    omissionsContradictions: cleanText(answers.omissionsContradictions, ANSWER_LIMITS.omissionsContradictions),
    evidenceWitnesses: cleanText(answers.evidenceWitnesses, ANSWER_LIMITS.evidenceWitnesses),
    sensitiveTopics: cleanText(answers.sensitiveTopics, ANSWER_LIMITS.sensitiveTopics),
    helpNeeded: cleanText(answers.helpNeeded, ANSWER_LIMITS.helpNeeded),
  };

  if (normalized.interviewStatus !== "scheduled" && normalized.interviewStatus !== "completed") {
    normalized.interviewDate = "";
  }
  if (normalized.detentionTorture !== "yes") normalized.detentionTortureDetails = "";
  if (!["application", "interview", "both"].includes(normalized.priorStatements)) {
    normalized.omissionsContradictions = "";
  }

  const provisional = {
    locale: resolveV118Locale(input.locale),
    currentStep: inList(V122_INTERVIEW_STEP_VALUES, input.currentStep) ? input.currentStep : "safety_now",
    answers: normalized,
  } satisfies V122ProtectionInterviewInput;
  const steps = stepsForV122ProtectionInterview(provisional);
  return {
    ...provisional,
    currentStep: steps.includes(provisional.currentStep) ? provisional.currentStep : steps[0],
  };
}

export function parseV122ProtectionInterviewInput(value: unknown): V122ProtectionInterviewInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Nieprawidłowy formularz.");
  }
  const record = value as Record<string, unknown>;
  if (!isV118Locale(record.locale)) throw new TypeError("Nieprawidłowy język.");
  if (!inList(V122_INTERVIEW_STEP_VALUES, record.currentStep)) throw new TypeError("Nieprawidłowy krok.");
  if (!record.answers || typeof record.answers !== "object" || Array.isArray(record.answers)) {
    throw new TypeError("Nieprawidłowe odpowiedzi.");
  }
  const rawAnswers = record.answers as Record<string, unknown>;
  const choiceValidators: Partial<Record<keyof V122ProtectionInterviewAnswers, readonly string[]>> = {
    safetyNow: V122_YES_NO_UNKNOWN_VALUES,
    safeContact: V122_YES_NO_UNKNOWN_VALUES,
    interviewStatus: V122_INTERVIEW_STATUS_VALUES,
    detentionTorture: V122_TORTURE_VALUES,
    priorStatements: V122_PRIOR_STATEMENT_VALUES,
  };
  const allowedKeys = new Set(Object.keys(defaultV122ProtectionInterviewAnswers()));
  if (Object.keys(rawAnswers).some((key) => !allowedKeys.has(key))) {
    throw new TypeError("Formularz zawiera nieznane pole.");
  }
  for (const [key, value] of Object.entries(rawAnswers)) {
    if (typeof value !== "string") throw new TypeError("Odpowiedź ma nieprawidłowy format.");
    const typedKey = key as keyof V122ProtectionInterviewAnswers;
    const choiceValues = choiceValidators[typedKey];
    if (choiceValues && !choiceValues.includes(value)) {
      throw new TypeError("Formularz zawiera nieprawidłową odpowiedź.");
    }
    if (!CHOICE_KEYS.has(typedKey) && value.length > ANSWER_LIMITS[typedKey]) {
      throw new TypeError("Jedna z odpowiedzi jest zbyt długa.");
    }
  }
  const input = normalizeV122ProtectionInterviewInput({
    locale: record.locale,
    currentStep: record.currentStep,
    answers: { ...defaultV122ProtectionInterviewAnswers(), ...rawAnswers } as V122ProtectionInterviewAnswers,
  });
  if (!validCalendarDate(input.answers.interviewDate)) throw new TypeError("Sprawdź datę interview.");
  return input;
}

export function v122ProtectionInterviewSummary(
  inputValue: V122ProtectionInterviewInput,
): V122ProtectionInterviewSummary {
  const input = normalizeV122ProtectionInterviewInput(inputValue);
  const entries = Object.entries(input.answers) as Array<[keyof V122ProtectionInterviewAnswers, string]>;
  const answeredKeys = entries
    .filter(([, value]) => value !== "" && value !== "unknown")
    .map(([key]) => key);
  const missingKeys: string[] = [];
  if (!input.answers.preferredLanguage) missingKeys.push("preferredLanguage");
  if (!input.answers.storyOverview && !input.answers.firstEvent && !input.answers.laterEvents) {
    missingKeys.push("storyOverview");
  }
  if (!input.answers.returnRisk) missingKeys.push("returnRisk");
  if (!input.answers.helpNeeded) missingKeys.push("helpNeeded");
  if (["scheduled", "completed"].includes(input.answers.interviewStatus) && !input.answers.interviewDate) {
    missingKeys.push("interviewDate");
  }
  if (input.answers.detentionTorture === "yes" && !input.answers.detentionTortureDetails) {
    missingKeys.push("detentionTortureDetails");
  }
  if (["application", "interview", "both"].includes(input.answers.priorStatements)
    && !input.answers.omissionsContradictions) {
    missingKeys.push("omissionsContradictions");
  }

  const riskSignals: string[] = [];
  if (input.answers.safetyNow === "yes") riskSignals.push("immediate_danger_reported");
  if (input.answers.safeContact === "no") riskSignals.push("unsafe_contact_reported");
  if (input.answers.detentionTorture === "yes") riskSignals.push("detention_or_torture_reported");
  if (input.answers.returnRisk) riskSignals.push("return_risk_reported");
  if (input.answers.omissionsContradictions) riskSignals.push("prior_statement_issue_reported");
  if (input.answers.interviewStatus === "scheduled") riskSignals.push("interview_scheduled_reported");

  return {
    answerCount: answeredKeys.length,
    answeredKeys,
    missingKeys: [...new Set(missingKeys)],
    riskSignals: [...new Set(riskSignals)],
    reviewLevel: "R3",
    sourceType: "user",
  };
}

export function protectionInterviewApplies(
  onboarding: Pick<V118OnboardingInput, "applicationStatus" | "protectionStage"> | null | undefined,
) {
  return Boolean(onboarding
    && onboarding.applicationStatus === "accepted"
    && ["before_interview", "after_interview_waiting_decision"].includes(onboarding.protectionStage));
}

export function protectionInterviewShouldLead(
  onboarding: Pick<V118OnboardingInput, "applicationStatus" | "protectionStage" | "location" | "urgentFlags"> | null | undefined,
  nextAction: V118NextActionKey,
) {
  return Boolean(
    protectionInterviewApplies(onboarding)
    && onboarding?.location !== "detained"
    && onboarding?.urgentFlags.length === 0
    && nextAction !== "emergency_help",
  );
}

import {
  benefitsQuestionApplies,
  normalizeConditionalAnswers,
  type V118OnboardingInput,
} from "./v118-case-reconstruction";
import {
  resolveV118Locale,
  type V118Locale,
} from "./v118-locale";
import { V122_LEGAL_URGENT_FLAGS } from "./v122-legal-core";

export const V118_BENEFIT_APPLICATION_STATUSES = [
  "not_applicable",
  "not_submitted",
  "submitted",
  "unknown",
] as const;

export const V118_BENEFIT_PAYMENT_STATUSES = [
  "not_applicable",
  "receiving_now",
  "received_before",
  "never_received",
  "stopped",
  "unknown",
] as const;

export const V118_TRI_STATE_WITH_NA = ["not_applicable", "yes", "no", "unknown"] as const;

export type V118BenefitApplicationStatus = (typeof V118_BENEFIT_APPLICATION_STATUSES)[number];
export type V118BenefitPaymentStatus = (typeof V118_BENEFIT_PAYMENT_STATUSES)[number];
export type V118TriStateWithNa = (typeof V118_TRI_STATE_WITH_NA)[number];

export type V118OnboardingDraftInput = V118OnboardingInput & {
  locale: V118Locale;
  benefitApplicationStatus: V118BenefitApplicationStatus;
  benefitPaymentStatus: V118BenefitPaymentStatus;
  benefitLastPaymentDate: string;
  benefitAddressChanged: V118TriStateWithNa;
  benefitAuthorityNotified: V118TriStateWithNa;
};

const LEGAL_URGENT_FLAGS = new Set<string>(V122_LEGAL_URGENT_FLAGS);

function inList<T extends readonly string[]>(list: T, value: unknown): value is T[number] {
  return typeof value === "string" && list.includes(value as T[number]);
}

function safeDate(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function benefitApplicationFromLegacy(status: V118OnboardingInput["benefitStatus"]): V118BenefitApplicationStatus {
  if (status === "not_applicable") return "not_applicable";
  if (status === "not_applied") return "not_submitted";
  if (status === "unknown") return "unknown";
  return "submitted";
}

function benefitPaymentFromLegacy(status: V118OnboardingInput["benefitStatus"]): V118BenefitPaymentStatus {
  if (status === "receiving") return "receiving_now";
  if (status === "stopped") return "stopped";
  if (status === "applied_waiting") return "unknown";
  return "not_applicable";
}

export function onboardingDraftFromBase(
  input: V118OnboardingInput,
  locale: V118Locale = "pl",
): V118OnboardingDraftInput {
  return normalizeV118OnboardingDraft({
    ...input,
    locale,
    benefitApplicationStatus: benefitApplicationFromLegacy(input.benefitStatus),
    benefitPaymentStatus: benefitPaymentFromLegacy(input.benefitStatus),
    benefitLastPaymentDate: "",
    benefitAddressChanged: "not_applicable",
    benefitAuthorityNotified: "not_applicable",
  });
}

export function legacyBenefitStatus(input: Pick<
  V118OnboardingDraftInput,
  "benefitApplicationStatus" | "benefitPaymentStatus"
>): V118OnboardingInput["benefitStatus"] {
  if (input.benefitApplicationStatus === "not_applicable") return "not_applicable";
  if (input.benefitApplicationStatus === "not_submitted") return "not_applied";
  if (input.benefitApplicationStatus === "unknown") return "unknown";
  if (input.benefitPaymentStatus === "receiving_now") return "receiving";
  if (input.benefitPaymentStatus === "stopped") return "stopped";
  return "applied_waiting";
}

export function normalizeV118OnboardingDraft(input: V118OnboardingDraftInput): V118OnboardingDraftInput {
  const next: V118OnboardingDraftInput = {
    ...input,
    locale: resolveV118Locale(input.locale),
    urgentFlags: input.urgentFlags.filter((flag) => LEGAL_URGENT_FLAGS.has(flag)),
    benefitApplicationStatus: inList(V118_BENEFIT_APPLICATION_STATUSES, input.benefitApplicationStatus)
      ? input.benefitApplicationStatus
      : "not_applicable",
    benefitPaymentStatus: inList(V118_BENEFIT_PAYMENT_STATUSES, input.benefitPaymentStatus)
      ? input.benefitPaymentStatus
      : "not_applicable",
    benefitLastPaymentDate: safeDate(input.benefitLastPaymentDate),
    benefitAddressChanged: inList(V118_TRI_STATE_WITH_NA, input.benefitAddressChanged)
      ? input.benefitAddressChanged
      : "not_applicable",
    benefitAuthorityNotified: inList(V118_TRI_STATE_WITH_NA, input.benefitAuthorityNotified)
      ? input.benefitAuthorityNotified
      : "not_applicable",
  };

  if (!benefitsQuestionApplies(next)) {
    next.benefitApplicationStatus = "not_applicable";
    next.benefitPaymentStatus = "not_applicable";
    next.benefitLastPaymentDate = "";
    next.benefitAddressChanged = "not_applicable";
    next.benefitAuthorityNotified = "not_applicable";
  } else if (next.benefitApplicationStatus !== "submitted") {
    next.benefitPaymentStatus = "not_applicable";
    next.benefitLastPaymentDate = "";
    next.benefitAddressChanged = "not_applicable";
    next.benefitAuthorityNotified = "not_applicable";
  } else if (next.benefitPaymentStatus !== "stopped") {
    next.benefitLastPaymentDate = "";
    next.benefitAddressChanged = "not_applicable";
    next.benefitAuthorityNotified = "not_applicable";
  } else if (next.benefitAddressChanged !== "yes") {
    next.benefitAuthorityNotified = "not_applicable";
  }

  next.benefitStatus = legacyBenefitStatus(next);
  return {
    ...normalizeConditionalAnswers(next),
    locale: next.locale,
    urgentFlags: next.urgentFlags,
    benefitApplicationStatus: next.benefitApplicationStatus,
    benefitPaymentStatus: next.benefitPaymentStatus,
    benefitLastPaymentDate: next.benefitLastPaymentDate,
    benefitAddressChanged: next.benefitAddressChanged,
    benefitAuthorityNotified: next.benefitAuthorityNotified,
  };
}

export function parseV118OnboardingDraft(value: unknown): V118OnboardingDraftInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Nieprawidłowy formularz.");
  }
  const record = value as Record<string, unknown>;
  const base = record as unknown as V118OnboardingInput;
  if (!inList(V118_BENEFIT_APPLICATION_STATUSES, record.benefitApplicationStatus)
    || !inList(V118_BENEFIT_PAYMENT_STATUSES, record.benefitPaymentStatus)
    || !inList(V118_TRI_STATE_WITH_NA, record.benefitAddressChanged)
    || !inList(V118_TRI_STATE_WITH_NA, record.benefitAuthorityNotified)) {
    throw new TypeError("Formularz zawiera nieprawidłową odpowiedź.");
  }
  return normalizeV118OnboardingDraft({
    ...base,
    locale: resolveV118Locale(record.locale),
    benefitApplicationStatus: record.benefitApplicationStatus,
    benefitPaymentStatus: record.benefitPaymentStatus,
    benefitLastPaymentDate: safeDate(record.benefitLastPaymentDate),
    benefitAddressChanged: record.benefitAddressChanged,
    benefitAuthorityNotified: record.benefitAuthorityNotified,
  });
}

export function validateCompletedV118OnboardingDraft(input: V118OnboardingDraftInput) {
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) errors.push("birthDate");
  if (input.nationality.trim().length < 2) errors.push("nationality");
  if (benefitsQuestionApplies(input)) {
    if (input.benefitApplicationStatus === "not_applicable") errors.push("benefitApplicationStatus");
    if (input.benefitApplicationStatus === "submitted"
      && input.benefitPaymentStatus === "not_applicable") errors.push("benefitPaymentStatus");
    if (input.benefitPaymentStatus === "stopped"
      && input.benefitAddressChanged === "not_applicable") errors.push("benefitAddressChanged");
    if (input.benefitPaymentStatus === "stopped"
      && input.benefitAddressChanged === "yes"
      && input.benefitAuthorityNotified === "not_applicable") errors.push("benefitAuthorityNotified");
  }
  return errors;
}

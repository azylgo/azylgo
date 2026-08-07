export const V118_LOCATION_VALUES = ["unknown", "at_liberty", "detained", "recently_released"] as const;
export const V118_APPLICATION_VALUES = ["unknown", "not_applied", "intent_not_accepted", "accepted"] as const;
export const V118_PROTECTION_STAGE_VALUES = [
  "unknown",
  "before_interview",
  "after_interview_waiting_decision",
  "positive_decision",
  "negative_decision",
  "appeal",
  "judicial_review",
  "closed_or_discontinued",
  "subsequent_application",
] as const;
export const V118_ACCOMMODATION_VALUES = ["unknown", "open_centre", "outside_centre", "no_stable_place", "other"] as const;
export const V118_BENEFIT_VALUES = [
  "not_applicable",
  "unknown",
  "not_applied",
  "applied_waiting",
  "receiving",
  "never_paid",
  "stopped",
] as const;
export const V118_BENEFIT_APPLICATION_VALUES = ["not_applicable", "unknown", "not_applied", "applied"] as const;
export const V118_BENEFIT_PAYMENT_VALUES = [
  "not_applicable",
  "unknown",
  "receiving",
  "received_before",
  "never_paid",
  "stopped",
] as const;
export const V118_YES_NO_UNKNOWN_VALUES = ["not_applicable", "unknown", "yes", "no"] as const;
export const V118_LAWYER_VALUES = ["unknown", "none", "has_lawyer", "lost_contact"] as const;
export const V118_ID_DOCUMENT_VALUES = ["unknown", "have_current", "expiring", "expired", "lost", "taken", "add_later", "none"] as const;
export const V118_URGENT_FLAGS = [
  "immediate_danger",
  "urgent_medical",
  "self_harm_risk",
  "removal_or_transfer_soon",
  "deadline_or_letter",
  "no_safe_place_tonight",
  "no_food_or_transport",
  "violence_or_threat",
  "documents_taken",
] as const;

export type V118Location = (typeof V118_LOCATION_VALUES)[number];
export type V118ApplicationStatus = (typeof V118_APPLICATION_VALUES)[number];
export type V118ProtectionStage = (typeof V118_PROTECTION_STAGE_VALUES)[number];
export type V118Accommodation = (typeof V118_ACCOMMODATION_VALUES)[number];
export type V118BenefitStatus = (typeof V118_BENEFIT_VALUES)[number];
export type V118BenefitApplicationStatus = (typeof V118_BENEFIT_APPLICATION_VALUES)[number];
export type V118BenefitPaymentStatus = (typeof V118_BENEFIT_PAYMENT_VALUES)[number];
export type V118YesNoUnknown = (typeof V118_YES_NO_UNKNOWN_VALUES)[number];
export type V118LawyerStatus = (typeof V118_LAWYER_VALUES)[number];
export type V118IdDocumentStatus = (typeof V118_ID_DOCUMENT_VALUES)[number];
export type V118UrgentFlag = (typeof V118_URGENT_FLAGS)[number];
export type V118ReviewLevel = "R1" | "R2" | "R3";
export type V118Confidence = "unknown" | "low" | "medium" | "high" | "verified";
export type V118SourceType = "user" | "document" | "ocr" | "system" | "reviewer";
export type V118NextActionKey =
  | "emergency_help"
  | "upload_all_documents"
  | "upload_decision_and_delivery"
  | "add_identity_document"
  | "prepare_interview"
  | "check_outside_centre_money"
  | "wait_for_review"
  | "review_case_map";

export type V118OnboardingInput = {
  birthDate: string;
  nationality: string;
  location: V118Location;
  applicationStatus: V118ApplicationStatus;
  protectionStage: V118ProtectionStage;
  accommodation: V118Accommodation;
  benefitStatus: V118BenefitStatus;
  benefitApplicationStatus?: V118BenefitApplicationStatus;
  benefitPaymentStatus?: V118BenefitPaymentStatus;
  householdSize: number | null;
  benefitLastPaymentDate?: string;
  benefitAddressChanged?: V118YesNoUnknown;
  benefitAddressNotified?: V118YesNoUnknown;
  lawyerStatus: V118LawyerStatus;
  lawyerDetails: string;
  urgentFlags: V118UrgentFlag[];
  idDocumentStatus: V118IdDocumentStatus;
  currentStep: string;
};

export type V118ObservationSeed = {
  key: string;
  value: string | number | boolean | string[] | null;
  sourceType: V118SourceType;
  confidence: V118Confidence;
  reviewLevel: V118ReviewLevel;
};

export type V118ProceedingCandidateSeed = {
  candidateKey: string;
  kind: "international_protection" | "protection_intent_not_registered" | "detention" | "return_or_transfer" | "administrative_court";
  stage: string;
  confidence: V118Confidence;
  reviewLevel: V118ReviewLevel;
  reasonKeys: string[];
};

export type V118CoarseContext = {
  currentLocation: "unknown" | "at_liberty" | "detained";
  protectionStatus: "unknown" | "in_procedure" | "not_in_procedure";
};

type ResolvedBenefitFields = {
  applicationStatus: V118BenefitApplicationStatus;
  paymentStatus: V118BenefitPaymentStatus;
  lastPaymentDate: string;
  addressChanged: V118YesNoUnknown;
  addressNotified: V118YesNoUnknown;
};

const ACTIVE_PROTECTION_STAGES = new Set<V118ProtectionStage>([
  "unknown",
  "before_interview",
  "after_interview_waiting_decision",
  "negative_decision",
  "appeal",
  "judicial_review",
  "subsequent_application",
]);

function inSet<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

export function isV118Location(value: unknown): value is V118Location {
  return inSet(V118_LOCATION_VALUES, value);
}
export function isV118ApplicationStatus(value: unknown): value is V118ApplicationStatus {
  return inSet(V118_APPLICATION_VALUES, value);
}
export function isV118ProtectionStage(value: unknown): value is V118ProtectionStage {
  return inSet(V118_PROTECTION_STAGE_VALUES, value);
}
export function isV118Accommodation(value: unknown): value is V118Accommodation {
  return inSet(V118_ACCOMMODATION_VALUES, value);
}
export function isV118BenefitStatus(value: unknown): value is V118BenefitStatus {
  return inSet(V118_BENEFIT_VALUES, value);
}
export function isV118BenefitApplicationStatus(value: unknown): value is V118BenefitApplicationStatus {
  return inSet(V118_BENEFIT_APPLICATION_VALUES, value);
}
export function isV118BenefitPaymentStatus(value: unknown): value is V118BenefitPaymentStatus {
  return inSet(V118_BENEFIT_PAYMENT_VALUES, value);
}
export function isV118YesNoUnknown(value: unknown): value is V118YesNoUnknown {
  return inSet(V118_YES_NO_UNKNOWN_VALUES, value);
}
export function isV118LawyerStatus(value: unknown): value is V118LawyerStatus {
  return inSet(V118_LAWYER_VALUES, value);
}
export function isV118IdDocumentStatus(value: unknown): value is V118IdDocumentStatus {
  return inSet(V118_ID_DOCUMENT_VALUES, value);
}
export function isV118UrgentFlag(value: unknown): value is V118UrgentFlag {
  return inSet(V118_URGENT_FLAGS, value);
}

export function isValidPastDate(value: string, now = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return year >= 1900
    && parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
    && parsed.getTime() <= today;
}

function resolvedBenefitFields(input: V118OnboardingInput): ResolvedBenefitFields {
  if (input.benefitApplicationStatus && input.benefitPaymentStatus) {
    return {
      applicationStatus: input.benefitApplicationStatus,
      paymentStatus: input.benefitPaymentStatus,
      lastPaymentDate: input.benefitLastPaymentDate ?? "",
      addressChanged: input.benefitAddressChanged ?? "not_applicable",
      addressNotified: input.benefitAddressNotified ?? "not_applicable",
    };
  }

  switch (input.benefitStatus) {
    case "unknown":
      return { applicationStatus: "unknown", paymentStatus: "not_applicable", lastPaymentDate: "", addressChanged: "not_applicable", addressNotified: "not_applicable" };
    case "not_applied":
      return { applicationStatus: "not_applied", paymentStatus: "not_applicable", lastPaymentDate: "", addressChanged: "not_applicable", addressNotified: "not_applicable" };
    case "applied_waiting":
      return { applicationStatus: "applied", paymentStatus: "unknown", lastPaymentDate: "", addressChanged: "not_applicable", addressNotified: "not_applicable" };
    case "receiving":
      return { applicationStatus: "applied", paymentStatus: "receiving", lastPaymentDate: "", addressChanged: "not_applicable", addressNotified: "not_applicable" };
    case "never_paid":
      return { applicationStatus: "applied", paymentStatus: "never_paid", lastPaymentDate: "", addressChanged: "not_applicable", addressNotified: "not_applicable" };
    case "stopped":
      return { applicationStatus: "applied", paymentStatus: "stopped", lastPaymentDate: "", addressChanged: "unknown", addressNotified: "not_applicable" };
    default:
      return { applicationStatus: "not_applicable", paymentStatus: "not_applicable", lastPaymentDate: "", addressChanged: "not_applicable", addressNotified: "not_applicable" };
  }
}

function legacyBenefitStatus(
  applicationStatus: V118BenefitApplicationStatus,
  paymentStatus: V118BenefitPaymentStatus,
): V118BenefitStatus {
  if (applicationStatus === "not_applicable") return "not_applicable";
  if (applicationStatus === "unknown") return "unknown";
  if (applicationStatus === "not_applied") return "not_applied";
  if (paymentStatus === "receiving") return "receiving";
  if (paymentStatus === "never_paid") return "never_paid";
  if (paymentStatus === "stopped" || paymentStatus === "received_before") return "stopped";
  return "applied_waiting";
}

export function benefitsQuestionApplies(input: Pick<V118OnboardingInput, "location" | "applicationStatus" | "protectionStage" | "accommodation">) {
  const atLiberty = input.location === "at_liberty" || input.location === "recently_released";
  return atLiberty
    && input.applicationStatus === "accepted"
    && ACTIVE_PROTECTION_STAGES.has(input.protectionStage)
    && input.accommodation === "outside_centre";
}

export function benefitPaymentQuestionApplies(input: V118OnboardingInput) {
  return benefitsQuestionApplies(input) && resolvedBenefitFields(input).applicationStatus === "applied";
}

export function benefitHouseholdQuestionApplies(input: V118OnboardingInput) {
  return benefitPaymentQuestionApplies(input);
}

export function benefitStoppedDetailsApply(input: V118OnboardingInput) {
  return benefitPaymentQuestionApplies(input) && resolvedBenefitFields(input).paymentStatus === "stopped";
}

export function benefitAddressNotificationQuestionApplies(input: V118OnboardingInput) {
  return benefitStoppedDetailsApply(input) && resolvedBenefitFields(input).addressChanged === "yes";
}

export function lawyerQuestionApplies(input: Pick<V118OnboardingInput, "location" | "applicationStatus" | "protectionStage" | "urgentFlags">) {
  return input.location === "detained"
    || input.applicationStatus === "intent_not_accepted"
    || input.protectionStage === "negative_decision"
    || input.protectionStage === "appeal"
    || input.protectionStage === "judicial_review"
    || input.protectionStage === "subsequent_application"
    || input.urgentFlags.includes("removal_or_transfer_soon")
    || input.urgentFlags.includes("deadline_or_letter");
}

export function normalizeConditionalAnswers(input: V118OnboardingInput): V118OnboardingInput {
  const moneyApplies = benefitsQuestionApplies(input);
  const resolved = resolvedBenefitFields(input);
  const applicationStatus: V118BenefitApplicationStatus = moneyApplies
    ? resolved.applicationStatus
    : "not_applicable";
  const paymentStatus: V118BenefitPaymentStatus = moneyApplies && applicationStatus === "applied"
    ? resolved.paymentStatus
    : "not_applicable";
  const paymentsStopped = paymentStatus === "stopped";
  const addressChanged: V118YesNoUnknown = paymentsStopped
    ? resolved.addressChanged
    : "not_applicable";
  const addressNotified: V118YesNoUnknown = paymentsStopped && addressChanged === "yes"
    ? resolved.addressNotified
    : "not_applicable";

  return {
    ...input,
    birthDate: input.birthDate.trim().slice(0, 10),
    nationality: input.nationality.trim().slice(0, 80),
    protectionStage: input.applicationStatus === "accepted" ? input.protectionStage : "unknown",
    accommodation: input.location === "detained" ? "unknown" : input.accommodation,
    benefitStatus: legacyBenefitStatus(applicationStatus, paymentStatus),
    benefitApplicationStatus: applicationStatus,
    benefitPaymentStatus: paymentStatus,
    householdSize: moneyApplies && applicationStatus === "applied" ? input.householdSize : null,
    benefitLastPaymentDate: paymentsStopped ? resolved.lastPaymentDate.trim().slice(0, 10) : "",
    benefitAddressChanged: addressChanged,
    benefitAddressNotified: addressNotified,
    lawyerStatus: lawyerQuestionApplies(input) ? input.lawyerStatus : "unknown",
    lawyerDetails: lawyerQuestionApplies(input) ? input.lawyerDetails.trim().slice(0, 1000) : "",
    urgentFlags: [...new Set(input.urgentFlags.filter(isV118UrgentFlag))],
    currentStep: input.currentStep.trim().slice(0, 64) || "urgent",
  };
}

export function validateV118Onboarding(input: V118OnboardingInput, final = false) {
  const errors: string[] = [];
  if ((final || input.birthDate) && !isValidPastDate(input.birthDate)) errors.push("birthDate");
  if ((final || input.nationality) && input.nationality.trim().length < 2) errors.push("nationality");
  if (!isV118Location(input.location)) errors.push("location");
  if (!isV118ApplicationStatus(input.applicationStatus)) errors.push("applicationStatus");
  if (!isV118ProtectionStage(input.protectionStage)) errors.push("protectionStage");
  if (!isV118Accommodation(input.accommodation)) errors.push("accommodation");
  if (!isV118BenefitStatus(input.benefitStatus)) errors.push("benefitStatus");
  if (input.benefitApplicationStatus !== undefined && !isV118BenefitApplicationStatus(input.benefitApplicationStatus)) {
    errors.push("benefitApplicationStatus");
  }
  if (input.benefitPaymentStatus !== undefined && !isV118BenefitPaymentStatus(input.benefitPaymentStatus)) {
    errors.push("benefitPaymentStatus");
  }
  if (input.benefitAddressChanged !== undefined && !isV118YesNoUnknown(input.benefitAddressChanged)) {
    errors.push("benefitAddressChanged");
  }
  if (input.benefitAddressNotified !== undefined && !isV118YesNoUnknown(input.benefitAddressNotified)) {
    errors.push("benefitAddressNotified");
  }
  if (!isV118LawyerStatus(input.lawyerStatus)) errors.push("lawyerStatus");
  if (!isV118IdDocumentStatus(input.idDocumentStatus)) errors.push("idDocumentStatus");
  if (input.urgentFlags.some((flag) => !isV118UrgentFlag(flag))) errors.push("urgentFlags");
  if (input.householdSize !== null && (!Number.isInteger(input.householdSize) || input.householdSize < 1 || input.householdSize > 20)) {
    errors.push("householdSize");
  }
  const normalized = normalizeConditionalAnswers(input);
  if (normalized.benefitLastPaymentDate && !isValidPastDate(normalized.benefitLastPaymentDate)) {
    errors.push("benefitLastPaymentDate");
  }
  if (input.lawyerDetails.length > 1000) errors.push("lawyerDetails");
  return [...new Set(errors)];
}

export function coarseContextFromOnboarding(input: V118OnboardingInput): V118CoarseContext {
  const currentLocation: V118CoarseContext["currentLocation"] = input.location === "detained"
    ? "detained"
    : input.location === "at_liberty" || input.location === "recently_released"
      ? "at_liberty"
      : "unknown";

  let protectionStatus: V118CoarseContext["protectionStatus"] = "unknown";
  if (input.applicationStatus === "accepted") {
    protectionStatus = input.protectionStage === "positive_decision" || input.protectionStage === "closed_or_discontinued"
      ? "not_in_procedure"
      : "in_procedure";
  } else if (input.applicationStatus === "not_applied" || input.applicationStatus === "intent_not_accepted") {
    protectionStatus = "not_in_procedure";
  }
  return { currentLocation, protectionStatus };
}

function reviewLevelForObservation(key: string, input: V118OnboardingInput): V118ReviewLevel {
  if (key.startsWith("urgent.")
    || key === "application.status" && input.applicationStatus === "intent_not_accepted"
    || key === "protection.stage" && ["negative_decision", "appeal", "judicial_review", "subsequent_application"].includes(input.protectionStage)
    || key === "location.current" && input.location === "detained") return "R3";
  if (key.startsWith("procedure.") || key.startsWith("protection.") || key.startsWith("application.")) return "R2";
  return "R1";
}

export function observationsFromOnboarding(inputValue: V118OnboardingInput): V118ObservationSeed[] {
  const input = normalizeConditionalAnswers(inputValue);
  const values: Array<[string, V118ObservationSeed["value"], V118Confidence]> = [
    ["person.birth_date", input.birthDate || null, input.birthDate ? "medium" : "unknown"],
    ["person.nationality", input.nationality || null, input.nationality ? "medium" : "unknown"],
    ["location.current", input.location, input.location === "unknown" ? "unknown" : "medium"],
    ["application.status", input.applicationStatus, input.applicationStatus === "unknown" ? "unknown" : "medium"],
    ["protection.stage", input.protectionStage, input.protectionStage === "unknown" ? "unknown" : "low"],
    ["accommodation.current", input.accommodation, input.accommodation === "unknown" ? "unknown" : "medium"],
    ["outside_centre_money.status", input.benefitStatus, input.benefitStatus === "unknown" ? "unknown" : "medium"],
    ["outside_centre_money.application_status", input.benefitApplicationStatus ?? "not_applicable", input.benefitApplicationStatus === "unknown" ? "unknown" : "medium"],
    ["outside_centre_money.payment_status", input.benefitPaymentStatus ?? "not_applicable", input.benefitPaymentStatus === "unknown" ? "unknown" : "medium"],
    ["household.size", input.householdSize, input.householdSize === null ? "unknown" : "medium"],
    ["outside_centre_money.last_payment_date", input.benefitLastPaymentDate || null, input.benefitLastPaymentDate ? "medium" : "unknown"],
    ["outside_centre_money.address_changed", input.benefitAddressChanged ?? "not_applicable", input.benefitAddressChanged === "unknown" ? "unknown" : "medium"],
    ["outside_centre_money.address_notified", input.benefitAddressNotified ?? "not_applicable", input.benefitAddressNotified === "unknown" ? "unknown" : "medium"],
    ["lawyer.status", input.lawyerStatus, input.lawyerStatus === "unknown" ? "unknown" : "medium"],
    ["lawyer.details", input.lawyerDetails || null, input.lawyerDetails ? "low" : "unknown"],
    ["identity_document.status", input.idDocumentStatus, input.idDocumentStatus === "unknown" ? "unknown" : "medium"],
    ["urgent.flags", input.urgentFlags, input.urgentFlags.length ? "medium" : "low"],
  ];
  return values.map(([key, value, confidence]) => ({
    key,
    value,
    sourceType: "user",
    confidence,
    reviewLevel: reviewLevelForObservation(key, input),
  }));
}

export function proceedingCandidatesFromOnboarding(inputValue: V118OnboardingInput): V118ProceedingCandidateSeed[] {
  const input = normalizeConditionalAnswers(inputValue);
  const candidates: V118ProceedingCandidateSeed[] = [];
  if (input.applicationStatus === "accepted") {
    candidates.push({
      candidateKey: `international_protection:${input.protectionStage}`,
      kind: "international_protection",
      stage: input.protectionStage,
      confidence: input.protectionStage === "unknown" ? "low" : "medium",
      reviewLevel: ["negative_decision", "appeal", "judicial_review", "subsequent_application"].includes(input.protectionStage) ? "R3" : "R2",
      reasonKeys: ["application.status", "protection.stage"],
    });
  }
  if (input.applicationStatus === "intent_not_accepted") {
    candidates.push({
      candidateKey: "protection_intent_not_registered:reported",
      kind: "protection_intent_not_registered",
      stage: "reported",
      confidence: "low",
      reviewLevel: "R3",
      reasonKeys: ["application.status"],
    });
  }
  if (input.location === "detained") {
    candidates.push({
      candidateKey: "detention:current",
      kind: "detention",
      stage: "current",
      confidence: "medium",
      reviewLevel: "R3",
      reasonKeys: ["location.current"],
    });
  }
  if (input.urgentFlags.includes("removal_or_transfer_soon")) {
    candidates.push({
      candidateKey: "return_or_transfer:possible_immediate",
      kind: "return_or_transfer",
      stage: "possible_immediate",
      confidence: "low",
      reviewLevel: "R3",
      reasonKeys: ["urgent.flags"],
    });
  }
  if (input.protectionStage === "judicial_review") {
    candidates.push({
      candidateKey: "administrative_court:reported",
      kind: "administrative_court",
      stage: "reported",
      confidence: "low",
      reviewLevel: "R3",
      reasonKeys: ["protection.stage"],
    });
  }
  return candidates;
}

export function requiredReviewLevel(input: V118OnboardingInput): V118ReviewLevel {
  if (input.location === "detained"
    || input.applicationStatus === "intent_not_accepted"
    || ["negative_decision", "appeal", "judicial_review", "subsequent_application"].includes(input.protectionStage)
    || input.urgentFlags.some((flag) => ["removal_or_transfer_soon", "deadline_or_letter", "immediate_danger", "urgent_medical", "self_harm_risk", "violence_or_threat"].includes(flag))) {
    return "R3";
  }
  if (input.applicationStatus === "unknown" || input.protectionStage === "unknown") return "R2";
  return "R1";
}

export function nextActionFromOnboarding(inputValue: V118OnboardingInput, documentCount = 0, pendingReviewCount = 0): V118NextActionKey {
  const input = normalizeConditionalAnswers(inputValue);
  if (input.urgentFlags.some((flag) => ["immediate_danger", "urgent_medical", "self_harm_risk", "violence_or_threat"].includes(flag))) {
    return "emergency_help";
  }
  if (pendingReviewCount > 0 && documentCount > 0) return "wait_for_review";
  if (input.protectionStage === "negative_decision" || input.urgentFlags.includes("deadline_or_letter")) {
    return documentCount ? "wait_for_review" : "upload_decision_and_delivery";
  }
  if (input.location === "detained"
    || input.applicationStatus === "intent_not_accepted"
    || input.applicationStatus === "unknown"
    || input.protectionStage === "subsequent_application"
    || input.urgentFlags.includes("removal_or_transfer_soon")) {
    return documentCount ? "review_case_map" : "upload_all_documents";
  }
  if (["lost", "taken", "expired", "expiring", "none", "add_later", "unknown"].includes(input.idDocumentStatus) && documentCount === 0) {
    return "add_identity_document";
  }
  if (benefitsQuestionApplies(input)
    && (input.benefitApplicationStatus === "unknown"
      || input.benefitApplicationStatus === "not_applied"
      || ["received_before", "never_paid", "stopped"].includes(input.benefitPaymentStatus ?? "not_applicable"))) {
    return "check_outside_centre_money";
  }
  if (input.protectionStage === "before_interview" && documentCount > 0) return "prepare_interview";
  return documentCount ? "review_case_map" : "upload_all_documents";
}

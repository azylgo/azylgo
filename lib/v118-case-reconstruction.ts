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
  householdSize: number | null;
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

export function benefitsQuestionApplies(input: Pick<V118OnboardingInput, "location" | "applicationStatus" | "protectionStage" | "accommodation">) {
  const atLiberty = input.location === "at_liberty" || input.location === "recently_released";
  return atLiberty
    && input.applicationStatus === "accepted"
    && ACTIVE_PROTECTION_STAGES.has(input.protectionStage)
    && input.accommodation === "outside_centre";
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
  return {
    ...input,
    protectionStage: input.applicationStatus === "accepted" ? input.protectionStage : "unknown",
    accommodation: input.location === "detained" ? "unknown" : input.accommodation,
    benefitStatus: benefitsQuestionApplies(input) ? input.benefitStatus : "not_applicable",
    householdSize: benefitsQuestionApplies(input) ? input.householdSize : null,
    lawyerStatus: lawyerQuestionApplies(input) ? input.lawyerStatus : "unknown",
    lawyerDetails: lawyerQuestionApplies(input) ? input.lawyerDetails.trim().slice(0, 1000) : "",
    urgentFlags: [...new Set(input.urgentFlags.filter(isV118UrgentFlag))],
    nationality: input.nationality.trim().slice(0, 80),
    currentStep: input.currentStep.trim().slice(0, 64),
  };
}

export function validateV118Onboarding(input: V118OnboardingInput, final = false) {
  const errors: string[] = [];
  if (!isValidPastDate(input.birthDate)) errors.push("birthDate");
  if (input.nationality.trim().length < 2) errors.push("nationality");
  if (!isV118Location(input.location)) errors.push("location");
  if (!isV118ApplicationStatus(input.applicationStatus)) errors.push("applicationStatus");
  if (!isV118ProtectionStage(input.protectionStage)) errors.push("protectionStage");
  if (!isV118Accommodation(input.accommodation)) errors.push("accommodation");
  if (!isV118BenefitStatus(input.benefitStatus)) errors.push("benefitStatus");
  if (!isV118LawyerStatus(input.lawyerStatus)) errors.push("lawyerStatus");
  if (!isV118IdDocumentStatus(input.idDocumentStatus)) errors.push("idDocumentStatus");
  if (input.urgentFlags.some((flag) => !isV118UrgentFlag(flag))) errors.push("urgentFlags");
  if (input.householdSize !== null && (!Number.isInteger(input.householdSize) || input.householdSize < 1 || input.householdSize > 20)) {
    errors.push("householdSize");
  }
  if (input.lawyerDetails.length > 1000) errors.push("lawyerDetails");
  if (!final) return [...new Set(errors)];

  if (input.location === "unknown") errors.push("location");
  if (input.applicationStatus === "accepted" && input.protectionStage === "unknown") errors.push("protectionStage");
  if (input.location !== "detained" && input.accommodation === "unknown") errors.push("accommodation");
  if (benefitsQuestionApplies(input) && input.benefitStatus === "unknown") errors.push("benefitStatus");
  if (benefitsQuestionApplies(input) && input.householdSize === null) errors.push("householdSize");
  if (lawyerQuestionApplies(input) && input.lawyerStatus === "unknown") errors.push("lawyerStatus");
  if (input.idDocumentStatus === "unknown") errors.push("idDocumentStatus");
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
    ["person.birth_date", input.birthDate, "medium"],
    ["person.nationality", input.nationality, "medium"],
    ["location.current", input.location, input.location === "unknown" ? "unknown" : "medium"],
    ["application.status", input.applicationStatus, input.applicationStatus === "unknown" ? "unknown" : "medium"],
    ["protection.stage", input.protectionStage, input.protectionStage === "unknown" ? "unknown" : "low"],
    ["accommodation.current", input.accommodation, input.accommodation === "unknown" ? "unknown" : "medium"],
    ["outside_centre_money.status", input.benefitStatus, input.benefitStatus === "unknown" ? "unknown" : "medium"],
    ["household.size", input.householdSize, input.householdSize === null ? "unknown" : "medium"],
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

export function nextActionFromOnboarding(input: V118OnboardingInput, documentCount = 0, pendingReviewCount = 0): V118NextActionKey {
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
  if (benefitsQuestionApplies(input) && ["not_applied", "never_paid", "stopped"].includes(input.benefitStatus)) {
    return "check_outside_centre_money";
  }
  if (input.protectionStage === "before_interview" && documentCount > 0) return "prepare_interview";
  return documentCount ? "review_case_map" : "upload_all_documents";
}

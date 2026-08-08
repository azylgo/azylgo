import {
  isValidPastDate,
  type V118OnboardingInput,
  type V118ReviewLevel,
  type V118UrgentFlag,
} from "./v118-case-reconstruction";

export const V122_LEGAL_URGENT_FLAGS = [
  "removal_or_transfer_soon",
  "deadline_or_letter",
  "documents_taken",
] as const satisfies readonly V118UrgentFlag[];

export const V122_RETURN_DECISION_VALUES = ["unknown", "none", "issued"] as const;
export const V122_FINALITY_VALUES = ["not_applicable", "unknown", "not_final", "final"] as const;

export type V122ReturnDecisionStatus = (typeof V122_RETURN_DECISION_VALUES)[number];
export type V122Finality = (typeof V122_FINALITY_VALUES)[number];
export type V122LegalTrackKey = "protection" | "detention" | "return";
export type V122LegalTrackStatus = "identified" | "needs_information" | "not_identified";
export type V122LegalActionKey =
  | "complete_legal_map"
  | "upload_all_documents"
  | "upload_protection_decision_and_delivery"
  | "collect_non_registration_documents"
  | "prepare_protection_interview"
  | "review_protection_procedure"
  | "upload_last_detention_order"
  | "specialist_detention_review"
  | "upload_return_decision_and_delivery"
  | "specialist_return_review"
  | "review_legal_map";

export type V122LegalCoreAnswers = {
  returnDecisionStatus: V122ReturnDecisionStatus;
  returnDecisionFinality: V122Finality;
  detentionLastOrderDate: string;
  detentionOrderFinality: V122Finality;
};

export type V122LegalTrack = {
  key: V122LegalTrackKey;
  status: V122LegalTrackStatus;
  stage: string;
  reviewLevel: V118ReviewLevel;
  knownKeys: string[];
  missingKeys: string[];
  nextActionKey: V122LegalActionKey;
};

export type V122LegalMap = {
  tracks: V122LegalTrack[];
  primaryActionKey: V122LegalActionKey;
  reviewLevel: V118ReviewLevel;
  completed: boolean;
};

export type V122LegalCoreState = {
  answers: V122LegalCoreAnswers;
  completed: boolean;
  updatedAt: string;
  map: V122LegalMap;
};

function inList<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}

export function defaultV122LegalCoreAnswers(): V122LegalCoreAnswers {
  return {
    returnDecisionStatus: "unknown",
    returnDecisionFinality: "not_applicable",
    detentionLastOrderDate: "",
    detentionOrderFinality: "not_applicable",
  };
}

export function normalizeV122LegalCoreAnswers(
  value: Partial<V122LegalCoreAnswers>,
  onboarding: Pick<V118OnboardingInput, "location">,
): V122LegalCoreAnswers {
  const returnDecisionStatus = inList(V122_RETURN_DECISION_VALUES, value.returnDecisionStatus)
    ? value.returnDecisionStatus
    : "unknown";
  const detentionApplies = onboarding.location === "detained" || onboarding.location === "recently_released";
  const returnFinality = inList(V122_FINALITY_VALUES, value.returnDecisionFinality)
    ? value.returnDecisionFinality
    : "unknown";
  const detentionFinality = inList(V122_FINALITY_VALUES, value.detentionOrderFinality)
    ? value.detentionOrderFinality
    : "unknown";
  return {
    returnDecisionStatus,
    returnDecisionFinality: returnDecisionStatus === "issued"
      ? returnFinality === "not_applicable" ? "unknown" : returnFinality
      : "not_applicable",
    detentionLastOrderDate: detentionApplies
      && typeof value.detentionLastOrderDate === "string"
      && isValidPastDate(value.detentionLastOrderDate)
      ? value.detentionLastOrderDate
      : "",
    detentionOrderFinality: detentionApplies
      ? detentionFinality === "not_applicable" ? "unknown" : detentionFinality
      : "not_applicable",
  };
}

export function parseV122LegalCoreAnswers(
  value: unknown,
  onboarding: Pick<V118OnboardingInput, "location">,
): V122LegalCoreAnswers {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Nieprawidłowa mapa prawna.");
  }
  const record = value as Record<string, unknown>;
  if (!inList(V122_RETURN_DECISION_VALUES, record.returnDecisionStatus)
    || !inList(V122_FINALITY_VALUES, record.returnDecisionFinality)
    || !inList(V122_FINALITY_VALUES, record.detentionOrderFinality)
    || typeof record.detentionLastOrderDate !== "string") {
    throw new TypeError("Mapa prawna zawiera nieprawidłową odpowiedź.");
  }
  if (record.detentionLastOrderDate && !isValidPastDate(record.detentionLastOrderDate)) {
    throw new TypeError("Sprawdź datę ostatniego postanowienia.");
  }
  return normalizeV122LegalCoreAnswers(record, onboarding);
}

function protectionTrack(input: V118OnboardingInput): V122LegalTrack {
  if (input.applicationStatus === "accepted") {
    const missing = input.protectionStage === "unknown" ? ["protection.stage"] : [];
    const nextActionKey: V122LegalActionKey = input.protectionStage === "negative_decision"
      ? "upload_protection_decision_and_delivery"
      : input.protectionStage === "before_interview"
        ? "prepare_protection_interview"
        : "review_protection_procedure";
    return {
      key: "protection",
      status: missing.length ? "needs_information" : "identified",
      stage: input.protectionStage,
      reviewLevel: ["negative_decision", "appeal", "judicial_review", "subsequent_application"].includes(input.protectionStage) ? "R3" : "R2",
      knownKeys: ["protection.application_accepted"],
      missingKeys: missing,
      nextActionKey,
    };
  }
  if (input.applicationStatus === "intent_not_accepted") {
    return {
      key: "protection",
      status: "identified",
      stage: "intent_not_accepted",
      reviewLevel: "R3",
      knownKeys: ["protection.intent_not_accepted"],
      missingKeys: ["protection.registration_documents"],
      nextActionKey: "collect_non_registration_documents",
    };
  }
  return {
    key: "protection",
    status: input.applicationStatus === "unknown" ? "needs_information" : "not_identified",
    stage: input.applicationStatus,
    reviewLevel: "R2",
    knownKeys: input.applicationStatus === "not_applied" ? ["protection.application_not_reported"] : [],
    missingKeys: input.applicationStatus === "unknown" ? ["protection.application_status"] : [],
    nextActionKey: input.applicationStatus === "unknown" ? "upload_all_documents" : "review_protection_procedure",
  };
}

function detentionTrack(input: V118OnboardingInput, answers: V122LegalCoreAnswers): V122LegalTrack {
  const applies = input.location === "detained" || input.location === "recently_released";
  if (!applies) {
    return {
      key: "detention",
      status: input.location === "unknown" ? "needs_information" : "not_identified",
      stage: input.location === "unknown" ? "unknown" : "not_current",
      reviewLevel: input.location === "unknown" ? "R2" : "R1",
      knownKeys: input.location === "at_liberty" ? ["detention.not_currently_detained"] : [],
      missingKeys: input.location === "unknown" ? ["detention.current_status"] : [],
      nextActionKey: input.location === "unknown" ? "complete_legal_map" : "review_legal_map",
    };
  }
  const missing = [
    ...(answers.detentionLastOrderDate ? [] : ["detention.last_order_date"]),
    ...(answers.detentionOrderFinality === "not_applicable" ? ["detention.order_finality"] : []),
  ];
  return {
    key: "detention",
    status: missing.length ? "needs_information" : "identified",
    stage: input.location === "detained" ? "current" : "recently_released",
    reviewLevel: "R3",
    knownKeys: [
      input.location === "detained" ? "detention.current" : "detention.recently_released",
      ...(answers.detentionLastOrderDate ? ["detention.last_order_date_known"] : []),
    ],
    missingKeys: missing,
    nextActionKey: answers.detentionLastOrderDate ? "specialist_detention_review" : "upload_last_detention_order",
  };
}

function returnTrack(input: V118OnboardingInput, answers: V122LegalCoreAnswers): V122LegalTrack {
  const removalReported = input.urgentFlags.includes("removal_or_transfer_soon");
  if (answers.returnDecisionStatus === "issued") {
    return {
      key: "return",
      status: "identified",
      stage: answers.returnDecisionFinality,
      reviewLevel: "R3",
      knownKeys: ["return.decision_issued", ...(removalReported ? ["return.removal_reported"] : [])],
      missingKeys: [],
      nextActionKey: "upload_return_decision_and_delivery",
    };
  }
  if (answers.returnDecisionStatus === "none" && !removalReported) {
    return {
      key: "return",
      status: "not_identified",
      stage: "none_reported",
      reviewLevel: "R2",
      knownKeys: ["return.no_decision_reported"],
      missingKeys: [],
      nextActionKey: "review_legal_map",
    };
  }
  return {
    key: "return",
    status: "needs_information",
    stage: removalReported ? "possible_removal" : "unknown",
    reviewLevel: "R3",
    knownKeys: removalReported ? ["return.removal_reported"] : [],
    missingKeys: ["return.decision_status"],
    nextActionKey: removalReported ? "specialist_return_review" : "complete_legal_map",
  };
}

export function buildV122LegalMap({
  onboarding,
  answers,
  completed,
  documentCount = 0,
}: {
  onboarding: V118OnboardingInput;
  answers: V122LegalCoreAnswers;
  completed: boolean;
  documentCount?: number;
}): V122LegalMap {
  const normalized = normalizeV122LegalCoreAnswers(answers, onboarding);
  const tracks = [protectionTrack(onboarding), detentionTrack(onboarding, normalized), returnTrack(onboarding, normalized)];
  const [protection, detention, returnProcedure] = tracks;
  let primaryActionKey: V122LegalActionKey;
  if (!completed) primaryActionKey = "complete_legal_map";
  else if (detention.stage === "current") primaryActionKey = detention.nextActionKey;
  else if (returnProcedure.status !== "not_identified") primaryActionKey = returnProcedure.nextActionKey;
  else if (["negative_decision", "appeal", "judicial_review", "intent_not_accepted"].includes(protection.stage)) primaryActionKey = protection.nextActionKey;
  else if (documentCount === 0) primaryActionKey = "upload_all_documents";
  else primaryActionKey = "review_legal_map";
  const reviewLevel: V118ReviewLevel = tracks.some((track) => track.reviewLevel === "R3")
    ? "R3"
    : tracks.some((track) => track.reviewLevel === "R2") ? "R2" : "R1";
  return { tracks, primaryActionKey, reviewLevel, completed };
}

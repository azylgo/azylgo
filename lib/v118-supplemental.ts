import type { V118OnboardingInput, V118ReviewLevel } from "./v118-case-reconstruction";

export const V118_YES_NO_UNKNOWN = ["yes", "no", "unknown"] as const;
export const V118_INTENT_FORMS = ["oral", "written", "both", "unknown"] as const;
export const V118_RETURN_APPEAL_VALUES = ["yes", "no", "unknown", "not_applicable"] as const;

export type V118YesNoUnknown = (typeof V118_YES_NO_UNKNOWN)[number];
export type V118IntentForm = (typeof V118_INTENT_FORMS)[number];
export type V118ReturnAppeal = (typeof V118_RETURN_APPEAL_VALUES)[number];

export type V118SupplementalInput = {
  profileId: string;
  detentionCentre: string;
  detentionLatestOrderKnown: V118YesNoUnknown;
  detentionLatestOrderDate: string;
  detentionOrderAvailable: V118YesNoUnknown;
  returnDecisionReported: V118YesNoUnknown;
  returnAppealReported: V118ReturnAppeal;
  protectionIntentDate: string;
  protectionIntentForm: V118IntentForm;
  protectionIntentRecipient: string;
  protectionIntentEvidence: V118YesNoUnknown;
  additionalDetails: string;
};

export type V118SupplementalObservationSeed = {
  key: string;
  value: string | null;
  reviewLevel: V118ReviewLevel;
};

function inValues(values: readonly string[], value: unknown) {
  return typeof value === "string" && values.includes(value);
}

export function isV118YesNoUnknown(value: unknown): value is V118YesNoUnknown {
  return inValues(V118_YES_NO_UNKNOWN, value);
}

export function isV118IntentForm(value: unknown): value is V118IntentForm {
  return inValues(V118_INTENT_FORMS, value);
}

export function isV118ReturnAppeal(value: unknown): value is V118ReturnAppeal {
  return inValues(V118_RETURN_APPEAL_VALUES, value);
}

export function supplementalFlowApplies(onboarding: V118OnboardingInput | null) {
  if (!onboarding) return false;
  return onboarding.location === "detained" || onboarding.applicationStatus === "intent_not_accepted";
}

export function supplementalSteps(onboarding: V118OnboardingInput | null) {
  if (!onboarding) return [] as const;
  const steps: string[] = [];
  if (onboarding.location === "detained") {
    steps.push("detention_place", "detention_order", "return_decision");
  }
  if (onboarding.applicationStatus === "intent_not_accepted") {
    steps.push("protection_intent");
  }
  steps.push("details", "summary");
  return steps;
}

function validOptionalDate(value: string) {
  if (!value) return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && parsed.getTime() <= Date.now();
}

export function validateV118Supplemental(input: V118SupplementalInput, onboarding: V118OnboardingInput | null) {
  const errors: string[] = [];
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(input.profileId)) errors.push("profileId");
  if (!isV118YesNoUnknown(input.detentionLatestOrderKnown)) errors.push("detentionLatestOrderKnown");
  if (!validOptionalDate(input.detentionLatestOrderDate)) errors.push("detentionLatestOrderDate");
  if (!isV118YesNoUnknown(input.detentionOrderAvailable)) errors.push("detentionOrderAvailable");
  if (!isV118YesNoUnknown(input.returnDecisionReported)) errors.push("returnDecisionReported");
  if (!isV118ReturnAppeal(input.returnAppealReported)) errors.push("returnAppealReported");
  if (!validOptionalDate(input.protectionIntentDate)) errors.push("protectionIntentDate");
  if (!isV118IntentForm(input.protectionIntentForm)) errors.push("protectionIntentForm");
  if (!isV118YesNoUnknown(input.protectionIntentEvidence)) errors.push("protectionIntentEvidence");
  if (input.detentionCentre.length > 200) errors.push("detentionCentre");
  if (input.protectionIntentRecipient.length > 500) errors.push("protectionIntentRecipient");
  if (input.additionalDetails.length > 2000) errors.push("additionalDetails");
  if (onboarding?.location !== "detained") {
    if (input.detentionCentre || input.detentionLatestOrderDate || input.detentionLatestOrderKnown !== "unknown"
      || input.detentionOrderAvailable !== "unknown" || input.returnDecisionReported !== "unknown"
      || input.returnAppealReported !== "not_applicable") errors.push("detentionBranch");
  }
  if (onboarding?.applicationStatus !== "intent_not_accepted") {
    if (input.protectionIntentDate || input.protectionIntentForm !== "unknown"
      || input.protectionIntentRecipient || input.protectionIntentEvidence !== "unknown") errors.push("intentBranch");
  }
  return [...new Set(errors)];
}

export function normalizeV118Supplemental(input: V118SupplementalInput, onboarding: V118OnboardingInput | null): V118SupplementalInput {
  const detention = onboarding?.location === "detained";
  const nonRegistration = onboarding?.applicationStatus === "intent_not_accepted";
  return {
    profileId: input.profileId,
    detentionCentre: detention ? input.detentionCentre.trim().slice(0, 200) : "",
    detentionLatestOrderKnown: detention ? input.detentionLatestOrderKnown : "unknown",
    detentionLatestOrderDate: detention ? input.detentionLatestOrderDate : "",
    detentionOrderAvailable: detention ? input.detentionOrderAvailable : "unknown",
    returnDecisionReported: detention ? input.returnDecisionReported : "unknown",
    returnAppealReported: detention && input.returnDecisionReported === "yes" ? input.returnAppealReported : "not_applicable",
    protectionIntentDate: nonRegistration ? input.protectionIntentDate : "",
    protectionIntentForm: nonRegistration ? input.protectionIntentForm : "unknown",
    protectionIntentRecipient: nonRegistration ? input.protectionIntentRecipient.trim().slice(0, 500) : "",
    protectionIntentEvidence: nonRegistration ? input.protectionIntentEvidence : "unknown",
    additionalDetails: input.additionalDetails.trim().slice(0, 2000),
  };
}

export function observationsFromSupplemental(inputValue: V118SupplementalInput, onboarding: V118OnboardingInput | null): V118SupplementalObservationSeed[] {
  const input = normalizeV118Supplemental(inputValue, onboarding);
  const values: Array<[string, string | null]> = [];
  if (onboarding?.location === "detained") {
    values.push(
      ["detention.centre_reported", input.detentionCentre || null],
      ["detention.latest_order_known", input.detentionLatestOrderKnown],
      ["detention.latest_order_date_reported", input.detentionLatestOrderDate || null],
      ["detention.order_copy_available", input.detentionOrderAvailable],
      ["return.decision_reported", input.returnDecisionReported],
      ["return.appeal_reported", input.returnAppealReported],
    );
  }
  if (onboarding?.applicationStatus === "intent_not_accepted") {
    values.push(
      ["protection.intent_date_reported", input.protectionIntentDate || null],
      ["protection.intent_form_reported", input.protectionIntentForm],
      ["protection.intent_recipient_reported", input.protectionIntentRecipient || null],
      ["protection.intent_evidence_reported", input.protectionIntentEvidence],
    );
  }
  values.push(["supplemental.additional_details", input.additionalDetails || null]);
  return values.map(([key, value]) => ({ key, value, reviewLevel: "R3" }));
}

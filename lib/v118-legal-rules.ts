import type { LegalSourceId } from "./legal-assurance";
import type { V118NextActionKey, V118OnboardingInput, V118ReviewLevel } from "./v118-case-reconstruction";

export type V118LegalRuleKey =
  | "unknown_status_collect_documents"
  | "detention_requires_legal_review"
  | "application_not_accepted_requires_legal_review"
  | "negative_decision_collect_delivery"
  | "subsequent_application_requires_separate_review"
  | "before_interview_prepare_history"
  | "outside_centre_money_diagnostic"
  | "identity_document_check"
  | "possible_removal_requires_legal_review";

export type V118LegalRule = {
  key: V118LegalRuleKey;
  version: 1;
  effectiveFrom: string;
  effectiveThrough: string | null;
  sourceIds: readonly LegalSourceId[];
  reviewLevel: V118ReviewLevel;
  nextAction: V118NextActionKey;
  messageKey: string;
  matches: (input: V118OnboardingInput) => boolean;
};

export type V118ActionCandidate = {
  ruleKey: V118LegalRuleKey;
  ruleVersion: 1;
  reviewLevel: V118ReviewLevel;
  nextAction: V118NextActionKey;
  messageKey: string;
  sourceIds: readonly LegalSourceId[];
};

export const V118_LEGAL_RULES: readonly V118LegalRule[] = [
  {
    key: "possible_removal_requires_legal_review",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["foreignersAct", "administrativeCode", "administrativeCourtAct"],
    reviewLevel: "R3",
    nextAction: "upload_all_documents",
    messageKey: "rules.possibleRemoval",
    matches: (input) => input.urgentFlags.includes("removal_or_transfer_soon"),
  },
  {
    key: "detention_requires_legal_review",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["foreignersAct", "udscRights", "ombudsmanDetention"],
    reviewLevel: "R3",
    nextAction: "upload_all_documents",
    messageKey: "rules.detention",
    matches: (input) => input.location === "detained",
  },
  {
    key: "application_not_accepted_requires_legal_review",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["protectionAct", "protectionRestrictionAct", "protectionRestrictionCurrent"],
    reviewLevel: "R3",
    nextAction: "upload_all_documents",
    messageKey: "rules.applicationNotAccepted",
    matches: (input) => input.applicationStatus === "intent_not_accepted",
  },
  {
    key: "negative_decision_collect_delivery",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["udscDecision", "boardAppeal", "udscFreeLegalAid"],
    reviewLevel: "R3",
    nextAction: "upload_decision_and_delivery",
    messageKey: "rules.negativeDecision",
    matches: (input) => input.protectionStage === "negative_decision",
  },
  {
    key: "subsequent_application_requires_separate_review",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["protectionAct", "foreignersAct"],
    reviewLevel: "R3",
    nextAction: "upload_all_documents",
    messageKey: "rules.subsequentApplication",
    matches: (input) => input.protectionStage === "subsequent_application",
  },
  {
    key: "unknown_status_collect_documents",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["protectionAct", "foreignersAct"],
    reviewLevel: "R2",
    nextAction: "upload_all_documents",
    messageKey: "rules.unknownStatus",
    matches: (input) => input.applicationStatus === "unknown" || input.protectionStage === "unknown",
  },
  {
    key: "before_interview_prepare_history",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["protectionAct", "udscRights"],
    reviewLevel: "R2",
    nextAction: "prepare_interview",
    messageKey: "rules.beforeInterview",
    matches: (input) => input.applicationStatus === "accepted" && input.protectionStage === "before_interview",
  },
  {
    key: "outside_centre_money_diagnostic",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["udscSocialSupport", "udscBenefitTypes"],
    reviewLevel: "R1",
    nextAction: "check_outside_centre_money",
    messageKey: "rules.outsideCentreMoney",
    matches: (input) => input.accommodation === "outside_centre"
      && ["not_applied", "never_paid", "stopped"].includes(input.benefitStatus),
  },
  {
    key: "identity_document_check",
    version: 1,
    effectiveFrom: "2026-08-07",
    effectiveThrough: null,
    sourceIds: ["udscTztcExchange", "udscTztcDelays"],
    reviewLevel: "R1",
    nextAction: "add_identity_document",
    messageKey: "rules.identityDocument",
    matches: (input) => ["unknown", "expiring", "expired", "lost", "taken", "add_later", "none"].includes(input.idDocumentStatus),
  },
] as const;

export function evaluateV118LegalRules(input: V118OnboardingInput, asOf = "2026-08-07"): V118ActionCandidate[] {
  return V118_LEGAL_RULES.filter((rule) => {
    const active = rule.effectiveFrom <= asOf && (!rule.effectiveThrough || rule.effectiveThrough >= asOf);
    return active && rule.matches(input);
  }).map((rule) => ({
    ruleKey: rule.key,
    ruleVersion: rule.version,
    reviewLevel: rule.reviewLevel,
    nextAction: rule.nextAction,
    messageKey: rule.messageKey,
    sourceIds: rule.sourceIds,
  }));
}

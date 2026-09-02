import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const base = {
  birthDate: "1990-01-02",
  nationality: "Afganistan",
  location: "at_liberty",
  applicationStatus: "accepted",
  protectionStage: "before_interview",
  accommodation: "outside_centre",
  benefitStatus: "receiving",
  householdSize: 1,
  lawyerStatus: "unknown",
  lawyerDetails: "",
  urgentFlags: [],
  idDocumentStatus: "have_current",
  currentStep: "summary",
};

test("v1.18 accepts honest uncertainty when onboarding is completed", async () => {
  const { validateV118Onboarding } = await import("../lib/v118-case-reconstruction.ts");
  const uncertain = {
    ...base,
    location: "unknown",
    applicationStatus: "unknown",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    idDocumentStatus: "unknown",
  };
  assert.deepEqual(validateV118Onboarding(uncertain, true), []);
});

test("v1.18 asks about outside-centre money only in the relevant situation", async () => {
  const { benefitsQuestionApplies } = await import("../lib/v118-case-reconstruction.ts");
  assert.equal(benefitsQuestionApplies(base), true);
  assert.equal(benefitsQuestionApplies({ ...base, accommodation: "open_centre" }), false);
  assert.equal(benefitsQuestionApplies({ ...base, location: "detained" }), false);
  assert.equal(benefitsQuestionApplies({ ...base, applicationStatus: "intent_not_accepted" }), false);
  assert.equal(benefitsQuestionApplies({ ...base, protectionStage: "positive_decision" }), false);
});

test("v1.18 treats detention and an unregistered protection intent as parallel R3 candidates", async () => {
  const { proceedingCandidatesFromOnboarding, requiredReviewLevel } = await import("../lib/v118-case-reconstruction.ts");
  const input = {
    ...base,
    location: "detained",
    applicationStatus: "intent_not_accepted",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "none",
    idDocumentStatus: "taken",
  };
  const candidates = proceedingCandidatesFromOnboarding(input);
  assert.deepEqual(candidates.map((candidate) => [candidate.kind, candidate.reviewLevel]), [
    ["protection_intent_not_registered", "R3"],
    ["detention", "R3"],
  ]);
  assert.equal(requiredReviewLevel(input), "R3");
});

test("v1.18 does not invent a return proceeding without a supporting signal", async () => {
  const { proceedingCandidatesFromOnboarding } = await import("../lib/v118-case-reconstruction.ts");
  assert.equal(proceedingCandidatesFromOnboarding(base).some((candidate) => candidate.kind === "return_or_transfer"), false);
  assert.equal(proceedingCandidatesFromOnboarding({ ...base, urgentFlags: ["removal_or_transfer_soon"] })
    .some((candidate) => candidate.kind === "return_or_transfer"), true);
});

test("v1.18 clears answers that became irrelevant after branching", async () => {
  const { normalizeConditionalAnswers } = await import("../lib/v118-case-reconstruction.ts");
  const normalized = normalizeConditionalAnswers({
    ...base,
    location: "detained",
    applicationStatus: "not_applied",
    protectionStage: "negative_decision",
    accommodation: "outside_centre",
    benefitStatus: "stopped",
    householdSize: 4,
    lawyerStatus: "has_lawyer",
    lawyerDetails: "Fundacja A",
  });
  assert.equal(normalized.protectionStage, "unknown");
  assert.equal(normalized.accommodation, "unknown");
  assert.equal(normalized.benefitStatus, "not_applicable");
  assert.equal(normalized.householdSize, null);
  assert.equal(normalized.lawyerStatus, "has_lawyer");
});

test("v1.18 always shows one deterministic next action", async () => {
  const { nextActionFromOnboarding } = await import("../lib/v118-case-reconstruction.ts");
  assert.equal(nextActionFromOnboarding({ ...base, urgentFlags: ["immediate_danger"] }), "emergency_help");
  assert.equal(nextActionFromOnboarding({ ...base, protectionStage: "negative_decision", benefitStatus: "not_applicable" }), "upload_decision_and_delivery");
  assert.equal(nextActionFromOnboarding({ ...base, benefitStatus: "stopped" }), "check_outside_centre_money");
  assert.equal(nextActionFromOnboarding(base, 2, 1), "wait_for_review");
});

test("v1.18 asks the legal triad in detention without asking the person for a legal conclusion", async () => {
  const { supplementalSteps, observationsFromSupplemental } = await import("../lib/v118-supplemental.ts");
  const onboarding = {
    ...base,
    location: "detained",
    applicationStatus: "intent_not_accepted",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "none",
  };
  assert.deepEqual(supplementalSteps(onboarding), [
    "detention_place",
    "detention_order",
    "return_decision",
    "protection_intent",
    "details",
    "summary",
  ]);
  const observations = observationsFromSupplemental({
    profileId: "12345678-1234-1234-1234-123456789012",
    detentionCentre: "Kętrzyn",
    detentionLatestOrderKnown: "yes",
    detentionLatestOrderDate: "2026-07-20",
    detentionOrderAvailable: "no",
    returnDecisionReported: "yes",
    returnAppealReported: "unknown",
    protectionIntentDate: "2026-07-21",
    protectionIntentForm: "both",
    protectionIntentRecipient: "Funkcjonariuszowi w ośrodku",
    protectionIntentEvidence: "yes",
    additionalDetails: "Dokumentów nie przetłumaczono.",
  }, onboarding);
  assert.ok(observations.some((item) => item.key === "return.decision_reported"));
  assert.ok(observations.some((item) => item.key === "detention.latest_order_date_reported"));
  assert.ok(observations.some((item) => item.key === "protection.intent_evidence_reported"));
  assert.ok(observations.every((item) => item.reviewLevel === "R3"));
});

test("v1.18 removes high-risk branch answers when the branch no longer applies", async () => {
  const { normalizeV118Supplemental } = await import("../lib/v118-supplemental.ts");
  const normalized = normalizeV118Supplemental({
    profileId: "12345678-1234-1234-1234-123456789012",
    detentionCentre: "Kętrzyn",
    detentionLatestOrderKnown: "yes",
    detentionLatestOrderDate: "2026-07-20",
    detentionOrderAvailable: "yes",
    returnDecisionReported: "yes",
    returnAppealReported: "yes",
    protectionIntentDate: "2026-07-21",
    protectionIntentForm: "written",
    protectionIntentRecipient: "Straż Graniczna",
    protectionIntentEvidence: "yes",
    additionalDetails: "Pozostaje istotne.",
  }, base);
  assert.equal(normalized.detentionCentre, "");
  assert.equal(normalized.detentionLatestOrderDate, "");
  assert.equal(normalized.returnAppealReported, "not_applicable");
  assert.equal(normalized.protectionIntentDate, "");
  assert.equal(normalized.protectionIntentForm, "unknown");
  assert.equal(normalized.additionalDetails, "Pozostaje istotne.");
});

test("v1.18 document endpoints keep the approved limits and safe file checks", async () => {
  const upload = await readFile(new URL("../app/api/portal/v118/documents/route.ts", import.meta.url), "utf8");
  const analysis = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  const reconstruction = await readFile(new URL("../app/api/portal/v118/reconstruction/route.ts", import.meta.url), "utf8");
  assert.match(upload, /100/);
  assert.match(upload, /500\s*\*\s*1024\s*\*\s*1024/);
  assert.match(upload, /12\s*\*\s*1024\s*\*\s*1024/);
  assert.match(upload, /detectContentType/);
  assert.match(upload, /SHA-256/);
  assert.match(upload, /sameOrigin/);
  assert.doesNotMatch(upload, /searchParams\.get\(["']profile/i);
  assert.match(analysis, /PRIVATE_AI_DOCUMENT_ANALYSIS/);
  assert.match(analysis, /ensurePrivateAiDocumentAnalysisWorkflow\(workflow, \{ kind: "v118", documentId, token \}\)/);
  assert.match(analysis, /healTerminalPrivateAiWorkflowAdmission/);
  assert.match(analysis, /operationId: token/);
  assert.match(analysis, /}, 202\)/);
  assert.match(analysis, /PRIVATE_AI_PDF_UNSUPPORTED/);
  assert.doesNotMatch(analysis, /analyzeDocumentWithAi|completeV118DocumentAnalysis/);
  assert.doesNotMatch(analysis, /deadlineDays|daysLeft/);
  assert.match(reconstruction, /sameOrigin/);
  assert.match(reconstruction, /saveV118Supplemental/);
  assert.doesNotMatch(reconstruction, /prawomocn|wykonaln|ostateczn/iu);
});

import assert from "node:assert/strict";
import test from "node:test";

const base = {
  birthDate: "1990-01-01",
  nationality: "Syria",
  location: "at_liberty",
  applicationStatus: "accepted",
  protectionStage: "before_interview",
  accommodation: "outside_centre",
  benefitStatus: "not_applicable",
  householdSize: null,
  lawyerStatus: "unknown",
  lawyerDetails: "",
  urgentFlags: [],
  idDocumentStatus: "have_current",
  currentStep: "summary",
};

test("v1.22 legal map keeps protection, detention and return as separate tracks", async () => {
  const { buildV122LegalMap, defaultV122LegalCoreAnswers } = await import("../lib/v122-legal-core.ts");
  const map = buildV122LegalMap({
    onboarding: base,
    answers: defaultV122LegalCoreAnswers(),
    completed: false,
  });
  assert.deepEqual(map.tracks.map((track) => track.key), ["protection", "detention", "return"]);
  assert.equal(map.tracks[0].status, "identified");
  assert.equal(map.tracks[1].status, "not_identified");
  assert.equal(map.tracks[2].status, "needs_information");
  assert.equal(map.primaryActionKey, "complete_legal_map");
});

test("current detention has priority and requires the last court order", async () => {
  const { buildV122LegalMap, defaultV122LegalCoreAnswers } = await import("../lib/v122-legal-core.ts");
  const map = buildV122LegalMap({
    onboarding: { ...base, location: "detained" },
    answers: defaultV122LegalCoreAnswers(),
    completed: true,
  });
  const detention = map.tracks.find((track) => track.key === "detention");
  assert.equal(detention.status, "needs_information");
  assert.ok(detention.missingKeys.includes("detention.last_order_date"));
  assert.equal(map.primaryActionKey, "upload_last_detention_order");
  assert.equal(map.reviewLevel, "R3");
});

test("reported return decision creates a separate high-review path", async () => {
  const { buildV122LegalMap } = await import("../lib/v122-legal-core.ts");
  const map = buildV122LegalMap({
    onboarding: base,
    answers: {
      returnDecisionStatus: "issued",
      returnDecisionFinality: "unknown",
      detentionLastOrderDate: "",
      detentionOrderFinality: "not_applicable",
    },
    completed: true,
  });
  const returnTrack = map.tracks.find((track) => track.key === "return");
  assert.equal(returnTrack.status, "identified");
  assert.equal(returnTrack.reviewLevel, "R3");
  assert.equal(map.primaryActionKey, "upload_return_decision_and_delivery");
});

test("unknown facts remain unknown and do not become a legal conclusion", async () => {
  const { buildV122LegalMap, defaultV122LegalCoreAnswers } = await import("../lib/v122-legal-core.ts");
  const map = buildV122LegalMap({
    onboarding: {
      ...base,
      applicationStatus: "unknown",
      protectionStage: "unknown",
      location: "unknown",
    },
    answers: defaultV122LegalCoreAnswers(),
    completed: true,
  });
  assert.equal(map.tracks[0].status, "needs_information");
  assert.equal(map.tracks[1].status, "needs_information");
  assert.equal(map.tracks[2].status, "needs_information");
  assert.ok(map.tracks.every((track) => track.missingKeys.length > 0));
});

test("active onboarding risk options are legal-only in every supported locale", async () => {
  const { v118OnboardingRuntimeMessages } = await import("../app/content/v118-onboarding-runtime-locales.ts");
  const { V118_LOCALE_VALUES } = await import("../lib/v118-locale.ts");
  const expected = ["deadline_or_letter", "documents_taken", "removal_or_transfer_soon"];
  for (const locale of V118_LOCALE_VALUES) {
    assert.deepEqual(Object.keys(v118OnboardingRuntimeMessages(locale).steps.urgent.options).sort(), expected);
  }
});

test("restored drafts discard old medical, psychological and social urgency flags", async () => {
  const { normalizeV118OnboardingDraft } = await import("../lib/v118-onboarding-draft.ts");
  const normalized = normalizeV118OnboardingDraft({
    ...base,
    locale: "pl",
    urgentFlags: [
      "self_harm_risk",
      "urgent_medical",
      "no_safe_place_tonight",
      "deadline_or_letter",
      "documents_taken",
    ],
    benefitApplicationStatus: "not_applicable",
    benefitPaymentStatus: "not_applicable",
    benefitLastPaymentDate: "",
    benefitAddressChanged: "not_applicable",
    benefitAuthorityNotified: "not_applicable",
  });
  assert.deepEqual(normalized.urgentFlags, ["deadline_or_letter", "documents_taken"]);
});

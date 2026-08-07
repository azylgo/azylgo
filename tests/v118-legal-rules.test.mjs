import assert from "node:assert/strict";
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

test("every v1.18 rule references a registered and dated source", async () => {
  const { LEGAL_SOURCES } = await import("../lib/legal-assurance.ts");
  const { V118_LEGAL_RULES } = await import("../lib/v118-legal-rules.ts");
  for (const rule of V118_LEGAL_RULES) {
    assert.ok(rule.sourceIds.length > 0, rule.key);
    assert.match(rule.effectiveFrom, /^\d{4}-\d{2}-\d{2}$/);
    for (const sourceId of rule.sourceIds) {
      const source = LEGAL_SOURCES[sourceId];
      assert.ok(source, `${rule.key}: ${sourceId}`);
      assert.match(source.reviewedAt, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(source.url.startsWith("https://"));
      assert.ok(source.reviewEveryDays > 0);
    }
  }
});

test("detention, non-registration, return risk and subsequent applications remain R3 candidates", async () => {
  const { evaluateV118LegalRules } = await import("../lib/v118-legal-rules.ts");
  const candidates = evaluateV118LegalRules({
    ...base,
    location: "detained",
    applicationStatus: "intent_not_accepted",
    protectionStage: "subsequent_application",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    urgentFlags: ["removal_or_transfer_soon"],
    idDocumentStatus: "taken",
  });
  const highRiskKeys = new Set([
    "detention_requires_legal_review",
    "application_not_accepted_requires_legal_review",
    "possible_removal_requires_legal_review",
    "subsequent_application_requires_separate_review",
  ]);
  for (const candidate of candidates.filter((item) => highRiskKeys.has(item.ruleKey))) {
    assert.equal(candidate.reviewLevel, "R3", candidate.ruleKey);
  }
  assert.equal(candidates.filter((item) => highRiskKeys.has(item.ruleKey)).length, 4);
});

test("v1.18 rules produce action candidates, not automatic legal outcomes", async () => {
  const { evaluateV118LegalRules } = await import("../lib/v118-legal-rules.ts");
  const candidates = evaluateV118LegalRules({ ...base, protectionStage: "negative_decision" });
  const negative = candidates.find((item) => item.ruleKey === "negative_decision_collect_delivery");
  assert.ok(negative);
  assert.equal(negative.nextAction, "upload_decision_and_delivery");
  assert.equal(negative.reviewLevel, "R3");
  assert.equal("legalOutcome" in negative, false);
  assert.equal("deadline" in negative, false);
});

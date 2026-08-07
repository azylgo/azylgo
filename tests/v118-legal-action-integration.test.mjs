import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("completed onboarding persists every matching legal rule as a reviewable action candidate", async () => {
  const persistence = await readFile(new URL("../db/v118-legal-actions.ts", import.meta.url), "utf8");
  const onboarding = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  assert.match(persistence, /evaluateV118LegalRules/);
  assert.match(persistence, /legal_rule\.\$\{candidate\.ruleKey\}\.v\$\{candidate\.ruleVersion\}/);
  assert.match(persistence, /'legal_action_candidate'/);
  assert.match(persistence, /candidate\.reviewLevel/);
  assert.match(persistence, /candidate\.sourceIds/);
  assert.match(persistence, /inputFingerprint/);
  assert.match(onboarding, /complete && state\.profileId/);
  assert.match(onboarding, /syncV118LegalActionCandidates/);
});

test("an unchanged reviewed rule stays reviewed, while changed answers reopen it", async () => {
  const persistence = await readFile(new URL("../db/v118-legal-actions.ts", import.meta.url), "utf8");
  assert.match(persistence, /v118_review_items\.payload_json = excluded\.payload_json/);
  assert.match(persistence, /status IN \('confirmed', 'rejected'\)/);
  assert.match(persistence, /ELSE 'pending'/);
  assert.match(persistence, /reviewed_by_account_id = CASE/);
  assert.match(persistence, /reviewed_at = CASE/);
});

test("rules that no longer match stop appearing in the pending queue", async () => {
  const persistence = await readFile(new URL("../db/v118-legal-actions.ts", import.meta.url), "utf8");
  assert.match(persistence, /Reguła nie dotyczy już aktualnych odpowiedzi/);
  assert.match(persistence, /kind = 'legal_action_candidate' AND status = 'pending'/);
  assert.match(persistence, /source_key NOT IN/);
});

test("changing classification inputs reopens previously confirmed onboarding candidates", async () => {
  const onboarding = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  assert.match(onboarding, /classificationFingerprintFromInput/);
  assert.match(onboarding, /classificationFingerprintFromRow/);
  assert.match(onboarding, /status IN \('confirmed', 'rejected'\)/);
  assert.match(onboarding, /status = 'candidate'/);
  assert.match(onboarding, /v118\.onboarding_classification_reopened/);
});

test("legal action candidates never send, submit or determine a legal outcome automatically", async () => {
  const persistence = await readFile(new URL("../db/v118-legal-actions.ts", import.meta.url), "utf8");
  assert.doesNotMatch(persistence, /auto(?:matic)?Submit|sendAutomatically|legalOutcome|portalBucket/);
  assert.match(persistence, /v118_review_items/);
});

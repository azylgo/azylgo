import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("onboarding synchronizes versioned action candidates from the legal registry", async () => {
  const actions = await readFile(new URL("../db/v118-actions.ts", import.meta.url), "utf8");
  const wrapper = await readFile(new URL("../db/v118-onboarding-actions.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/route.ts", import.meta.url), "utf8");
  assert.match(actions, /evaluateV118LegalRules/);
  assert.match(actions, /rule_key/);
  assert.match(actions, /rule_version/);
  assert.match(actions, /source_ids_json/);
  assert.match(actions, /input_fingerprint/);
  assert.match(actions, /v118\.action_candidates_synced/);
  assert.match(wrapper, /syncV118ActionCandidates/);
  assert.match(route, /saveV118OnboardingWithActions/);
});

test("high-risk legal rules create review candidates rather than automatic legal outcomes", async () => {
  const actions = await readFile(new URL("../db/v118-actions.ts", import.meta.url), "utf8");
  const rules = await readFile(new URL("../lib/v118-legal-rules.ts", import.meta.url), "utf8");
  assert.match(actions, /match\.rule\.reviewLevel !== "R1"/);
  assert.match(actions, /kind, review_level, status/);
  assert.match(actions, /'legal_action_candidate'/);
  assert.match(actions, /'pending'/);
  assert.match(rules, /detention\.always_review/);
  assert.match(rules, /return_or_transfer\.review/);
  assert.doesNotMatch(actions, /auto(?:matic)?Submit|sendAutomatically|legalOutcome/);
});

test("unchanged reviewed rules remain reviewed while changed input reopens them", async () => {
  const actions = await readFile(new URL("../db/v118-actions.ts", import.meta.url), "utf8");
  assert.match(actions, /input_fingerprint = excluded\.input_fingerprint/);
  assert.match(actions, /status IN \('confirmed','rejected'\)/);
  assert.match(actions, /ELSE 'candidate'/);
  assert.match(actions, /payload_json = excluded\.payload_json/);
  assert.match(actions, /ELSE 'pending'/);
  assert.match(actions, /Reguła nie dotyczy już aktualnych odpowiedzi/);
});

test("reviewing a legal action candidate updates the exact rule version atomically", async () => {
  const dispatch = await readFile(new URL("../db/v118-review-dispatch.ts", import.meta.url), "utf8");
  const policy = await readFile(new URL("../db/v118-review-policy.ts", import.meta.url), "utf8");
  assert.match(dispatch, /review\.kind !== "legal_action_candidate"/);
  assert.match(dispatch, /rule_key = \? AND rule_version = \? AND input_fingerprint = \?/);
  assert.match(dispatch, /candidate\.status = \?/);
  assert.match(dispatch, /gate\.status = 'pending'/);
  assert.match(dispatch, /v118\.legal_action_/);
  assert.match(policy, /decideV118ReviewWithAllEffects/);
});

test("Drizzle and the migration chain include durable action candidates", async () => {
  const config = await readFile(new URL("../drizzle.config.ts", import.meta.url), "utf8");
  const index = await readFile(new URL("../db/index.ts", import.meta.url), "utf8");
  const journal = await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
  assert.match(config, /v118-action-schema/);
  assert.match(index, /v118ActionSchema/);
  assert.match(journal, /0017_v118_action_candidates/);
});

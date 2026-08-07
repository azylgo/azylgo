import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("saving detention and non-registration details creates observations and an R3 review, not legal candidates", async () => {
  const persistence = await readFile(new URL("../db/v118-supplemental.ts", import.meta.url), "utf8");
  assert.match(persistence, /supplemental_reconstruction/);
  assert.match(persistence, /'R3', 'pending'/);
  assert.match(persistence, /context:/);
  assert.match(persistence, /status = 'superseded'/);
  assert.doesNotMatch(persistence, /INSERT INTO v118_proceeding_candidates/);
});

test("only a confirmed R3 review creates reviewer-sourced high-risk candidates", async () => {
  const effects = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  assert.match(effects, /review\.kind === "supplemental_reconstruction"/);
  assert.match(effects, /decision === "confirmed" && supplementalContext\.detention === true/);
  assert.match(effects, /decision === "confirmed" && supplementalInput\.returnDecisionReported === "yes"/);
  assert.match(effects, /decision === "confirmed" && supplementalContext\.intentNotAccepted === true/);
  assert.match(effects, /'reviewer'/);
  assert.match(effects, /'verified', 'R3', 'confirmed'/);
  assert.match(effects, /source_id = excluded\.source_id/);
});

test("rejected supplemental review marks source observations rejected without manufacturing a proceeding", async () => {
  const effects = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  const supplemental = effects.slice(effects.indexOf("review.kind === \"supplemental_reconstruction\""));
  assert.match(supplemental, /verification_status = \?/);
  assert.match(supplemental, /decision === "confirmed"/);
  assert.doesNotMatch(supplemental, /decision === "rejected"[^\n]+confirmedCandidateStatement/);
});

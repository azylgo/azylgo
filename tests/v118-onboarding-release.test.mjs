import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the completed onboarding contract advances the product release", async () => {
  const release = await readFile(new URL("../lib/release.ts", import.meta.url), "utf8");
  assert.match(release, /v118Enabled \? "v1\.21"/);
  assert.match(release, /2026-08-07/);
});

test("the resumable onboarding migration is registered in the migration chain", async () => {
  const migration = await readFile(new URL("../drizzle/0018_v118_onboarding_drafts.sql", import.meta.url), "utf8");
  const journal = await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
  const config = await readFile(new URL("../drizzle.config.ts", import.meta.url), "utf8");
  assert.match(migration, /v118_account_preferences/);
  assert.match(migration, /v118_onboarding_drafts/);
  assert.match(migration, /v118_representative_configurations/);
  assert.match(journal, /0018_v118_onboarding_drafts/);
  assert.match(config, /v118-onboarding-draft-schema/);
});

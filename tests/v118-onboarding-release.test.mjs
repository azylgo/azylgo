import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the completed onboarding contract uses the public v1 release identity", async () => {
  const release = await readFile(new URL("../lib/release.ts", import.meta.url), "utf8");
  assert.match(release, /AZYLGO_RELEASE = "v1"/);
  assert.match(release, /AZYLGO_RELEASE_DATE = "2026-08-27"/);
  assert.match(release, /AZYLGO_SCHEMA_VERSION = "0025"/);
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

test("cash-assistance onboarding never assumes a fixed 750 zł payment", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const locales = await readFile(new URL("../app/content/v118-onboarding-locales.ts", import.meta.url), "utf8");
  assert.doesNotMatch(component, /750\s*zł/i);
  assert.doesNotMatch(locales, /750\s*zł/i);
  assert.match(locales, /osobny wniosek o pieniądze/);
});

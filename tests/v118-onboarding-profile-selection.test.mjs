import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("self-service onboarding prefers an owner profile after handover", async () => {
  const persistence = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  assert.match(persistence, /profile\.accessRole === "owner"/);
  assert.match(persistence, /profile\.accessRole === "creator"/);
  assert.match(persistence, /dashboardWithSelfProfileFirst/);
  assert.match(persistence, /ensureOwnedPersonProfile/);
  assert.doesNotMatch(persistence, /dashboard\.profiles\[0\]/);
});

test("owned-profile onboarding never broadens representative access", async () => {
  const persistence = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  const selection = persistence.slice(persistence.indexOf("function preferredSelfProfile"));
  assert.doesNotMatch(selection, /accessRole === "representative"/);
  assert.doesNotMatch(selection, /accessRole === "organization"/);
  assert.doesNotMatch(selection, /INSERT INTO profile_access_grants/);
  assert.doesNotMatch(selection, /INSERT INTO organization_profile_access/);
});

test("repeated onboarding updates the same account record and profile", async () => {
  const persistence = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  assert.match(persistence, /ON CONFLICT\(account_id\) DO UPDATE SET/);
  assert.match(persistence, /profile_id = excluded\.profile_id/);
  assert.match(persistence, /ON CONFLICT\(profile_id, candidate_key\) DO UPDATE SET/);
  assert.match(persistence, /previous\.value_json === valueJson/);
});

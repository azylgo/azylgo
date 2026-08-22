import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { accountHomeR2LocaleRegistry } from "../app/content/account-home-r2.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self account is gated by mandatory onboarding and opens the unified cabinet only after completion", async () => {
  const [page, onboarding, cabinet] = await Promise.all([
    read("../app/konto/page.tsx"),
    read("../app/konto/V118Onboarding.tsx"),
    read("../app/konto/CabinetShell.tsx"),
  ]);
  assert.match(page, /if \(v118State\.onboardingCompleted\)/);
  assert.match(page, /<V118Onboarding initialState=\{v118State\}/);
  assert.match(page, /<CabinetShell view=\{view\}/);
  assert.match(page, /onboarding-account-page/);
  assert.doesNotMatch(page, /<AccountWorkspaceR2/);
  assert.match(onboarding, /currentStep/);
  assert.match(cabinet, /CabinetNavigation/);
});

test("documents belong to the account workspace before intake completion", async () => {
  const [intake, documents, workspace] = await Promise.all([
    read("../db/intake-r1.ts"),
    read("../db/intake-documents.ts"),
    read("../app/konto/AccountWorkspaceR2.tsx"),
  ]);
  assert.match(intake, /export async function assertIntakeWorkspace/);
  assert.match(documents, /assertIntakeWorkspace\(user, preparedAccount\)/);
  assert.match(documents, /submitIntakeDocumentPackage[\s\S]*assertIntakeReady\(user\)/);
  assert.doesNotMatch(workspace + documents, /person_profiles|profileId|profile_id/);
});

test("new account home copy covers every supported locale", () => {
  assert.deepEqual(
    Object.keys(accountHomeR2LocaleRegistry).sort(),
    [...AZYLGO_LOCALE_VALUES].sort(),
  );
  for (const locale of AZYLGO_LOCALE_VALUES) {
    for (const [key, value] of Object.entries(accountHomeR2LocaleRegistry[locale])) {
      assert.ok(value.trim(), locale + ":" + key);
    }
  }
});

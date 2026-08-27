import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { accountHomeR2LocaleRegistry } from "../app/content/account-home-r2.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self account opens the workspace only after the mandatory onboarding gate", async () => {
  const [page, onboarding, workspace] = await Promise.all([
    read("../app/konto/page.tsx"),
    read("../app/onboarding/page.tsx"),
    read("../app/konto/AccountWorkspaceR2.tsx"),
  ]);
  assert.match(page, /<AccountWorkspaceR2/);
  assert.match(page, /if \(intake\.status !== "documents"\) redirect\("\/onboarding"\)/);
  assert.match(onboarding, /<IntakeR1/);
  assert.match(onboarding, /completionHref="\/konto"/);
  assert.match(workspace, /useState<View>\("home"\)/);
  assert.match(workspace, /view === "documents"/);
  assert.match(workspace, /submissionEnabled=\{intakeEnabled && intakeState\.status === "documents"\}/);
  assert.match(workspace, /submissionLockedMessage=\{intakeEnabled \? messages\.submissionLocked : messages\.documentsStoredOnly\}/);
});

test("documents belong to the account workspace after intake completion", async () => {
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

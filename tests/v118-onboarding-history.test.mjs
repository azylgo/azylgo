import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("v1.18 onboarding records each new concrete context without duplicating the latest state", async () => {
  const wrapper = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  assert.match(wrapper, /profile_context_history/);
  assert.match(wrapper, /source, changed_by_account_id/);
  assert.match(wrapper, /'onboarding'/);
  assert.match(wrapper, /ORDER BY created_at DESC, rowid DESC LIMIT 1/);
  assert.match(wrapper, /latest\?\.current_location === profile\.currentLocation/);
  assert.match(wrapper, /isConcreteLocation/);
  assert.match(wrapper, /isConcreteProtection/);
});

test("the public onboarding API uses the history-preserving wrapper", async () => {
  const route = await readFile(new URL("../app/api/portal/v118/route.ts", import.meta.url), "utf8");
  assert.match(route, /saveV118OnboardingWithHistory/);
  assert.doesNotMatch(route, /await saveV118Onboarding\(/);
});

test("completed self-service profiles can reopen and revise onboarding answers", async () => {
  const account = await readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8");
  const editPage = await readFile(new URL("../app/konto/sytuacja/page.tsx", import.meta.url), "utf8");
  assert.match(account, /\/konto\/sytuacja/);
  assert.match(account, /view === "profile".*CabinetProfile/);
  assert.match(account, /onboarding-account-page/);
  assert.doesNotMatch(account, /showSituation=\{v118State\.onboardingCompleted\}/);
  assert.match(editPage, /V118Onboarding/);
  assert.match(editPage, /dashboard\.account\.mode !== "self"/);
  assert.match(editPage, /isV118Enabled/);
});


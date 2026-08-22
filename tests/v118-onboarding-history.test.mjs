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

test("V2 self-service accounts stay in the account workspace and legacy situation redirects", async () => {
  const [account, workspace, editPage] = await Promise.all([
    readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/AccountWorkspaceR2.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/sytuacja/page.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(account, /accountContext\.account\.mode === "self"/);
  assert.match(account, /<AccountWorkspaceR2/);
  assert.match(workspace, /<IntakeR1/);
  assert.match(workspace, /<IntakeDocumentsR1/);
  assert.match(
    editPage,
    /dashboard\.account\.mode === "self"\) redirect\("\/konto"\)/,
  );
  assert.match(editPage, /isV118Enabled/);
});

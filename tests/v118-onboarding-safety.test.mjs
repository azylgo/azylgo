import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the new release gate is unconditional and has no environment fallback", async () => {
  const gate = await readFile(new URL("../lib/v118-feature.ts", import.meta.url), "utf8");
  assert.match(gate, /return true/);
  assert.doesNotMatch(gate, /process\.env|FEATURE|FLAG|false/);
});

test("an incomplete personal account always receives onboarding before any cabinet surface", async () => {
  const page = await readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8");
  const personalBranch = page.slice(page.indexOf('dashboard.account.mode === "self"'));
  const onboardingRender = personalBranch.indexOf("<V118Onboarding");
  const oldDashboardRender = personalBranch.indexOf("<AccountDashboard");
  assert.match(personalBranch, /if \(v118State\.onboardingCompleted\)/);
  assert.ok(onboardingRender >= 0, "mandatory onboarding render is missing");
  assert.ok(oldDashboardRender > onboardingRender, "personal onboarding must not fall through to the old dashboard");
  assert.match(personalBranch, /v118State\.onboardingCompleted[\s\S]*<CabinetShell/);
});

test("minimal onboarding starts with location and excludes legacy legal triage questions", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const stepType = onboarding.slice(onboarding.indexOf("type StepKey"), onboarding.indexOf("const STEP_ORDER"));
  const stepOrder = onboarding.slice(onboarding.indexOf("const STEP_ORDER"), onboarding.indexOf("function baseInput"));
  assert.match(stepOrder, /\[\s*"location",\s*"application",\s*"full_name",\s*"birth_date",\s*"nationality",\s*"identifier_kind",\s*"identifier_value",\s*"summary",?\s*\]/);
  assert.match(onboarding, /currentStep: "location"/);
  assert.doesNotMatch(stepType, /urgent|benefit|lawyer|protection_stage|accommodation/);
  assert.doesNotMatch(onboarding, /activeStep === "urgent"|activeStep === "benefit|activeStep === "lawyer/);
});

test("NONE skips identifier value while every other kind keeps it in the flow", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const start = onboarding.indexOf("function stepsForInput");
  const end = onboarding.indexOf("function availableStep");
  const branching = onboarding.slice(start, end);
  assert.match(branching, /identifierKind === "NONE"/);
  assert.match(branching, /filter\(\(step\) => step !== "identifier_value"\)/);
});

test("role separation remains intact: helper, representative and lawyer never enter personal onboarding", async () => {
  const page = await readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8");
  assert.match(page, /dashboard\.account\.mode === "self"/);
  assert.match(page, /dashboard\.account\.mode === "helper"/);
  assert.match(page, /<AccountDashboard initialDashboard=\{dashboard\}/);
});

test("onboarding requests retain origin, authentication, size and no-store safeguards", async () => {
  const route = await readFile(new URL("../app/api/portal/v118/onboarding/route.ts", import.meta.url), "utf8");
  assert.match(route, /MAX_REQUEST_BYTES/);
  assert.match(route, /sameOrigin\(request\)/);
  assert.match(route, /getPortalUser\(\)/);
  assert.match(route, /private, no-store/);
  assert.match(route, /application\/json/);
  assert.match(route, /action !== "save" && action !== "complete"/);
});

test("saving is recoverable and repeat clicks are blocked while one request is active", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(onboarding, /setBusy\(true\)/);
  assert.match(onboarding, /finally\s*\{\s*setBusy\(false\)/);
  assert.match(onboarding, /disabled=\{busy/);
  assert.match(onboarding, /role="alert"/);
  assert.match(onboarding, /errorRef\.current\?\.focus\(\)/);
  assert.match(onboarding, /aria-live="polite"/);
});

test("urgent facts remain in the extended legal model but cannot auto-submit legal outcomes", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const reconstruction = await readFile(new URL("../lib/v118-case-reconstruction.ts", import.meta.url), "utf8");
  assert.doesNotMatch(onboarding, /activeStep === "urgent"/);
  assert.match(reconstruction, /nextActionFromOnboarding/);
  assert.match(reconstruction, /urgentFlags/);
  assert.doesNotMatch(reconstruction, /auto(?:matic)?Submit|sendAutomatically|legalOutcome/);
});

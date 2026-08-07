import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("v1.18 asks about immediate safety before location, procedure and identity details", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(onboarding, /const result: StepKey\[] = \["urgent", "location", "application"\]/);
  assert.match(onboarding, /result\.push\("birth_date", "nationality"\)/);
  assert.match(onboarding, /currentStep: "urgent"/);
  assert.match(onboarding, /activeStep === "urgent" && immediate/);
  assert.match(onboarding, /href="\/pomoc"/);
  assert.match(onboarding, /messages\.steps\.urgent\.continueAction/);
});

test("urgent onboarding answers remain facts and never become automatic legal outcomes", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const reconstruction = await readFile(new URL("../lib/v118-case-reconstruction.ts", import.meta.url), "utf8");
  assert.match(onboarding, /urgentFlags/);
  assert.match(reconstruction, /nextActionFromOnboarding/);
  assert.doesNotMatch(reconstruction, /auto(?:matic)?Submit|sendAutomatically|legalOutcome/);
});

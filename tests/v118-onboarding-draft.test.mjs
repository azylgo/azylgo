import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  normalizeV118OnboardingDraft,
  onboardingDraftFromBase,
  validateCompletedV118OnboardingDraft,
} from "../lib/v118-onboarding-draft.ts";

function input(overrides = {}) {
  return normalizeV118OnboardingDraft({
    locale: "pl",
    profileFullName: "Testowa Osoba",
    birthDate: "1990-01-01",
    nationality: "Syria",
    location: "at_liberty",
    applicationStatus: "accepted",
    identifierKind: "TZTC",
    identifierValue: "TZTC-123",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "have_current",
    currentStep: "summary",
    benefitApplicationStatus: "not_applicable",
    benefitPaymentStatus: "not_applicable",
    benefitLastPaymentDate: "",
    benefitAddressChanged: "not_applicable",
    benefitAuthorityNotified: "not_applicable",
    ...overrides,
  });
}

test("location and procedure are independent axes in all four core combinations", () => {
  for (const location of ["at_liberty", "detained"]) {
    for (const applicationStatus of ["accepted", "not_applied"]) {
      const draft = input({ location, applicationStatus, identifierKind: "PASSPORT", identifierValue: "P-123" });
      assert.equal(draft.location, location);
      assert.equal(draft.applicationStatus, applicationStatus);
    }
  }
});

test("a completed minimal profile requires a full name, valid past birth date and nationality", () => {
  assert.deepEqual(validateCompletedV118OnboardingDraft(input()), []);
  assert.ok(validateCompletedV118OnboardingDraft(input({ profileFullName: " " })).includes("profileFullName"));
  assert.ok(validateCompletedV118OnboardingDraft(input({ profileFullName: "A" })).includes("profileFullName"));
  assert.ok(validateCompletedV118OnboardingDraft(input({ birthDate: "" })).includes("birthDate"));
  assert.ok(validateCompletedV118OnboardingDraft(input({ birthDate: "2030-01-01" })).includes("birthDate"));
  assert.ok(validateCompletedV118OnboardingDraft(input({ birthDate: "2020-02-31" })).includes("birthDate"));
  assert.ok(!validateCompletedV118OnboardingDraft(input({ birthDate: "1900-01-01" })).includes("birthDate"));
  assert.ok(validateCompletedV118OnboardingDraft(input({ nationality: " " })).includes("nationality"));
});

test("DETENTION_INTERNAL is a first-class identifier and non-NONE identifiers require a value", () => {
  const detained = input({
    location: "detained",
    applicationStatus: "not_applied",
    identifierKind: "DETENTION_INTERNAL",
    identifierValue: "  D-42  ",
  });
  assert.equal(detained.identifierKind, "DETENTION_INTERNAL");
  assert.equal(detained.identifierValue, "D-42");
  assert.deepEqual(validateCompletedV118OnboardingDraft(detained), []);
  assert.ok(validateCompletedV118OnboardingDraft(input({ identifierValue: " " })).includes("identifierValue"));
});

test("NONE clears an earlier identifier value and can complete without inventing a number", () => {
  const none = input({ identifierKind: "NONE", identifierValue: "must disappear" });
  assert.equal(none.identifierValue, "");
  assert.deepEqual(validateCompletedV118OnboardingDraft(none), []);
});

test("changing a branch removes identifier kinds that are no longer available", () => {
  const released = input({
    location: "at_liberty",
    applicationStatus: "accepted",
    identifierKind: "DETENTION_INTERNAL",
    identifierValue: "D-42",
  });
  assert.equal(released.identifierKind, "NONE");
  assert.equal(released.identifierValue, "");

  const outsideProcedure = input({
    location: "at_liberty",
    applicationStatus: "not_applied",
    identifierKind: "TZTC",
    identifierValue: "TZTC-123",
  });
  assert.equal(outsideProcedure.identifierKind, "NONE");
  assert.equal(outsideProcedure.identifierValue, "");
});

test("identity fields are trimmed and bounded without leaking into URLs", async () => {
  const normalized = input({
    profileFullName: "  Łukasz Testowy  ",
    nationality: "  سورية  ",
    identifierValue: "  AB 12-34  ",
  });
  assert.equal(normalized.profileFullName, "Łukasz Testowy");
  assert.equal(normalized.nationality, "سورية");
  assert.equal(normalized.identifierValue, "AB 12-34");

  const route = await readFile(new URL("../app/api/portal/v118/onboarding/route.ts", import.meta.url), "utf8");
  assert.match(route, /replace\(\/\[\\u0000-\\u001F\\u007F\]\/g, ""\)/);
  assert.match(route, /profileFullName: text\(input\.profileFullName, 160\)/);
  assert.match(route, /identifierValue: text\(input\.identifierValue, 120\)/);
  assert.doesNotMatch(route, /searchParams|URLSearchParams/);
});

test("a legacy draft resumes as incomplete at the first missing identity field", async () => {
  const restored = onboardingDraftFromBase({
    birthDate: "1990-01-01",
    nationality: "Syria",
    location: "detained",
    applicationStatus: "accepted",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "unknown",
    currentStep: "urgent",
  });
  assert.equal(restored.profileFullName, "");
  assert.equal(restored.identifierKind, "NONE");
  assert.ok(validateCompletedV118OnboardingDraft(restored).includes("profileFullName"));
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(component, /STEP_ORDER\.includes\(value as StepKey\) \? value as StepKey : "location"/);
});

test("draft persistence is account-scoped, idempotent and updates only the current profile", async () => {
  const persistence = await readFile(new URL("../db/v118-onboarding-draft.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/onboarding/route.ts", import.meta.url), "utf8");
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");

  assert.match(persistence, /account_id TEXT PRIMARY KEY/);
  assert.match(persistence, /ON CONFLICT\(account_id\) DO UPDATE/);
  assert.match(persistence, /dashboard\.account\.mode !== "self"/);
  assert.match(persistence, /saveV118OnboardingWithHistory/);
  assert.match(persistence, /person_profiles/);
  assert.match(persistence, /profileFullName/);
  assert.match(persistence, /identifierKind/);
  assert.match(route, /getPortalUser/);
  assert.match(route, /sameOrigin/);
  assert.doesNotMatch(route, /accountId\s*=\s*text\(payload|accountId\s*=\s*text\(input/);
  assert.match(component, /\/api\/portal\/v118\/onboarding/);
});

test("every transition persists currentStep and resume restores the same draft", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(component, /action: complete \? "complete" : "save"/);
  assert.match(component, /currentStep: nextStep/);
  assert.match(component, /setStep\(normalizedStep\(restored\.currentStep\)\)/);
  assert.match(component, /await persist\(previous, false/);
  assert.match(component, /draftRestored/);
});

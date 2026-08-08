import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  legacyBenefitStatus,
  normalizeV118OnboardingDraft,
  onboardingDraftFromBase,
  validateCompletedV118OnboardingDraft,
} from "../lib/v118-onboarding-draft.ts";

function input(overrides = {}) {
  return normalizeV118OnboardingDraft({
    locale: "pl",
    birthDate: "1990-01-01",
    nationality: "Syria",
    location: "at_liberty",
    applicationStatus: "accepted",
    protectionStage: "after_interview_waiting_decision",
    accommodation: "outside_centre",
    benefitStatus: "applied_waiting",
    householdSize: 1,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "unknown",
    currentStep: "benefit_application",
    benefitApplicationStatus: "submitted",
    benefitPaymentStatus: "unknown",
    benefitLastPaymentDate: "",
    benefitAddressChanged: "not_applicable",
    benefitAuthorityNotified: "not_applicable",
    ...overrides,
  });
}

test("cash-assistance questions survive only for protection procedure outside an open centre", () => {
  const openCentre = input({ accommodation: "open_centre" });
  assert.equal(openCentre.benefitApplicationStatus, "not_applicable");
  assert.equal(openCentre.benefitPaymentStatus, "not_applicable");

  const outsideButNoApplication = input({ applicationStatus: "not_applied" });
  assert.equal(outsideButNoApplication.benefitApplicationStatus, "not_applicable");
  assert.equal(outsideButNoApplication.benefitPaymentStatus, "not_applicable");

  const eligible = input();
  assert.equal(eligible.benefitApplicationStatus, "submitted");
  assert.equal(eligible.benefitPaymentStatus, "unknown");
});

test("the application question and payment question remain separate states", () => {
  const notSubmitted = input({
    benefitApplicationStatus: "not_submitted",
    benefitPaymentStatus: "receiving_now",
    benefitLastPaymentDate: "2026-07-01",
    benefitAddressChanged: "yes",
    benefitAuthorityNotified: "yes",
  });
  assert.equal(notSubmitted.benefitPaymentStatus, "not_applicable");
  assert.equal(notSubmitted.benefitLastPaymentDate, "");
  assert.equal(legacyBenefitStatus(notSubmitted), "not_applied");

  assert.equal(legacyBenefitStatus(input({ benefitPaymentStatus: "receiving_now" })), "receiving");
  assert.equal(legacyBenefitStatus(input({ benefitPaymentStatus: "received_before" })), "applied_waiting");
  assert.equal(legacyBenefitStatus(input({ benefitPaymentStatus: "never_received" })), "applied_waiting");
  assert.equal(legacyBenefitStatus(input({ benefitPaymentStatus: "stopped" })), "stopped");
});

test("stopped payments expose address follow-up without inventing a cause", () => {
  const stopped = input({
    benefitPaymentStatus: "stopped",
    benefitLastPaymentDate: "2026-06-15",
    benefitAddressChanged: "yes",
    benefitAuthorityNotified: "unknown",
  });
  assert.equal(stopped.benefitLastPaymentDate, "2026-06-15");
  assert.equal(stopped.benefitAddressChanged, "yes");
  assert.equal(stopped.benefitAuthorityNotified, "unknown");
  assert.deepEqual(validateCompletedV118OnboardingDraft(stopped), []);

  const noAddressChange = input({
    benefitPaymentStatus: "stopped",
    benefitAddressChanged: "no",
    benefitAuthorityNotified: "yes",
  });
  assert.equal(noAddressChange.benefitAuthorityNotified, "not_applicable");
});

test("honest uncertainty is a valid completed answer", () => {
  const unknown = input({
    benefitApplicationStatus: "unknown",
    benefitPaymentStatus: "receiving_now",
  });
  assert.equal(unknown.benefitPaymentStatus, "not_applicable");
  assert.deepEqual(validateCompletedV118OnboardingDraft(unknown), []);
});

test("legacy onboarding values can be resumed without losing their meaning", () => {
  const restored = onboardingDraftFromBase({
    birthDate: "1990-01-01",
    nationality: "Syria",
    location: "at_liberty",
    applicationStatus: "accepted",
    protectionStage: "after_interview_waiting_decision",
    accommodation: "outside_centre",
    benefitStatus: "stopped",
    householdSize: 2,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "unknown",
    currentStep: "benefit",
  });
  assert.equal(restored.benefitApplicationStatus, "submitted");
  assert.equal(restored.benefitPaymentStatus, "stopped");
});

test("draft persistence is account-scoped, idempotent and keeps identity server-side", async () => {
  const persistence = await readFile(new URL("../db/v118-onboarding-draft.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/onboarding/route.ts", import.meta.url), "utf8");
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");

  assert.match(persistence, /account_id TEXT PRIMARY KEY/);
  assert.match(persistence, /ON CONFLICT\(account_id\) DO UPDATE/);
  assert.match(persistence, /dashboard\.account\.mode !== "self"/);
  assert.match(persistence, /saveV118OnboardingWithHistory/);
  assert.match(route, /getPortalUser/);
  assert.match(route, /sameOrigin/);
  assert.doesNotMatch(route, /searchParams/);
  assert.doesNotMatch(route, /accountId\s*=\s*text\(payload/);
  assert.match(component, /\/api\/portal\/v118\/onboarding/);
  assert.doesNotMatch(component, /givenName|familyName|preferredLanguage|languageSelector/);
});

test("every branch transition is saved instead of waiting for birth date and nationality", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(component, /action: complete \? "complete" : "save"/);
  assert.doesNotMatch(component, /if \(!nextInput\.birthDate \|\| nextInput\.nationality/);
  assert.match(component, /await persist\(previous, false/);
  assert.match(component, /draftRestored/);
});

test("the stopped-payment detail branch appears only after a submitted application and stopped payments", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(component, /benefitApplicationStatus === "submitted"/);
  assert.match(component, /benefitPaymentStatus === "stopped"/);
  assert.match(component, /input\.benefitAddressChanged === "yes"/);
  assert.doesNotMatch(component, /Czy otrzymujesz 750|750 zł/);
});

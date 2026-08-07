import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const baseInput = {
  birthDate: "1990-01-01",
  nationality: "Syria",
  location: "at_liberty",
  applicationStatus: "accepted",
  protectionStage: "before_interview",
  accommodation: "outside_centre",
  benefitStatus: "not_applicable",
  benefitApplicationStatus: "unknown",
  benefitPaymentStatus: "not_applicable",
  householdSize: null,
  benefitLastPaymentDate: "",
  benefitAddressChanged: "not_applicable",
  benefitAddressNotified: "not_applicable",
  lawyerStatus: "unknown",
  lawyerDetails: "",
  urgentFlags: [],
  idDocumentStatus: "unknown",
  currentStep: "urgent",
};

function leafKeys(value, prefix = "") {
  if (Array.isArray(value)) return value.flatMap((item, index) => leafKeys(item, `${prefix}[${index}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => leafKeys(item, prefix ? `${prefix}.${key}` : key));
  }
  return [prefix];
}

test("money assistance appears only for an active protection procedure outside an open centre", async () => {
  const {
    benefitsQuestionApplies,
    benefitPaymentQuestionApplies,
    benefitStoppedDetailsApply,
    benefitAddressNotificationQuestionApplies,
  } = await import("../lib/v118-case-reconstruction.ts");

  assert.equal(benefitsQuestionApplies(baseInput), true);
  assert.equal(benefitsQuestionApplies({ ...baseInput, accommodation: "open_centre" }), false);
  assert.equal(benefitsQuestionApplies({ ...baseInput, location: "detained" }), false);
  assert.equal(benefitsQuestionApplies({ ...baseInput, applicationStatus: "intent_not_accepted" }), false);
  assert.equal(benefitsQuestionApplies({ ...baseInput, protectionStage: "positive_decision" }), false);
  assert.equal(benefitsQuestionApplies({ ...baseInput, location: "recently_released" }), true);

  const applied = { ...baseInput, benefitApplicationStatus: "applied", benefitPaymentStatus: "unknown" };
  assert.equal(benefitPaymentQuestionApplies(applied), true);
  assert.equal(benefitPaymentQuestionApplies({ ...baseInput, benefitApplicationStatus: "not_applied" }), false);
  const stopped = { ...applied, benefitPaymentStatus: "stopped", benefitAddressChanged: "unknown" };
  assert.equal(benefitStoppedDetailsApply(stopped), true);
  assert.equal(benefitAddressNotificationQuestionApplies(stopped), false);
  assert.equal(benefitAddressNotificationQuestionApplies({ ...stopped, benefitAddressChanged: "yes", benefitAddressNotified: "unknown" }), true);
});

test("hidden money answers are cleared and legacy status stays compatible", async () => {
  const { normalizeConditionalAnswers } = await import("../lib/v118-case-reconstruction.ts");
  const stopped = normalizeConditionalAnswers({
    ...baseInput,
    benefitApplicationStatus: "applied",
    benefitPaymentStatus: "stopped",
    benefitLastPaymentDate: "2026-07-01",
    benefitAddressChanged: "yes",
    benefitAddressNotified: "no",
  });
  assert.equal(stopped.benefitStatus, "stopped");
  assert.equal(stopped.benefitLastPaymentDate, "2026-07-01");
  assert.equal(stopped.benefitAddressNotified, "no");

  const openCentre = normalizeConditionalAnswers({ ...stopped, accommodation: "open_centre" });
  assert.equal(openCentre.benefitStatus, "not_applicable");
  assert.equal(openCentre.benefitApplicationStatus, "not_applicable");
  assert.equal(openCentre.benefitPaymentStatus, "not_applicable");
  assert.equal(openCentre.householdSize, null);
  assert.equal(openCentre.benefitLastPaymentDate, "");
  assert.equal(openCentre.benefitAddressChanged, "not_applicable");
  assert.equal(openCentre.benefitAddressNotified, "not_applicable");
});

test("unknown procedural answers do not manufacture a legal proceeding", async () => {
  const { proceedingCandidatesFromOnboarding, nextActionFromOnboarding } = await import("../lib/v118-case-reconstruction.ts");
  const unknown = {
    ...baseInput,
    applicationStatus: "unknown",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    benefitApplicationStatus: "not_applicable",
    benefitPaymentStatus: "not_applicable",
  };
  assert.deepEqual(proceedingCandidatesFromOnboarding(unknown), []);
  assert.equal(nextActionFromOnboarding(unknown), "upload_all_documents");
});

test("the onboarding saves from the first step and restores all conditional answers", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const persistence = await readFile(new URL("../db/v118-onboarding.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/route.ts", import.meta.url), "utf8");

  assert.match(component, /action: complete \? "complete_onboarding" : "save_onboarding"/);
  assert.doesNotMatch(component, /if \(!nextInput\.birthDate/);
  assert.match(component, /await persist\(previous, false, false\)/);
  assert.match(component, /benefit_application/);
  assert.match(component, /benefit_address_notified/);
  assert.match(persistence, /v118_onboarding_money_details/);
  assert.match(persistence, /ON CONFLICT\(account_id\) DO UPDATE/);
  assert.match(persistence, /getV118WorkspaceStateWithContract/);
  assert.match(route, /getV118WorkspaceStateWithContract/);
  assert.match(route, /isV118BenefitApplicationStatus/);
  assert.match(route, /isV118BenefitPaymentStatus/);
});

test("onboarding copy never asks about a fixed 750 zł amount", async () => {
  const copy = await readFile(new URL("../app/content/v118-onboarding-locales.ts", import.meta.url), "utf8");
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(copy, /750\s*zł/i);
  assert.doesNotMatch(component, /750\s*zł/i);
  assert.match(copy, /osobny wniosek o pieniądze/);
  assert.match(copy, /received_before/);
  assert.match(copy, /never_paid/);
  assert.match(copy, /stopped/);
});

test("auth and onboarding locale packs have exact parity and native RTL metadata", async () => {
  const { authLocaleRegistry } = await import("../app/content/auth-locales.ts");
  const { v118OnboardingLocaleRegistry } = await import("../app/content/v118-onboarding-locales.ts");
  const { V118_LOCALE_META, V118_LOCALE_VALUES } = await import("../lib/v118-locale.ts");
  const authKeys = leafKeys(authLocaleRegistry.pl);
  const onboardingKeys = leafKeys(v118OnboardingLocaleRegistry.pl);
  for (const locale of V118_LOCALE_VALUES) {
    assert.deepEqual(leafKeys(authLocaleRegistry[locale]), authKeys, `auth parity: ${locale}`);
    assert.deepEqual(leafKeys(v118OnboardingLocaleRegistry[locale]), onboardingKeys, `onboarding parity: ${locale}`);
  }
  for (const locale of ["ar", "fa", "ps", "ur"]) assert.equal(V118_LOCALE_META[locale].direction, "rtl");
  for (const locale of ["pl", "ru", "uk"]) assert.equal(V118_LOCALE_META[locale].direction, "ltr");
  assert.equal(V118_LOCALE_META.ps.label, "پښتو");
  assert.equal(V118_LOCALE_META.uk.label, "Українська");
});

test("account type is separate from access and self-declared status is not verification", async () => {
  const configuration = await readFile(new URL("../db/v118-account-configuration.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/onboarding/route.ts", import.meta.url), "utf8");
  const auth = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");

  assert.match(configuration, /ordinary_helper/);
  assert.match(configuration, /authorized_representative/);
  assert.match(configuration, /verification_status.*self_declared/s);
  assert.doesNotMatch(configuration, /INSERT INTO person_profiles/);
  assert.doesNotMatch(configuration, /profile_representative_access/);
  assert.doesNotMatch(configuration, /organization_profile_access/);
  assert.match(route, /getPortalUser/);
  assert.match(route, /isSameOrigin/);
  assert.doesNotMatch(route, /accountId.*body/);
  assert.match(auth, /helperKind/);
  assert.match(auth, /role: SelfServiceRole/);
});

test("unauthenticated and cross-origin account configuration never reaches account data", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("v118-onboarding-auth", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  let touchedDatabase = false;
  const database = {
    prepare() {
      touchedDatabase = true;
      throw new Error("D1 must not be touched before authentication");
    },
  };
  const assets = { fetch: async () => new Response("Not found", { status: 404 }) };

  const unauthenticated = await worker.fetch(new Request("https://app.azylgo.pl/api/portal/onboarding", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://app.azylgo.pl" },
    body: JSON.stringify({ action: "configure_account", role: "applicant", helperKind: "not_applicable", locale: "pl" }),
  }), { ASSETS: assets, DB: database }, ctx);
  assert.equal(unauthenticated.status, 401);
  assert.equal(touchedDatabase, false);

  const crossOrigin = await worker.fetch(new Request("https://app.azylgo.pl/api/portal/onboarding", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    body: JSON.stringify({ action: "configure_account", role: "applicant", helperKind: "not_applicable", locale: "pl" }),
  }), { ASSETS: assets, DB: database }, ctx);
  assert.equal(crossOrigin.status, 403);
  assert.equal(touchedDatabase, false);
});

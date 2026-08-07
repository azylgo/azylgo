import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  V118_LOCALE_META,
  V118_LOCALE_VALUES,
  resolveV118Locale,
} from "../lib/v118-locale.ts";
import {
  v118OnboardingLocaleRegistry,
} from "../app/content/v118-onboarding-locales.ts";
import {
  v118OnboardingRuntimeMessages,
} from "../app/content/v118-onboarding-runtime-locales.ts";
import {
  normalizeV118OnboardingDraft,
} from "../lib/v118-onboarding-draft.ts";

function leafKeys(value, prefix = "") {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leafKeys(item, `${prefix}[${index}]`));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => leafKeys(item, prefix ? `${prefix}.${key}` : key));
  }
  return [prefix];
}

function draft(locale) {
  return normalizeV118OnboardingDraft({
    locale,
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
  });
}

test("all onboarding locale packs have exact stable-key parity", () => {
  const expected = leafKeys(v118OnboardingLocaleRegistry.pl);
  for (const locale of V118_LOCALE_VALUES) {
    assert.deepEqual(leafKeys(v118OnboardingLocaleRegistry[locale]), expected, locale);
    const runtime = v118OnboardingRuntimeMessages(locale);
    assert.equal(typeof runtime.loadingDraft, "string");
    assert.equal(typeof runtime.draftRestored, "string");
    assert.deepEqual(Object.keys(runtime.draftBenefit.application.options), [
      "submitted",
      "not_submitted",
      "unknown",
    ]);
    assert.deepEqual(Object.keys(runtime.draftBenefit.payment.options), [
      "receiving_now",
      "received_before",
      "never_received",
      "stopped",
      "unknown",
    ]);
  }
});

test("Arabic-script locales use native RTL metadata and native names without flags", () => {
  for (const locale of ["ar", "fa", "ps", "ur"]) {
    assert.equal(V118_LOCALE_META[locale].direction, "rtl");
  }
  for (const locale of ["pl", "ru", "uk"]) {
    assert.equal(V118_LOCALE_META[locale].direction, "ltr");
  }
  assert.equal(V118_LOCALE_META.ar.label, "العربية");
  assert.equal(V118_LOCALE_META.fa.label, "دری / فارسی");
  assert.equal(V118_LOCALE_META.ps.label, "پښتو");
  assert.equal(V118_LOCALE_META.ur.label, "اردو");
  assert.doesNotMatch(Object.values(V118_LOCALE_META).map((item) => item.label).join(" "), /[🇦-🇿]/u);
});

test("locale is normalized and persisted independently from branching", () => {
  assert.equal(resolveV118Locale("ar-EG"), "ar");
  assert.equal(resolveV118Locale("uk_UA"), "uk");
  assert.equal(resolveV118Locale("unsupported"), "pl");
  assert.equal(draft("ar").locale, "ar");
  assert.equal(draft(undefined).locale, "pl");
});

test("one shared onboarding applies lang, dir, logical CSS and mirrored arrows", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/konto/V118Onboarding.module.css", import.meta.url), "utf8");
  assert.match(component, /dir=\{localeMeta\.direction\}/);
  assert.match(component, /lang=\{localeMeta\.htmlLang\}/);
  assert.match(component, /V118_LOCALE_VALUES\.map/);
  assert.match(component, /localStyles\.arrow/);
  assert.match(css, /\[dir="rtl"\] \.arrow/);
  assert.match(css, /inset-inline-end/);
  assert.doesNotMatch(component, /flag|🇵🇱|🇺🇦|🇷🇺/i);
});

test("business branching never depends on locale", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const start = component.indexOf("function stepsForInput");
  const end = component.indexOf("function availableStep");
  const branching = component.slice(start, end);
  assert.doesNotMatch(branching, /locale|language|htmlLang|direction/);
  assert.match(branching, /benefitsQuestionApplies/);
  assert.match(branching, /benefitApplicationStatus === "submitted"/);
});

test("the server validates locale and never accepts client identity", async () => {
  const route = await readFile(new URL("../app/api/portal/v118/onboarding/route.ts", import.meta.url), "utf8");
  const persistence = await readFile(new URL("../db/v118-onboarding-draft.ts", import.meta.url), "utf8");
  assert.match(route, /isV118Locale\(locale\)/);
  assert.match(route, /getPortalUser/);
  assert.doesNotMatch(route, /accountId\s*=\s*text\(input/);
  assert.match(persistence, /account_id TEXT PRIMARY KEY/);
  assert.match(persistence, /payload_json/);
});

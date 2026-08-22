import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { V118_LOCALE_META, V118_LOCALE_VALUES, resolveV118Locale } from "../lib/v118-locale.ts";
import { v118OnboardingLocaleRegistry } from "../app/content/v118-onboarding-locales.ts";
import { v118OnboardingRuntimeMessages } from "../app/content/v118-onboarding-runtime-locales.ts";
import { normalizeV118OnboardingDraft } from "../lib/v118-onboarding-draft.ts";

function leafKeys(value, prefix = "") {
  if (Array.isArray(value)) return value.flatMap((item, index) => leafKeys(item, `${prefix}[${index}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => leafKeys(item, prefix ? `${prefix}.${key}` : key));
  }
  return [prefix];
}

function draft(locale) {
  return normalizeV118OnboardingDraft({
    locale,
    profileFullName: "Test User",
    birthDate: "1990-01-01",
    nationality: "Syria",
    location: "at_liberty",
    applicationStatus: "accepted",
    identifierKind: "TZTC",
    identifierValue: "T-1",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "have_current",
    currentStep: "identifier_kind",
    benefitApplicationStatus: "not_applicable",
    benefitPaymentStatus: "not_applicable",
    benefitLastPaymentDate: "",
    benefitAddressChanged: "not_applicable",
    benefitAuthorityNotified: "not_applicable",
  });
}

test("all onboarding locale packs keep exact stable-key parity", () => {
  const expected = leafKeys(v118OnboardingLocaleRegistry.pl);
  for (const locale of V118_LOCALE_VALUES) {
    assert.deepEqual(leafKeys(v118OnboardingLocaleRegistry[locale]), expected, locale);
    const runtime = v118OnboardingRuntimeMessages(locale);
    assert.equal(typeof runtime.loadingDraft, "string");
    assert.equal(typeof runtime.draftRestored, "string");
    assert.equal(typeof runtime.required, "string");
  }
});

test("the minimal profile copy has one typed structure for every supported locale", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  assert.match(component, /Record<V118Locale,/);
  for (const locale of V118_LOCALE_VALUES) {
    assert.match(component, new RegExp(`\\n\\s{2}${locale}: \\{`), locale);
  }
  for (const key of ["fullNameTitle", "procedureTitle", "identifierTitle", "identifierValueTitle", "identifierLabels"]) {
    assert.match(component, new RegExp(`${key}:`), key);
  }
});

test("Arabic-script locales use native RTL metadata and native names without flags", () => {
  for (const locale of ["ar", "fa", "ps", "ur"]) assert.equal(V118_LOCALE_META[locale].direction, "rtl");
  for (const locale of ["pl", "ru", "uk"]) assert.equal(V118_LOCALE_META[locale].direction, "ltr");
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
  assert.equal(draft("ar").currentStep, draft("pl").currentStep);
  assert.equal(draft("ar").identifierKind, draft("pl").identifierKind);
});

test("one shared onboarding applies lang, dir and logical CSS", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/konto/V118Onboarding.module.css", import.meta.url), "utf8");
  assert.match(component, /dir=\{localeMeta\.direction\}/);
  assert.match(component, /lang=\{localeMeta\.htmlLang\}/);
  assert.match(component, /V118_LOCALE_VALUES\.map/);
  assert.match(css, /inset-inline-end|margin-inline|padding-inline/);
  assert.doesNotMatch(component, /🇵🇱|🇺🇦|🇷🇺/u);
});

test("minimal business branching is locale-independent", async () => {
  const component = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const stepsStart = component.indexOf("function stepsForInput");
  const stepsEnd = component.indexOf("function availableStep");
  const identifiersStart = component.indexOf("function identifierChoices");
  const identifiersEnd = component.indexOf("export default function V118Onboarding");
  const branching = component.slice(stepsStart, stepsEnd) + component.slice(identifiersStart, identifiersEnd);
  assert.doesNotMatch(branching, /input\.locale|htmlLang|direction/);
  assert.match(branching, /identifierKind === "NONE"/);
  assert.match(branching, /input\.location === "detained"/);
  assert.match(branching, /input\.applicationStatus === "accepted"/);
  assert.doesNotMatch(branching, /benefitsQuestionApplies|benefitApplicationStatus/);
});

test("the server validates locale and keeps identity account-scoped", async () => {
  const route = await readFile(new URL("../app/api/portal/v118/onboarding/route.ts", import.meta.url), "utf8");
  const persistence = await readFile(new URL("../db/v118-onboarding-draft.ts", import.meta.url), "utf8");
  assert.match(route, /isV118Locale\(locale\)/);
  assert.match(route, /getPortalUser/);
  assert.doesNotMatch(route, /accountId\s*=\s*text\(input/);
  assert.match(persistence, /account_id TEXT PRIMARY KEY/);
  assert.match(persistence, /payload_json/);
});

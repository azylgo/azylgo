import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocalePreferences,
} from "../lib/azylgo-locale.ts";
import { landingR4LocaleRegistry } from "../app/content/landing-r4.ts";
import {
  landingR1Href,
  shouldForceLandingLanguagePicker,
} from "../app/components/landing-r1-links.ts";

const expectedLocales = [
  "pl", "en", "uk", "ru", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am",
];

function messageShape(value, path = "root", result = []) {
  if (Array.isArray(value)) {
    result.push(`${path}[]:${value.length}`);
    value.forEach((item, index) => messageShape(item, `${path}[${index}]`, result));
    return result;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value).sort()) messageShape(value[key], `${path}.${key}`, result);
    return result;
  }
  result.push(`${path}:${typeof value}`);
  return result;
}

function textLeaves(value, result = []) {
  if (Array.isArray(value)) {
    value.forEach((item) => textLeaves(item, result));
    return result;
  }
  if (value && typeof value === "object") {
    Object.values(value).forEach((item) => textLeaves(item, result));
    return result;
  }
  if (typeof value === "string") result.push(value);
  return result;
}

test("landing exposes the agreed 13 language choices without flags", () => {
  assert.deepEqual([...AZYLGO_LOCALE_VALUES], expectedLocales);

  for (const locale of AZYLGO_LOCALE_VALUES) {
    const entry = AZYLGO_LOCALE_META[locale];
    assert.ok(entry.label);
    assert.ok(entry.englishLabel);
    assert.ok(entry.selectorLabel.includes(entry.label));
    assert.equal(/[\u{1F1E6}-\u{1F1FF}]/u.test(entry.selectorLabel), false);
  }
});

test("visual-first landing has complete keyed copy for every supported locale", () => {
  assert.deepEqual(Object.keys(landingR4LocaleRegistry), expectedLocales);
  assert.equal(new Set(Object.values(landingR4LocaleRegistry)).size, expectedLocales.length);

  const expectedShape = messageShape(landingR4LocaleRegistry.pl);
  for (const locale of expectedLocales) {
    const pack = landingR4LocaleRegistry[locale];
    assert.deepEqual(messageShape(pack), expectedShape, `Landing key parity failed for ${locale}`);
    const leaves = textLeaves(pack);
    assert.ok(leaves.length > 40, `Landing pack ${locale} is unexpectedly small`);
    assert.deepEqual(leaves.filter((value) => value.trim().length === 0), []);
    if (locale !== "en") {
      assert.notEqual(pack.hero.title, landingR4LocaleRegistry.en.hero.title, `${locale} hero fell back to English`);
      assert.notEqual(pack.problems.items[0], landingR4LocaleRegistry.en.problems.items[0], `${locale} problems fell back to English`);
    }
  }
});

test("unsupported device preferences fall back to English and require a choice", () => {
  assert.deepEqual(resolveAzylGoLocalePreferences(["de-DE", "es"]), {
    locale: "en",
    supported: false,
  });
  assert.deepEqual(resolveAzylGoLocalePreferences(["de-DE", "fr-FR"]), {
    locale: "fr",
    supported: true,
  });
});

test("auth links preserve the selected language and detention can force the picker", () => {
  assert.equal(landingR1Href("/rejestracja", "fa-AF"), "/rejestracja?lang=fa-AF");
  assert.equal(
    landingR1Href("/rejestracja", "pl", "/onboarding"),
    "/rejestracja?lang=pl&returnTo=%2Fonboarding",
  );
  assert.equal(landingR1Href("/logowanie", "uk"), "/logowanie?lang=uk");
  assert.equal(shouldForceLandingLanguagePicker("1"), true);
  assert.equal(shouldForceLandingLanguagePicker("0"), false);
  assert.equal(shouldForceLandingLanguagePicker(undefined), false);
});

test("landing primary calls to action register in every locale", () => {
  assert.equal(landingR4LocaleRegistry.pl.navigation.register, "Zarejestruj się");
  assert.equal(landingR4LocaleRegistry.pl.hero.primary, "Zarejestruj się");
  assert.equal(landingR4LocaleRegistry.pl.finalCta.primary, "Zarejestruj się");
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const copy = landingR4LocaleRegistry[locale];
    assert.equal(copy.hero.primary, copy.navigation.register, locale);
    assert.equal(copy.finalCta.primary, copy.navigation.register, locale);
  }
});

test("landing handoff is wired to signed locale storage and document direction", () => {
  const source = fs.readFileSync(new URL("../app/components/LandingR1.tsx", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const layout = fs.readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");

  assert.match(source, /fetch\("\/rejestracja\/locale"/);
  assert.match(source, /document\.documentElement\.dir/);
  assert.match(source, /AZYLGO_LOCALE_VALUES\.map/);
  assert.match(source, /landingR1Href\("\/rejestracja", locale, "\/onboarding"\)/);
  assert.match(page, /forcePicker \|\| language\.pickerRequired/);
  assert.match(layout, /<html lang=\{locale\.htmlLang\} dir=\{locale\.direction\}/);
});

test("landing renders one visual information architecture without Polish-only or registration-copy branches", () => {
  const source = fs.readFileSync(new URL("../app/components/LandingR1.tsx", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(source, /landingR4Messages\(locale\)/);
  assert.match(source, /landing\.problems\.items\.map/);
  assert.match(source, /landing\.journey\.items\.map/);
  assert.match(source, /landing\.workspace\.items\.map/);
  assert.match(source, /landing\.professionals\.steps\.map/);
  assert.doesNotMatch(source, /getMessages\(["']pl["']\)/);
  assert.doesNotMatch(source, /legacyLanding/);
  assert.doesNotMatch(source, /locale\s*===\s*["']pl["']/);
  assert.doesNotMatch(source, /verificationIntro|verificationSentTitle|intro\[["']sign-up["']\]/);
  assert.doesNotMatch(source, /href=\{[^}]*navigator/);
  assert.match(page, /export async function generateMetadata/);
  assert.match(page, /landingR4Messages\(language\.locale\)/);
  assert.match(page, /redirect\(user \? "\/admin" : "\/logowanie\?returnTo=\/admin&lang=pl"\)/);
});

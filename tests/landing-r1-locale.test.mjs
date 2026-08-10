import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocalePreferences,
} from "../lib/azylgo-locale.ts";
import {
  landingR1Href,
  shouldForceLandingLanguagePicker,
} from "../app/components/landing-r1-links.ts";

const expectedLocales = [
  "pl", "en", "uk", "ru", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am",
];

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
  assert.equal(landingR1Href("/logowanie", "uk"), "/logowanie?lang=uk");
  assert.equal(shouldForceLandingLanguagePicker("1"), true);
  assert.equal(shouldForceLandingLanguagePicker("0"), false);
  assert.equal(shouldForceLandingLanguagePicker(undefined), false);
});

test("landing handoff is wired to signed locale storage and document direction", () => {
  const source = fs.readFileSync(new URL("../app/components/LandingR1.tsx", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const layout = fs.readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");

  assert.match(source, /fetch\("\/rejestracja\/locale"/);
  assert.match(source, /document\.documentElement\.dir/);
  assert.match(source, /AZYLGO_LOCALE_VALUES\.map/);
  assert.match(page, /forcePicker \|\| language\.pickerRequired/);
  assert.match(layout, /<html lang=\{locale\.htmlLang\} dir=\{locale\.direction\}/);
});

test("landing product content is keyed and is not rendered through a Polish-only branch", () => {
  const source = fs.readFileSync(new URL("../app/components/LandingR1.tsx", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(source, /landingR1Messages\(locale\)/);
  assert.doesNotMatch(source, /locale\s*===\s*["']pl["']/);
  assert.doesNotMatch(source, /getMessages\(["']pl["']\)/);
  assert.doesNotMatch(source, /legacyLanding/);
  assert.doesNotMatch(source, /type=["']email["']|name=["']email["']|type=["']file["']|<textarea\b/);
  for (const section of ["benefits", "how", "audience", "trust", "professionals", "finalCta"]) {
    assert.match(source, new RegExp(`landing\\.${section}`));
  }
  assert.match(page, /export async function generateMetadata/);
  assert.match(page, /landingR1Messages\(language\.locale\)/);
  assert.match(page, /redirect\(user \? "\/admin" : "\/logowanie\?returnTo=\/admin&lang=pl"\)/);
});

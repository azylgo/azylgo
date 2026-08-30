import assert from "node:assert/strict";
import test from "node:test";

import {
  AZYLGO_FALLBACK_LOCALE,
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocale,
  resolveAzylGoLocalePreferences,
} from "../lib/azylgo-locale.ts";
import { AZYLGO_CAPABILITY_LOCALES } from "../lib/i18n-capabilities.ts";
import {
  createTranslator,
  messagesWithEnglishFallback,
} from "../lib/i18n.ts";

test("i18n runtime falls back to English while capability locale boundaries stay exact", () => {
  assert.equal(AZYLGO_FALLBACK_LOCALE, "en");
  assert.equal(resolveAzylGoLocale("de-DE"), "en");
  assert.deepEqual(resolveAzylGoLocalePreferences(["de-DE", "es-MX"]), {
    locale: "en",
    supported: false,
  });

  const registry = {
    en: {
      greeting: "Hello, {name}.",
      status: {
        selected: "English selected",
        deadline: "You have {days} days.",
      },
    },
    pl: {
      greeting: "Cześć, {name}.",
      status: {
        selected: "Wybrano polski",
      },
    },
  };

  assert.strictEqual(messagesWithEnglishFallback(registry, "de"), registry.en);
  assert.strictEqual(messagesWithEnglishFallback(registry, undefined), registry.en);

  const translate = createTranslator(registry, "pl");
  assert.equal(translate("greeting", { name: "Ola" }), "Cześć, Ola.");
  assert.equal(translate("status.selected"), "Wybrano polski");
  assert.equal(translate("status.deadline", { days: 7 }), "You have 7 days.");

  assert.deepEqual(Object.keys(AZYLGO_CAPABILITY_LOCALES).sort(), [
    "fixedPolishLegal",
    "legacyWorkspace",
    "lifeToLaw",
    "navigator",
  ]);
  assert.deepEqual([...AZYLGO_CAPABILITY_LOCALES.lifeToLaw], ["pl", "en", "uk", "ru"]);
  assert.deepEqual([...AZYLGO_CAPABILITY_LOCALES.navigator], ["pl", "ar"]);
  assert.deepEqual([...AZYLGO_CAPABILITY_LOCALES.legacyWorkspace], ["pl"]);
  assert.deepEqual([...AZYLGO_CAPABILITY_LOCALES.fixedPolishLegal], ["pl"]);

  const productLocales = new Set(AZYLGO_LOCALE_VALUES);
  for (const locales of Object.values(AZYLGO_CAPABILITY_LOCALES)) {
    assert.equal(new Set(locales).size, locales.length);
    for (const locale of locales) assert.equal(productLocales.has(locale), true, locale);
  }
});

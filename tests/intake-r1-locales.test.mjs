import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import {
  intakeR1En,
  intakeR1LocaleRegistry,
} from "../app/content/intake-r1.ts";
import {
  intakeR1SituationLocaleRegistry,
} from "../app/content/intake-r1-situation.ts";

function leaves(value, prefix = "", result = new Map()) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, nested] of Object.entries(value)) {
      leaves(nested, prefix ? prefix + "." + key : key, result);
    }
  } else {
    result.set(prefix, value);
  }
  return result;
}

function templateTokens(value) {
  return [...String(value).matchAll(/\{[a-zA-Z][a-zA-Z0-9_]*\}/g)]
    .map((match) => match[0])
    .sort();
}

const exactEqualityAllowlist = new Set([
  "phone.placeholder",
]);

const tokenOnly = /^(?:(?:AzylGo|e-?mail|TZTC|JPG|PNG|WebP|HEIC)|[\s+.,:;()\-–—/0-9])+$/i;
const photoHelpByLocale = {
  en: "Take a clear photo of your TZTC. Then check and confirm the recognized data.",
  pl: "Zrób wyraźne zdjęcie TZTC. Następnie sprawdź i potwierdź rozpoznane dane.",
  uk: "Зробіть чітке фото вашої TZTC. Потім перевірте й підтвердьте розпізнані дані.",
  ru: "Сделайте чёткое фото вашей TZTC. Затем проверьте и подтвердите распознанные данные.",
  be: "Зрабіце выразнае фота вашай TZTC. Затым праверце і пацвердзіце распазнаныя даныя.",
  fr: "Prenez une photo nette de votre TZTC. Vérifiez ensuite et confirmez les données reconnues.",
  ar: "التقط صورة واضحة لبطاقة TZTC. ثم راجع البيانات التي تم التعرّف عليها وأكّدها.",
  "fa-AF": "یک عکس واضح از کارت TZTC خود بگیرید. سپس معلومات تشخیص‌شده را بررسی و تأیید کنید.",
  "fa-IR": "از کارت TZTC خود یک عکس واضح بگیرید. سپس اطلاعات شناسایی‌شده را بررسی و تأیید کنید.",
  ps: "د خپل TZTC کارت روښانه عکس واخلئ. بیا پېژندل شوي معلومات وګورئ او تایید یې کړئ.",
  ur: "اپنے TZTC کی واضح تصویر لیں۔ پھر شناخت شدہ معلومات کو چیک کریں اور تصدیق کریں۔",
  so: "Sawir cad ka qaad TZTC-gaaga. Kadib hubi oo xaqiiji xogta la aqoonsaday.",
  am: "የTZTC ካርድዎን ግልጽ ፎቶ ያንሱ። ከዚያ የታወቀውን መረጃ ይፈትሹ እና ያረጋግጡ።",
};


test("Intake R1 has full 13-locale key and template parity", () => {
  assert.deepEqual(
    Object.keys(intakeR1LocaleRegistry).sort(),
    [...AZYLGO_LOCALE_VALUES].sort(),
  );

  const english = leaves(intakeR1En);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const localized = leaves(intakeR1LocaleRegistry[locale]);
    assert.deepEqual([...localized.keys()], [...english.keys()], locale);
    for (const [key, value] of localized) {
      assert.deepEqual(templateTokens(value), templateTokens(english.get(key)), locale + ":" + key);
    }
  }
});

test("non-English intake packs do not fall back to English leaf strings", () => {
  const english = leaves(intakeR1En);
  for (const locale of AZYLGO_LOCALE_VALUES.filter((value) => value !== "en")) {
    const localized = leaves(intakeR1LocaleRegistry[locale]);
    for (const [key, value] of localized) {
      if (exactEqualityAllowlist.has(key) || tokenOnly.test(String(value))) continue;
      assert.notEqual(value, english.get(key), locale + ":" + key);
    }
  }
});
test("photo help requires human confirmation in all 13 locales", () => {
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.equal(intakeR1LocaleRegistry[locale].identityMethod.photoHelp, photoHelpByLocale[locale], locale);
    assert.equal(intakeR1LocaleRegistry[locale].identityMethod.photoUnavailable, photoHelpByLocale[locale], locale);
  }
});


test("localized mapper constructs every visible field explicitly", async () => {
  const source = await readFile(
    new URL("../app/content/intake-r1.ts", import.meta.url),
    "utf8",
  );
  const mapper = source.slice(
    source.indexOf("function localized"),
    source.indexOf("const core"),
  );
  assert.doesNotMatch(mapper, /\.\.\.intakeR1En/);
  assert.match(mapper, /photoUnavailable: value\.photoUnavailable/);
  assert.match(mapper, /summaryNoPhone/);
});

test("situation correction has complete localized copy for all 13 locales", () => {
  assert.deepEqual(
    Object.keys(intakeR1SituationLocaleRegistry).sort(),
    [...AZYLGO_LOCALE_VALUES].sort(),
  );
  const englishKeys = Object.keys(intakeR1SituationLocaleRegistry.en);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const messages = intakeR1SituationLocaleRegistry[locale];
    assert.deepEqual(Object.keys(messages), englishKeys, locale);
    for (const [key, value] of Object.entries(messages)) {
      assert.ok(value.trim().length > 3, `${locale}:${key}`);
    }
  }
});

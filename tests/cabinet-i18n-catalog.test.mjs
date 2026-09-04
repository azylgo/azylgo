import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_META, AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import {
  CABINET_UNTRANSLATED_ENGLISH_WHITELIST,
  cabinetCatalogRegistry,
  cabinetMessages,
} from "../shared/i18n/cabinet.ts";
import { verifyCabinetCatalogRegistry } from "../scripts/verify-translations.mjs";

function leaves(value, prefix = "", result = new Map()) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) leaves(child, path, result);
    else result.set(path, child);
  }
  return result;
}

function copyRegistry() {
  return structuredClone(cabinetCatalogRegistry);
}

test("cabinet has an exact complete 300-key catalog for every product locale", () => {
  assert.equal(AZYLGO_LOCALE_VALUES.length, 13);
  assert.deepEqual(Object.keys(cabinetCatalogRegistry).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  const englishKeys = [...leaves(cabinetCatalogRegistry.en).keys()].sort();
  assert.equal(englishKeys.length, 300);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const copy = cabinetMessages(locale);
    const localeLeaves = leaves(copy);
    assert.deepEqual([...localeLeaves.keys()].sort(), englishKeys, `${locale} keyspace must be exact`);
    for (const [path, value] of localeLeaves) {
      assert.equal(typeof value, "string", `${locale}.${path} must be a string`);
      assert.ok(value.trim(), `${locale}.${path} must be non-empty`);
    }
    assert.equal(Object.keys(copy.applicantRoutes).length, 27);
    assert.equal(Object.keys(copy.professionalRoutes).length, 13);
  }
  assert.deepEqual(cabinetMessages("unknown-locale"), cabinetCatalogRegistry.en);
  assert.deepEqual(verifyCabinetCatalogRegistry(), { locales: 13, fallback: "en" });
});

test("cabinet translation gate rejects missing, extra, placeholder and untranslated English", () => {
  const missing = copyRegistry();
  delete missing.ru.common.retry;
  assert.throws(() => verifyCabinetCatalogRegistry(missing), /cabinet\.ru: missing key common\.retry/);

  const extra = copyRegistry();
  extra.ru.common.unexpected = "Лишний текст";
  assert.throws(() => verifyCabinetCatalogRegistry(extra), /cabinet\.ru: extra key common\.unexpected/);

  const placeholder = copyRegistry();
  placeholder.ru.common.retry = "Повторить {count}";
  assert.throws(() => verifyCabinetCatalogRegistry(placeholder), /cabinet\.ru\.common\.retry: placeholders differ from English/);

  const untranslated = copyRegistry();
  untranslated.ru.common.retry = untranslated.en.common.retry;
  assert.throws(() => verifyCabinetCatalogRegistry(untranslated), /cabinet\.ru\.common\.retry: untranslated English text/);

  const reviewedTerm = copyRegistry();
  reviewedTerm.ru.common.status = reviewedTerm.en.common.status;
  assert.ok(CABINET_UNTRANSLATED_ENGLISH_WHITELIST.includes("common.status"));
  assert.doesNotThrow(() => verifyCabinetCatalogRegistry(reviewedTerm));
});

test("non-English cabinet packs never merge with English at runtime", async () => {
  const [source, applicantLoading, professionalLoading] = await Promise.all([
    readFile(new URL("../shared/i18n/cabinet.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/loading.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/profesjonalista/loading.tsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(source, /Partial<CabinetMessages|mergeRoutes|\.\.\.english/);
  assert.match(source, /cabinetCatalogRegistry\[locale as AzylGoLocale\] \?\? cabinetCatalogRegistry\.en/);
  for (const loading of [applicantLoading, professionalLoading]) {
    assert.match(loading, /useCabinetLocale\(\)/);
    assert.doesNotMatch(loading, /cabinetMessages\("en"\)/);
  }
});

test("RTL direction remains registry-driven and independent from citizenship", () => {
  const rtl = AZYLGO_LOCALE_VALUES.filter((locale) => AZYLGO_LOCALE_META[locale].direction === "rtl");
  assert.deepEqual(rtl, ["ar", "fa-AF", "fa-IR", "ps", "ur"]);
  const source = cabinetMessages.toString();
  assert.doesNotMatch(source, /citizenship|nationality|country/);
});

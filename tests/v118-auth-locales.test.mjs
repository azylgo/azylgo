import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { authLocaleRegistry } from "../app/content/auth-locales.ts";
import {
  V118_LOCALE_META,
  V118_LOCALE_VALUES,
} from "../lib/v118-locale.ts";

function leafKeys(value, prefix = "") {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leafKeys(item, `${prefix}[${index}]`));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => leafKeys(item, prefix ? `${prefix}.${key}` : key));
  }
  return [prefix];
}

test("registration and login locale packs keep stable-key parity", () => {
  const expected = leafKeys(authLocaleRegistry.pl);
  for (const locale of V118_LOCALE_VALUES) {
    assert.deepEqual(leafKeys(authLocaleRegistry[locale]), expected, locale);
  }
});

test("auth exposes native language names and true RTL without flags", async () => {
  const experience = await readFile(new URL("../app/components/AuthExperience.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/components/AuthExperience.module.css", import.meta.url), "utf8");
  assert.match(experience, /dir=\{meta\.direction\}/);
  assert.match(experience, /lang=\{meta\.htmlLang\}/);
  assert.match(experience, /V118_LOCALE_VALUES\.map/);
  assert.match(css, /inset-inline-end/);
  assert.doesNotMatch(experience, /flag|🇵🇱|🇺🇦|🇷🇺/i);
  for (const locale of ["ar", "fa", "ps", "ur"]) {
    assert.equal(V118_LOCALE_META[locale].direction, "rtl");
  }
});

test("registration sends locale and representative kind to the authenticated server endpoint", async () => {
  const form = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/onboarding/route.ts", import.meta.url), "utf8");
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  assert.match(form, /action: "configure_account"/);
  assert.match(form, /helperKind: registrationPath === "helping" \? helpingKind : "not_applicable"/);
  assert.match(form, /locale/);
  assert.match(route, /action === "set_locale"/);
  assert.match(route, /isV118Locale\(locale\)/);
  assert.match(persistence, /v118_account_preferences/);
  assert.match(persistence, /preferred_locale/);
});

test("onboarding does not repeat registration identity fields or branch by language", async () => {
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  const start = onboarding.indexOf("function stepsForInput");
  const end = onboarding.indexOf("function availableStep");
  const branching = onboarding.slice(start, end);
  assert.doesNotMatch(onboarding, /givenNames|familyNames|repeatPassword/);
  assert.doesNotMatch(branching, /locale|language|htmlLang|direction/);
  assert.match(onboarding, /V118_LOCALE_VALUES\.map/);
});

test("registration and login pages resolve the requested locale without trusting it for identity", async () => {
  const registration = await readFile(new URL("../app/rejestracja/page.tsx", import.meta.url), "utf8");
  const login = await readFile(new URL("../app/logowanie/page.tsx", import.meta.url), "utf8");
  assert.match(registration, /resolveV118Locale\(params\.lang\)/);
  assert.match(login, /resolveV118Locale\(params\.lang\)/);
  assert.match(registration, /getPortalUser/);
  assert.match(login, /getPortalUser/);
});

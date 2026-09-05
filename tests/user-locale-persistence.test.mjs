import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { accountChromeR1Messages } from "../app/content/account-chrome-r1.ts";
import { resolveAuthPageLocaleSources } from "../app/components/auth-page-locale-resolution.ts";
import { isStrictLocaleMutationOrigin } from "../app/rejestracja/locale/request-policy.ts";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";

test("locale precedence is explicit query, verified self preference, signed cookie, then device", () => {
  assert.equal(resolveAuthPageLocaleSources({
    requested: "ru",
    userPreference: "fr",
    savedCookie: "pl",
    devicePreferences: ["uk-UA"],
  }).locale, "ru");
  assert.equal(resolveAuthPageLocaleSources({
    userPreference: "fr",
    savedCookie: "pl",
    devicePreferences: ["uk-UA"],
  }).locale, "fr");
  assert.equal(resolveAuthPageLocaleSources({
    savedCookie: "pl",
    devicePreferences: ["uk-UA"],
  }).locale, "pl");
  assert.deepEqual(resolveAuthPageLocaleSources({ devicePreferences: ["uk-UA"] }), {
    locale: "uk",
    pickerRequired: false,
    detectDeviceLocale: true,
    persistInitialLocale: false,
  });
  assert.deepEqual(resolveAuthPageLocaleSources({ requested: "de" }), {
    locale: "en",
    pickerRequired: true,
    detectDeviceLocale: false,
    persistInitialLocale: false,
  });
});

test("locale mutation requires an exact origin and rejects cross-site context", () => {
  const requestOrigin = "https://azylgo.pl";
  assert.equal(isStrictLocaleMutationOrigin({ origin: requestOrigin, requestOrigin, fetchSite: "same-origin" }), true);
  assert.equal(isStrictLocaleMutationOrigin({ origin: requestOrigin, requestOrigin, fetchSite: null }), true);
  assert.equal(isStrictLocaleMutationOrigin({ origin: null, requestOrigin, fetchSite: "same-origin" }), false);
  assert.equal(isStrictLocaleMutationOrigin({ origin: "https://evil.example", requestOrigin, fetchSite: "cross-site" }), false);
  assert.equal(isStrictLocaleMutationOrigin({ origin: requestOrigin, requestOrigin, fetchSite: "cross-site" }), false);
});

test("locale endpoint is bounded, exact-shape, self-derived and non-PII", async () => {
  const route = await readFile(new URL("../app/rejestracja/locale/route.ts", import.meta.url), "utf8");
  const preferences = await readFile(new URL("../db/user-preferences.ts", import.meta.url), "utf8");
  assert.match(route, /request\.body\.getReader\(\)/);
  assert.match(route, /LOCALE_REQUEST_MAX_BODY_BYTES/);
  assert.match(route, /keys\.length !== 1 \|\| keys\[0\] !== "locale"/);
  assert.match(route, /getPortalUser\(\)/);
  assert.match(route, /setUserLocalePreference\(user, locale\)/);
  assert.doesNotMatch(route, /accountId|authUserId|user\.email|error\.message/);
  assert.match(route, /application\/problem\+json/);
  assert.match(route, /"cache-control": "no-store"/);
  assert.match(route, /x-azylgo-account-locale-stored/);
  assert.match(preferences, /ensureAccount\(user\)/);
  assert.match(preferences, /account\.mode === "self"/);
  assert.doesNotMatch(preferences, /activeDatabase|activeBootstrap/);
  for (const locale of AZYLGO_LOCALE_VALUES) assert.match(preferences, new RegExp("'" + locale + "'"));
});

test("all 13 locales have equal chrome copy and the account selector reloads only after persistence", async () => {
  assert.deepEqual(Object.keys(accountChromeR1Messages).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  const expectedKeys = Object.keys(accountChromeR1Messages.en).sort();
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.deepEqual(Object.keys(accountChromeR1Messages[locale]).sort(), expectedKeys, locale);
    for (const value of Object.values(accountChromeR1Messages[locale])) {
      assert.ok(value.trim(), locale);
      assert.doesNotMatch(value, /[?\uFFFD]/u, `${locale} contains a corruption marker`);
    }
  }
  const selector = await readFile(new URL("../app/konto/AccountLocaleSelect.tsx", import.meta.url), "utf8");
  assert.match(selector, /AZYLGO_LOCALE_VALUES\.map/);
  assert.match(selector, /x-azylgo-account-locale-stored/);
  assert.match(selector, /window\.location\.reload\(\)/);
  assert.doesNotMatch(selector, /flag|\p{Regional_Indicator}/iu);
});

test("authenticated server surfaces use D1 locale and deletion notice uses an exact allowlist", async () => {
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  const landing = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const account = await readFile(new URL("../app/konto/ApplicantJourneyPage.tsx", import.meta.url), "utf8");
  const accountLayout = await readFile(new URL("../app/konto/layout.tsx", import.meta.url), "utf8");
  const form = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");
  assert.match(layout, /resolveAuthPageLocale\(undefined, user\)/);
  assert.match(layout, /\{chrome\.skipLink\}/);
  assert.match(account, /resolveAuthPageLocale\(undefined, user\)/);
  assert.match(account, /const locale = \(await resolveAuthPageLocale\(undefined, user\)\)\.locale/);
  assert.match(accountLayout, /AccountLocaleSelect/);
  assert.match(accountLayout, /resolveAuthPageLocale\(undefined, user\)/);
  assert.match(account, /isLifeToLawEnabled\(\)/);
  assert.doesNotMatch(account, /locale === "pl"/);
  assert.match(landing, /params\.accountDeletion === "pending"/);
  assert.match(landing, /forcePicker \|\| language\.pickerRequired/);
  assert.match(form, /void persistAuthenticatedLocale\(locale\)/);
  assert.match(form, /keepalive: true/);
  assert.match(form, /mediaType\.endsWith\("\+json"\)/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { authR1LocaleRegistry } from "../app/content/auth-r1.ts";
import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  matchAzylGoLocale,
  parseAcceptLanguage,
  resolveAzylGoLocalePreferences,
  signAzylGoLocaleCookie,
  verifyAzylGoLocaleCookie,
} from "../lib/azylgo-locale.ts";

const expectedLocales = [
  "pl", "en", "uk", "ru", "be", "fr", "ar",
  "fa-AF", "fa-IR", "ps", "ur", "so", "am",
];

function leafKeys(value, prefix = "") {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leafKeys(item, prefix + "[" + index + "]"));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      leafKeys(item, prefix ? prefix + "." + key : key));
  }
  return [prefix];
}

test("auth has exactly 13 locale packs with stable-key parity", () => {
  assert.deepEqual([...AZYLGO_LOCALE_VALUES], expectedLocales);
  assert.deepEqual(
    Object.keys(authR1LocaleRegistry).sort(),
    [...expectedLocales].sort(),
  );
  const expectedKeys = leafKeys(authR1LocaleRegistry.en);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.deepEqual(leafKeys(authR1LocaleRegistry[locale]), expectedKeys, locale);
  }
});

test("locale metadata has native and English labels, no flags, and correct RTL", () => {
  const rtl = new Set(["ar", "fa-AF", "fa-IR", "ps", "ur"]);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const meta = AZYLGO_LOCALE_META[locale];
    assert.ok(meta.label);
    assert.ok(meta.englishLabel);
    assert.doesNotMatch(meta.selectorLabel, /\p{Regional_Indicator}/u);
    assert.equal(meta.direction, rtl.has(locale) ? "rtl" : "ltr");
  }
  assert.match(AZYLGO_LOCALE_META.am.selectorLabel, /Amharic/);
  assert.match(AZYLGO_LOCALE_META.so.selectorLabel, /Somali/);
});

test("device locale matching handles regions and keeps Dari separate from Persian", () => {
  assert.equal(matchAzylGoLocale("pl-PL"), "pl");
  assert.equal(matchAzylGoLocale("en-US"), "en");
  assert.equal(matchAzylGoLocale("uk-UA"), "uk");
  assert.equal(matchAzylGoLocale("ru-RU"), "ru");
  assert.equal(matchAzylGoLocale("be-BY"), "be");
  assert.equal(matchAzylGoLocale("fr-FR"), "fr");
  assert.equal(matchAzylGoLocale("ar-EG"), "ar");
  assert.equal(matchAzylGoLocale("fa-AF"), "fa-AF");
  assert.equal(matchAzylGoLocale("fa-AF-x-private"), "fa-AF");
  assert.equal(matchAzylGoLocale("fa-IR"), "fa-IR");
  assert.equal(matchAzylGoLocale("fa"), null);
  assert.equal(matchAzylGoLocale("ps-AF"), "ps");
  assert.equal(matchAzylGoLocale("ur-PK"), "ur");
  assert.equal(matchAzylGoLocale("so-SO"), "so");
  assert.equal(matchAzylGoLocale("am-ET"), "am");

  assert.deepEqual(resolveAzylGoLocalePreferences(["de-DE", "cs-CZ"]), {
    locale: "en",
    supported: false,
  });
  assert.deepEqual(resolveAzylGoLocalePreferences(["de-DE", "uk-UA"]), {
    locale: "uk",
    supported: true,
  });
  assert.deepEqual(parseAcceptLanguage("de;q=0.7, fr-FR;q=0.9, en;q=0"), ["fr-FR", "de"]);
});

test("the pre-auth locale cookie is signed and tamper evident", async () => {
  const secret = "test-secret-that-is-longer-than-thirty-two-characters";
  const signed = await signAzylGoLocaleCookie("fa-AF", secret);
  assert.equal(await verifyAzylGoLocaleCookie(signed, secret), "fa-AF");
  assert.equal(await verifyAzylGoLocaleCookie(signed.replace("fa-AF", "fa-IR"), secret), null);
  assert.equal(await verifyAzylGoLocaleCookie(signed, secret + "-wrong"), null);
});

test("auth UI has no profile identity or role controls and handles all recovery states", async () => {
  const form = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");
  const experience = await readFile(new URL("../app/components/AuthExperience.tsx", import.meta.url), "utf8");

  assert.doesNotMatch(form, /givenNames|familyNames|registrationPath|helpingKind/);
  assert.match(form, /sign-up\/email/);
  assert.match(form, /send-verification-email/);
  assert.match(form, /request-password-reset/);
  assert.match(form, /reset-password/);
  assert.match(form, /safeErrorCode/);
  assert.match(form, /content-type/);
  assert.match(form, /mediaType\.endsWith\("\+json"\)/);
  assert.match(form, /8192/);
  assert.match(form, /useRouter/);
  assert.match(form, /router\.replace\(returnTo\)/);
  assert.doesNotMatch(form, /window\.location\.replace/);
  assert.doesNotMatch(form, /fetch\("\/api\/portal\/intake"/);
  assert.doesNotMatch(form, /\/api\/portal\/onboarding/);

  assert.match(experience, /AZYLGO_LOCALE_VALUES\.map/);
  assert.match(experience, /dir=\{meta\.direction\}/);
  assert.match(experience, /lang=\{meta\.htmlLang\}/);
  assert.doesNotMatch(experience, /flag|🇵🇱|🇬🇧|🇺🇦|🇷🇺/i);
});

test("Better Auth requires verification and configures reset and private mail delivery", async () => {
  const auth = await readFile(new URL("../lib/auth.ts", import.meta.url), "utf8");
  assert.match(auth, /autoSignIn: false/);
  assert.match(auth, /requireEmailVerification: true/);
  assert.match(auth, /resetPasswordTokenExpiresIn: 60 \* 30/);
  assert.match(auth, /revokeSessionsOnPasswordReset: true/);
  assert.match(auth, /sendOnSignUp: true/);
  assert.match(auth, /sendOnSignIn: true/);
  assert.match(auth, /autoSignInAfterVerification: true/);
  assert.match(auth, /expiresIn: 60 \* 60 \* 24/);
  assert.match(auth, /BREVO_API_KEY/);
  assert.match(auth, /textContent/);
  assert.match(auth, /X-Mailin-track-clicks/);
  assert.match(auth, /X-Mailin-track-opens/);
  assert.match(
    auth,
    /to: \[\{ email: to, contactPixelTrackingConsent: false \}\]/,
  );
  assert.match(auth, /textContent:[\s\S]*headers: \{/);
  assert.match(auth, /name: accountInternalName\(\)/);
});

test("every auth page uses shared safe return and locale resolution", async () => {
  for (const pathname of [
    "../app/rejestracja/page.tsx",
    "../app/logowanie/page.tsx",
    "../app/zapomniane-haslo/page.tsx",
    "../app/reset-hasla/page.tsx",
    "../app/potwierdz-email/page.tsx",
  ]) {
    const source = await readFile(new URL(pathname, import.meta.url), "utf8");
    assert.match(source, /safeAuthReturnTo/);
    assert.match(source, /resolveAuthPageLocale/);
  }

  const route = await readFile(new URL("../app/rejestracja/locale/route.ts", import.meta.url), "utf8");
  assert.match(route, /sameOrigin/);
  assert.match(route, /signAzylGoLocaleCookie/);
  assert.match(route, /httpOnly: true/);
  assert.match(route, /sameSite: "lax"/);
});

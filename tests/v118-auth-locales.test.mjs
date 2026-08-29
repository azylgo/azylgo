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
import { safeAuthReturnTo } from "../app/components/safe-auth-return-to.ts";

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
    assert.ok(authR1LocaleRegistry[locale].form.showPassword);
    assert.ok(authR1LocaleRegistry[locale].form.continueWithGoogle);
    assert.equal(Object.hasOwn(authR1LocaleRegistry[locale].form, "continueWithApple"), false);
    assert.ok(authR1LocaleRegistry[locale].form.verificationInboxTip);
    if (locale !== "en") {
      assert.notEqual(
        authR1LocaleRegistry[locale].form.errors.generic,
        authR1LocaleRegistry.en.form.errors.generic,
        `${locale} errors fell back to English`,
      );
    }
  }
  assert.doesNotMatch(JSON.stringify(authR1LocaleRegistry), /Apple/i);
});

test("auth return destinations are same-origin routes and never reflect private query state", () => {
  assert.equal(safeAuthReturnTo(undefined), "/konto");
  assert.equal(safeAuthReturnTo(undefined, "/onboarding"), "/onboarding");
  assert.equal(safeAuthReturnTo("/konto/sprawa?token=private#fragment"), "/konto/sprawa");
  assert.equal(safeAuthReturnTo("https://evil.example/phish"), "/konto");
  assert.equal(safeAuthReturnTo("//evil.example/phish", "/onboarding"), "/onboarding");
  assert.equal(safeAuthReturnTo("javascript:alert(1)"), "/konto");
  assert.equal(safeAuthReturnTo("/konto\\evil"), "/konto");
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
  const deletion = await readFile(new URL("../app/components/UnverifiedAccountDeletion.tsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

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
  assert.doesNotMatch(form, /Gmail|mail\.google\.com/i);
  assert.match(form, /name="email"/);
  assert.match(form, /autoComplete="email"/);
  assert.match(form, /autoCapitalize="none"/);
  assert.match(form, /autoCorrect="off"/);
  assert.match(form, /spellCheck=\{false\}/);
  assert.match(form, /name="password"/);
  assert.match(form, /name="password-confirmation"/);
  assert.match(form, /"current-password" \| "new-password"/);
  assert.match(form, /aria-controls=\{id\}/);
  assert.doesNotMatch(form, /aria-pressed=\{visible\}/);
  assert.match(form, /sign-in\/social/);
  assert.match(form, /newUserCallbackURL: "\/onboarding"/);
  assert.match(form, /errorCallbackURL: socialErrorCallback/);
  assert.match(form, /disableRedirect: true/);
  assert.match(form, /requestSignUp: true/);
  assert.match(form, /accounts\.google\.com/);
  assert.match(form, /AuthSocialProvider = "google"/);
  assert.doesNotMatch(form, /appleid\.apple\.com|continueWithApple|startSocialSignIn\("apple"\)|AuthSocialProvider[^\n]*apple/i);
  assert.doesNotMatch(form, /fetch\("\/api\/portal\/intake"/);
  assert.doesNotMatch(form, /\/api\/portal\/onboarding/);

  assert.match(deletion, /<details/);
  assert.match(deletion, /autoComplete="current-password"/);
  assert.doesNotMatch(deletion, /aria-pressed=\{passwordVisible\}/);
  assert.match(styles, /\[dir="rtl"\] \.auth-submit > span\[aria-hidden="true"\]/);
  assert.match(styles, /outline: 3px solid var\(--route-blue\)/);
  assert.match(styles, /@media \(max-width: 390px\)/);
  assert.match(styles, /\.auth-social-button/);
  assert.match(styles, /\.auth-verification-heading/);

  assert.match(experience, /AZYLGO_LOCALE_VALUES\.map/);
  assert.match(experience, /dir=\{meta\.direction\}/);
  assert.match(experience, /lang=\{meta\.htmlLang\}/);
  assert.doesNotMatch(experience, /flag|🇵🇱|🇬🇧|🇺🇦|🇷🇺/i);
});

test("Better Auth requires verification and configures reset and private mail delivery", async () => {
  const auth = await readFile(new URL("../lib/auth.ts", import.meta.url), "utf8");
  const authEmail = await readFile(new URL("../lib/auth-email.ts", import.meta.url), "utf8");
  assert.match(auth, /autoSignIn: false/);
  assert.match(auth, /requireEmailVerification: true/);
  assert.match(auth, /resetPasswordTokenExpiresIn: 60 \* 30/);
  assert.match(auth, /revokeSessionsOnPasswordReset: true/);
  assert.match(auth, /sendOnSignUp: true/);
  assert.match(auth, /sendOnSignIn: true/);
  assert.match(auth, /autoSignInAfterVerification: true/);
  assert.match(auth, /expiresIn: 60 \* 60 \* 24/);
  assert.match(auth, /AUTH_EMAIL\?: SendEmail/);
  assert.match(auth, /await sendAuthEmail/);
  assert.match(
    auth,
    /export function authRuntimeAvailable\(\): boolean \{[\s\S]*?Boolean\(runtime\.DB && authLocaleSigningSecret\(\)\);[\s\S]*?\}/,
  );
  assert.doesNotMatch(auth, /BREVO|waitUntil|api\.brevo\.com/);
  assert.match(authEmail, /no-reply@auth\.azylgo\.pl/);
  assert.match(authEmail, /await binding\.send/);
  assert.match(authEmail, /\btext\b/);
  assert.match(authEmail, /\bhtml\b/);
  assert.doesNotMatch(authEmail, /fetch\(|waitUntil|BREVO|tracking|<img\b/i);
  assert.match(auth, /name: accountInternalName\(\)/);
  assert.match(auth, /GOOGLE_CLIENT_ID/);
  assert.match(auth, /GOOGLE_CLIENT_SECRET/);
  assert.match(auth, /completeCredentialPair/);
  assert.match(auth, /enabled: socialProviders\.google/);
  assert.doesNotMatch(auth, /APPLE_CLIENT_ID|APPLE_CLIENT_SECRET|socialProviders\.apple|\bapple\s*:/i);
  assert.match(
    auth,
    /cookies:\s*\{\s*state:\s*\{\s*attributes:\s*\{[\s\S]*?httpOnly: true,[\s\S]*?secure: true,[\s\S]*?sameSite: "lax",[\s\S]*?path: "\/",/,
  );
  assert.match(auth, /"\/sign-in\/social": \{ window: 60, max: 10 \}/);
  assert.match(auth, /const AUTH_HOSTS = \[\s*"azylgo\.pl",\s*"localhost",\s*"127\.0\.0\.1",\s*\] as const;/);
  assert.match(auth, /const TRUSTED_AUTH_ORIGINS = \[\s*"https:\/\/azylgo\.pl",\s*"http:\/\/localhost:\*",\s*"http:\/\/127\.0\.0\.1:\*",\s*\] as const;/);
  assert.match(auth, /trustedOrigins: \[\.\.\.TRUSTED_AUTH_ORIGINS\]/);
  assert.doesNotMatch(auth, /trustedAuthOrigins/);
  assert.match(auth, /useSecureCookies: true/);
  assert.doesNotMatch(auth, /(?:app|www|admin)\.azylgo\.pl/);
});

test("every auth page uses shared safe return and locale resolution", async () => {
  for (const pathname of [
    "../app/rejestracja/page.tsx",
    "../app/logowanie/page.tsx",
    "../app/zapomniane-haslo/page.tsx",
    "../app/reset-hasla/page.tsx",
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

  const registration = await readFile(new URL("../app/rejestracja/page.tsx", import.meta.url), "utf8");
  const login = await readFile(new URL("../app/logowanie/page.tsx", import.meta.url), "utf8");
  const verification = await readFile(new URL("../app/potwierdz-email/page.tsx", import.meta.url), "utf8");
  const form = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");
  assert.match(registration, /safeAuthReturnTo\(params\.returnTo, "\/onboarding"\)/);
  assert.match(registration, /if \(await getPortalUser\(\)\) redirect\("\/onboarding"\)/);
  assert.match(registration, /authSocialProviderAvailability\(\)/);
  assert.match(login, /authSocialProviderAvailability\(\)/);
  assert.match(verification, /const returnTo = "\/onboarding"/);
  assert.doesNotMatch(verification, /safeAuthReturnTo|params\.returnTo/);
  assert.match(verification, /user\?\.emailVerified\) redirect\(returnTo\)/);
  assert.doesNotMatch(verification, /verificationReady/);
  assert.match(
    form,
    /const verificationCallback = authHref\(\s*"\/potwierdz-email",\s*locale,\s*"\/onboarding"/,
  );
  assert.match(form, /callbackURL: isSignUp \? "\/onboarding" : returnTo/);
  assert.match(form, /callbackURL: returnTo/);
});

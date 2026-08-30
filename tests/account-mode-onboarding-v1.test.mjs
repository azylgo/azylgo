import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  accountModeOnboardingLocaleRegistry,
} from "../app/content/account-mode-onboarding-v1.ts";
import {
  accountModeConfiguration,
} from "../app/onboarding/account-mode-policy.ts";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

function leafKeys(value, prefix = "") {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([key, item]) =>
      leafKeys(item, prefix ? `${prefix}.${key}` : key));
  }
  return [prefix];
}

test("account mode has one exact four-way registration mapping", () => {
  assert.deepEqual(accountModeConfiguration("own_case", ""), {
    role: "applicant",
    helperKind: "not_applicable",
    destination: "/onboarding",
  });
  assert.deepEqual(accountModeConfiguration("helping", "lawyer"), {
    role: "lawyer",
    helperKind: "lawyer",
    destination: "/konto",
  });
  assert.deepEqual(accountModeConfiguration("helping", "representative"), {
    role: "helper",
    helperKind: "representative",
    destination: "/konto",
  });
  assert.deepEqual(accountModeConfiguration("helping", "helper"), {
    role: "helper",
    helperKind: "helper",
    destination: "/konto",
  });
  assert.equal(accountModeConfiguration("", ""), null);
  assert.equal(accountModeConfiguration("helping", ""), null);
});

test("verified empty-role accounts see account mode before situational Intake R1", async () => {
  const [page, route] = await Promise.all([
    read("../app/onboarding/page.tsx"),
    read("../app/api/portal/onboarding/route.ts"),
  ]);

  assert.match(page, /if \(!user\) redirect\("\/logowanie\?returnTo=%2Fonboarding"\)/);
  assert.match(page, /!user\.emailVerified/);
  assert.match(page, /accountContext\.account\.roles\.length === 0/);
  assert.match(page, /<AccountModeStep/);
  assert.ok(
    page.indexOf("account.roles.length === 0") < page.indexOf("let initialState"),
    "account mode must render before the situational draft is loaded",
  );
  assert.match(route, /if \(!user\.emailVerified\)/);
  assert.match(route, /validInitialConfiguration/);
  assert.match(route, /role === "applicant" && helperKind === "not_applicable"/);
  assert.match(route, /role === "lawyer" && helperKind === "lawyer"/);
  assert.match(route, /role === "helper" && \(helperKind === "helper" \|\| helperKind === "representative"\)/);
  assert.match(
    route,
    /!supportsAzylGoCapability\(\s*"legacyWorkspace",\s*\(await resolveAuthPageLocale\(undefined, user\)\)\.locale,\s*\)/,
  );
  assert.doesNotMatch(route, /\.locale !== "pl"/);
  assert.doesNotMatch(route, /accountContext\.account\.roles/);
  assert.match(route, /await configureV118Registration\(user, role, helperKind, locale\)/);
});

test("account mode submits only same-origin JSON and blocks duplicate submission", async () => {
  const component = await read("../app/onboarding/AccountModeStep.tsx");
  assert.match(component, /const ACCOUNT_MODE_ENDPOINT = "\/api\/portal\/onboarding"/);
  assert.match(component, /credentials: "same-origin"/);
  assert.match(component, /"content-type": "application\/json"/);
  assert.match(component, /submittingRef\.current/);
  assert.match(component, /if \(submittingRef\.current\) return/);
  assert.match(component, /disabled=\{busy\}/);
  assert.match(
    component,
    /const helpingAvailable = supportsAzylGoCapability\("legacyWorkspace", locale\)/,
  );
  assert.doesNotMatch(component, /locale === "pl"/);
  assert.match(component, /disabled=\{!helpingAvailable\}/);
  assert.match(component, /mode === "helping" && !helpingAvailable/);
  assert.match(component, /copy\.helpingPolishOnly/);
  assert.match(component, /router\.replace\("\/onboarding"\)/);
  assert.match(component, /router\.replace\("\/konto"\)/);
  assert.doesNotMatch(component, /https?:\/\//);
});

test("account mode uses native groups, predictable focus and narrow RTL-safe styles", async () => {
  const [component, css, brief] = await Promise.all([
    read("../app/onboarding/AccountModeStep.tsx"),
    read("../app/onboarding/onboarding.module.css"),
    read("../docs/working-account-mode-onboarding-v1.md"),
  ]);
  assert.ok((component.match(/<fieldset/g) ?? []).length >= 2);
  assert.ok((component.match(/<legend/g) ?? []).length >= 2);
  assert.match(component, /type="radio"/);
  assert.match(component, /requestAnimationFrame/);
  assert.match(component, /errorRef\.current\?\.focus/);
  assert.match(component, /role="status"/);
  assert.match(component, /lang=\{localeMeta\.htmlLang\}/);
  assert.match(component, /dir=\{localeMeta\.direction\}/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /min-block-size: (?:44|54|76)px/);
  assert.match(css, /padding-inline|margin-inline|border-inline-start/);
  assert.match(css, /\[dir="rtl"\]/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(brief, /does not verify a[\s\S]*grants access/i);
});

test("all supported account-mode locales have exact non-empty key parity", () => {
  assert.deepEqual(
    Object.keys(accountModeOnboardingLocaleRegistry).sort(),
    [...AZYLGO_LOCALE_VALUES].sort(),
  );
  const expectedKeys = leafKeys(accountModeOnboardingLocaleRegistry.en);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const messages = accountModeOnboardingLocaleRegistry[locale];
    assert.deepEqual(leafKeys(messages), expectedKeys, locale);
    for (const [key, value] of Object.entries(messages)) {
      assert.equal(typeof value, "string", `${locale}.${key}`);
      assert.ok(value.trim().length > 0, `${locale}.${key}`);
    }
    if (locale !== "en") assert.notEqual(messages.title, accountModeOnboardingLocaleRegistry.en.title, locale);
  }
  assert.match(accountModeOnboardingLocaleRegistry.en.boundary, /does not verify[\s\S]*grant access/i);
  assert.match(accountModeOnboardingLocaleRegistry.pl.boundary, /nie potwierdza[\s\S]*nie daje dostępu/i);
});

test("registration still contains no account-mode or role controls", async () => {
  const [registration, authForm] = await Promise.all([
    read("../app/rejestracja/page.tsx"),
    read("../app/components/AuthForm.tsx"),
  ]);
  for (const source of [registration, authForm]) {
    assert.doesNotMatch(source, /AccountModeStep|configure_account|helpingSubtype/);
  }
});

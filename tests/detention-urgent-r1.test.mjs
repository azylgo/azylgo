import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("urgent detention copy is explicit for every supported locale", async () => {
  const [content, localeContract] = await Promise.all([
    import("../app/content/detention-urgent-r1.ts"),
    import("../lib/azylgo-locale.ts"),
  ]);
  assert.deepEqual(
    Object.keys(content.detentionUrgentLocaleRegistry),
    [...localeContract.AZYLGO_LOCALE_VALUES],
  );
  for (const locale of localeContract.AZYLGO_LOCALE_VALUES) {
    const copy = content.detentionUrgentMessages(locale);
    assert.equal(Object.keys(copy).length, 13, locale);
    for (const value of Object.values(copy)) assert.ok(value.trim().length > 4, locale);
  }
});

test("detention page is authenticated, state-gated, localized, and safety bounded", async () => {
  const page = await readFile(new URL("../app/sprawa/detencja/page.tsx", import.meta.url), "utf8");
  assert.match(page, /getPortalUser()/);
  assert.match(page, /returnTo=%2Fsprawa%2Fdetencja/);
  assert.match(page, /account.mode !== "self"/);
  assert.match(page, /intake.status !== "documents"/);
  assert.match(page, /policy.location !== "detention"/);
  assert.match(page, /postOnboardingHierarchyMessages/);
  assert.match(page, /lang={localeMeta.htmlLang}/);
  assert.match(page, /dir={localeMeta.direction}/);
  assert.match(page, /<DetentionSessionGuard locale={locale}/);
  assert.match(page, /LEGAL_SOURCES.emergency112/);
  assert.match(page, /LEGAL_SOURCES.udscLegalAid/);
  assert.match(page, /LEGAL_SOURCES.ombudsmanDetention/);
  assert.match(page, /role="note"/);
  assert.doesNotMatch(page, /getMessages("pl")/);
  assert.doesNotMatch(page, /SaveCaseResult|LegalAssuranceNotice|detentionPl/);
});

test("urgent detention layout covers RTL, focus, reduced motion, and forced colors", async () => {
  const css = await readFile(new URL("../app/sprawa/detencja/detention-urgent.module.css", import.meta.url), "utf8");
  assert.match(css, /[dir="rtl"]/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /forced-colors/);
  assert.match(css, /@media \(max-width: 480px\)[\s\S]*\.header[\s\S]*flex-wrap: wrap/);
  assert.match(css, /@media \(max-width: 480px\)[\s\S]*\.headerActions[\s\S]*width: 100%/);
});

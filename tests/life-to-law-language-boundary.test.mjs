import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Life-to-Law support is explicit and every locale has an honest boundary", async () => {
  const [content, localeContract, capabilityContract] = await Promise.all([
    import("../app/content/life-to-law-language-boundary.ts"),
    import("../lib/azylgo-locale.ts"),
    import("../lib/i18n-capabilities.ts"),
  ]);
  const supported = capabilityContract.AZYLGO_CAPABILITY_LOCALES.lifeToLaw;
  assert.deepEqual(content.LIFE_TO_LAW_LOCALES, supported);
  assert.deepEqual(
    Object.keys(content.lifeToLawBoundaryLocaleRegistry),
    [...localeContract.AZYLGO_LOCALE_VALUES],
  );
  for (const locale of localeContract.AZYLGO_LOCALE_VALUES) {
    assert.equal(content.isLifeToLawLocale(locale), supported.includes(locale), locale);
    for (const value of Object.values(content.lifeToLawBoundaryMessages(locale))) {
      assert.ok(value.trim().length > 4, locale);
    }
  }
});

test("unsupported locales cannot enter the English-fallback Life-to-Law component", async () => {
  const workspace = await readFile(new URL("../app/konto/AccountWorkspaceR2.tsx", import.meta.url), "utf8");
  const home = await readFile(new URL("../app/konto/AccountHomeR2.tsx", import.meta.url), "utf8");
  const boundary = await readFile(new URL("../app/konto/LifeToLawLanguageBoundary.tsx", import.meta.url), "utf8");
  assert.match(workspace, /isLifeToLawLocale/);
  assert.match(workspace, /view === "life-to-law" && lifeToLawAvailable/);
  assert.match(workspace, /view === "life-to-law" && !lifeToLawAvailable/);
  assert.match(workspace, /<LifeToLawLanguageBoundary/);
  assert.match(home, /lifeToLawAvailable && policy.primaryTarget !== "life-to-law"/);
  assert.match(boundary, /lang={meta.htmlLang}/);
  assert.match(boundary, /dir={meta.direction}/);
});

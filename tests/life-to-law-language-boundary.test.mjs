import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const LOCALES = ["pl", "en", "uk", "ru", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am"];
const SUPPORTED = ["pl", "en", "uk", "ru"];

async function importTs(path) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(output).toString("base64"));
}

test("Life-to-Law support is explicit and every locale has an honest boundary", async () => {
  const content = await importTs("../app/content/life-to-law-language-boundary.ts");
  assert.deepEqual(content.LIFE_TO_LAW_LOCALES, SUPPORTED);
  assert.deepEqual(Object.keys(content.lifeToLawBoundaryLocaleRegistry), LOCALES);
  for (const locale of LOCALES) {
    assert.equal(content.isLifeToLawLocale(locale), SUPPORTED.includes(locale), locale);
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

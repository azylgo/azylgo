import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { productHomeR1Messages } from "../app/content/product-home-r1.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self accounts open the product home instead of the intake gate", async () => {
  const page = await read("../app/konto/page.tsx");
  assert.match(page, /import ProductHomeR1 from "\.\/ProductHomeR1"/);
  assert.match(page, /dashboard\.account\.mode === "self"/);
  assert.match(page, /<ProductHomeR1/);
  assert.doesNotMatch(page, /import IntakeR1 from "\.\/IntakeR1"/);
});

test("product home is the default view and states uncertainty honestly", async () => {
  const home = await read("../app/konto/ProductHomeR1.tsx");
  assert.match(home, /useState<"home" \| "intake">\("home"\)/);
  assert.match(home, /fetch\(INTAKE_ENDPOINT/);
  assert.match(home, /copy\.unknownTitle/);
  assert.match(home, /copy\.unknownLead/);
  assert.match(home, /snapshot\.status === "documents"/);
  assert.match(home, /setView\("intake"\)/);
});

test("returning from intake saves the current partial draft first", async () => {
  const intake = await read("../app/konto/IntakeR1.tsx");
  const saveAndExit = intake.match(
    /async function saveAndExit\(\)[\s\S]*?\n  }\n\n  async function submitOnboarding/,
  )?.[0] ?? "";
  assert.ok(saveAndExit);
  assert.match(saveAndExit, /method: "PUT"/);
  assert.match(saveAndExit, /expectedVersion: remoteState\.version/);
  assert.match(saveAndExit, /currentStep: activeStep/);
  assert.match(saveAndExit, /input,/);
  assert.ok(saveAndExit.indexOf("applyRemoteState(payload") < saveAndExit.indexOf("onExit(payload)"));
  assert.match(saveAndExit, /setError\(messages\.saveFailed\)/);
});

test("product home copy has complete keys for every supported locale", () => {
  const keys = Object.keys(productHomeR1Messages.en).sort();
  assert.deepEqual(Object.keys(productHomeR1Messages).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.deepEqual(Object.keys(productHomeR1Messages[locale]).sort(), keys);
    for (const value of Object.values(productHomeR1Messages[locale])) {
      assert.equal(typeof value, "string");
      assert.ok(value.trim().length > 0);
    }
  }
});

test("product home uses logical layout and explicit narrow-screen behavior", async () => {
  const css = await read("../app/konto/ProductHomeR1.module.css");
  assert.match(css, /max-inline-size/);
  assert.match(css, /margin-inline/);
  assert.match(css, /padding-inline/);
  assert.match(css, /@media \(max-width: 420px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)/);
});

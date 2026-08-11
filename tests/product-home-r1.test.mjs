import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { productHomeR1Messages } from "../app/content/product-home-r1.ts";
import {
  emptyIntakeR1Input,
  mergeIntakeR1ConflictInput,
} from "../lib/intake-r1.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self accounts open the product home instead of the intake gate", async () => {
  const page = await read("../app/konto/page.tsx");
  assert.match(page, /import ProductHomeR1 from "\.\/ProductHomeR1"/);
  assert.match(page, /dashboard\.account\.mode === "self"/);
  assert.match(page, /<ProductHomeR1/);
  assert.doesNotMatch(page, /import IntakeR1 from "\.\/IntakeR1"/);
});

test("product home receives only bounded server state and protects detention sessions", async () => {
  const [page, home] = await Promise.all([
    read("../app/konto/page.tsx"),
    read("../app/konto/ProductHomeR1.tsx"),
  ]);
  assert.match(page, /initialHomeState=\{\{/);
  assert.match(home, /type ProductHomeR1State/);
  assert.match(home, /securityMode: "standard" \| "detention"/);
  assert.doesNotMatch(home, /fetch\(/);
  assert.doesNotMatch(home, /useState<IntakeR1State/);
  assert.match(home, /homeState\.securityMode === "detention"/);
  assert.match(home, /<DetentionSessionGuard locale=\{initialLocale\}/);
  assert.match(home, /copy\.unknownTitle/);
  assert.match(home, /copy\.unknownLead/);
});

test("submitted intake opens the authoritative documents view directly", async () => {
  const home = await read("../app/konto/ProductHomeR1.tsx");
  assert.match(
    home,
    /initialHomeState\.status === "documents" \? "intake" : "home"/,
  );
  assert.doesNotMatch(home, /flowBack/);
  assert.doesNotMatch(home, /copy\.addDocuments/);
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
  assert.match(saveAndExit, /input: localInput/);
  assert.ok(saveAndExit.indexOf("applyRemoteState(payload") < saveAndExit.indexOf("onExit(payload)"));
  assert.match(saveAndExit, /setError\(messages\.saveFailed\)/);
});

test("a save conflict keeps local edits and incorporates unrelated remote changes", () => {
  const baseline = {
    ...emptyIntakeR1Input(),
    givenNames: "Anna",
    phone: "+48111111111",
    citizenships: ["PL"],
  };
  const local = {
    ...baseline,
    givenNames: "Ania",
    citizenships: ["PL", "UA"],
  };
  const newest = {
    ...baseline,
    phone: "+48222222222",
  };

  const merged = mergeIntakeR1ConflictInput(baseline, local, newest);
  assert.equal(merged.givenNames, "Ania");
  assert.deepEqual(merged.citizenships, ["PL", "UA"]);
  assert.equal(merged.phone, "+48222222222");
});

test("intake recovers concurrent submission and separates exit progress", async () => {
  const intake = await read("../app/konto/IntakeR1.tsx");
  assert.match(intake, /code === "INTAKE_ALREADY_SUBMITTED"/);
  assert.match(intake, /const \[exitBusy, setExitBusy\]/);
  assert.match(intake, /\{exitBusy\s*\? exitSavingLabel/);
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

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the outside-centre benefit screen explains current household amounts in plain language", async () => {
  const copy = await readFile(new URL("../app/content/v118-benefit-pl.ts", import.meta.url), "utf8");
  const onboarding = await readFile(new URL("../app/konto/V118Onboarding.tsx", import.meta.url), "utf8");
  for (const amount of ["750 zł", "600 zł", "450 zł", "375 zł"]) assert.match(copy, new RegExp(amount));
  assert.match(copy, /rodzaje-przyznawanej-pomocy/);
  assert.match(copy, /Sprawdzono 7 sierpnia 2026/);
  assert.match(copy, /To informacja ogólna/);
  assert.match(onboarding, /v118BenefitPl/);
  assert.match(onboarding, /benefit\.sourceHref/);
  assert.match(onboarding, /benefit\.reviewedAt/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the approved v1.18 flow is explicitly enabled in the deploy configuration", async () => {
  const wrangler = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(wrangler.vars.AZYLGO_V118_ENABLED, "true");
  assert.equal(wrangler.vars.AZYLGO_LIFE_TO_LAW_ENABLED, "true");
  assert.equal(wrangler.vars.AZYLGO_INTAKE_R1_ENABLED, "false");
  assert.equal(wrangler.ai, undefined);
  assert.equal(wrangler.assets.binding, "ASSETS");
});

test("release metadata activates the combined v1.27 legal MVP", async () => {
  const source = await readFile(new URL("../lib/release.ts", import.meta.url), "utf8");
  assert.match(source, /isV118Enabled/);
  assert.match(source, /v118Enabled \? "v1\.27" : "v1\.17\.5"/);
  assert.match(source, /v118Enabled \? "2026-08-08" : "2026-08-06"/);
});

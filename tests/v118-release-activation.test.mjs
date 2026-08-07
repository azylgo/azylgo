import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the approved v1.18 flow is explicitly enabled in the deploy configuration", async () => {
  const wrangler = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(wrangler.vars.AZYLGO_V118_ENABLED, "true");
  assert.equal(wrangler.ai.binding, "AI");
  assert.equal(wrangler.assets.binding, "ASSETS");
});

test("release metadata advances to v1.19 on the enabled v1.18 product foundation", async () => {
  const source = await readFile(new URL("../lib/release.ts", import.meta.url), "utf8");
  assert.match(source, /isV118Enabled/);
  assert.match(source, /v118Enabled \? "v1\.19" : "v1\.17\.5"/);
  assert.match(source, /v118Enabled \? "2026-08-07" : "2026-08-06"/);
});

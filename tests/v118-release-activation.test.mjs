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

test("public release metadata is the unconditional v1 contract", async () => {
  const [source, manifestSource] = await Promise.all([
    readFile(new URL("../lib/release.ts", import.meta.url), "utf8"),
    readFile(new URL("../release.json", import.meta.url), "utf8"),
  ]);
  const manifest = JSON.parse(manifestSource);

  assert.equal(manifest.productVersion, "v1");
  assert.equal(manifest.releaseDate, "2026-08-27");
  assert.equal(manifest.schemaVersion, "0023");
  assert.match(source, /AZYLGO_RELEASE = "v1"/);
  assert.match(source, /AZYLGO_RELEASE_DATE = "2026-08-27"/);
  assert.match(source, /AZYLGO_SCHEMA_VERSION = "0023"/);
  assert.doesNotMatch(source, /isV118Enabled|v118Enabled/);
});

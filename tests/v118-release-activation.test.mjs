import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the approved v1.18 flow is explicitly enabled in the deploy configuration", async () => {
  const wrangler = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(wrangler.vars.AZYLGO_V118_ENABLED, "true");
  assert.equal(wrangler.vars.AZYLGO_LIFE_TO_LAW_ENABLED, "true");
  assert.equal(wrangler.vars.AZYLGO_INTAKE_R1_ENABLED, "true");
  assert.equal(wrangler.ai, undefined);
  assert.deepEqual(wrangler.services, [{ binding: "PRIVATE_AI_SERVICE", service: "azylgo-private-ai-eu" }]);
  assert.deepEqual(wrangler.workflows, [{
    name: "azylgo-private-ai-document-analysis",
    binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
    class_name: "PrivateAiDocumentAnalysisWorkflow",
  }]);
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
  assert.equal(manifest.schemaVersion, "0026");
  assert.match(source, /AZYLGO_RELEASE = "v1"/);
  assert.match(source, /AZYLGO_RELEASE_DATE = "2026-08-27"/);
  assert.match(source, /AZYLGO_SCHEMA_VERSION = "0026"/);
  assert.doesNotMatch(source, /isV118Enabled|v118Enabled/);
});

test("active UI and API contracts cannot expose an internal pre-GA version", async () => {
  const paths = [
    "../app/content/access-pl.ts",
    "../app/content/detention-pl.ts",
    "../app/content/handover-pl.ts",
    "../app/content/navigator-ar.ts",
    "../app/content/navigator-pl.ts",
    "../app/content/negative-decision-pl.ts",
    "../app/content/payments-pl.ts",
    "../app/content/pl.ts",
    "../app/content/v118-pl.ts",
    "../app/konto/V127LegalWorkspace.tsx",
    "../lib/v127-legal-workspace.ts",
    "../db/v127-legal-workspace.ts",
  ];
  const sources = await Promise.all(paths.map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  for (const uiSource of sources) {
    assert.doesNotMatch(uiSource, /(?:AzylGo|Plan działania ·) v1\.[0-9]+/);
    assert.doesNotMatch(uiSource, /\brelease:\s*"v1\.[0-9]+"/);
  }
  assert.equal(sources.every((uiSource) => uiSource.includes("AZYLGO_RELEASE")), true);
});

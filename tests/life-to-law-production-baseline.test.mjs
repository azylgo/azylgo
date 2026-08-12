import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { verifyLifeToLawBaseline } from "../scripts/verify-life-to-law-production-baseline.mjs";

test("checked-in production config enables Life to Law while disabling Intake R1", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(verifyLifeToLawBaseline(config, { sourceConfig: true }), true);
  assert.equal(config.vars.AZYLGO_LIFE_TO_LAW_ENABLED, "true");
  assert.equal(config.vars.AZYLGO_INTAKE_R1_ENABLED, "false");
  assert.equal(config.vars.AZYLGO_DOCUMENT_UPLOAD_MODE, "worker_proxy");
  assert.deepEqual(config.routes.map((route) => route.pattern), ["azylgo.pl", "app.azylgo.pl"]);
});

test("account routing uses an independent Life to Law gate", async () => {
  const page = await readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8");
  const gate = await readFile(new URL("../lib/life-to-law-feature.ts", import.meta.url), "utf8");
  assert.match(page, /isLifeToLawEnabled\(\)/);
  assert.match(page, /intakeEnabled=\{intakeEnabled\}/);
  assert.match(gate, /AZYLGO_LIFE_TO_LAW_ENABLED/);
});

test("same-origin document proxy streams directly into bound R2 and is capped at 10 MB", async () => {
  const storage = await readFile(new URL("../lib/intake-documents-storage.ts", import.meta.url), "utf8");
  const route = await readFile(
    new URL("../app/api/portal/intake/documents/uploads/[uploadId]/parts/[partNumber]/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(storage, /INTAKE_DOCUMENT_PROXY_MAX_BYTES/);
  assert.match(storage, /bucket\.put\(file\.objectKey, input\.body/);
  assert.doesNotMatch(storage, /arrayBuffer\(\)/);
  assert.match(route, /export async function PUT/);
  assert.match(route, /request\.body/);
  assert.match(route, /INTAKE_DOCUMENT_PROXY_MAX_BYTES/);
});

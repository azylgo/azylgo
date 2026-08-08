import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production requires workers.dev and treats branded accessibility as an optional upgrade", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const deploy = workflow.indexOf("Deploy Worker and static assets without D1 resource lookup");
  const workersDev = workflow.indexOf("Enable and verify stable v1.27 workers.dev production");
  const accessibility = workflow.indexOf("Apply optional branded-domain accessibility baseline");
  const branded = workflow.indexOf("Verify branded v1.27 domains when accessibility permission exists");
  const status = workflow.indexOf("Publish v1.27 production result");
  assert.ok(deploy >= 0 && deploy < workersDev && workersDev < accessibility && accessibility < branded && branded < status);
  assert.match(workflow, /id: workers_dev/);
  assert.match(workflow, /id: accessibility/);
  assert.match(workflow, /id: branded/);
  assert.match(workflow, /continue-on-error: true/);
  assert.match(workflow, /CLOUDFLARE_ZONE_SECURITY_API_TOKEN/);
  assert.match(workflow, /configured=false/);
  assert.match(workflow, /steps\.accessibility\.outputs\.configured == 'true'/);
});

test("pull-request CI validates both release routes without touching production", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/validate-pull-request.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /ensure-cloudflare-workers-dev\.mjs --dry-run/);
  assert.match(workflow, /ensure-cloudflare-accessibility\.mjs --dry-run/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_ZONE_SECURITY_API_TOKEN/);
  assert.doesNotMatch(workflow, /Preflight current public v1\.18 edge/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production workflow publishes a commit status after every deployment attempt", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /id: production/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /PRODUCTION_OUTCOME: \$\{\{ steps\.production\.outcome \}\}/);
  assert.match(workflow, /azylgo\/production-v1\.18/);
  assert.match(workflow, /statuses\/\$\{GITHUB_SHA\}/);
  assert.match(workflow, /v1\.18 live on azylgo\.pl and app\.azylgo\.pl/);
  assert.match(workflow, /v1\.18 production verification failed/);
});

test("a failed verifier still fails the deployment job", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const productionStep = workflow.indexOf("- name: Attach and verify v1.18 production domains");
  const statusStep = workflow.indexOf("- name: Publish v1.18 production result");
  assert.ok(productionStep >= 0 && statusStep > productionStep);
  const productionBlock = workflow.slice(productionStep, statusStep);
  assert.doesNotMatch(productionBlock, /continue-on-error:\s*true/);
  assert.match(productionBlock, /node scripts\/ensure-cloudflare-domains\.mjs/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production workflow publishes a commit status after every deployment attempt", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /id: workers_dev/);
  assert.match(workflow, /id: accessibility/);
  assert.match(workflow, /id: branded/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /WORKERS_DEV_OUTCOME: \$\{\{ steps\.workers_dev\.outcome \}\}/);
  assert.match(workflow, /WORKERS_DEV_URL: \$\{\{ steps\.workers_dev\.outputs\.public_url \}\}/);
  assert.match(workflow, /ACCESSIBILITY_CONFIGURED: \$\{\{ steps\.accessibility\.outputs\.configured \}\}/);
  assert.match(workflow, /BRANDED_OUTCOME: \$\{\{ steps\.branded\.outcome \}\}/);
  assert.match(workflow, /azylgo\/production-v1\.27/);
  assert.match(workflow, /statuses\/\$\{GITHUB_SHA\}/);
  assert.match(workflow, /v1\.27 live on branded domains and workers\.dev/);
  assert.match(workflow, /v1\.27 live on verified workers\.dev production/);
  assert.match(workflow, /v1\.27 production verification failed/);
});

test("workers.dev verification is required while branded-domain repair is non-blocking", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const workersDevStep = workflow.indexOf("- name: Enable and verify stable v1.27 workers.dev production");
  const accessibilityStep = workflow.indexOf("- name: Apply optional branded-domain accessibility baseline");
  const statusStep = workflow.indexOf("- name: Publish v1.27 production result");
  assert.ok(workersDevStep >= 0 && accessibilityStep > workersDevStep && statusStep > accessibilityStep);
  const requiredBlock = workflow.slice(workersDevStep, accessibilityStep);
  assert.doesNotMatch(requiredBlock, /continue-on-error:\s*true/);
  assert.match(requiredBlock, /node scripts\/ensure-cloudflare-workers-dev\.mjs/);
  const optionalBlock = workflow.slice(accessibilityStep, statusStep);
  assert.match(optionalBlock, /continue-on-error: true/);
  assert.match(optionalBlock, /CLOUDFLARE_ZONE_SECURITY_API_TOKEN/);
});

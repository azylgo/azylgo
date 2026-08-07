import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production workflow publishes a commit status after every deployment attempt", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /id: accessibility/);
  assert.match(workflow, /id: production/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /ACCESSIBILITY_OUTCOME: \$\{\{ steps\.accessibility\.outcome \}\}/);
  assert.match(workflow, /PRODUCTION_OUTCOME: \$\{\{ steps\.production\.outcome \}\}/);
  assert.match(workflow, /azylgo\/production-v1\.18/);
  assert.match(workflow, /statuses\/\$\{GITHUB_SHA\}/);
  assert.match(workflow, /v1\.18 live without Cloudflare challenges/);
  assert.match(workflow, /v1\.18 production verification failed/);
});

test("a failed accessibility or domain verifier still fails the deployment job", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const accessibilityStep = workflow.indexOf("- name: Apply challenge-free accessibility baseline");
  const productionStep = workflow.indexOf("- name: Attach and verify v1.18 production domains");
  const statusStep = workflow.indexOf("- name: Publish v1.18 production result");
  assert.ok(accessibilityStep >= 0 && productionStep > accessibilityStep && statusStep > productionStep);
  const gatedBlock = workflow.slice(accessibilityStep, statusStep);
  assert.doesNotMatch(gatedBlock, /continue-on-error:\s*true/);
  assert.match(gatedBlock, /node scripts\/ensure-cloudflare-accessibility\.mjs/);
  assert.match(gatedBlock, /node scripts\/ensure-cloudflare-domains\.mjs/);
});

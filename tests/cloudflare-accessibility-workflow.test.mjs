import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production applies the accessibility baseline before domain verification", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const dryRun = workflow.indexOf("Validate accessibility baseline scope");
  const deploy = workflow.indexOf("Deploy Worker and static assets without D1 resource lookup");
  const accessibility = workflow.indexOf("Apply challenge-free accessibility baseline");
  const verification = workflow.indexOf("Attach and verify v1.18 production domains");
  const status = workflow.indexOf("Publish v1.18 production result");
  assert.ok(dryRun >= 0 && dryRun < deploy);
  assert.ok(deploy < accessibility && accessibility < verification && verification < status);
  assert.match(workflow, /id: accessibility/);
  assert.match(workflow, /ACCESSIBILITY_OUTCOME: \$\{\{ steps\.accessibility\.outcome \}\}/);
  assert.match(workflow, /v1\.18 live without Cloudflare challenges/);
});

test("pull-request CI validates the accessibility plan without touching production", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/validate-pull-request.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /ensure-cloudflare-accessibility\.mjs --dry-run/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(workflow, /ensure-cloudflare-accessibility\.mjs\s*(?:\n|$)(?![^]*--dry-run)/);
  assert.doesNotMatch(workflow, /Preflight current public v1\.18 edge/);
});

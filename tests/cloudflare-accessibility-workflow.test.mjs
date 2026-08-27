import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production uses branded custom domains and scopes zone authority without accessibility repair", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /url: https:\/\/azylgo\.pl/);
  assert.match(workflow, /ensure-cloudflare-domains\.mjs --verify-only/);
  assert.doesNotMatch(workflow, /ensure-cloudflare-accessibility/);
  assert.match(
    workflow,
    /ZONE_SECURITY_TOKEN: \$\{\{ secrets\.CLOUDFLARE_ZONE_SECURITY_API_TOKEN \}\}/,
  );
  assert.match(workflow, /run zone --/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
  assert.doesNotMatch(workflow, /workers\.dev/i);
});

test("pull-request CI validates the canonical fail-closed config without production credentials", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/validate-pull-request.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /verify-life-to-law-production-baseline\.mjs --config wrangler\.jsonc/);
  assert.doesNotMatch(workflow, /ensure-cloudflare-workers-dev/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN|CLOUDFLARE_AUDIT_TOKEN|CLOUDFLARE_DEPLOY_TOKEN/);
});

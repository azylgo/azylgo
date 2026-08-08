import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflowUrl = new URL(
  "../.github/workflows/verify-cloudflare-branded-domains.yml",
  import.meta.url,
);

test("branded-domain verification uses only the dedicated zone-security secret", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_ZONE_SECURITY_API_TOKEN \}\}/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_AUDIT_TOKEN/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_ADMIN_TOKEN/);
  assert.match(workflow, /node scripts\/ensure-cloudflare-accessibility\.mjs/);
});

test("branded-domain verification follows successful production deployments", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /workflow_run:/);
  assert.match(workflow, /Deploy Cloudflare production/);
  assert.match(workflow, /workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /verifyProductionHostname/);
  assert.match(workflow, /azylgo\.pl,app\.azylgo\.pl/);
});

test("the workflow publishes a durable status against the deployed commit", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /SOURCE_WORKFLOW_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(workflow, /azylgo\/branded-domains/);
  assert.match(workflow, /statuses\/\$\{status_sha\}/);
  assert.match(workflow, /if: always\(\)/);
});

test("the workflow does not alter DNS or mail records", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.doesNotMatch(workflow, /dns_records/);
  assert.doesNotMatch(workflow, /MX|DKIM|DMARC|SPF/);
  assert.doesNotMatch(workflow, /ensureWorkerDomains/);
});

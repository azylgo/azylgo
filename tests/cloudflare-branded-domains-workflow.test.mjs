import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflowUrl = new URL(
  "../.github/workflows/verify-cloudflare-branded-domains.yml",
  import.meta.url,
);

test("branded-domain verification is read-only and needs no Cloudflare credential", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_ZONE_SECURITY_API_TOKEN/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_AUDIT_TOKEN/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_ADMIN_TOKEN/);
  assert.doesNotMatch(workflow, /ensure-cloudflare-accessibility-safe\.mjs/);
  assert.match(workflow, /Verify public domains without mutation/);
});

test("branded-domain verification follows successful production deployments", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /workflow_run:/);
  assert.match(workflow, /Deploy Cloudflare production/);
  assert.match(workflow, /workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /verifyProductionHostname/);
  assert.match(workflow, /azylgo\.pl,app\.azylgo\.pl/);
  assert.match(workflow, /AZYLGO_EXPECTED_BUILD_SHA/);
});

test("the workflow does not alter DNS or mail records", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.doesNotMatch(workflow, /dns_records/);
  assert.doesNotMatch(workflow, /MX|DKIM|DMARC|SPF/);
  assert.doesNotMatch(workflow, /ensureWorkerDomains/);
});

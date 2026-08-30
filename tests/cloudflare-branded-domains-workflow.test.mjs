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
  assert.match(workflow, /Verify apex and canonical aliases without mutation/);
});

test("branded-domain verification is an explicit manual diagnostic, not a duplicate post-deploy run", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_run:/);
  assert.doesNotMatch(workflow, /Deploy AzylGo production/);
  assert.match(workflow, /verifyProductionHostname/);
  assert.match(workflow, /verifyAliasRedirect/);
  assert.match(workflow, /ALIAS_HOSTNAMES/);
  assert.match(workflow, /hostname: "azylgo\.pl"/);
  assert.match(workflow, /release: "v1"/);
  assert.doesNotMatch(workflow, /AZYLGO_PRODUCTION_HOSTNAMES/);
  assert.match(workflow, /AZYLGO_EXPECTED_BUILD_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /expectedBuildSha/);
  assert.match(workflow, /azylgo\/production-domains/);
});

test("the workflow does not alter DNS or mail records", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.doesNotMatch(workflow, /dns_records/);
  assert.doesNotMatch(workflow, /MX|DKIM|DMARC|SPF/);
  assert.doesNotMatch(workflow, /ensureWorkerDomains/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production workflow publishes a Life to Law status and can roll back", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /id: migrations/);
  assert.match(workflow, /id: deploy/);
  assert.match(workflow, /id: post_gates/);
  assert.match(workflow, /id: previous_deployment/);
  assert.match(workflow, /id: rollback/);
  assert.match(workflow, /wrangler rollback/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /AZYLGO_EXPECTED_BUILD_SHA/);
  assert.match(workflow, /--tag "\$\{GITHUB_SHA\}"/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /azylgo\/production-life-to-law/);
  assert.match(workflow, /statuses\/\$\{GITHUB_SHA\}/);
  assert.match(workflow, /Life to Law verified on branded production routes/);
  assert.match(workflow, /Life to Law production gate or deployment failed/);
  assert.doesNotMatch(workflow, /workers\.dev|WORKERS_DEV_/i);
});

test("automatic production deploy is the fail-closed Life to Law baseline", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const migrations = workflow.indexOf("Apply additive D1 migrations before code deployment");
  const deploy = workflow.indexOf("Deploy Worker with complete production bindings");
  const postflight = workflow.indexOf("Verify required secrets and branded production release");
  assert.ok(migrations >= 0 && deploy > migrations && postflight > deploy);
  assert.match(workflow, /AZYLGO_LIFE_TO_LAW_ENABLED: "true"/);
  assert.match(workflow, /AZYLGO_INTAKE_R1_ENABLED: "false"/);
  assert.match(workflow, /AZYLGO_ADMIN_UI_ENABLED: "false"/);
  assert.match(workflow, /AZYLGO_DOCUMENT_UPLOAD_MODE: "worker_proxy"/);
  assert.match(workflow, /verify-life-to-law-production-baseline\.mjs/);
  assert.match(workflow, /config\.assets = \{ directory: "\.\.\/client", binding: "ASSETS" \}/);
  assert.match(workflow, /config\.secrets_store_secrets = \[\{/);
  assert.match(workflow, /type !== "secrets_store_secret"/);
  assert.match(workflow, /for \(const name of \["BETTER_AUTH_SECRET"\]\)/);
  assert.match(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /bindingTypes/);
  assert.match(workflow, /code: Number\(error\?\.code\) \|\| 0/);
  assert.doesNotMatch(workflow, /created\?\.result|binding\?\.text|binding\?\.secret_name/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_AUDIT_TOKEN|AUDIT_TOKEN/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
});

test("Intake R1 deployment is manual-only and requires an explicit phrase", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-intake-r1-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_release:/);
  assert.match(workflow, /ENABLE_INTAKE_R1/);
  assert.doesNotMatch(workflow, /push:\s*\n\s*branches:/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("production workflow publishes a branded Intake R1 commit status after every attempt", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /id: migrations/);
  assert.match(workflow, /id: deploy/);
  assert.match(workflow, /id: post_gates/);
  assert.match(workflow, /id: branded/);
  assert.match(workflow, /id: previous_deployment/);
  assert.match(workflow, /id: rollback/);
  assert.match(workflow, /wrangler rollback/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /AZYLGO_EXPECTED_BUILD_SHA/);
  assert.match(workflow, /AZYLGO_EXPECTED_DEPLOY_SHA/);
  assert.match(workflow, /--tag "\$\{GITHUB_SHA\}"/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /azylgo\/intake-r1-production/);
  assert.match(workflow, /statuses\/\$\{GITHUB_SHA\}/);
  assert.match(workflow, /Intake R1 verified on branded EU production routes/);
  assert.match(workflow, /Intake R1 production gate or deployment failed/);
  assert.doesNotMatch(workflow, /workers\.dev|WORKERS_DEV_/i);
});

test("additive D1 migrations run before deployment and every production gate is blocking", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const preflight = workflow.indexOf("Verify existing EU resources and external data-localization gates");
  const migrations = workflow.indexOf("Apply additive D1 migrations before code deployment");
  const deploy = workflow.indexOf("Deploy Worker with complete production bindings");
  const postflight = workflow.indexOf("Verify deployed bindings, EU gates and disabled fallback routes");
  assert.ok(preflight >= 0 && migrations > preflight && deploy > migrations && postflight > deploy);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
  assert.match(workflow, /secrets\.CLOUDFLARE_AUDIT_TOKEN/);
  assert.match(workflow, /secrets\.CLOUDFLARE_DEPLOY_TOKEN/);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  canonicalJson,
  PHASE_A_RECOVERY_CONFIRMATION_PHRASE,
  sha256Hex,
} from "../private-ai/release/cloud-run-images/validate-image-release-spec.mjs";

const repository = resolve(import.meta.dirname, "..");
const validator = join(repository, "private-ai", "release", "cloud-run-images", "validate-image-release-spec.mjs");
const specPath = join(repository, "private-ai", "release", "cloud-run-images", "image-release-spec.json");
const workflowPath = join(repository, ".github", "workflows", "private-ai-cloud-run-images.yml");
const sourceSha = "1".repeat(40);
const buildId = "12345678-1234-4abc-8def-1234567890ab";

async function confirmationArguments(overrides = {}) {
  const spec = JSON.parse(await readFile(specPath, "utf8"));
  const values = {
    sourceSha,
    confirmSourceSha: sourceSha,
    specSha256: sha256Hex(canonicalJson(spec)),
    phrase: PHASE_A_RECOVERY_CONFIRMATION_PHRASE,
    buildId,
    ...overrides,
  };
  return [
    validator,
    "confirm-phase-a-recovery",
    "--spec", specPath,
    "--source-sha", values.sourceSha,
    "--confirm-source-sha", values.confirmSourceSha,
    "--confirm-spec-sha256", values.specSha256,
    "--confirm-phrase", values.phrase,
    "--phase-a-build-id", values.buildId,
    "--repository-root", repository,
  ];
}

test("Phase-A recovery confirmation is exact, read-only and build-specific", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-phase-a-recovery-"));
  try {
    const output = join(directory, "confirmation.json");
    const result = spawnSync(process.execPath, [
      ...await confirmationArguments(), "--output", output,
    ], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const confirmation = JSON.parse(await readFile(output, "utf8"));
    assert.equal(confirmation.status, "phase-a-recovery-confirmed");
    assert.equal(confirmation.phase, "A-recovery");
    assert.equal(confirmation.mutationAllowed, false);
    assert.equal(confirmation.sourceSha, sourceSha);
    assert.equal(confirmation.buildId, buildId);
    assert.equal(Object.hasOwn(confirmation, "executionId"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Phase-A recovery confirmation rejects every non-exact authority input", async () => {
  for (const [name, overrides, code] of [
    ["phrase", { phrase: "BUILD_PRIVATE_AI_IMAGES_PHASE_A" }, "CONFIRMATION_PHRASE_MISMATCH"],
    ["source", { confirmSourceSha: "2".repeat(40) }, "SOURCE_SHA_CONFIRMATION_MISMATCH"],
    ["spec", { specSha256: "3".repeat(64) }, "SPEC_SHA_CONFIRMATION_MISMATCH"],
    ["non-UUID build", { buildId: "successful-build-123" }, "PHASE_A_BUILD_ID_INVALID"],
    ["uppercase build", { buildId: buildId.toUpperCase() }, "PHASE_A_BUILD_ID_INVALID"],
  ]) {
    const result = spawnSync(process.execPath, await confirmationArguments(overrides), { encoding: "utf8" });
    assert.equal(result.status, 2, `${name}: ${result.stderr}`);
    assert.match(result.stderr, new RegExp(code), name);
  }

  const resume = spawnSync(process.execPath, [
    ...await confirmationArguments(), "--execution-id", "123-1",
  ], { encoding: "utf8" });
  assert.equal(resume.status, 2, resume.stderr);
  assert.match(resume.stderr, /PHASE_B_EXECUTION_ID_NOT_ALLOWED/);
});

test("workflow recovery is pre-OIDC, ancestor-bound, GET-only and recursively verified", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const start = workflow.indexOf("\n  recover_phase_a:");
  const end = workflow.indexOf("\n  confirm_phase_b:", start);
  assert.ok(start > 0 && end > start);
  const recovery = workflow.slice(start, end);

  assert.match(workflow, /options: \[plan, phase-a, recover-phase-a, phase-b\]/);
  assert.match(workflow, /phase_a_build_id:/);
  assert.match(recovery, /if: inputs\.operation == 'recover-phase-a'/);
  assert.match(recovery, /environment: private-ai-image-release-phase-b/);
  assert.match(recovery, /service_account: \$\{\{ steps\.values\.outputs\.phase_b_service_account \}\}/);
  assert.doesNotMatch(recovery, /submitter_service_account|build_service_account/);

  const confirmation = recovery.indexOf("confirm-phase-a-recovery");
  const oidc = recovery.indexOf("verify-github-oidc-claims.mjs");
  const authentication = recovery.indexOf("google-github-actions/auth@");
  assert.ok(confirmation > 0 && confirmation < oidc && oidc < authentication);
  assert.match(recovery, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/);
  assert.match(recovery, /git merge-base --is-ancestor "\$\{IMAGE_SOURCE_SHA\}" "\$\{GITHUB_SHA\}"/);
  assert.match(recovery, /git archive --format=tar "\$\{IMAGE_SOURCE_SHA\}"/);
  assert.match(recovery, /test "\$\{CONFIRM_PHRASE\}" = "RECOVER_PRIVATE_AI_PHASE_A_EVIDENCE"/);
  assert.match(recovery, /test -z "\$\{RESUME_EXECUTION_ID\}"/);
  assert.match(recovery, /test -z "\$\{PHASE_A_INDEX_OBJECT\}"/);
  assert.match(recovery, /test -z "\$\{PHASE_A_INDEX_SHA256\}"/);

  assert.match(recovery,
    /INDEX_BASE="gs:\/\/\$\{RELEASE_EVIDENCE_BUCKET\}\/private-ai-release\/phase-a\/\$\{IMAGE_SOURCE_SHA\}\/\$\{CONFIRMED_SPEC_SHA256\}\/\$\{PHASE_A_BUILD_ID\}\/phase-a-evidence\.json"/);
  assert.equal((recovery.match(/gcloud storage objects describe/g) || []).length, 1);
  assert.equal((recovery.match(/gcloud storage cp/g) || []).length, 2);
  assert.equal((recovery.match(/verify-phase-a-evidence\.mjs/g) || []).length, 2);
  assert.match(recovery, /\[\[ "\$\{INDEX_GENERATION\}" =~ \^\[1-9\]\[0-9\]\*\$ \]\]/);
  assert.match(recovery, /--evidence-root phase-a-recovery-evidence\/phase-a-objects/);
  assert.match(recovery, /--output phase-a-recovery-evidence\/phase-a-verification\.json/);
  assert.match(recovery, /name: private-ai-phase-a-recovery-/);
  assert.doesNotMatch(recovery, /gcloud builds|gcloud run|gcloud artifacts|gcloud storage (?:rm|mv)|ifGenerationMatch|resume-phase|run-phase-b-release/);

  assert.doesNotMatch(recovery, /7546b0392038cb6caf0d5cda3f5ad6f6737a64c4/);
  assert.doesNotMatch(recovery, /55a665a3-3fa6-4f63-be62-abd7e72543fe/);
});

test("Phase-A submitter stops at verified terminal build and never reads release evidence", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const start = workflow.indexOf("\n  phase_a:");
  const end = workflow.indexOf("\n  recover_phase_a:", start);
  assert.ok(start > 0 && end > start);
  const phaseA = workflow.slice(start, end);

  assert.match(phaseA, /gcloud builds submit/);
  assert.match(phaseA, /gcloud builds describe/);
  assert.match(phaseA, /verify-managed-cloud-build-result\.mjs/);
  assert.match(phaseA, /cloud-build-terminal-evidence\.json/);
  assert.doesNotMatch(phaseA, /RELEASE_EVIDENCE_BUCKET|phase-a-evidence\.json|verify-phase-a-evidence\.mjs|phase-a-objects/);
  assert.equal((phaseA.match(/gcloud storage cp/g) || []).length, 0);
  assert.equal((phaseA.match(/gcloud storage objects describe/g) || []).length, 0);
});

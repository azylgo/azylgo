import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  cloudBuildExecutionProfileDigest,
  materializeCloudBuildConfig,
  validateCloudBuildExecutionProfile,
} from "../private-ai/release/cloud-run-images/cloud-build-execution-profile.mjs";
import { extractContentFreeChildFailure } from "../private-ai/release/cloud-run-images/run-managed-cloud-build-release.mjs";
import { verifyManagedCloudBuildResult } from "../private-ai/release/cloud-run-images/verify-managed-cloud-build-result.mjs";

const root = new URL("../", import.meta.url);
const read = async (path) => readFile(new URL(path, root), "utf8");

test("managed build surfaces only content-free nested publisher failures", () => {
  assert.equal(extractContentFreeChildFailure([
    "arbitrary child output",
    JSON.stringify({ status: "failed", code: "BUILDX_CREATE_FAILED" }),
  ].join("\n")), "BUILDX_CREATE_FAILED");
  assert.equal(extractContentFreeChildFailure(JSON.stringify({
    status: "failed",
    code: "IMAGE_BUILD_FAILED:specialist_runtime_base",
  })), "IMAGE_BUILD_FAILED:specialist_runtime_base");
  assert.equal(extractContentFreeChildFailure(JSON.stringify({
    status: "failed",
    code: "failure includes unsafe free-form text",
  })), null);
  assert.equal(extractContentFreeChildFailure("not-json"), null);
});

test("private-AI image publication uses one exact managed regional Cloud Build profile", async () => {
  const [specBytes, workflow, emitter, publisher, entrypoint, docs] = await Promise.all([
    read("private-ai/release/cloud-run-images/image-release-spec.json"),
    read(".github/workflows/private-ai-cloud-run-images.yml"),
    read("private-ai/release/cloud-run-images/emit-workflow-values.mjs"),
    read("private-ai/release/cloud-run-images/publish-immutable-images.mjs"),
    read("private-ai/release/cloud-run-images/run-managed-cloud-build-release.mjs"),
    read("docs/private-ai-managed-cloud-build.md"),
  ]);
  const spec = JSON.parse(specBytes);
  assert.equal(spec.schemaVersion, "azylgo.private-ai.cloud-run-image-release-spec.v3");
  assert.deepEqual(spec.cloudBuildExecution, {
    schemaVersion: "azylgo.private-ai.cloud-build-execution-profile.v1",
    projectId: "azylgo-private-ai-20260831",
    region: "europe-west4",
    machineType: "E2_HIGHCPU_8",
    diskSizeGb: 500,
    timeoutSeconds: 7200,
    queueTtlSeconds: 600,
    retryCount: 0,
    logging: "CLOUD_LOGGING_ONLY",
    sourceMode: "git-archive-exact-commit",
    executorImage: "cimg/gcp:2026.07.1@sha256:d2dca4da0c46ab4aa0760d14b9260229a40b75ec9842136201ab63af99686526",
    evidenceWritePrecondition: "ifGenerationMatch=0",
  });
  assert.equal(Object.hasOwn(spec.bootstrap, "builderRunnerLabel"), false);
  assert.equal(Object.hasOwn(spec.bootstrap, "builderRunnerImageSha256"), false);
  assert.equal(Object.hasOwn(spec.bootstrap, "imageBuilderServiceAccount"), false);
  assert.equal(spec.bootstrap.cloudBuildSubmitterServiceAccount,
    "azylgo-image-submit@azylgo-private-ai-20260831.iam.gserviceaccount.com");
  assert.equal(spec.bootstrap.cloudBuildServiceAccount,
    "azylgo-image-builder@azylgo-private-ai-20260831.iam.gserviceaccount.com");
  assert.equal(spec.activation.blockers.includes("CLOUD_BUILD_SUBMITTER_SERVICE_ACCOUNT_NOT_PROVISIONED"), false);
  assert.equal(spec.activation.blockers.includes("CLOUD_BUILD_SERVICE_ACCOUNT_NOT_PROVISIONED"), false);
  assert.equal(spec.activation.blockers.includes("CLOUD_BUILD_EXECUTOR_IMAGE_DIGEST_NOT_RECORDED"), false);
  assert.equal(spec.activation.blockers.some((code) => code.includes("RUNNER")), false);
  assert.equal(specBytes.includes("2.5.2"), false);
  assert.equal(spec.specialistRuntime.requiredDirectPackages.numpy, "2.3.5");

  assert.match(workflow, /runs-on: ubuntu-24\.04/);
  assert.match(workflow, /service_account: \$\{\{ needs\.confirm_phase_a\.outputs\.submitter_service_account \}\}/);
  assert.match(workflow, /git archive --format=tar/);
  assert.match(workflow, /install -d -m 0755 "\$\{SOURCE_ROOT\}\/release-confirmation"/);
  assert.match(workflow, /install -m 0644 release-confirmation\/confirmed-phase-a\.json "\$\{SOURCE_ROOT\}\/release-confirmation\/confirmed-plan\.json"/);
  assert.doesNotMatch(workflow, /install -m 0600[^\n]*confirmed-plan\.json/);
  assert.match(workflow, /materialize-managed-cloud-build\.mjs/);
  assert.equal((workflow.match(/gcloud builds submit/g) || []).length, 1);
  assert.equal((workflow.match(/gcloud storage buckets describe/g) || []).length, 1);
  assert.match(workflow, /--raw --format='value\(name,projectNumber\)'/);
  assert.match(workflow, /test "\$\{OBSERVED_BUCKET\}" = "\$\{SOURCE_STAGING_BUCKET\}"/);
  assert.match(workflow, /test "\$\{OBSERVED_PROJECT_NUMBER\}" = "\$\{EXPECTED_PROJECT_NUMBER\}"/);
  assert.equal((workflow.match(/--gcs-source-staging-dir/g) || []).length, 1);
  assert.match(workflow, /source\/private-ai\/\$\{GITHUB_SHA\}\/\$\{CONFIRMED_SPEC_SHA256\}\/\$\{GITHUB_RUN_ID\}\/\$\{GITHUB_RUN_ATTEMPT\}/);
  assert.doesNotMatch(workflow, /gcloud storage buckets list/);
  assert.match(emitter, /project_number: wifProviderMatch\[1\]/);
  assert.match(workflow, /options: \[plan, phase-a, recover-phase-a, phase-b\]/);
  assert.match(workflow, /Authenticate keylessly as the Phase-B orchestrator only/);
  assert.doesNotMatch(workflow, /self-hosted|AZYLGO_RUNNER_IMAGE_SHA256|builder_service_account/);
  assert.match(emitter, /cloudBuildSubmitterServiceAccount/);
  assert.match(emitter, /cloudBuildServiceAccount/);
  assert.match(emitter, /phaseBOrchestratorServiceAccount/);
  assert.doesNotMatch(emitter, /runner_image|imageBuilderServiceAccount/);
  assert.match(publisher, /cloud-run-image-build-set\.v3/);
  assert.match(publisher, /builderExecution/);
  assert.match(publisher, /AZYLGO_CLOUD_BUILD_EXECUTION_PROFILE_SHA256/);
  assert.match(publisher, /from harmony_vocab import verified_harmony_encoding_base/);
  assert.match(publisher, /os\.environ\['TIKTOKEN_ENCODINGS_BASE'\]=str\(verified_harmony_encoding_base\(\)\)/);
  assert.match(publisher, /from openai_harmony import HarmonyEncodingName,load_harmony_encoding/);
  assert.match(publisher, /load_harmony_encoding\(HarmonyEncodingName\.HARMONY_GPT_OSS\)/);
  assert.ok(publisher.indexOf("verified_harmony_encoding_base")
    < publisher.indexOf("load_harmony_encoding(HarmonyEncodingName.HARMONY_GPT_OSS)"));
  assert.doesNotMatch(publisher, /runnerImageSha256/);
  assert.ok((entrypoint.match(/--if-generation-match=0/g) || []).length >= 1);
  assert.match(entrypoint, /extractContentFreeChildFailure\(result\.stderr\)/);
  assert.match(entrypoint, /process\.getuid\(\) !== 0/);
  assert.match(entrypoint, /CLOUD_BUILD_ROOT_EXECUTION_REQUIRED/);
  assert.match(entrypoint, /run\("docker", \["buildx", "version"\]/);
  assert.match(entrypoint, /BUILDX_PLUGIN_UNAVAILABLE/);
  assert.match(entrypoint, /run\("docker", \["info", "--format", "\{\{\.ServerVersion\}\}"\]/);
  assert.match(entrypoint, /DOCKER_DAEMON_ACCESS_FAILED/);
  assert.ok(entrypoint.indexOf("BUILDX_PLUGIN_UNAVAILABLE") < entrypoint.indexOf("DOCKER_DAEMON_ACCESS_FAILED"));
  assert.ok(entrypoint.indexOf("DOCKER_DAEMON_ACCESS_FAILED") < entrypoint.indexOf("publish-immutable-images.mjs"));
  assert.doesNotMatch(`${entrypoint}\n${publisher}`, /(?:chmod|chown)[^\n]*docker\.sock|docker\.sock[^\n]*(?:chmod|chown)/);
  assert.doesNotMatch(entrypoint, /service-account-key|key-file|retry build|gcloud builds submit|gcloud["'], \["run"/);
  assert.doesNotMatch(entrypoint, /productionGpuEvidence|distributedNetworkEvidence|governanceEvidence|activeManifestObject/);
  assert.match(docs, /create-only GCS evidence writes using `ifGenerationMatch=0`/);
  assert.match(docs, /`roles\/cloudkms\.signerVerifier` plus `roles\/cloudkms\.viewer`/);
  assert.match(docs, /exact `image-signing` CryptoKey/);
  assert.match(docs, /`cloudkms\.cryptoKeys\.get` and `cloudkms\.cryptoKeyVersions\.get`/);
  assert.match(docs, /Neither role is granted project-wide/);
  assert.match(docs, /passwordless `sudo -n -E` boundary/);
  assert.match(docs, /requires UID 0/);

  const provisioned = structuredClone(spec);
  provisioned.bootstrap.cloudBuildSubmitterServiceAccount =
    "azylgo-ai-build-submit@azylgo-private-ai-20260831.iam.gserviceaccount.com";
  provisioned.bootstrap.cloudBuildServiceAccount =
    "azylgo-ai-image-build@azylgo-private-ai-20260831.iam.gserviceaccount.com";
  provisioned.cloudBuildExecution.executorImage =
    `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/release/cloud-build-executor:v1@sha256:${"a".repeat(64)}`;
  const sourceSha = "b".repeat(40);
  const config = materializeCloudBuildConfig({ spec: provisioned, sourceSha });
  assert.equal(config.steps.length, 1);
  assert.equal(config.steps[0].name, provisioned.cloudBuildExecution.executorImage);
  assert.equal(config.steps[0].entrypoint, "sudo");
  assert.deepEqual(config.steps[0].args.slice(0, 5), [
    "-n", "-E", "--", "/usr/local/bin/node",
    "private-ai/release/cloud-run-images/run-managed-cloud-build-release.mjs",
  ]);
  assert.equal(config.serviceAccount,
    `projects/${provisioned.bootstrap.projectId}/serviceAccounts/${provisioned.bootstrap.cloudBuildServiceAccount}`);
  assert.equal(config.options.machineType, "E2_HIGHCPU_8");
  assert.equal(config.options.diskSizeGb, 500);
  assert.equal(config.timeout, "7200s");
  assert.equal(config.queueTtl, "600s");
  assert.ok(config.steps[0].env.includes(`GITHUB_SHA=${sourceSha}`));
  assert.ok(config.steps[0].args.includes("/tmp/azylgo-private-ai-release-evidence"));
  assert.equal(config.steps[0].args.includes("/workspace/release-evidence"), false);
  assert.match(cloudBuildExecutionProfileDigest(provisioned), /^[a-f0-9]{64}$/);

  const buildId = "f44768d3-772b-4412-a45d-baca60a23a52";
  const terminalBuild = {
    ...config,
    steps: [{
      ...config.steps[0],
      env: config.steps[0].env.map((entry) => entry === "AZYLGO_CLOUD_BUILD_ID=$BUILD_ID"
        ? `AZYLGO_CLOUD_BUILD_ID=${buildId}` : entry),
    }],
    id: buildId,
    projectId: provisioned.bootstrap.projectId,
    status: "SUCCESS",
    createTime: "2026-09-01T01:00:00Z",
    finishTime: "2026-09-01T01:30:00Z",
  };
  const evidence = verifyManagedCloudBuildResult({
    spec: provisioned,
    sourceSha,
    buildId,
    build: terminalBuild,
  });
  assert.equal(evidence.status, "verified");
  assert.equal(evidence.activationAllowedByThisRecordAlone, false);
  assert.equal(evidence.executionProfileSha256, cloudBuildExecutionProfileDigest(provisioned));

  const wrongEntrypoint = structuredClone(terminalBuild);
  wrongEntrypoint.steps[0].entrypoint = "node";
  assert.throws(() => verifyManagedCloudBuildResult({
    spec: provisioned, build: wrongEntrypoint, sourceSha, buildId,
  }), /CLOUD_BUILD_TERMINAL_CONTRACT_MISMATCH/);
  const wrongRunnerArgument = structuredClone(terminalBuild);
  wrongRunnerArgument.steps[0].args[3] = "node";
  assert.throws(() => verifyManagedCloudBuildResult({
    spec: provisioned, build: wrongRunnerArgument, sourceSha, buildId,
  }), /CLOUD_BUILD_TERMINAL_CONTRACT_MISMATCH/);
  const injectedEnvironment = structuredClone(terminalBuild);
  injectedEnvironment.steps[0].env.push("UNREVIEWED_VALUE=1");
  assert.throws(() => verifyManagedCloudBuildResult({
    spec: provisioned, build: injectedEnvironment, sourceSha, buildId,
  }), /CLOUD_BUILD_TERMINAL_CONTRACT_MISMATCH/);

  const invalid = structuredClone(provisioned);
  invalid.bootstrap.cloudBuildServiceAccount = invalid.bootstrap.cloudBuildSubmitterServiceAccount;
  assert.throws(() => validateCloudBuildExecutionProfile(invalid, { requireProvisioned: true }),
    /CLOUD_BUILD_SERVICE_ACCOUNTS_MUST_BE_DISTINCT/);
});

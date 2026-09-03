#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, opendir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const SHA256 = /^[a-f0-9]{64}$/;
const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const DIGEST_IMAGE = /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9._/-]+:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$/;
const CLOUD_BUILD_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const EXPECTED_IMAGES = [
  "boundary_proxy", "cloudflared", "gateway_runtime", "gpu_supervisor", "model_proxy",
  "ocr", "retrieval", "secret_bootstrap", "translation",
];
const EXACT_GOVERNANCE_APPROVAL = Object.freeze({
  controller: "AzylGo",
  signerRole: "data-controller-and-production-owner",
  authoritySource: "explicit-production-release-authorization-in-owner-controlled-codex-session-2026-09-01",
  signatureType: "repository-record-bound-to-file-sha256-and-release-commit",
  legalCounselOpinionClaimed: false,
  scope: "inference-only-private-ai-production-v1",
});
const EXACT_GOVERNANCE_ACTIVATION_CONDITIONS = Object.freeze([
  "all-container-signatures-and-sboms-verified",
  "synthetic-multilingual-evaluation-passed",
  "live-no-egress-and-scale-from-zero-recovery-passed",
  "certificate-and-private-routing-evidence-passed",
  "one-independent-release-review-passed",
]);
const REQUIRED_GOVERNANCE_RISK_IDS = Object.freeze([
  "R1-data-exfiltration",
  "R2-inaccurate-or-invented-output",
  "R3-cross-dossier-access",
  "R4-sensitive-data-retained-too-long",
  "R5-model-or-image-supply-chain-substitution",
  "R6-service-unavailability-or-cost-runaway",
]);
export const DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY = Object.freeze({
  manifest: Object.freeze({
    schemaVersion: "azylgo.private-ai.manifest.v1",
    status: "candidate-disabled",
    activationAllowed: false,
    blockers: Object.freeze([
      "signed-runtime-artifacts",
      "synthetic-multilingual-eval-evidence",
      "no-egress-and-recovery-evidence",
    ]),
  }),
  profile: Object.freeze({
    schemaVersion: "azylgo.private-ai.deployment-profile.v1",
    status: "candidate-disabled",
    activationAllowed: false,
    blockers: Object.freeze([
      "CLOUD_RUN_DISTRIBUTED_PREFLIGHT_NOT_EXECUTED",
      "GCS_FUSE_ARTIFACT_LOAD_PERFORMANCE_EVIDENCE_MISSING",
      "IMMUTABLE_IMAGE_AND_ARTIFACT_DIGESTS_NOT_RECORDED",
      "ORIGIN_CERTIFICATE_DNS_AND_ACTIVE_EVIDENCE_MISSING",
      "PRIVATE_ROUTING_TLS_HMAC_REPLAY_EVIDENCE_MISSING",
      "NO_EGRESS_AND_SCALE_TO_ZERO_RECOVERY_EVIDENCE_MISSING",
    ]),
  }),
});

function normalize(value, depth = 0) {
  if (depth > 48) throw new Error("JSON_DEPTH_EXCEEDED");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return Object.is(value, -0) ? 0 : value;
  if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error("UNSUPPORTED_JSON_VALUE");
  }
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key], depth + 1)]));
}

export function canonicalJson(value) {
  return JSON.stringify(normalize(value));
}

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function digestFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function fail(code) {
  throw new Error(code);
}

function validateGovernanceApproval(governance) {
  const processing = governance?.processing;
  const risks = Array.isArray(governance?.riskAssessment) ? governance.riskAssessment : [];
  const riskIds = new Set(risks.map((risk) => risk?.id));
  const operations = governance?.operations;
  if (governance?.schemaVersion !== "azylgo.private-ai.dpia-operations-approval.v1"
    || governance.recordId !== "private-ai-production-approval-2026-09-01"
    || governance.decision !== "approved-with-mandatory-controls"
    || governance.approvedAt !== "2026-09-01T14:26:50Z"
    || !exactKeys(governance.approval, Object.keys(EXACT_GOVERNANCE_APPROVAL))
    || Object.entries(EXACT_GOVERNANCE_APPROVAL).some(([key, value]) => governance.approval[key] !== value)
    || processing?.automatedLegalDecisionMaking !== false
    || processing?.modelTrainingFromDossierContent !== false
    || processing?.externalHostedAiReceivesDossierContent !== false
    || processing?.realDossierEvaluationAllowed !== false
    || processing?.humanConfirmationRequiredForConsequentialOutput !== true
    || !governance.mandatoryControls?.retentionAndPurge?.includes(
      "audit-archive-accepts-only-pseudonymous-metadata-never-dossier-content",
    )
    || riskIds.size !== REQUIRED_GOVERNANCE_RISK_IDS.length
    || REQUIRED_GOVERNANCE_RISK_IDS.some((riskId) => !riskIds.has(riskId))
    || !risks.every((risk) => Array.isArray(risk?.controls) && risk.controls.length >= 3
      && ["low", "medium"].includes(risk.residualRisk) && risk.accepted === true)
    || !Array.isArray(operations?.activationConditions)
    || canonicalJson(operations?.activationConditions)
      !== canonicalJson(EXACT_GOVERNANCE_ACTIVATION_CONDITIONS)
    || !operations?.onCallOwner || !operations?.privacyIncidentOwner || !operations?.costOwner
    || !(operations?.incidentResponse?.length >= 5)
    || !(operations?.keyRotation?.length >= 5)
    || !(operations?.rollback?.length >= 4)
    || governance.residualRiskDecision?.accepted !== true
    || !(governance.residualRiskDecision?.reassessmentTriggers?.length >= 6)) {
    fail("RISK_OPERATIONS_APPROVAL_INVALID");
  }
}

function cloudBuildExecutionProfileSha256(spec) {
  return sha256Hex(canonicalJson({
    ...spec.cloudBuildExecution,
    buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
    submitterServiceAccount: spec.bootstrap.cloudBuildSubmitterServiceAccount,
  }));
}

function validateBuilderExecution(spec, execution) {
  const profile = spec.cloudBuildExecution;
  if (!exactKeys(execution, [
    "buildId", "buildServiceAccount", "diskSizeGb", "executorImage", "machineType", "profileSha256",
    "projectId", "provider", "queueTtlSeconds", "region", "retryCount", "schemaVersion", "timeoutSeconds",
  ]) || execution.schemaVersion !== "azylgo.private-ai.cloud-build-execution-profile.v1"
    || execution.provider !== "gcp-cloud-build" || execution.projectId !== profile?.projectId
    || execution.region !== profile?.region || execution.machineType !== profile?.machineType
    || execution.diskSizeGb !== profile?.diskSizeGb || execution.timeoutSeconds !== profile?.timeoutSeconds
    || execution.queueTtlSeconds !== profile?.queueTtlSeconds || execution.retryCount !== profile?.retryCount
    || execution.executorImage !== profile?.executorImage || !DIGEST_IMAGE.test(execution.executorImage || "")
    || execution.buildServiceAccount !== spec.bootstrap?.cloudBuildServiceAccount
    || !SERVICE_ACCOUNT.test(execution.buildServiceAccount || "") || !CLOUD_BUILD_ID.test(execution.buildId || "")
    || execution.profileSha256 !== cloudBuildExecutionProfileSha256(spec)) {
    fail("CLOUD_BUILD_EXECUTION_EVIDENCE_INVALID");
  }
}

async function readJson(path, code) {
  const details = await lstat(path).catch(() => null);
  if (!details?.isFile() || details.isSymbolicLink() || details.size > 8_000_000) fail(code);
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch { fail(code); }
}

function validRelativePath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 500 && !isAbsolute(value)
    && !value.includes("\\") && !value.split("/").some((part) => !part || part === "." || part === "..");
}

async function listArtifactFiles(root, directory = root, result = []) {
  for await (const entry of await opendir(directory)) {
    const target = join(directory, entry.name);
    const details = await lstat(target);
    if (details.isSymbolicLink()) fail("ARTIFACT_SYMLINK_NOT_ALLOWED");
    if (details.isDirectory()) await listArtifactFiles(root, target, result);
    else if (details.isFile()) {
      const path = relative(root, target).split(sep).join("/");
      if (path !== "artifact-lock.json") result.push({ path, bytes: details.size, target });
    } else fail("ARTIFACT_NON_REGULAR_FILE");
    if (result.length > 100_000) fail("ARTIFACT_FILE_LIMIT_EXCEEDED");
  }
  return result;
}

async function verifyArtifact({ root, binding, specArtifact, sourceSpecSha256 }) {
  if (!exactKeys(binding, ["artifactId", "directory", "objectPath", "revision", "rootDigest"])) {
    fail("ARTIFACT_BINDING_INVALID");
  }
  if (binding.artifactId !== specArtifact.artifactId || binding.objectPath !== specArtifact.objectPath
    || binding.revision !== specArtifact.revision || binding.rootDigest !== specArtifact.rootDigest) {
    fail("ARTIFACT_BINDING_MISMATCH:" + String(binding.artifactId));
  }
  if (!validRelativePath(binding.directory)) fail("ARTIFACT_DIRECTORY_INVALID");
  const mountRoot = await realpath(root);
  const directory = await realpath(resolve(mountRoot, binding.directory)).catch(() => null);
  if (!directory) fail("ARTIFACT_DIRECTORY_MISSING:" + binding.artifactId);
  const fromRoot = relative(mountRoot, directory);
  if (fromRoot === ".." || fromRoot.startsWith(".." + sep)) fail("ARTIFACT_DIRECTORY_ESCAPE");
  const lock = await readJson(join(directory, "artifact-lock.json"), "ARTIFACT_LOCK_INVALID:" + binding.artifactId);
  if (!exactKeys(lock, ["artifactId", "files", "primary", "schemaVersion", "sourceSpecSha256", "sources"])
    || lock.schemaVersion !== "azylgo.private-ai.artifact-lock.v2" || lock.artifactId !== binding.artifactId
    || lock.sourceSpecSha256 !== sourceSpecSha256 || lock.primary?.modelId !== specArtifact.modelId
    || lock.primary?.revision !== binding.revision || !Array.isArray(lock.files) || lock.files.length < 1) {
    fail("ARTIFACT_LOCK_INVALID:" + binding.artifactId);
  }
  const actual = (await listArtifactFiles(directory)).sort((left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  ));
  if (actual.length !== lock.files.length) fail("ARTIFACT_FILE_SET_MISMATCH:" + binding.artifactId);
  let previous = "";
  for (let index = 0; index < lock.files.length; index += 1) {
    const expected = lock.files[index];
    const found = actual[index];
    if (!exactKeys(expected, ["bytes", "path", "sha256", "sourceId", "upstream"])
      || !validRelativePath(expected.path) || !SHA256.test(expected.sha256 || "")
      || !Number.isSafeInteger(expected.bytes) || expected.bytes < 0 || expected.path <= previous
      || expected.path !== found.path || expected.bytes !== found.bytes
      || await digestFile(found.target) !== expected.sha256) {
      fail("ARTIFACT_FILE_DIGEST_MISMATCH:" + binding.artifactId);
    }
    previous = expected.path;
  }
  const rootDigest = sha256Hex(canonicalJson(lock));
  if (rootDigest !== binding.rootDigest) fail("ARTIFACT_ROOT_DIGEST_MISMATCH:" + binding.artifactId);
  return {
    artifactId: binding.artifactId,
    modelId: specArtifact.modelId,
    revision: binding.revision,
    rootDigest,
    objectPath: binding.objectPath,
    fileCount: lock.files.length,
  };
}

function validateReleaseInputs({ spec, manifest, profile, buildSet, gpu, network, governance, request }) {
  if (spec.schemaVersion !== "azylgo.private-ai.cloud-run-image-release-spec.v3"
    || spec.repository !== "azylgo/azylgo" || spec.ref !== "refs/heads/main"
    || spec.region !== "europe-west4" || spec.cloudRunProfileId !== "gcp-cloud-run-europe-west4-split-l4-v1") {
    fail("RELEASE_SPEC_INVALID");
  }
  if (canonicalJson(request.candidateEligibility) !== canonicalJson(DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY)) {
    fail("CANDIDATE_ELIGIBILITY_CONTRACT_MISMATCH");
  }
  const expectedManifest = DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY.manifest;
  if (manifest.schemaVersion !== expectedManifest?.schemaVersion || manifest.status !== expectedManifest?.status
    || manifest.activation?.allowed !== expectedManifest?.activationAllowed
    || canonicalJson(manifest.activation?.blockers) !== canonicalJson(expectedManifest?.blockers)) {
    fail("CANDIDATE_MANIFEST_CONTRACT_MISMATCH");
  }
  const expectedProfile = DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY.profile;
  if (profile.schemaVersion !== expectedProfile?.schemaVersion || profile.status !== expectedProfile?.status
    || profile.profileId !== spec.cloudRunProfileId || profile.region !== spec.region
    || profile.activation?.allowed !== expectedProfile?.activationAllowed
    || canonicalJson(profile.activation?.blockers) !== canonicalJson(expectedProfile?.blockers)) {
    fail("CANDIDATE_PROFILE_CONTRACT_MISMATCH");
  }
  const releaseSpecSha256 = sha256Hex(canonicalJson(spec));
  if (!exactKeys(request.releaseBinding, ["sourceSha", "specSha256"])
    || request.releaseBinding.sourceSha !== buildSet.sourceSha
    || request.releaseBinding.specSha256 !== releaseSpecSha256) fail("RELEASE_BINDING_MISMATCH");
  if (!exactKeys(buildSet, [
    "builderExecution", "dependencies", "images", "profileId", "ref", "region", "repository", "schemaVersion",
    "sourceSha", "specSha256",
  ]) || buildSet.schemaVersion !== "azylgo.private-ai.cloud-run-image-build-set.v3"
    || buildSet.repository !== spec.repository || buildSet.ref !== spec.ref || buildSet.region !== spec.region
    || buildSet.profileId !== spec.cloudRunProfileId || !GIT_SHA.test(buildSet.sourceSha || "")
    || buildSet.specSha256 !== releaseSpecSha256) fail("IMAGE_BUILD_SET_INVALID");
  validateBuilderExecution(spec, buildSet.builderExecution);
  if (network.schemaVersion !== "azylgo.private-ai.distributed-network-evidence.v1" || network.status !== "passed"
    || network.region !== spec.region || network.publicInbound !== false || network.privateGoogleApiEgress !== true
    || network.readOnlyModelBucket !== true || network.generalInternetEgressDenied !== true
    || !SHA256.test(network.networkPolicyDigest || "")) fail("NETWORK_POLICY_EVIDENCE_INVALID");
  if (network.networkPolicyDigest !== request.execution.networkPolicyDigest) fail("NETWORK_POLICY_DIGEST_MISMATCH");
  if (gpu.schemaVersion !== "azylgo.private-ai.cloud-run-production-gpu-evidence.v1" || gpu.status !== "passed"
    || gpu.profileId !== spec.cloudRunProfileId || gpu.region !== spec.region || gpu.gpu?.model !== "NVIDIA L4"
    || gpu.gpu?.count !== 1 || !Number.isSafeInteger(gpu.gpu?.readinessDurationMs)
    || gpu.gpu.readinessDurationMs < 1 || !Number.isSafeInteger(gpu.gpu?.inferenceDurationMs)
    || gpu.gpu.inferenceDurationMs < 1 || !SHA256_DIGEST.test(gpu.syntheticOutputDigest || "")) {
    fail("GPU_PRODUCTION_EVIDENCE_INVALID");
  }
  validateGovernanceApproval(governance);
}

function validateImageRecord(spec, name, definition, image) {
  const registry = `europe-west4-docker.pkg.dev/${spec.bootstrap.projectId}/${spec.bootstrap.artifactRegistryRepository}`;
  if (!exactKeys(image, [
    "imageName", "manifestDigest", "provenanceSha256", "reference", "runtimeVersions", "sbomAttestationBundleSha256",
    "sbomAttestationPredicateType", "sbomBytes", "sbomFormat", "sbomReferencePredicateSha256", "sbomSha256",
    "signatureBundleSha256", "signerPublicKeySha256", "verified",
  ]) || image.imageName !== name || image.verified !== true || !SHA256_DIGEST.test(image.manifestDigest || "")
    || image.reference !== `${registry}/${definition.target}@${image.manifestDigest}`
    || !SHA256.test(image.sbomSha256 || "") || !Number.isSafeInteger(image.sbomBytes) || image.sbomBytes < 1
    || image.sbomFormat !== "spdx-json"
    || image.sbomAttestationPredicateType !== "https://azylgo.pl/schemas/private-ai/sbom-reference.v1.json"
    || !SHA256.test(image.sbomReferencePredicateSha256 || "") || !SHA256.test(image.sbomAttestationBundleSha256 || "")
    || !SHA256.test(image.signatureBundleSha256 || "")
    || !SHA256.test(image.provenanceSha256 || "")
    || image.signerPublicKeySha256 !== spec.bootstrap.cosignPublicKeySha256) {
    fail("IMAGE_EVIDENCE_INVALID:" + name);
  }
  const expectedVersions = definition.runtimeVersions;
  if (!exactKeys(image.runtimeVersions, Object.keys(expectedVersions))) fail("RUNTIME_VERSION_SET_INVALID:" + name);
  for (const [runtime, expected] of Object.entries(expectedVersions)) {
    const actual = image.runtimeVersions[runtime];
    if (expected === "probe-after-build") {
      if (typeof actual !== "string" || !SEMVER.test(actual)) fail("RUNTIME_VERSION_NOT_PROBED:" + name + ":" + runtime);
    } else if (actual !== expected) fail("RUNTIME_VERSION_MISMATCH:" + name + ":" + runtime);
  }
  return {
    imageName: name,
    reference: image.reference,
    manifestDigest: image.manifestDigest,
    sbomSha256: image.sbomSha256,
    signatureBundleSha256: image.signatureBundleSha256,
    provenanceSha256: image.provenanceSha256,
    signerPublicKeySha256: image.signerPublicKeySha256,
    runtimeVersions: image.runtimeVersions,
  };
}

function validateImageBuildSet(spec, buildSet) {
  if (canonicalJson(Object.keys(buildSet.images || {}).sort()) !== canonicalJson(EXPECTED_IMAGES)) {
    fail("IMAGE_BUILD_SET_INCOMPLETE");
  }
  if (!spec.bootstrap.artifactRegistryRepository || !spec.bootstrap.cosignPublicKeySha256) fail("RELEASE_BOOTSTRAP_INCOMPLETE");
  if (canonicalJson(Object.keys(buildSet.dependencies || {}).sort())
    !== canonicalJson(["distributed_preflight", "specialist_runtime_base"])) fail("BUILD_DEPENDENCY_SET_INCOMPLETE");
  const dependencies = Object.keys(buildSet.dependencies).sort().map((name) => validateImageRecord(
    spec, name, spec.buildDependencies[name], buildSet.dependencies[name],
  ));
  const result = [];
  for (const name of EXPECTED_IMAGES) {
    result.push(validateImageRecord(spec, name, spec.images[name], buildSet.images[name]));
  }
  return { dependencies, images: result };
}

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!["--request", "--output", "--output-gcs"].includes(values[index]) || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  if (!result.request || !result.output) fail("USAGE");
  return result;
}

export async function uploadEvidenceCreateOnly({ object, bytes, fetchImpl = fetch }) {
  const match = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])\/([A-Za-z0-9._/-]+\.json)$/.exec(object || "");
  if (!match) fail("OUTPUT_GCS_OBJECT_INVALID");
  const tokenResponse = await fetchImpl(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" } },
  );
  if (!tokenResponse.ok) fail("WORKLOAD_IDENTITY_TOKEN_FAILED");
  const token = await tokenResponse.json();
  if (typeof token?.access_token !== "string" || token.access_token.length < 20) fail("WORKLOAD_IDENTITY_TOKEN_INVALID");
  const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(match[1])}/o?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(match[2])}`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" },
    body: bytes,
  });
  if (!response.ok) fail(response.status === 412 ? "OUTPUT_GCS_OBJECT_ALREADY_EXISTS" : "OUTPUT_GCS_UPLOAD_FAILED");
  const receipt = await response.json();
  if (!/^[1-9]\d*$/.test(String(receipt?.generation || ""))) fail("OUTPUT_GCS_GENERATION_INVALID");
  return { object: `${object}#${receipt.generation}`, generation: String(receipt.generation) };
}

export async function generateDistributedPreflight({ requestPath, outputPath }) {
  const request = await readJson(resolve(requestPath), "REQUEST_INVALID");
  if (!exactKeys(request, ["artifactMount", "candidateEligibility", "execution", "inputs", "phaseABinding", "phaseBEvidence", "releaseBinding", "schemaVersion"])
    || request.schemaVersion !== "azylgo.private-ai.distributed-preflight-request.v3"
    || !exactKeys(request.inputs, [
      "buildSet", "gpuEvidence", "governanceEvidence", "manifest", "networkEvidence", "profile", "releaseSpec",
    ]) || !exactKeys(request.execution, [
      "executionId", "jobName", "networkPolicyDigest", "region", "serviceAccount",
    ]) || request.execution.region !== "europe-west4" || !SHA256.test(request.execution.networkPolicyDigest || "")
    || typeof request.execution.executionId !== "string" || request.execution.executionId.length < 8
    || typeof request.execution.jobName !== "string" || request.execution.jobName.length < 3
    || typeof request.execution.serviceAccount !== "string" || !request.execution.serviceAccount.includes("@")
    || !exactKeys(request.artifactMount, ["access", "artifacts", "bucket", "root"])
    || request.artifactMount.access !== "read-only" || !Array.isArray(request.artifactMount.artifacts)
    || request.artifactMount.artifacts.length !== 4
    || !exactKeys(request.phaseABinding, ["buildSetObject", "buildSetSha256", "evidenceIndexObject", "evidenceIndexSha256"])
    || !/^gs:\/\/.+#[1-9]\d*$/.test(request.phaseABinding.evidenceIndexObject || "")
    || !/^gs:\/\/.+#[1-9]\d*$/.test(request.phaseABinding.buildSetObject || "")
    || !SHA256.test(request.phaseABinding.evidenceIndexSha256 || "") || !SHA256.test(request.phaseABinding.buildSetSha256 || "")
    || !exactKeys(request.phaseBEvidence, ["governance", "gpu", "network"])
    || !Object.values(request.phaseBEvidence).every((item) => exactKeys(item, ["object", "sha256"])
      && /^gs:\/\/.+#[1-9]\d*$/.test(item.object || "") && SHA256.test(item.sha256 || ""))) fail("REQUEST_INVALID");
  for (const path of Object.values(request.inputs)) {
    if (typeof path !== "string" || !isAbsolute(path)) fail("REQUEST_INPUT_PATH_INVALID");
  }
  if (!isAbsolute(request.artifactMount.root)) fail("ARTIFACT_MOUNT_PATH_INVALID");

  const [spec, manifest, profile, buildSet, gpu, network, governance] = await Promise.all([
    readJson(request.inputs.releaseSpec, "RELEASE_SPEC_INVALID"),
    readJson(request.inputs.manifest, "MANIFEST_INVALID"),
    readJson(request.inputs.profile, "PROFILE_INVALID"),
    readJson(request.inputs.buildSet, "IMAGE_BUILD_SET_INVALID"),
    readJson(request.inputs.gpuEvidence, "GPU_PRODUCTION_EVIDENCE_INVALID"),
    readJson(request.inputs.networkEvidence, "NETWORK_POLICY_EVIDENCE_INVALID"),
    readJson(request.inputs.governanceEvidence, "RISK_OPERATIONS_APPROVAL_INVALID"),
  ]);
  const [buildSetBytes, gpuBytes, networkBytes, governanceBytes] = await Promise.all([
    readFile(request.inputs.buildSet), readFile(request.inputs.gpuEvidence),
    readFile(request.inputs.networkEvidence), readFile(request.inputs.governanceEvidence),
  ]);
  validateReleaseInputs({ spec, manifest, profile, buildSet, gpu, network, governance, request });
  if (request.phaseABinding.buildSetSha256 !== sha256Hex(buildSetBytes)
    || request.phaseBEvidence.gpu.sha256 !== sha256Hex(gpuBytes)
    || request.phaseBEvidence.network.sha256 !== sha256Hex(networkBytes)
    || request.phaseBEvidence.governance.sha256 !== sha256Hex(governanceBytes)) {
    fail("PHASE_EVIDENCE_DIGEST_BINDING_MISMATCH");
  }
  if (request.artifactMount.bucket !== spec.artifactStagingEvidence.bucket) fail("MODEL_BUCKET_MISMATCH");
  const verifiedBuild = validateImageBuildSet(spec, buildSet);
  const specById = new Map(spec.artifacts.map((entry) => [entry.artifactId, entry]));
  const bindings = [...request.artifactMount.artifacts].sort((left, right) => left.artifactId.localeCompare(right.artifactId, "en"));
  if (canonicalJson(bindings.map((entry) => entry.artifactId))
    !== canonicalJson([...specById.keys()].sort((left, right) => left.localeCompare(right, "en")))) {
    fail("ARTIFACT_BINDING_SET_INVALID");
  }
  const artifacts = [];
  for (const binding of bindings) {
    artifacts.push(await verifyArtifact({
      root: request.artifactMount.root,
      binding,
      specArtifact: specById.get(binding.artifactId),
      sourceSpecSha256: spec.artifactStagingEvidence.sourceSpecSha256,
    }));
  }
  const gpuImage = buildSet.images.gpu_supervisor;
  const gpuArtifact = spec.artifacts.find((entry) => entry.artifactId === gpu.artifactId);
  if (!gpuArtifact || gpu.artifactRootDigest !== gpuArtifact.rootDigest || gpu.imageReference !== gpuImage.reference) {
    fail("GPU_IMAGE_ARTIFACT_BINDING_MISMATCH");
  }
  const manifestArtifacts = new Set((manifest.models || []).map((model) => canonicalJson({
    modelId: model.modelId,
    revision: model.artifact?.revision,
    rootDigest: model.artifact?.sha256,
  })));
  for (const artifact of spec.artifacts) {
    if (!manifestArtifacts.has(canonicalJson({
      modelId: artifact.modelId, revision: artifact.revision, rootDigest: artifact.rootDigest,
    }))) fail("MANIFEST_ARTIFACT_BINDING_MISSING:" + artifact.artifactId);
  }

  const attestation = {
    schemaVersion: "azylgo.private-ai.cloud-run-distributed-preflight.v1",
    status: "verified",
    activationAllowedByThisRecordAlone: false,
    generatedBy: "one-shot-read-only-model-verifier",
    repository: spec.repository,
    ref: spec.ref,
    sourceSha: buildSet.sourceSha,
    region: spec.region,
    profileId: spec.cloudRunProfileId,
    releaseSpecSha256: sha256Hex(canonicalJson(spec)),
    candidateManifestSha256: sha256Hex(canonicalJson(manifest)),
    candidateProfileSha256: sha256Hex(canonicalJson(profile)),
    candidateState: {
      manifest: {
        status: manifest.status,
        activationAllowed: manifest.activation.allowed,
        blockers: manifest.activation.blockers,
      },
      profile: {
        status: profile.status,
        activationAllowed: profile.activation.allowed,
        blockers: profile.activation.blockers,
      },
    },
    phaseA: request.phaseABinding,
    phaseBInputs: request.phaseBEvidence,
    imageBuildSetSha256: sha256Hex(buildSetBytes),
    gpuEvidenceSha256: sha256Hex(gpuBytes),
    networkEvidenceSha256: sha256Hex(networkBytes),
    governanceEvidenceSha256: sha256Hex(governanceBytes),
    execution: {
      jobName: request.execution.jobName,
      executionId: request.execution.executionId,
      serviceAccount: request.execution.serviceAccount,
      networkPolicyDigest: request.execution.networkPolicyDigest,
      modelBucket: request.artifactMount.bucket,
      modelBucketAccess: "read-only",
      publicInbound: false,
      generalInternetEgressDenied: true,
      privateGoogleApiEgress: true,
    },
    artifacts,
    buildDependencies: verifiedBuild.dependencies,
    images: verifiedBuild.images,
  };
  await writeFile(resolve(outputPath), canonicalJson(attestation) + "\n", { flag: "wx", mode: 0o600 });
  return attestation;
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const result = await generateDistributedPreflight({ requestPath: args.request, outputPath: args.output });
  const outputBytes = await readFile(resolve(args.output));
  const uploaded = args["output-gcs"]
    ? await uploadEvidenceCreateOnly({ object: args["output-gcs"], bytes: outputBytes })
    : null;
  process.stdout.write(canonicalJson({
    schemaVersion: result.schemaVersion,
    status: result.status,
    evidenceSha256: sha256Hex(canonicalJson(result)),
    artifactCount: result.artifacts.length,
    imageCount: result.images.length,
    dependencyCount: result.buildDependencies.length,
    evidenceObject: uploaded?.object || null,
    evidenceObjectGeneration: uploaded?.generation || null,
  }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

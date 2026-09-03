#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateCloudBuildExecutionProfile } from "./cloud-build-execution-profile.mjs";
import {
  SBOM_FORMAT,
  SBOM_MEDIA_TYPE,
  SBOM_REFERENCE_PREDICATE_TYPE,
  SBOM_REFERENCE_SCHEMA_VERSION,
} from "./phase-evidence-contract.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const CLOUD_BUILD_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const PHASE_B_EXECUTION_ID = /^[1-9][0-9]{0,19}-[1-9][0-9]{0,19}$/;
export const PHASE_A_RECOVERY_CONFIRMATION_PHRASE = "RECOVER_PRIVATE_AI_PHASE_A_EVIDENCE";
const DIGEST_REFERENCE = /^[a-z0-9._/-]+:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$/;
const EXPECTED_IMAGES = [
  "boundary_proxy", "cloudflared", "gateway_runtime", "gpu_supervisor", "model_proxy",
  "ocr", "retrieval", "secret_bootstrap", "translation",
];
const PHASE_A_BOOTSTRAP_BLOCKERS = [
  ["artifactRegistryRepository", "ARTIFACT_REGISTRY_REPOSITORY_NOT_PROVISIONED"],
  ["githubWifProvider", "IMAGE_BUILDER_WIF_PROVIDER_NOT_PROVISIONED"],
  ["cloudBuildSubmitterServiceAccount", "CLOUD_BUILD_SUBMITTER_SERVICE_ACCOUNT_NOT_PROVISIONED"],
  ["cloudBuildServiceAccount", "CLOUD_BUILD_SERVICE_ACCOUNT_NOT_PROVISIONED"],
  ["cosignKmsKeyVersion", "IMAGE_SIGNER_KMS_KEY_VERSION_NOT_PROVISIONED"],
  ["cosignPublicKeySha256", "IMAGE_SIGNER_PUBLIC_KEY_DIGEST_NOT_RECORDED"],
  ["releaseEvidenceBucket", "RELEASE_EVIDENCE_BUCKET_NOT_PROVISIONED"],
];
const PHASE_B_BOOTSTRAP_BLOCKERS = [
  ["phaseBOrchestratorServiceAccount", "PHASE_B_ORCHESTRATOR_SERVICE_ACCOUNT_NOT_PROVISIONED"],
  ["productionGpuProofJob", "PRODUCTION_GPU_PROOF_JOB_NOT_PROVISIONED"],
  ["productionGpuProofServiceAccount", "PRODUCTION_GPU_PROOF_SERVICE_ACCOUNT_NOT_PROVISIONED"],
  ["productionGpuProofJobPolicySha256", "PRODUCTION_GPU_PROOF_JOB_POLICY_EVIDENCE_MISSING"],
  ["distributedPreflightJob", "DISTRIBUTED_PREFLIGHT_JOB_NOT_PROVISIONED"],
  ["distributedPreflightServiceAccount", "DISTRIBUTED_PREFLIGHT_SERVICE_ACCOUNT_NOT_PROVISIONED"],
  ["distributedPreflightNetworkPolicyEvidenceSha256", "DISTRIBUTED_PREFLIGHT_NETWORK_POLICY_EVIDENCE_MISSING"],
  ["distributedNetworkEvidenceObject", "DISTRIBUTED_NETWORK_EVIDENCE_OBJECT_NOT_RECORDED"],
  ["distributedNetworkEvidenceSha256", "DISTRIBUTED_NETWORK_EVIDENCE_DIGEST_NOT_RECORDED"],
  ["governanceEvidenceObject", "GOVERNANCE_EVIDENCE_OBJECT_NOT_RECORDED"],
  ["governanceEvidenceSha256", "GOVERNANCE_EVIDENCE_DIGEST_NOT_RECORDED"],
];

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

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function fail(code) {
  throw new Error(code);
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

async function safeRegularFile(repositoryRoot, path, code) {
  if (typeof path !== "string" || !path || isAbsolute(path) || path.includes("\\")) fail(code);
  const target = resolve(repositoryRoot, path);
  const fromRoot = relative(repositoryRoot, target);
  if (fromRoot === ".." || fromRoot.startsWith(".." + sep)) fail(code);
  const details = await stat(target).catch(() => null);
  if (!details?.isFile() || details.isSymbolicLink()) fail(code);
  return target;
}

function deriveBlockers(spec) {
  const blockers = [];
  for (const [key, code] of [...PHASE_A_BOOTSTRAP_BLOCKERS, ...PHASE_B_BOOTSTRAP_BLOCKERS]) {
    const value = spec.bootstrap?.[key];
    if (value === null || value === undefined || value === "") blockers.push(code);
  }
  if (!spec.specialistRuntime?.requirementsLock || !SHA256.test(spec.specialistRuntime?.requirementsLockSha256 || "")) {
    blockers.push("SPECIALIST_TRANSITIVE_WHEEL_LOCK_NOT_RECORDED");
  }
  if (!SHA256.test(spec.toolchain?.cosign?.sha256 || "")) blockers.push("COSIGN_BINARY_DIGEST_NOT_RECORDED");
  if (!SHA256.test(spec.toolchain?.syft?.archiveSha256 || "")) blockers.push("SYFT_ARCHIVE_DIGEST_NOT_RECORDED");
  if (!SHA256.test(spec.toolchain?.syft?.binarySha256 || "")) blockers.push("SYFT_BINARY_DIGEST_NOT_RECORDED");
  if (!SHA256.test(spec.toolchain?.buildx?.sha256 || "")) blockers.push("BUILDX_BINARY_DIGEST_NOT_RECORDED");
  if (!/^moby\/buildkit:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$/.test(spec.toolchain?.buildkit?.reference || "")) {
    blockers.push("BUILDKIT_IMAGE_DIGEST_NOT_RECORDED");
  }
  if (!spec.cloudBuildExecution?.executorImage) blockers.push("CLOUD_BUILD_EXECUTOR_IMAGE_DIGEST_NOT_RECORDED");
  blockers.push("IMMUTABLE_IMAGE_BUILD_NOT_EXECUTED", "PRODUCTION_GPU_PROOF_NOT_EXECUTED", "DISTRIBUTED_PREFLIGHT_NOT_EXECUTED");
  return blockers;
}

function toolchainBlockers(spec) {
  return deriveBlockers(spec).filter((code) => ![
    ...PHASE_A_BOOTSTRAP_BLOCKERS.map(([, blocker]) => blocker),
    ...PHASE_B_BOOTSTRAP_BLOCKERS.map(([, blocker]) => blocker),
    "IMMUTABLE_IMAGE_BUILD_NOT_EXECUTED", "PRODUCTION_GPU_PROOF_NOT_EXECUTED", "DISTRIBUTED_PREFLIGHT_NOT_EXECUTED",
  ].includes(code));
}

function validateBootstrap(spec) {
  if (!exactKeys(spec.bootstrap, [
    "artifactRegistryRepository", "cloudBuildServiceAccount", "cloudBuildSubmitterServiceAccount", "cosignKmsKeyVersion",
    "cosignPublicKeySha256", "distributedNetworkEvidenceObject", "distributedNetworkEvidenceSha256", "distributedPreflightJob", "distributedPreflightNetworkPolicyEvidenceSha256",
    "distributedPreflightServiceAccount", "githubWifProvider", "governanceEvidenceObject", "governanceEvidenceSha256",
    "phaseBOrchestratorServiceAccount", "productionGpuProofJob", "productionGpuProofJobPolicySha256", "productionGpuProofServiceAccount", "projectId", "releaseEvidenceBucket",
  ])) fail("BOOTSTRAP_CONTRACT_INVALID");
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(spec.bootstrap.projectId || "")) fail("PROJECT_ID_INVALID");
  for (const key of [
    "cosignPublicKeySha256", "distributedNetworkEvidenceSha256", "distributedPreflightNetworkPolicyEvidenceSha256",
    "governanceEvidenceSha256", "productionGpuProofJobPolicySha256",
  ]) {
    if (spec.bootstrap[key] !== null && !SHA256.test(spec.bootstrap[key])) fail("BOOTSTRAP_DIGEST_INVALID:" + key);
  }
  const optionalPatterns = {
    artifactRegistryRepository: /^[a-z][a-z0-9-]{2,62}$/,
    githubWifProvider: /^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/,
    cloudBuildSubmitterServiceAccount: /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/,
    cloudBuildServiceAccount: /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/,
    phaseBOrchestratorServiceAccount: /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/,
    cosignKmsKeyVersion: /^gcpkms:\/\/projects\/[a-z][a-z0-9-]+\/locations\/europe-west4\/keyRings\/[A-Za-z0-9_-]+\/cryptoKeys\/[A-Za-z0-9_-]+\/cryptoKeyVersions\/\d+$/,
    releaseEvidenceBucket: /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/,
    productionGpuProofJob: /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/,
    productionGpuProofServiceAccount: /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/,
    distributedPreflightJob: /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/,
    distributedPreflightServiceAccount: /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/,
    distributedNetworkEvidenceObject: /^gs:\/\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]\/[A-Za-z0-9._/-]+\.json#\d+$/,
    governanceEvidenceObject: /^gs:\/\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]\/[A-Za-z0-9._/-]+\.json#\d+$/,
  };
  for (const [key, pattern] of Object.entries(optionalPatterns)) {
    if (spec.bootstrap[key] !== null && !pattern.test(spec.bootstrap[key])) fail("BOOTSTRAP_VALUE_INVALID:" + key);
  }
  validateCloudBuildExecutionProfile(spec);
}

function validateTwoPhaseRelease(spec) {
  const contract = spec.twoPhaseRelease;
  if (!exactKeys(contract, ["phaseA", "phaseB", "schemaVersion"])
    || contract.schemaVersion !== "azylgo.private-ai.cloud-run-two-phase-release.v1"
    || !exactKeys(contract.phaseA, ["automaticRetryCount", "evidencePrefix", "evidenceSchemaVersion", "managedCloudBuildCount", "postBuildEvidenceRequired"])
    || contract.phaseA.managedCloudBuildCount !== 1 || contract.phaseA.automaticRetryCount !== 0
    || contract.phaseA.postBuildEvidenceRequired !== false
    || contract.phaseA.evidencePrefix !== "private-ai-release/phase-a"
    || contract.phaseA.evidenceSchemaVersion !== "azylgo.private-ai.cloud-run-phase-a-evidence.v2"
    || !exactKeys(contract.phaseB, ["automaticRetryCount", "candidatePromotionAllowed", "evidencePrefix", "evidenceSchemaVersion", "gpuProof", "managedCloudBuildCount", "phaseAEvidenceRequired"])
    || contract.phaseB.managedCloudBuildCount !== 0 || contract.phaseB.automaticRetryCount !== 0
    || contract.phaseB.candidatePromotionAllowed !== false || contract.phaseB.phaseAEvidenceRequired !== true
    || contract.phaseB.evidencePrefix !== "private-ai-release/phase-b"
    || contract.phaseB.evidenceSchemaVersion !== "azylgo.private-ai.cloud-run-phase-b-evidence.v1"
    || !exactKeys(contract.phaseB.gpuProof, ["contentFreeEvidence", "executionMode", "gpuCount", "gpuModel", "maxRetries", "parallelism", "placeholderImage", "taskCount"])
    || contract.phaseB.gpuProof.executionMode !== "proof-only" || contract.phaseB.gpuProof.taskCount !== 1
    || contract.phaseB.gpuProof.parallelism !== 1 || contract.phaseB.gpuProof.maxRetries !== 0
    || contract.phaseB.gpuProof.gpuModel !== "NVIDIA L4" || contract.phaseB.gpuProof.gpuCount !== 1
    || contract.phaseB.gpuProof.placeholderImage !== "us-docker.pkg.dev/cloudrun/container/hello@sha256:4229c16c0c549905376c79943d0c122a728901330d10a080ec8ceb52e3f21f3e"
    || contract.phaseB.gpuProof.contentFreeEvidence !== true) fail("TWO_PHASE_RELEASE_CONTRACT_INVALID");
}

function validateEvidenceExpectations(spec) {
  const expectations = spec.evidenceExpectations;
  if (!exactKeys(expectations, ["imageReference", "provenance", "runtimeProbe", "sbom", "signature"])
    || expectations.imageReference !== "europe-west4-docker.pkg.dev/<project>/<repository>/<target>@sha256:<digest>"
    || !exactKeys(expectations.sbom, [
      "attestationMode", "digest", "format", "mediaType", "predicateSchemaVersion", "predicateType", "storage", "transparencyLog",
    ])
    || expectations.sbom.format !== SBOM_FORMAT || expectations.sbom.mediaType !== SBOM_MEDIA_TYPE
    || expectations.sbom.digest !== "sha256" || expectations.sbom.storage !== "phase-a-generation-qualified-gcs"
    || expectations.sbom.attestationMode !== "content-addressed-reference"
    || expectations.sbom.predicateSchemaVersion !== SBOM_REFERENCE_SCHEMA_VERSION
    || expectations.sbom.predicateType !== SBOM_REFERENCE_PREDICATE_TYPE
    || expectations.sbom.transparencyLog !== "required"
    || !exactKeys(expectations.signature, ["algorithm", "format", "verifyBeforeAttestation"])
    || expectations.signature.format !== "cosign-bundle" || expectations.signature.algorithm !== "gcp-kms-managed"
    || expectations.signature.verifyBeforeAttestation !== true
    || !exactKeys(expectations.provenance, ["buildKitMode", "format"])
    || expectations.provenance.format !== "slsa-provenance" || expectations.provenance.buildKitMode !== "max"
    || !exactKeys(expectations.runtimeProbe, ["actualVersionsWrittenOnlyAfterBuild", "network"])
    || expectations.runtimeProbe.network !== "none" || expectations.runtimeProbe.actualVersionsWrittenOnlyAfterBuild !== true) {
    fail("EVIDENCE_EXPECTATIONS_INVALID");
  }
}

export async function validateReleaseSpec({ spec, repositoryRoot }) {
  if (spec?.schemaVersion !== "azylgo.private-ai.cloud-run-image-release-spec.v3"
    || spec.status !== "candidate-disabled" || spec.repository !== "azylgo/azylgo"
    || spec.ref !== "refs/heads/main" || spec.region !== "europe-west4"
    || spec.platform !== "linux/amd64"
    || spec.cloudRunProfileId !== "gcp-cloud-run-europe-west4-split-l4-v1"
    || spec.activation?.allowed !== false) fail("RELEASE_SPEC_IDENTITY_INVALID");
  if (spec.sourceSha !== null && !GIT_SHA.test(spec.sourceSha)) fail("RELEASE_SOURCE_SHA_INVALID");
  if (spec.releasePolicy?.defaultMode !== "plan"
    || canonicalJson(spec.releasePolicy?.mutationModes) !== canonicalJson(["phase-a", "phase-b"])
    || spec.releasePolicy?.phaseAConfirmationPhrase !== "BUILD_PRIVATE_AI_IMAGES_PHASE_A"
    || spec.releasePolicy?.phaseBConfirmationPhrase !== "RUN_PRIVATE_AI_EVIDENCE_PHASE_B"
    || spec.releasePolicy?.requireExactSourceSha !== true || spec.releasePolicy?.requireExactSpecSha256 !== true
    || spec.releasePolicy?.allowTagsAtRuntime !== false
    || spec.releasePolicy?.allowLongLivedServiceAccountKeys !== false) fail("RELEASE_POLICY_INVALID");
  validateBootstrap(spec);
  validateTwoPhaseRelease(spec);
  validateEvidenceExpectations(spec);

  if (canonicalJson(Object.keys(spec.images || {}).sort()) !== canonicalJson(EXPECTED_IMAGES)) {
    fail("IMAGE_SET_INVALID");
  }
  for (const [name, base] of Object.entries(spec.baseImages || {})) {
    if (!DIGEST_REFERENCE.test(base?.reference || "") || !base?.runtime || Object.keys(base.runtime).length < 1) {
      fail("BASE_IMAGE_NOT_IMMUTABLE:" + name);
    }
  }
  for (const [name, image] of Object.entries(spec.images)) {
    if (!image?.runtimeVersions || Object.values(image.runtimeVersions).some((value) => typeof value !== "string" || !value)) {
      fail("RUNTIME_VERSION_EXPECTATION_INVALID:" + name);
    }
    if (image.mode === "mirror") {
      if (image.source !== "baseImages.cloudflared.reference") fail("MIRROR_SOURCE_INVALID:" + name);
      continue;
    }
    await safeRegularFile(repositoryRoot, image.dockerfile, "IMAGE_DOCKERFILE_INVALID:" + name);
    const context = resolve(repositoryRoot, image.context || "");
    const fromRoot = relative(repositoryRoot, context);
    const details = await stat(context).catch(() => null);
    if (!details?.isDirectory() || fromRoot === ".." || fromRoot.startsWith(".." + sep)) {
      fail("IMAGE_CONTEXT_INVALID:" + name);
    }
  }
  if (canonicalJson(Object.keys(spec.buildDependencies || {}).sort())
    !== canonicalJson(["distributed_preflight", "specialist_runtime_base"])) fail("BUILD_DEPENDENCY_SET_INVALID");
  for (const [name, image] of Object.entries(spec.buildDependencies)) {
    await safeRegularFile(repositoryRoot, image.dockerfile, "BUILD_DEPENDENCY_DOCKERFILE_INVALID:" + name);
    if (!image.runtimeVersions || Object.keys(image.runtimeVersions).length < 1) {
      fail("BUILD_DEPENDENCY_RUNTIME_EXPECTATION_INVALID:" + name);
    }
  }
  await safeRegularFile(repositoryRoot, spec.specialistRuntime.dockerfile, "SPECIALIST_DOCKERFILE_INVALID");
  await safeRegularFile(repositoryRoot, spec.specialistRuntime.requirementsInput, "SPECIALIST_REQUIREMENTS_INPUT_INVALID");
  if (spec.specialistRuntime.finalInstallNetwork !== "none" || spec.specialistRuntime.actualRuntimeVersions !== null) {
    fail("SPECIALIST_RUNTIME_POLICY_INVALID");
  }

  const stagingPath = await safeRegularFile(repositoryRoot, spec.artifactStagingEvidence?.record, "STAGING_RECORD_INVALID");
  const stagingBytes = await readFile(stagingPath);
  if (sha256Hex(stagingBytes) !== spec.artifactStagingEvidence.recordSha256) fail("STAGING_RECORD_DIGEST_MISMATCH");
  const staging = JSON.parse(stagingBytes.toString("utf8"));
  if (staging.terminalStatus !== "ok" || staging.cleanupVerified !== true
    || staging.sourceSpecSha256 !== spec.artifactStagingEvidence.sourceSpecSha256
    || staging.gcs?.bucket !== spec.artifactStagingEvidence.bucket
    || String(staging.gcs?.evidenceGeneration) !== spec.artifactStagingEvidence.remoteEvidenceGeneration
    || staging.gcs?.evidenceSha256 !== spec.artifactStagingEvidence.remoteEvidenceSha256) fail("STAGING_RECORD_NOT_VERIFIED");
  const actualArtifacts = (staging.artifacts || []).map(({ artifactId, modelId, revision, rootDigest }) => ({
    artifactId, modelId, revision, rootDigest,
  })).sort((left, right) => left.artifactId.localeCompare(right.artifactId, "en"));
  const expectedArtifacts = (spec.artifacts || []).map(({ artifactId, modelId, revision, rootDigest }) => ({
    artifactId, modelId, revision, rootDigest,
  })).sort((left, right) => left.artifactId.localeCompare(right.artifactId, "en"));
  if (expectedArtifacts.length !== 4 || canonicalJson(actualArtifacts) !== canonicalJson(expectedArtifacts)) {
    fail("STAGED_ARTIFACT_SET_MISMATCH");
  }
  for (const artifact of spec.artifacts) {
    if (!SHA256.test(artifact.rootDigest || "") || !GIT_SHA.test(artifact.revision || "")
      || !artifact.objectPath?.endsWith(`/${artifact.artifactId}/${artifact.rootDigest}`)) {
      fail("STAGED_ARTIFACT_BINDING_INVALID:" + String(artifact.artifactId));
    }
  }

  const blockers = deriveBlockers(spec);
  if (canonicalJson(spec.activation.blockers) !== canonicalJson(blockers)) fail("ACTIVATION_BLOCKERS_STALE");
  return {
    blockers,
    phaseABlockers: [
      ...PHASE_A_BOOTSTRAP_BLOCKERS.filter(([key]) => !spec.bootstrap[key]).map(([, blocker]) => blocker),
      ...toolchainBlockers(spec),
    ],
    phaseBBlockers: [
      "PHASE_A_EVIDENCE_INPUT_REQUIRED",
      ...PHASE_B_BOOTSTRAP_BLOCKERS.filter(([key]) => !spec.bootstrap[key]).map(([, blocker]) => blocker),
    ],
  };
}

function parseArguments(values) {
  const command = values.shift();
  if (!["plan", "confirm-phase-a", "confirm-phase-a-recovery", "confirm-phase-b"].includes(command)) fail("USAGE");
  const result = { command };
  for (let index = 0; index < values.length; index += 2) {
    const key = values[index];
    if (!key?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[key.slice(2)] = values[index + 1];
  }
  return result;
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"] || join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".."));
  const specPath = resolve(repositoryRoot, args.spec || "private-ai/release/cloud-run-images/image-release-spec.json");
  const spec = JSON.parse(await readFile(specPath, "utf8"));
  const sourceSha = String(args["source-sha"] || "").toLowerCase();
  if (!GIT_SHA.test(sourceSha)) fail("SOURCE_SHA_INVALID");
  const specSha256 = sha256Hex(canonicalJson(spec));
  const validation = await validateReleaseSpec({ spec, repositoryRoot });
  const output = {
    schemaVersion: "azylgo.private-ai.cloud-run-image-plan.v2",
    status: validation.phaseABlockers.length === 0 ? "phase-a-ready" : "blocked",
    mutationAllowed: false,
    repository: spec.repository,
    ref: spec.ref,
    region: spec.region,
    profileId: spec.cloudRunProfileId,
    sourceSha,
    specSha256,
    imageNames: EXPECTED_IMAGES,
    blockers: validation.blockers,
    phaseABlockers: validation.phaseABlockers,
    phaseBBlockers: validation.phaseBBlockers,
  };
  if (args.command === "confirm-phase-a-recovery") {
    if (sourceSha !== String(args["confirm-source-sha"] || "").toLowerCase()) fail("SOURCE_SHA_CONFIRMATION_MISMATCH");
    if (specSha256 !== String(args["confirm-spec-sha256"] || "").toLowerCase()) fail("SPEC_SHA_CONFIRMATION_MISMATCH");
    if (args["confirm-phrase"] !== PHASE_A_RECOVERY_CONFIRMATION_PHRASE) fail("CONFIRMATION_PHRASE_MISMATCH");
    if (!CLOUD_BUILD_ID.test(args["phase-a-build-id"] || "")) fail("PHASE_A_BUILD_ID_INVALID");
    if (args["execution-id"] !== undefined) fail("PHASE_B_EXECUTION_ID_NOT_ALLOWED");
    if (validation.phaseABlockers.length) fail("PHASE_A_RECOVERY_BLOCKED:" + validation.phaseABlockers.join(","));
    output.status = "phase-a-recovery-confirmed";
    output.phase = "A-recovery";
    output.mutationAllowed = false;
    output.buildId = args["phase-a-build-id"];
  } else if (args.command !== "plan") {
    if (sourceSha !== String(args["confirm-source-sha"] || "").toLowerCase()) fail("SOURCE_SHA_CONFIRMATION_MISMATCH");
    if (specSha256 !== String(args["confirm-spec-sha256"] || "").toLowerCase()) fail("SPEC_SHA_CONFIRMATION_MISMATCH");
    const phase = args.command === "confirm-phase-a" ? "A" : "B";
    const expectedPhrase = phase === "A" ? spec.releasePolicy.phaseAConfirmationPhrase : spec.releasePolicy.phaseBConfirmationPhrase;
    const phaseBlockers = phase === "A" ? validation.phaseABlockers : validation.phaseBBlockers.filter((code) => code !== "PHASE_A_EVIDENCE_INPUT_REQUIRED");
    if (args["confirm-phrase"] !== expectedPhrase) fail("CONFIRMATION_PHRASE_MISMATCH");
    if (phaseBlockers.length) fail(`PHASE_${phase}_BLOCKED:` + phaseBlockers.join(","));
    output.status = `phase-${phase.toLowerCase()}-confirmed`;
    output.phase = phase;
    output.mutationAllowed = true;
    if (phase === "B") {
      if (!PHASE_B_EXECUTION_ID.test(args["execution-id"] || "")) fail("PHASE_B_EXECUTION_ID_INVALID");
      output.executionId = args["execution-id"];
    } else if (args["execution-id"] !== undefined) {
      fail("PHASE_B_EXECUTION_ID_NOT_ALLOWED");
    }
  } else if (args["execution-id"] !== undefined) {
    fail("PHASE_B_EXECUTION_ID_NOT_ALLOWED");
  }
  const serialized = canonicalJson(output) + "\n";
  if (args.output) await writeFile(resolve(repositoryRoot, args.output), serialized, { flag: "wx", mode: 0o600 });
  else process.stdout.write(serialized);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

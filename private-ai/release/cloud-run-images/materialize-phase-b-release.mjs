#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson, sha256Hex, validatePhaseABuildSet } from "./phase-evidence-contract.mjs";
import { validateReleaseSpec } from "./validate-image-release-spec.mjs";

const SAFE_EXECUTION_ID = /^[A-Za-z0-9._-]{8,100}$/;
const SAFE_PREFIX = /^[a-z0-9][a-z0-9/_-]{8,300}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GCS_OBJECT = /^gs:\/\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]\/[A-Za-z0-9._/-]+\.json#[1-9]\d*$/;
const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const JOB = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;

function fail(code) { throw new Error(code); }

function argumentsFrom(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "confirmed-plan", "phase-a-verification", "phase-a-index", "build-set", "repository-root", "source-sha", "execution-id", "evidence-prefix", "output"]) {
    if (!result[key]) fail("USAGE");
  }
  return result;
}

export async function materializePhaseBRelease({ spec, confirmedPlan, phaseA, phaseAIndex, buildSet, repositoryRoot, sourceSha, executionId, evidencePrefix }) {
  const validation = await validateReleaseSpec({ spec, repositoryRoot });
  const specSha256 = sha256Hex(canonicalJson(spec));
  if (confirmedPlan?.schemaVersion !== "azylgo.private-ai.cloud-run-image-plan.v2"
    || confirmedPlan.status !== "phase-b-confirmed" || confirmedPlan.phase !== "B"
    || confirmedPlan.mutationAllowed !== true || confirmedPlan.sourceSha !== sourceSha
    || confirmedPlan.specSha256 !== specSha256 || confirmedPlan.executionId !== executionId
    || validation.phaseBBlockers.filter((code) => code !== "PHASE_A_EVIDENCE_INPUT_REQUIRED").length !== 0
    || phaseA?.schemaVersion !== "azylgo.private-ai.cloud-run-phase-a-verification.v1" || phaseA.status !== "verified"
    || phaseA.sourceSha !== sourceSha || phaseA.specSha256 !== specSha256
    || !SAFE_EXECUTION_ID.test(executionId) || !SAFE_PREFIX.test(evidencePrefix)) {
    fail("PHASE_B_CONFIRMATION_INVALID");
  }
  validatePhaseABuildSet({ spec, index: phaseAIndex, buildSet });
  const [candidateManifest, candidateProfile] = await Promise.all([
    readFile(resolve(repositoryRoot, "private-ai/model-manifest.candidate.json"), "utf8").then(JSON.parse),
    readFile(resolve(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json"), "utf8").then(JSON.parse),
  ]);
  const manifestSha256 = sha256Hex(canonicalJson(candidateManifest));
  const profileSha256 = sha256Hex(canonicalJson(candidateProfile));
  if (candidateManifest.status !== "candidate-disabled" || candidateManifest.activation?.allowed !== false
    || !Array.isArray(candidateManifest.activation?.blockers) || candidateManifest.activation.blockers.length < 1
    || candidateProfile.status !== "candidate-disabled" || candidateProfile.activation?.allowed !== false
    || manifestSha256 !== phaseAIndex.candidate.manifestSha256 || profileSha256 !== phaseAIndex.candidate.profileSha256) {
    fail("PHASE_B_CANDIDATE_BINDING_INVALID");
  }
  for (const [key, pattern] of [
    ["phaseBOrchestratorServiceAccount", SERVICE_ACCOUNT], ["productionGpuProofServiceAccount", SERVICE_ACCOUNT],
    ["distributedPreflightServiceAccount", SERVICE_ACCOUNT], ["productionGpuProofJob", JOB], ["distributedPreflightJob", JOB],
    ["distributedNetworkEvidenceObject", GCS_OBJECT], ["governanceEvidenceObject", GCS_OBJECT],
  ]) if (!pattern.test(spec.bootstrap[key] || "")) fail("PHASE_B_BOOTSTRAP_INVALID:" + key);
  for (const key of [
    "productionGpuProofJobPolicySha256", "distributedPreflightNetworkPolicyEvidenceSha256",
    "distributedNetworkEvidenceSha256", "governanceEvidenceSha256",
  ]) if (!SHA256.test(spec.bootstrap[key] || "")) fail("PHASE_B_BOOTSTRAP_INVALID:" + key);
  const artifact = spec.artifacts.find((item) => item.artifactId === "openai-gpt-oss-20b-mxfp4");
  if (!artifact) fail("PHASE_B_GPU_ARTIFACT_MISSING");
  const base = `/evidence/${evidencePrefix}`;
  const gpuEvidenceObjectName = `${evidencePrefix}/production-gpu-evidence.json`;
  return {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-plan.v1",
    status: "confirmed",
    phase: "B",
    mutationAllowed: true,
    activationAllowedByThisRecordAlone: false,
    sourceSha,
    specSha256,
    executionId,
    evidencePrefix,
    phaseA: {
      evidenceIndexObject: phaseA.phaseAIndexObject,
      evidenceIndexSha256: phaseA.phaseAIndexSha256,
      buildSetObject: phaseA.buildSetObject,
      buildSetSha256: phaseA.buildSetSha256,
    },
    candidate: { manifestPath: `${base}/model-manifest.candidate.json`, manifestSha256, profilePath: `${base}/profile.release.json`, profileSha256,
      status: "candidate-disabled", activationAllowed: false },
    gpuProof: {
      job: spec.bootstrap.productionGpuProofJob,
      serviceAccount: spec.bootstrap.productionGpuProofServiceAccount,
      jobPolicySha256: spec.bootstrap.productionGpuProofJobPolicySha256,
      image: buildSet.images.gpu_supervisor.reference,
      placeholderImage: spec.twoPhaseRelease.phaseB.gpuProof.placeholderImage,
      taskCount: 1, parallelism: 1, maxRetries: 0, gpuModel: "NVIDIA L4", gpuCount: 1,
      evidenceObject: `gs://${spec.bootstrap.releaseEvidenceBucket}/${gpuEvidenceObjectName}`,
      command: ["python3", "/opt/azylgo/gpu-supervisor.py"],
      args: ["--one-shot-proof"],
      dynamicEnvironment: {
        AZYLGO_GPU_PROOF_SOURCE_SHA: sourceSha,
        AZYLGO_GPU_PROOF_SPEC_SHA256: specSha256,
        AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT: phaseA.phaseAIndexObject,
        AZYLGO_GPU_PROOF_PHASE_A_INDEX_SHA256: phaseA.phaseAIndexSha256,
        AZYLGO_GPU_PROOF_BUILD_SET_SHA256: phaseA.buildSetSha256,
        AZYLGO_GPU_PROOF_IMAGE_REFERENCE: buildSet.images.gpu_supervisor.reference,
        AZYLGO_GPU_PROOF_SIGNATURE_BUNDLE_SHA256: buildSet.images.gpu_supervisor.signatureBundleSha256,
        AZYLGO_GPU_PROOF_SIGNER_PUBLIC_KEY_SHA256: buildSet.images.gpu_supervisor.signerPublicKeySha256,
        AZYLGO_GPU_PROOF_ARTIFACT_ID: artifact.artifactId,
        AZYLGO_GPU_PROOF_ARTIFACT_ROOT_DIGEST: artifact.rootDigest,
        AZYLGO_GPU_PROOF_ARTIFACT_PATH: `/models/${artifact.objectPath}`,
        AZYLGO_GPU_PROOF_MANIFEST_PATH: `/release-inputs/${evidencePrefix}/model-manifest.candidate.json`,
        AZYLGO_GPU_PROOF_MANIFEST_SHA256: manifestSha256,
        AZYLGO_GPU_PROOF_EVIDENCE_BUCKET: spec.bootstrap.releaseEvidenceBucket,
        AZYLGO_GPU_PROOF_EVIDENCE_OBJECT: gpuEvidenceObjectName,
      },
      staticEnvironment: {
        AZYLGO_GPU_PROOF_PROFILE_ID: spec.cloudRunProfileId,
        AZYLGO_GPU_PROOF_REGION: spec.region,
        CUDA_VISIBLE_DEVICES: "0",
        DO_NOT_TRACK: "1",
        HF_HUB_OFFLINE: "1",
        NVIDIA_DRIVER_CAPABILITIES: "compute,utility",
        TRANSFORMERS_OFFLINE: "1",
        VLLM_LOGGING_LEVEL: "WARNING",
        VLLM_NO_USAGE_STATS: "1",
      },
    },
    distributedPreflight: {
      job: spec.bootstrap.distributedPreflightJob,
      serviceAccount: spec.bootstrap.distributedPreflightServiceAccount,
      networkPolicySha256: spec.bootstrap.distributedPreflightNetworkPolicyEvidenceSha256,
      image: buildSet.dependencies.distributed_preflight.reference,
      requestPath: `${base}/request.json`,
      evidenceObject: `gs://${spec.bootstrap.releaseEvidenceBucket}/${evidencePrefix}/distributed-preflight.json`,
    },
    externalEvidence: {
      network: { object: spec.bootstrap.distributedNetworkEvidenceObject, sha256: spec.bootstrap.distributedNetworkEvidenceSha256 },
      governance: { object: spec.bootstrap.governanceEvidenceObject, sha256: spec.bootstrap.governanceEvidenceSha256 },
    },
  };
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"]);
  const [spec, confirmedPlan, phaseA, phaseAIndex, buildSet] = await Promise.all([
    readFile(resolve(args.spec), "utf8").then(JSON.parse),
    readFile(resolve(args["confirmed-plan"]), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-a-verification"]), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-a-index"]), "utf8").then(JSON.parse),
    readFile(resolve(args["build-set"]), "utf8").then(JSON.parse),
  ]);
  const result = await materializePhaseBRelease({ spec, confirmedPlan, phaseA, phaseAIndex, buildSet, repositoryRoot,
    sourceSha: args["source-sha"].toLowerCase(), executionId: args["execution-id"], evidencePrefix: args["evidence-prefix"] });
  await writeFile(resolve(args.output), canonicalJson(result) + "\n", { flag: "wx", mode: 0o600 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { uploadGcsBytesCreateOnlyOrVerify } from "../gcs-create-only.mjs";
import { canonicalJson, parseQualifiedGcsObject, sha256Hex } from "./phase-evidence-contract.mjs";

export const PHASE_B_PRODUCER_RECEIPT_SCHEMA = "azylgo.private-ai.phase-b-producer-receipt.v1";
export const PHASE_B_WORKFLOW = ".github/workflows/private-ai-cloud-run-images.yml";
export const PHASE_B_EXECUTOR = "private-ai/release/cloud-run-images/run-phase-b-release.mjs";

const REPOSITORY = "azylgo/azylgo";
const REF = "refs/heads/main";
const EVENT = "workflow_dispatch";
const ENVIRONMENT = "private-ai-image-release-phase-b";
const GIT_SHA = /^[a-f0-9]{40}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
const EXECUTION_ID = /^[1-9][0-9]{0,19}-[1-9][0-9]{0,19}$/u;
const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/u;
const VLLM_STARTUP_DIAGNOSTICS_PATH = "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py";
const VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME = "vllm-startup-diagnostics.py.json";
const HARMONY_VOCAB_NAME = "o200k_base.tiktoken";
const HARMONY_VOCAB_SOURCE_URL = "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken";
const HARMONY_VOCAB_SIZE_BYTES = 3_613_922;
const HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d";
const HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f";

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function objectValue(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return objectValue(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function exactReference(value, code) {
  if (!exactKeys(value, ["object", "sha256"]) || !SHA256.test(value.sha256 || "")) fail(code);
  parseQualifiedGcsObject(value.object, code);
  return Object.freeze({ object: value.object, sha256: value.sha256 });
}

function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value) + "\n");
}

function environmentBinding(environment) {
  const binding = Object.freeze({
    repository: environment.GITHUB_REPOSITORY,
    ref: environment.GITHUB_REF,
    eventName: environment.GITHUB_EVENT_NAME,
    workflow: PHASE_B_WORKFLOW,
    workflowSha: environment.GITHUB_SHA,
    runId: environment.GITHUB_RUN_ID,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
    environment: ENVIRONMENT,
  });
  if (binding.repository !== REPOSITORY || binding.ref !== REF || binding.eventName !== EVENT
    || !GIT_SHA.test(binding.workflowSha || "") || !RUN_ID.test(binding.runId || "")
    || !RUN_ID.test(binding.runAttempt || "")) fail("PHASE_B_PRODUCER_WORKFLOW_BINDING_INVALID");
  return binding;
}

export function materializePhaseBProducerReceipt({
  spec,
  plan,
  phaseAVerification,
  phaseBEvidence,
  phaseBEvidenceBytes,
  phaseBUploadReceipt,
  workflowBytes,
  executorBytes,
  environment,
}) {
  const workflow = environmentBinding(environment);
  if (!(phaseBEvidenceBytes instanceof Uint8Array) || !(workflowBytes instanceof Uint8Array)
    || !(executorBytes instanceof Uint8Array)) fail("PHASE_B_PRODUCER_BYTES_INVALID");
  if (!exactKeys(phaseBUploadReceipt, [
    "activationAllowedByThisRecordAlone", "contentFree", "object", "resumed", "schemaVersion", "sha256", "status",
  ]) || phaseBUploadReceipt.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-upload-receipt.v1"
    || phaseBUploadReceipt.status !== "verified" || phaseBUploadReceipt.activationAllowedByThisRecordAlone !== false
    || phaseBUploadReceipt.contentFree !== true || typeof phaseBUploadReceipt.resumed !== "boolean") {
    fail("PHASE_B_UPLOAD_RECEIPT_INVALID");
  }
  const phaseBReference = exactReference({
    object: phaseBUploadReceipt.object,
    sha256: phaseBUploadReceipt.sha256,
  }, "PHASE_B_UPLOAD_REFERENCE_INVALID");
  const expectedPhaseBBytes = canonicalBytes(phaseBEvidence);
  if (!Buffer.from(phaseBEvidenceBytes).equals(expectedPhaseBBytes)
    || sha256Hex(phaseBEvidenceBytes) !== phaseBReference.sha256) fail("PHASE_B_EVIDENCE_BYTES_INVALID");

  const specSha256 = sha256Hex(canonicalJson(spec));
  if (!exactKeys(plan, [
    "activationAllowedByThisRecordAlone", "candidate", "distributedPreflight", "evidencePrefix", "executionId",
    "externalEvidence", "gpuProof", "mutationAllowed", "phase", "phaseA", "schemaVersion", "sourceSha", "specSha256",
    "status",
  ]) || plan.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-plan.v1" || plan.status !== "confirmed"
    || plan.phase !== "B" || plan.mutationAllowed !== true || plan.activationAllowedByThisRecordAlone !== false
    || !GIT_SHA.test(plan.sourceSha || "")
    || plan.specSha256 !== specSha256 || !EXECUTION_ID.test(plan.executionId || "")) {
    fail("PHASE_B_PRODUCER_PLAN_INVALID");
  }
  if (!exactKeys(phaseAVerification, [
    "activationAllowedByThisRecordAlone", "buildId", "buildSetObject", "buildSetSha256", "candidateManifestSha256",
    "candidateProfileSha256", "distributedPreflightImage", "gpuSupervisorImage", "gpuSupervisorSignatureBundleSha256",
    "gpuSupervisorSignerPublicKeySha256", "indexedEvidenceVerified", "objects", "phaseAIndexObject", "phaseAIndexSha256",
    "schemaVersion", "sourceSha", "specSha256", "status",
  ]) || phaseAVerification.schemaVersion !== "azylgo.private-ai.cloud-run-phase-a-verification.v1"
    || phaseAVerification.status !== "verified" || phaseAVerification.activationAllowedByThisRecordAlone !== false
    || phaseAVerification.indexedEvidenceVerified !== true || phaseAVerification.sourceSha !== plan.sourceSha
    || phaseAVerification.specSha256 !== plan.specSha256
    || canonicalJson(plan.phaseA) !== canonicalJson({
      evidenceIndexObject: phaseAVerification.phaseAIndexObject,
      evidenceIndexSha256: phaseAVerification.phaseAIndexSha256,
      buildSetObject: phaseAVerification.buildSetObject,
      buildSetSha256: phaseAVerification.buildSetSha256,
    })) fail("PHASE_B_PRODUCER_PHASE_A_BINDING_INVALID");
  if (!exactKeys(phaseBEvidence, [
    "activationAllowedByThisRecordAlone", "candidate", "distributedPreflight", "executionId", "gpuProof", "phase",
    "phaseA", "schemaVersion", "sourceSha", "specSha256", "status",
  ]) || phaseBEvidence.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-evidence.v1"
    || phaseBEvidence.status !== "verified" || phaseBEvidence.phase !== "B"
    || phaseBEvidence.activationAllowedByThisRecordAlone !== false || phaseBEvidence.sourceSha !== plan.sourceSha
    || phaseBEvidence.specSha256 !== plan.specSha256 || phaseBEvidence.executionId !== plan.executionId
    || canonicalJson(phaseBEvidence.phaseA) !== canonicalJson(plan.phaseA)) fail("PHASE_B_PRODUCER_EVIDENCE_INVALID");

  if (!exactKeys(phaseBEvidence.gpuProof, [
    "evidenceObject", "evidenceSha256", "execution", "job", "image", "terminalStateVerified",
    "dynamicConfigurationScrubbed", "startupDiagnosticsLauncher", "offlineHarmonyVocab",
  ]) || !exactKeys(phaseBEvidence.gpuProof.startupDiagnosticsLauncher, ["object", "sha256", "repositoryPath"])
    || !exactKeys(phaseBEvidence.gpuProof.offlineHarmonyVocab, [
      "name", "sourceUrl", "sizeBytes", "sha256", "transportObject", "transportSha256",
    ])) fail("PHASE_B_PRODUCER_GPU_PROVENANCE_INVALID");
  const launcher = exactReference({
    object: phaseBEvidence.gpuProof.startupDiagnosticsLauncher.object,
    sha256: phaseBEvidence.gpuProof.startupDiagnosticsLauncher.sha256,
  }, "PHASE_B_PRODUCER_GPU_LAUNCHER_INVALID");
  const harmonyTransport = exactReference({
    object: phaseBEvidence.gpuProof.offlineHarmonyVocab.transportObject,
    sha256: phaseBEvidence.gpuProof.offlineHarmonyVocab.transportSha256,
  }, "PHASE_B_PRODUCER_HARMONY_TRANSPORT_INVALID");
  const runtimeToolsPrefix = `gs://${spec.bootstrap.releaseEvidenceBucket}/${plan.evidencePrefix}/runtime-tools`;
  if (phaseBEvidence.gpuProof.startupDiagnosticsLauncher.repositoryPath !== VLLM_STARTUP_DIAGNOSTICS_PATH
    || !launcher.object.startsWith(`${runtimeToolsPrefix}/${launcher.sha256}/${VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME}#`)
    || phaseBEvidence.gpuProof.offlineHarmonyVocab.name !== HARMONY_VOCAB_NAME
    || phaseBEvidence.gpuProof.offlineHarmonyVocab.sourceUrl !== HARMONY_VOCAB_SOURCE_URL
    || phaseBEvidence.gpuProof.offlineHarmonyVocab.sizeBytes !== HARMONY_VOCAB_SIZE_BYTES
    || phaseBEvidence.gpuProof.offlineHarmonyVocab.sha256 !== HARMONY_VOCAB_SHA256
    || harmonyTransport.sha256 !== HARMONY_VOCAB_TRANSPORT_SHA256
    || !harmonyTransport.object.startsWith(
      `${runtimeToolsPrefix}/harmony/${HARMONY_VOCAB_SHA256}/${HARMONY_VOCAB_NAME}.json#`,
    )) fail("PHASE_B_PRODUCER_GPU_PROVENANCE_BINDING_INVALID");

  const exactPrefix = `gs://${spec.bootstrap?.releaseEvidenceBucket}/${spec.twoPhaseRelease?.phaseB?.evidencePrefix}`
    + `/${plan.sourceSha}/${plan.specSha256}/${phaseAVerification.phaseAIndexSha256}/phase-b-evidence.json#`;
  if (!phaseBReference.object.startsWith(exactPrefix)) fail("PHASE_B_PRODUCER_EVIDENCE_PATH_INVALID");
  const workflowImplementationSha256 = sha256Hex(workflowBytes);
  const executorImplementationSha256 = sha256Hex(executorBytes);
  if (!SERVICE_ACCOUNT.test(spec.bootstrap?.phaseBOrchestratorServiceAccount || "")) {
    fail("PHASE_B_PRODUCER_SERVICE_ACCOUNT_INVALID");
  }
  const value = Object.freeze({
    schemaVersion: PHASE_B_PRODUCER_RECEIPT_SCHEMA,
    status: "verified",
    activationAllowedByThisRecordAlone: false,
    contentFree: true,
    imageSourceSha: plan.sourceSha,
    producerWorkflowSha: workflow.workflowSha,
    producerImplementationSha256: workflowImplementationSha256,
    producer: Object.freeze({
      ...workflow,
      workflowImplementationSha256,
      executor: PHASE_B_EXECUTOR,
      executorImplementationSha256,
      serviceAccount: spec.bootstrap.phaseBOrchestratorServiceAccount,
    }),
    phaseA: Object.freeze({
      evidenceIndex: exactReference({
        object: phaseAVerification.phaseAIndexObject,
        sha256: phaseAVerification.phaseAIndexSha256,
      }, "PHASE_B_PRODUCER_PHASE_A_INDEX_INVALID"),
      buildSet: exactReference({
        object: phaseAVerification.buildSetObject,
        sha256: phaseAVerification.buildSetSha256,
      }, "PHASE_B_PRODUCER_BUILD_SET_INVALID"),
    }),
    phaseB: Object.freeze({
      evidence: phaseBReference,
      executionId: plan.executionId,
      specSha256: plan.specSha256,
    }),
  });
  const bytes = canonicalBytes(value);
  const sha256 = sha256Hex(bytes);
  const object = `gs://${spec.bootstrap.releaseEvidenceBucket}/${spec.twoPhaseRelease.phaseB.evidencePrefix}`
    + `/${plan.sourceSha}/${plan.specSha256}/${phaseAVerification.phaseAIndexSha256}`
    + `/producers/${workflow.workflowSha}/${workflow.runId}-${workflow.runAttempt}/${sha256}/phase-b-producer-receipt.json`;
  return Object.freeze({ value, bytes, sha256, object });
}

export function validatePhaseBProducerReceipt(value, {
  reference,
  imageSourceSha,
  phaseBReference,
  phaseAIndexReference,
  buildSetReference,
  workflowBytes,
  executorBytes,
}) {
  if (!exactKeys(value, [
    "activationAllowedByThisRecordAlone", "contentFree", "imageSourceSha", "phaseA", "phaseB", "producer",
    "producerImplementationSha256", "producerWorkflowSha", "schemaVersion", "status",
  ]) || value.schemaVersion !== PHASE_B_PRODUCER_RECEIPT_SCHEMA || value.status !== "verified"
    || value.activationAllowedByThisRecordAlone !== false || value.contentFree !== true
    || value.imageSourceSha !== imageSourceSha || !GIT_SHA.test(value.producerWorkflowSha || "")
    || !(workflowBytes instanceof Uint8Array) || !(executorBytes instanceof Uint8Array)) {
    fail("PHASE_B_PRODUCER_RECEIPT_INVALID");
  }
  const exactReceiptReference = exactReference(reference, "PHASE_B_PRODUCER_RECEIPT_REFERENCE_INVALID");
  const exactPhaseBReference = exactReference(phaseBReference, "PHASE_B_PRODUCER_PHASE_B_REFERENCE_INVALID");
  const exactPhaseAIndexReference = exactReference(phaseAIndexReference, "PHASE_B_PRODUCER_PHASE_A_INDEX_INVALID");
  const exactBuildSetReference = exactReference(buildSetReference, "PHASE_B_PRODUCER_BUILD_SET_INVALID");
  if (!exactKeys(value.producer, [
    "environment", "eventName", "executor", "executorImplementationSha256", "ref", "repository", "runAttempt", "runId",
    "serviceAccount", "workflow", "workflowImplementationSha256", "workflowSha",
  ]) || value.producer.repository !== REPOSITORY || value.producer.ref !== REF || value.producer.eventName !== EVENT
    || value.producer.workflow !== PHASE_B_WORKFLOW || value.producer.workflowSha !== value.producerWorkflowSha
    || value.producer.environment !== ENVIRONMENT || value.producer.executor !== PHASE_B_EXECUTOR
    || !RUN_ID.test(value.producer.runId || "") || !RUN_ID.test(value.producer.runAttempt || "")
    || !SERVICE_ACCOUNT.test(value.producer.serviceAccount || "")) fail("PHASE_B_PRODUCER_IDENTITY_INVALID");
  const workflowImplementationSha256 = sha256Hex(workflowBytes);
  if (value.producerImplementationSha256 !== workflowImplementationSha256
    || value.producer.workflowImplementationSha256 !== workflowImplementationSha256
    || value.producer.executorImplementationSha256 !== sha256Hex(executorBytes)) {
    fail("PHASE_B_PRODUCER_IMPLEMENTATION_INVALID");
  }
  if (!exactKeys(value.phaseA, ["buildSet", "evidenceIndex"])
    || canonicalJson(value.phaseA.evidenceIndex) !== canonicalJson(exactPhaseAIndexReference)
    || canonicalJson(value.phaseA.buildSet) !== canonicalJson(exactBuildSetReference)) {
    fail("PHASE_B_PRODUCER_PHASE_A_BINDING_INVALID");
  }
  if (!exactKeys(value.phaseB, ["evidence", "executionId", "specSha256"])
    || canonicalJson(value.phaseB.evidence) !== canonicalJson(exactPhaseBReference)
    || !EXECUTION_ID.test(value.phaseB.executionId || "") || !SHA256.test(value.phaseB.specSha256 || "")) {
    fail("PHASE_B_PRODUCER_PHASE_B_BINDING_INVALID");
  }
  const receiptBytes = canonicalBytes(value);
  const receiptSha256 = sha256Hex(receiptBytes);
  if (exactReceiptReference.sha256 !== receiptSha256) fail("PHASE_B_PRODUCER_RECEIPT_DIGEST_INVALID");
  const phaseBParsed = parseQualifiedGcsObject(exactPhaseBReference.object, "PHASE_B_PRODUCER_PHASE_B_REFERENCE_INVALID");
  const receiptParsed = parseQualifiedGcsObject(exactReceiptReference.object, "PHASE_B_PRODUCER_RECEIPT_REFERENCE_INVALID");
  const expectedName = `${phaseBParsed.name.replace(/\/phase-b-evidence\.json$/u, "")}`
    + `/producers/${value.producerWorkflowSha}/${value.producer.runId}-${value.producer.runAttempt}`
    + `/${receiptSha256}/phase-b-producer-receipt.json`;
  if (receiptParsed.bucket !== phaseBParsed.bucket || receiptParsed.name !== expectedName) {
    fail("PHASE_B_PRODUCER_RECEIPT_PATH_INVALID");
  }
  return value;
}

function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value || values.has(key)) fail("USAGE");
    values.set(key, value);
  }
  const required = [
    "--spec", "--phase-b-plan", "--phase-a-verification", "--phase-b-evidence", "--phase-b-upload-receipt",
    "--repository-root", "--output-directory",
  ];
  if (values.size !== required.length || required.some((key) => !values.has(key))) fail("USAGE");
  return Object.freeze(Object.fromEntries(required.map((key) => [key.slice(2), values.get(key)])));
}

function git(commandArgs, repositoryRoot, { binary = false } = {}) {
  const result = spawnSync("git", commandArgs, {
    cwd: repositoryRoot,
    encoding: binary ? null : "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) fail("PHASE_B_PRODUCER_GIT_BINDING_INVALID");
  return binary ? Buffer.from(result.stdout || []) : String(result.stdout || "").trim();
}

async function writeExclusive(path, bytes) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"]);
  const outputDirectory = resolve(args["output-directory"]);
  const workflowSha = process.env.GITHUB_SHA;
  if (git(["rev-parse", "--verify", "HEAD"], repositoryRoot) !== workflowSha) {
    fail("PHASE_B_PRODUCER_HEAD_INVALID");
  }
  const [spec, plan, phaseAVerification, phaseBEvidenceBytes, phaseBUploadReceipt] = await Promise.all([
    readFile(resolve(args.spec), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-b-plan"]), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-a-verification"]), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-b-evidence"])),
    readFile(resolve(args["phase-b-upload-receipt"]), "utf8").then(JSON.parse),
  ]);
  git(["merge-base", "--is-ancestor", plan.sourceSha, workflowSha], repositoryRoot);
  let phaseBEvidence;
  try { phaseBEvidence = JSON.parse(phaseBEvidenceBytes.toString("utf8")); } catch { fail("PHASE_B_EVIDENCE_JSON_INVALID"); }
  const result = materializePhaseBProducerReceipt({
    spec,
    plan,
    phaseAVerification,
    phaseBEvidence,
    phaseBEvidenceBytes,
    phaseBUploadReceipt,
    workflowBytes: git(["show", `${workflowSha}:${PHASE_B_WORKFLOW}`], repositoryRoot, { binary: true }),
    executorBytes: git(["show", `${workflowSha}:${PHASE_B_EXECUTOR}`], repositoryRoot, { binary: true }),
    environment: process.env,
  });
  const upload = await uploadGcsBytesCreateOnlyOrVerify({ bytes: result.bytes, object: result.object });
  if (upload.object.replace(/#[1-9][0-9]*$/u, "") !== result.object) fail("PHASE_B_PRODUCER_UPLOAD_INVALID");
  await Promise.all([
    writeExclusive(join(outputDirectory, "phase-b-producer-receipt.json"), result.bytes),
    writeExclusive(join(outputDirectory, "phase-b-producer-upload.json"), canonicalBytes({
      schemaVersion: "azylgo.private-ai.phase-b-producer-upload.v1",
      status: "verified",
      contentFree: true,
      object: upload.object,
      sha256: result.sha256,
      resumed: upload.resumed === true,
    })),
  ]);
  process.stdout.write(canonicalJson({
    status: "ok",
    object: upload.object,
    sha256: result.sha256,
    imageSourceSha: result.value.imageSourceSha,
    producerWorkflowSha: result.value.producerWorkflowSha,
  }) + "\n");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({
      status: "failed",
      code: error instanceof Error ? error.message : "UNKNOWN",
    }) + "\n");
    process.exitCode = 2;
  });
}

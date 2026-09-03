#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { canonicalJson, sha256Hex, validatePhaseABuildSet, validateProductionGpuEvidence } from "./phase-evidence-contract.mjs";
import { gcloudAccessToken, uploadGcsBytesCreateOnlyOrVerify } from "../gcs-create-only.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const EXECUTION_ID = /^[1-9][0-9]{0,19}-[1-9][0-9]{0,19}$/;
const JOB_EXECUTION = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;
const UNQUALIFIED_OBJECT = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])\/([A-Za-z0-9._\/-]+\.json)$/;
const QUALIFIED_OBJECT = /^gs:\/\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]\/[A-Za-z0-9._/-]+\.json#[1-9]\d*$/;
const OBJECT_METADATA_TIMEOUT_MS = 30_000;
const ACCESS_TOKEN_MIN_LENGTH = 20;
const ACCESS_TOKEN_MAX_LENGTH = 8192;
const IMPLEMENTATION_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const PRODUCER_REPOSITORY_ROOT = resolve(IMPLEMENTATION_DIRECTORY, "..", "..", "..");
const VLLM_STARTUP_DIAGNOSTICS = "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py";
const DISTRIBUTED_PREFLIGHT = "private-ai/release/cloud-run-images/generate-distributed-preflight.mjs";
// The create-only evidence uploader intentionally accepts JSON-suffixed object
// names. Python executes the mounted source by content, so keep its repository
// name in evidence and use a .py.json object name only for immutable transport.
const VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME = "vllm-startup-diagnostics.py.json";
const DISTRIBUTED_PREFLIGHT_OBJECT_NAME = "generate-distributed-preflight.mjs.json";
const DISTRIBUTED_PREFLIGHT_RUNTIME_PATH = "/tmp/generate-distributed-preflight.mjs";
const DISTRIBUTED_PREFLIGHT_DIGEST_EVAL = 'const b=require("node:fs").readFileSync(process.argv[1]);process.stdout.write(require("node:crypto").createHash("sha256").update(b).digest("hex"))';
const DISTRIBUTED_PREFLIGHT_WRAPPER = [
  "set -eu",
  'mounted="$1"',
  'expected="$2"',
  'runtime="$3"',
  `actual="$(node -e '${DISTRIBUTED_PREFLIGHT_DIGEST_EVAL}' "$mounted")"`,
  'test "$actual" = "$expected"',
  'test ! -e "$runtime"',
  'cp "$mounted" "$runtime"',
  `actual="$(node -e '${DISTRIBUTED_PREFLIGHT_DIGEST_EVAL}' "$runtime")"`,
  'test "$actual" = "$expected"',
  "shift 3",
  'exec node "$runtime" "$@"',
].join("; ");
export const HARMONY_VOCAB = Object.freeze({
  schemaVersion: "azylgo.private-ai.harmony-vocab-transport.v1",
  name: "o200k_base.tiktoken",
  sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
  sizeBytes: 3_613_922,
  sha256: "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
});
export const HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f";
const HARMONY_VOCAB_DOWNLOAD_TIMEOUT_MS = 30_000;
const GPU_PROOF_DYNAMIC_ENVIRONMENT_KEYS = Object.freeze([
  "AZYLGO_GPU_PROOF_ARTIFACT_ID",
  "AZYLGO_GPU_PROOF_ARTIFACT_PATH",
  "AZYLGO_GPU_PROOF_ARTIFACT_ROOT_DIGEST",
  "AZYLGO_GPU_PROOF_BUILD_SET_SHA256",
  "AZYLGO_GPU_PROOF_EVIDENCE_BUCKET",
  "AZYLGO_GPU_PROOF_EVIDENCE_OBJECT",
  "AZYLGO_GPU_PROOF_IMAGE_REFERENCE",
  "AZYLGO_GPU_PROOF_MANIFEST_PATH",
  "AZYLGO_GPU_PROOF_MANIFEST_SHA256",
  "AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT",
  "AZYLGO_GPU_PROOF_PHASE_A_INDEX_SHA256",
  "AZYLGO_GPU_PROOF_SIGNATURE_BUNDLE_SHA256",
  "AZYLGO_GPU_PROOF_SIGNER_PUBLIC_KEY_SHA256",
  "AZYLGO_GPU_PROOF_SOURCE_SHA",
  "AZYLGO_GPU_PROOF_SPEC_SHA256",
]);

function fail(code) { throw new Error(code); }

function argumentsFrom(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "phase-b-plan", "phase-a-verification", "phase-a-index", "build-set", "repository-root", "output-directory"]) {
    if (!result[key]) fail("USAGE");
  }
  return result;
}

function run(command, args, { code = "COMMAND_FAILED", env = process.env } = {}) {
  const result = spawnSync(command, args, { env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) fail(`${code}:${command}`);
  return String(result.stdout || "").trim();
}

async function fileSha256(path) { return createHash("sha256").update(await readFile(path)).digest("hex"); }

function committedBytes(revision, repositoryPath) {
  if (!GIT_SHA.test(revision || "") || typeof repositoryPath !== "string" || !repositoryPath) {
    fail("PRODUCER_IMPLEMENTATION_IDENTITY_INVALID");
  }
  const result = spawnSync("git", ["show", `${revision}:${repositoryPath}`], {
    cwd: PRODUCER_REPOSITORY_ROOT,
    encoding: null,
    maxBuffer: 8 * 1024 * 1024,
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) fail("PRODUCER_IMPLEMENTATION_GIT_BINDING_INVALID");
  return Buffer.from(result.stdout || []);
}

async function writeExclusive(path, bytes) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
}

async function uploadCreateOnly(path, object) {
  return uploadGcsBytesCreateOnlyOrVerify({ bytes: await readFile(path), object });
}

export async function describeOptionalObject(object, {
  accessTokenProvider = gcloudAccessToken,
  fetchImpl = globalThis.fetch,
  timeoutMs = OBJECT_METADATA_TIMEOUT_MS,
} = {}) {
  const target = UNQUALIFIED_OBJECT.exec(object || "");
  if (!target || target[2].split("/").some((segment) => segment === "" || segment === "." || segment === "..")
    || typeof accessTokenProvider !== "function" || typeof fetchImpl !== "function"
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    fail("OBJECT_REFERENCE_INVALID");
  }

  let accessToken;
  try { accessToken = await accessTokenProvider(); } catch { fail("OBJECT_ACCESS_TOKEN_UNAVAILABLE"); }
  if (typeof accessToken !== "string"
    || accessToken.length < ACCESS_TOKEN_MIN_LENGTH || accessToken.length > ACCESS_TOKEN_MAX_LENGTH
    || /[\u0000-\u0020\u007f-\u009f]/u.test(accessToken)) {
    fail("OBJECT_ACCESS_TOKEN_INVALID");
  }

  const metadataUrl = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(target[1])}/o/${encodeURIComponent(target[2])}`);
  metadataUrl.searchParams.set("fields", "bucket,name,generation");
  const controller = new AbortController();
  const headers = { Accept: "application/json", Authorization: `Bearer ${accessToken}` };
  let timeoutId;
  let timedOut = false;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error("OBJECT_DESCRIBE_TIMEOUT"));
    }, timeoutMs);
  });

  let response;
  try {
    try {
      response = await Promise.race([Promise.resolve().then(() => fetchImpl(metadataUrl, {
        method: "GET",
        headers,
        redirect: "error",
        signal: controller.signal,
      })), timeout]);
    } catch (error) {
      if (timedOut || error?.message === "OBJECT_DESCRIBE_TIMEOUT") fail("OBJECT_DESCRIBE_TIMEOUT");
      fail("OBJECT_DESCRIBE_FAILED");
    }
    if (response?.url !== metadataUrl.href) fail("OBJECT_DESCRIBE_ENDPOINT_MISMATCH");
    if (response?.status === 404) return null;
    if (response?.status !== 200 || !response.ok || typeof response.json !== "function") {
      fail(`OBJECT_DESCRIBE_HTTP_${Number.isSafeInteger(response?.status) ? response.status : 0}`);
    }

    let description;
    try { description = await Promise.race([Promise.resolve().then(() => response.json()), timeout]); } catch (error) {
      if (timedOut || error?.message === "OBJECT_DESCRIBE_TIMEOUT") fail("OBJECT_DESCRIBE_TIMEOUT");
      fail("OBJECT_DESCRIPTION_INVALID");
    }
    if (description?.bucket !== target[1] || description?.name !== target[2]
      || typeof description?.generation !== "string" || !/^[1-9]\d*$/.test(description.generation)) {
      fail("OBJECT_DESCRIPTION_INVALID");
    }
    return `${object}#${description.generation}`;
  } finally {
    clearTimeout(timeoutId);
    headers.Authorization = "";
    accessToken = undefined;
  }
}

async function describeObject(object) {
  const qualified = await describeOptionalObject(object);
  if (!qualified) fail("OBJECT_NOT_FOUND");
  return qualified;
}

export function phaseBRunMode(phaseB, environment = process.env) {
  const runId = String(environment.GITHUB_RUN_ID || "");
  const runAttempt = String(environment.GITHUB_RUN_ATTEMPT || "");
  const currentExecutionId = `${runId}-${runAttempt}`;
  if (!EXECUTION_ID.test(currentExecutionId) || !EXECUTION_ID.test(phaseB?.executionId || "")) {
    fail("PHASE_B_EXECUTION_ID_INVALID");
  }
  return Object.freeze({ currentExecutionId, resumed: phaseB.executionId !== currentExecutionId });
}

function phaseBIntent(phaseB) {
  return {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-intent.v1",
    status: "confirmed",
    phase: "B",
    activationAllowedByThisRecordAlone: false,
    executionId: phaseB.executionId,
    sourceSha: phaseB.sourceSha,
    specSha256: phaseB.specSha256,
    phaseA: phaseB.phaseA,
    gpuJob: phaseB.gpuProof.job,
    distributedPreflightJob: phaseB.distributedPreflight.job,
  };
}

async function readExistingIntent({ object, target, phaseB }) {
  const qualified = await describeOptionalObject(object);
  if (!qualified) return null;
  run("gcloud", ["storage", "cp", qualified, target], { code: "PHASE_B_EXISTING_INTENT_DOWNLOAD_FAILED" });
  let value;
  try { value = JSON.parse(await readFile(target, "utf8")); } catch { fail("PHASE_B_EXISTING_INTENT_INVALID"); }
  if (!EXECUTION_ID.test(value?.executionId || "")) fail("PHASE_B_EXISTING_INTENT_INVALID");
  const expected = phaseBIntent(phaseB);
  expected.executionId = value.executionId;
  if (canonicalJson(value) !== canonicalJson(expected)) fail("PHASE_B_EXISTING_INTENT_INVALID");
  return Object.freeze({ bytes: await readFile(target), executionId: value.executionId, object: qualified });
}

function objectAt(value, path) {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return null;
    current = current[key];
  }
  return current !== null && typeof current === "object" && !Array.isArray(current) ? current : null;
}

export function jobShape(value, expectedContainerName) {
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || !/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(expectedContainerName || "")) {
    fail("CLOUD_RUN_JOB_SHAPE_INVALID");
  }

  // `gcloud run jobs describe --format=json` currently emits the Knative v1
  // shape.  The v2 REST shape is kept as an explicit supported variant.  Do
  // not use recursive/key-name discovery here: an unexpected API shape must
  // fail closed instead of accidentally validating fields from another node.
  const layouts = [
    { id: "gcloud-run-v1", outer: ["spec", "template", "spec"], inner: ["template", "spec"] },
    { id: "run-v2", outer: ["template"], inner: ["template"] },
    { id: "run-v2-wrapped-task", outer: ["template"], inner: ["template", "spec"] },
  ];
  const matches = layouts.flatMap((layout) => {
    const outer = objectAt(value, layout.outer);
    const inner = objectAt(outer, layout.inner);
    return outer && inner && Array.isArray(inner.containers) ? [{ ...layout, outer, inner }] : [];
  });
  if (matches.length !== 1) fail("CLOUD_RUN_JOB_SHAPE_UNSUPPORTED");
  const { outer, inner } = matches[0];
  const containers = inner.containers;
  const matchingContainers = containers.filter((item) => item !== null && typeof item === "object"
    && !Array.isArray(item) && item.name === expectedContainerName);
  if (matchingContainers.length !== 1) fail("CLOUD_RUN_JOB_CONTAINER_NOT_EXACT");

  const names = [value.name, value.metadata?.name].filter((item) => typeof item === "string" && item.length > 0);
  if (new Set(names).size !== 1) fail("CLOUD_RUN_JOB_NAME_AMBIGUOUS");
  const annotationCandidates = [value.effectiveAnnotations, value.annotations, value.metadata?.annotations]
    .filter((item) => item !== null && typeof item === "object" && !Array.isArray(item));
  const annotationShapes = new Set(annotationCandidates.map((item) => canonicalJson(item)));
  if (annotationShapes.size > 1) fail("CLOUD_RUN_JOB_ANNOTATIONS_AMBIGUOUS");
  return {
    name: names[0],
    annotations: annotationCandidates[0] || {},
    serviceAccount: inner?.serviceAccount || inner?.serviceAccountName,
    taskCount: outer?.taskCount,
    parallelism: outer?.parallelism,
    maxRetries: inner?.maxRetries,
    container: matchingContainers[0],
  };
}

export function assertJobPolicy({ bytes, expectedJob, expectedServiceAccount, expectedPolicySha256, gpu }) {
  const value = JSON.parse(bytes);
  const shape = jobShape(value, gpu ? "gpu-proof" : "distributed-preflight");
  const limits = shape.container?.resources?.limits || {};
  if (typeof shape.name !== "string" || !(shape.name === expectedJob || shape.name.endsWith(`/jobs/${expectedJob}`))
    || shape.serviceAccount !== expectedServiceAccount
    || shape.annotations["azylgo.pl/private-ai-policy-sha256"] !== expectedPolicySha256
    || Number(shape.maxRetries) !== 0 || Number(shape.taskCount) !== 1 || Number(shape.parallelism) !== 1
    || !shape.container
    || (gpu && (String(limits["nvidia.com/gpu"] || "") !== "1"
      || !canonicalJson(value).includes("nvidia-l4")))) {
    fail("CLOUD_RUN_JOB_POLICY_MISMATCH:" + expectedJob);
  }
  return { value, shape };
}

function assertExecutionSucceeded(value, job) {
  const serialized = canonicalJson(value);
  const completion = serialized.includes('"type":"Completed"') && serialized.includes('"status":"True"');
  const failure = /"failedCount":[1-9]/.test(serialized) || serialized.includes('"status":"False"');
  if (!serialized.includes(job) || !completion || failure) fail("CLOUD_RUN_JOB_EXECUTION_NOT_TERMINAL_SUCCESS:" + job);
  const name = value.name || value.metadata?.name;
  if (typeof name !== "string" || !name.includes(job)) fail("CLOUD_RUN_JOB_EXECUTION_ID_MISSING:" + job);
  return name.split("/").at(-1);
}

async function downloadExact(object, target, expectedSha256, code) {
  if (!QUALIFIED_OBJECT.test(object || "") || !SHA256.test(expectedSha256 || "")) fail(code + "_REFERENCE_INVALID");
  run("gcloud", ["storage", "cp", object, target], { code: code + "_DOWNLOAD_FAILED" });
  if (await fileSha256(target) !== expectedSha256) fail(code + "_DIGEST_MISMATCH");
}

function validateHarmonyVocabDescriptor(descriptor) {
  if (descriptor === null || typeof descriptor !== "object" || Array.isArray(descriptor)
    || canonicalJson(Object.keys(descriptor).sort()) !== canonicalJson([
      "name", "schemaVersion", "sha256", "sizeBytes", "sourceUrl",
    ].sort())
    || descriptor.schemaVersion !== "azylgo.private-ai.harmony-vocab-transport.v1"
    || !/^[A-Za-z0-9._-]{1,128}\.tiktoken$/u.test(descriptor.name || "")
    || !descriptor.sourceUrl?.startsWith?.("https://openaipublic.blob.core.windows.net/encodings/")
    || new URL(descriptor.sourceUrl).pathname !== `/encodings/${descriptor.name}`
    || !Number.isSafeInteger(descriptor.sizeBytes) || descriptor.sizeBytes < 1 || descriptor.sizeBytes > 8 * 1024 * 1024
    || !SHA256.test(descriptor.sha256 || "")) {
    fail("HARMONY_VOCAB_DESCRIPTOR_INVALID");
  }
}

export function materializeHarmonyVocabTransport(rawBytes, descriptor = HARMONY_VOCAB) {
  validateHarmonyVocabDescriptor(descriptor);
  if (!(rawBytes instanceof Uint8Array)) fail("HARMONY_VOCAB_BYTES_INVALID");
  const bytes = Buffer.from(rawBytes);
  if (bytes.byteLength !== descriptor.sizeBytes) fail("HARMONY_VOCAB_SIZE_MISMATCH");
  if (sha256Hex(bytes) !== descriptor.sha256) fail("HARMONY_VOCAB_DIGEST_MISMATCH");
  const value = Object.freeze({
    schemaVersion: descriptor.schemaVersion,
    name: descriptor.name,
    sourceUrl: descriptor.sourceUrl,
    sizeBytes: descriptor.sizeBytes,
    sha256: descriptor.sha256,
    bytesBase64: bytes.toString("base64"),
  });
  const transportBytes = Buffer.from(canonicalJson(value) + "\n");
  return Object.freeze({ value, bytes: transportBytes, sha256: sha256Hex(transportBytes) });
}

export async function downloadHarmonyVocabTransport({
  fetchImpl = globalThis.fetch,
  timeoutMs = HARMONY_VOCAB_DOWNLOAD_TIMEOUT_MS,
  descriptor = HARMONY_VOCAB,
} = {}) {
  validateHarmonyVocabDescriptor(descriptor);
  if (typeof fetchImpl !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    fail("HARMONY_VOCAB_DOWNLOAD_INPUT_INVALID");
  }
  const controller = new AbortController();
  let timeoutId;
  let timedOut = false;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error("HARMONY_VOCAB_DOWNLOAD_TIMEOUT"));
    }, timeoutMs);
  });
  try {
    let response;
    try {
      response = await Promise.race([Promise.resolve().then(() => fetchImpl(descriptor.sourceUrl, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
      })), timeout]);
    } catch (error) {
      if (timedOut || error?.message === "HARMONY_VOCAB_DOWNLOAD_TIMEOUT") fail("HARMONY_VOCAB_DOWNLOAD_TIMEOUT");
      fail("HARMONY_VOCAB_DOWNLOAD_TRANSPORT_FAILED");
    }
    if (response?.status !== 200 || !response.ok || typeof response.arrayBuffer !== "function") {
      fail(`HARMONY_VOCAB_DOWNLOAD_HTTP_${Number.isSafeInteger(response?.status) ? response.status : 0}`);
    }
    const declaredLength = response.headers?.get?.("content-length");
    if (declaredLength !== null && declaredLength !== undefined && String(declaredLength) !== String(descriptor.sizeBytes)) {
      fail("HARMONY_VOCAB_SIZE_MISMATCH");
    }
    let rawBytes;
    try {
      rawBytes = Buffer.from(await Promise.race([Promise.resolve().then(() => response.arrayBuffer()), timeout]));
    } catch (error) {
      if (timedOut || error?.message === "HARMONY_VOCAB_DOWNLOAD_TIMEOUT") fail("HARMONY_VOCAB_DOWNLOAD_TIMEOUT");
      fail("HARMONY_VOCAB_DOWNLOAD_BODY_INVALID");
    }
    return materializeHarmonyVocabTransport(rawBytes, descriptor);
  } finally {
    clearTimeout(timeoutId);
  }
}

function environmentFlag(values) {
  const entries = Object.entries(values).sort(([left], [right]) => left.localeCompare(right, "en"));
  if (entries.some(([key, value]) => !/^[A-Z][A-Z0-9_]+$/.test(key) || typeof value !== "string" || /[,\r\n]/.test(value))) {
    fail("GPU_PROOF_ENVIRONMENT_INVALID");
  }
  return entries.map(([key, value]) => `${key}=${value}`).join(",");
}

function assertExactGpuContainer(job, { image, command, args, environment }) {
  const container = jobShape(job, "gpu-proof").container;
  if (!container || !Array.isArray(container.env)) fail("GPU_JOB_CONTAINER_ENVIRONMENT_MISSING");
  if (container.image !== image || canonicalJson(container.command || []) !== canonicalJson(command)
    || canonicalJson(container.args || []) !== canonicalJson(args)) {
    fail("GPU_JOB_CONTAINER_IMAGE_OR_ARGS_NOT_EXACT");
  }
  const actual = new Map();
  for (const item of container.env) {
    if (typeof item?.name !== "string" || actual.has(item.name) || typeof item?.value !== "string") {
      fail("GPU_JOB_CONTAINER_ENVIRONMENT_INVALID");
    }
    actual.set(item.name, item.value);
  }
  if (actual.size !== Object.keys(environment).length) fail("GPU_JOB_CONTAINER_ENVIRONMENT_NOT_EXACT");
  for (const [name, value] of Object.entries(environment)) {
    if (actual.get(name) !== value) fail("GPU_JOB_CONTAINER_ENVIRONMENT_NOT_EXACT:" + name);
  }
  for (const name of actual.keys()) {
    if (name.startsWith("AZYLGO_GPU_PROOF_") && !Object.hasOwn(environment, name)) {
      fail("GPU_JOB_STALE_DYNAMIC_ENVIRONMENT:" + name);
    }
  }
}

export function assertExactDistributedPreflightContainer(job, { image, command, args }) {
  const container = jobShape(job, "distributed-preflight").container;
  if (!container || container.image !== image
    || canonicalJson(container.command || []) !== canonicalJson(command)
    || canonicalJson(container.args || []) !== canonicalJson(args)) {
    fail("PREFLIGHT_JOB_CONTAINER_IMAGE_OR_ARGS_NOT_EXACT");
  }
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"]);
  const outputDirectory = resolve(args["output-directory"]);
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const [spec, phaseB, phaseA, phaseAIndex, buildSet] = await Promise.all([
    readFile(resolve(args.spec), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-b-plan"]), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-a-verification"]), "utf8").then(JSON.parse),
    readFile(resolve(args["phase-a-index"]), "utf8").then(JSON.parse),
    readFile(resolve(args["build-set"]), "utf8").then(JSON.parse),
  ]);
  if (phaseB.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-plan.v1" || phaseB.status !== "confirmed"
    || phaseB.phase !== "B" || phaseB.mutationAllowed !== true || phaseB.activationAllowedByThisRecordAlone !== false
    || phaseA.status !== "verified" || phaseB.phaseA.evidenceIndexObject !== phaseA.phaseAIndexObject
    || phaseB.phaseA.evidenceIndexSha256 !== phaseA.phaseAIndexSha256
    || phaseB.phaseA.buildSetSha256 !== phaseA.buildSetSha256) fail("PHASE_B_PLAN_INVALID");
  validatePhaseABuildSet({ spec, index: phaseAIndex, buildSet });
  const exactPrefix = `${spec.twoPhaseRelease.phaseB.evidencePrefix}/${phaseB.sourceSha}/${phaseB.specSha256}/${phaseA.phaseAIndexSha256}`;
  if (phaseB.evidencePrefix !== exactPrefix) fail("PHASE_B_EVIDENCE_PREFIX_INVALID");
  const runMode = phaseBRunMode(phaseB);
  const bucketRoot = `gs://${spec.bootstrap.releaseEvidenceBucket}/${exactPrefix}`;
  const intentBytes = Buffer.from(canonicalJson(phaseBIntent(phaseB)) + "\n");

  const inputsDirectory = resolve(outputDirectory, "inputs");
  await mkdir(inputsDirectory, { recursive: true, mode: 0o700 });
  const existingGpuObject = await describeOptionalObject(phaseB.gpuProof.evidenceObject);
  if (existingGpuObject) {
    const existingIntent = await readExistingIntent({
      object: `${bucketRoot}/intent.json`,
      target: resolve(inputsDirectory, "existing-phase-b-intent.json"),
      phaseB,
    });
    if (!existingIntent) {
      fail(runMode.resumed
        ? "PHASE_B_RESUME_INTENT_MISSING"
        : "GPU_EVIDENCE_ALREADY_EXISTS:resume_execution_id_required");
    }
    if (!runMode.resumed) fail(`GPU_EVIDENCE_ALREADY_EXISTS:resume_execution_id=${existingIntent.executionId}`);
    if (existingIntent.executionId !== phaseB.executionId || !existingIntent.bytes.equals(intentBytes)) {
      fail("PHASE_B_RESUME_INTENT_MISMATCH");
    }
  } else if (runMode.resumed) {
    fail("PHASE_B_RESUME_GPU_EVIDENCE_MISSING");
  }
  const networkPath = resolve(inputsDirectory, "distributed-network-evidence.json");
  const governancePath = resolve(inputsDirectory, "governance-evidence.json");
  await Promise.all([
    downloadExact(phaseB.externalEvidence.network.object, networkPath, phaseB.externalEvidence.network.sha256, "NETWORK_EVIDENCE"),
    downloadExact(phaseB.externalEvidence.governance.object, governancePath, phaseB.externalEvidence.governance.sha256, "GOVERNANCE_EVIDENCE"),
  ]);
  const localInputs = [
    ["image-release-spec.json", resolve(args.spec)],
    ["model-manifest.candidate.json", resolve(repositoryRoot, "private-ai/model-manifest.candidate.json")],
    ["profile.release.json", resolve(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json")],
    ["phase-a-evidence.json", resolve(args["phase-a-index"])],
    ["build-set.json", resolve(args["build-set"])],
    ["distributed-network-evidence.json", networkPath],
    ["governance-evidence.json", governancePath],
  ];

  const intentPath = resolve(outputDirectory, "phase-b-intent.json");
  await writeExclusive(intentPath, intentBytes);
  await uploadCreateOnly(intentPath, `${bucketRoot}/intent.json`);
  for (const [name, path] of localInputs) await uploadCreateOnly(path, `${bucketRoot}/${name}`);
  const gpuLauncherPath = resolve(IMPLEMENTATION_DIRECTORY, "vllm-startup-diagnostics.py");
  const gpuLauncherBytes = await readFile(gpuLauncherPath);
  const committedGpuLauncherBytes = committedBytes(process.env.GITHUB_SHA, VLLM_STARTUP_DIAGNOSTICS);
  if (!gpuLauncherBytes.equals(committedGpuLauncherBytes)) fail("PRODUCER_IMPLEMENTATION_WORKTREE_MISMATCH");
  const gpuLauncherSha256 = sha256Hex(gpuLauncherBytes);
  const gpuLauncherObject = `${bucketRoot}/runtime-tools/${gpuLauncherSha256}/${VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME}`;
  const gpuLauncherUpload = await uploadGcsBytesCreateOnlyOrVerify({ bytes: gpuLauncherBytes, object: gpuLauncherObject });
  const gpuLauncherRuntimePath = `/release-inputs/${exactPrefix}/runtime-tools/${gpuLauncherSha256}/${VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME}`;
  const distributedPreflightBytes = committedBytes(process.env.GITHUB_SHA, DISTRIBUTED_PREFLIGHT);
  const distributedPreflightSha256 = sha256Hex(distributedPreflightBytes);
  const distributedPreflightObject = `${bucketRoot}/runtime-tools/${process.env.GITHUB_SHA}/${DISTRIBUTED_PREFLIGHT_OBJECT_NAME}`;
  await uploadGcsBytesCreateOnlyOrVerify({ bytes: distributedPreflightBytes, object: distributedPreflightObject });
  const distributedPreflightStagedPath = `/evidence/${exactPrefix}/runtime-tools/${process.env.GITHUB_SHA}/${DISTRIBUTED_PREFLIGHT_OBJECT_NAME}`;
  // The GPU container is intentionally denied general internet egress. Fetch
  // the exact OpenAI Harmony vocabulary on the authenticated CI runner, bind
  // it by size and digest, and mount its immutable JSON transport before any
  // paid GPU mutation is attempted.
  const harmonyVocabTransport = await downloadHarmonyVocabTransport();
  if (harmonyVocabTransport.sha256 !== HARMONY_VOCAB_TRANSPORT_SHA256) {
    fail("HARMONY_VOCAB_TRANSPORT_DIGEST_MISMATCH");
  }
  const harmonyVocabObject = `${bucketRoot}/runtime-tools/harmony/${HARMONY_VOCAB.sha256}/${HARMONY_VOCAB.name}.json`;
  const harmonyVocabUpload = await uploadGcsBytesCreateOnlyOrVerify({
    bytes: harmonyVocabTransport.bytes,
    object: harmonyVocabObject,
    timeoutMs: 120_000,
  });
  // Keep the Job mutation inside the exact immutable policy: the launcher
  // derives both its own digest and the vocabulary path from content-addressed
  // mount paths plus the already-authorized proof manifest environment.
  const gpuEnvironment = phaseB.gpuProof.dynamicEnvironment;
  if (canonicalJson(Object.keys(gpuEnvironment || {}).sort()) !== canonicalJson(GPU_PROOF_DYNAMIC_ENVIRONMENT_KEYS)) {
    fail("GPU_PROOF_ENVIRONMENT_POLICY_MISMATCH");
  }

  let gpuExecutionName;
  let stagedGpuObject;
  let gpuBytes;
  const gpuPath = resolve(inputsDirectory, "production-gpu-evidence.json");
  if (runMode.resumed) {
    run("gcloud", ["storage", "cp", existingGpuObject, gpuPath], { code: "GPU_EVIDENCE_DOWNLOAD_FAILED" });
    gpuBytes = await readFile(gpuPath);
    let gpuEvidence;
    try { gpuEvidence = JSON.parse(gpuBytes.toString("utf8")); } catch { fail("PHASE_B_GPU_EVIDENCE_INVALID"); }
    gpuExecutionName = gpuEvidence?.execution?.executionName;
    if (!JOB_EXECUTION.test(gpuExecutionName || "") || !gpuExecutionName.startsWith(`${phaseB.gpuProof.job}-`)) {
      fail("PHASE_B_GPU_EXECUTION_IDENTITY_INVALID");
    }
    validateProductionGpuEvidence({ spec, phaseA, buildSet, evidence: gpuEvidence,
      expectedJobName: phaseB.gpuProof.job, expectedExecutionName: gpuExecutionName });
    const gpuExecution = JSON.parse(run("gcloud", ["run", "jobs", "executions", "describe", gpuExecutionName,
      "--project", spec.bootstrap.projectId, "--region", spec.region, "--format=json"],
    { code: "GPU_JOB_EXECUTION_DESCRIBE_FAILED" }));
    if (assertExecutionSucceeded(gpuExecution, phaseB.gpuProof.job) !== gpuExecutionName) {
      fail("PHASE_B_GPU_EXECUTION_IDENTITY_MISMATCH");
    }
    stagedGpuObject = existingGpuObject;
  } else {
    const gpuJobBefore = run("gcloud", ["run", "jobs", "describe", phaseB.gpuProof.job,
      "--project", spec.bootstrap.projectId, "--region", spec.region, "--format=json"], { code: "GPU_JOB_DESCRIBE_FAILED" });
    assertJobPolicy({ bytes: gpuJobBefore, expectedJob: phaseB.gpuProof.job,
      expectedServiceAccount: phaseB.gpuProof.serviceAccount, expectedPolicySha256: phaseB.gpuProof.jobPolicySha256, gpu: true });
    const dynamicEnvironmentKeys = Object.keys(gpuEnvironment).sort();
    let gpuJobMutationAttempted = false;
    try {
      gpuJobMutationAttempted = true;
      run("gcloud", ["run", "jobs", "update", phaseB.gpuProof.job,
        "--project", spec.bootstrap.projectId, "--region", spec.region,
        "--service-account", phaseB.gpuProof.serviceAccount, "--tasks", "1", "--parallelism", "1", "--max-retries", "0", "--quiet",
        "--container", "gpu-proof", "--image", phaseB.gpuProof.image,
        "--command=python3", `--args=${gpuLauncherRuntimePath},--one-shot-proof`,
        `--remove-env-vars=${dynamicEnvironmentKeys.join(",")}`,
        `--update-env-vars=${environmentFlag(gpuEnvironment)}`],
      { code: "GPU_JOB_UPDATE_FAILED" });
      const gpuJobAfter = run("gcloud", ["run", "jobs", "describe", phaseB.gpuProof.job,
        "--project", spec.bootstrap.projectId, "--region", spec.region, "--format=json"], { code: "GPU_JOB_POST_UPDATE_DESCRIBE_FAILED" });
      assertJobPolicy({ bytes: gpuJobAfter, expectedJob: phaseB.gpuProof.job,
        expectedServiceAccount: phaseB.gpuProof.serviceAccount, expectedPolicySha256: phaseB.gpuProof.jobPolicySha256, gpu: true });
      const gpuAfterSerialized = canonicalJson(JSON.parse(gpuJobAfter));
      if (!gpuAfterSerialized.includes(phaseB.gpuProof.image) || !gpuAfterSerialized.includes("--one-shot-proof")) {
        fail("GPU_JOB_EXACT_IMAGE_NOT_APPLIED");
      }
      assertExactGpuContainer(JSON.parse(gpuJobAfter), {
        image: phaseB.gpuProof.image,
        command: ["python3"],
        args: [gpuLauncherRuntimePath, "--one-shot-proof"],
        environment: { ...phaseB.gpuProof.staticEnvironment, ...gpuEnvironment },
      });
      const gpuExecution = JSON.parse(run("gcloud", ["run", "jobs", "execute", phaseB.gpuProof.job,
        "--project", spec.bootstrap.projectId, "--region", spec.region, "--wait", "--format=json"], { code: "GPU_JOB_EXECUTION_FAILED" }));
      gpuExecutionName = assertExecutionSucceeded(gpuExecution, phaseB.gpuProof.job);
      const gpuObject = await describeObject(phaseB.gpuProof.evidenceObject);
      run("gcloud", ["storage", "cp", gpuObject, gpuPath], { code: "GPU_EVIDENCE_DOWNLOAD_FAILED" });
      gpuBytes = await readFile(gpuPath);
      const gpuEvidence = JSON.parse(gpuBytes.toString("utf8"));
      validateProductionGpuEvidence({ spec, phaseA, buildSet, evidence: gpuEvidence,
        expectedJobName: phaseB.gpuProof.job, expectedExecutionName: gpuExecutionName });
      stagedGpuObject = gpuObject;
    } finally {
      if (gpuJobMutationAttempted) {
        run("gcloud", ["run", "jobs", "update", phaseB.gpuProof.job,
          "--project", spec.bootstrap.projectId, "--region", spec.region,
          "--service-account", phaseB.gpuProof.serviceAccount, "--tasks", "1", "--parallelism", "1", "--max-retries", "0", "--quiet",
          "--container", "gpu-proof", "--image", phaseB.gpuProof.placeholderImage,
          "--command=", "--args=--one-shot-proof", `--remove-env-vars=${dynamicEnvironmentKeys.join(",")}`],
        { code: "GPU_JOB_SCRUB_FAILED" });
        const gpuJobScrubbed = JSON.parse(run("gcloud", ["run", "jobs", "describe", phaseB.gpuProof.job,
          "--project", spec.bootstrap.projectId, "--region", spec.region, "--format=json"], { code: "GPU_JOB_SCRUB_DESCRIBE_FAILED" }));
        assertJobPolicy({ bytes: canonicalJson(gpuJobScrubbed), expectedJob: phaseB.gpuProof.job,
          expectedServiceAccount: phaseB.gpuProof.serviceAccount, expectedPolicySha256: phaseB.gpuProof.jobPolicySha256, gpu: true });
        assertExactGpuContainer(gpuJobScrubbed, { image: phaseB.gpuProof.placeholderImage,
          command: [], args: ["--one-shot-proof"], environment: phaseB.gpuProof.staticEnvironment });
      }
    }
  }

  const requestPath = resolve(inputsDirectory, "request.json");
  run(process.execPath, [resolve(IMPLEMENTATION_DIRECTORY, "materialize-distributed-preflight-request.mjs"),
    "--spec", resolve(args.spec), "--phase-b-plan", resolve(args["phase-b-plan"]),
    "--source-sha", phaseB.sourceSha, "--execution-id", phaseB.executionId, "--evidence-prefix", exactPrefix,
    "--gpu-evidence-object", stagedGpuObject, "--gpu-evidence-sha256", sha256Hex(gpuBytes), "--output", requestPath],
  { code: "DISTRIBUTED_PREFLIGHT_REQUEST_FAILED" });
  await uploadCreateOnly(requestPath, `${bucketRoot}/request.json`);
  const preflightCommand = ["/bin/sh"];
  const preflightArgs = [
    "-ceu",
    DISTRIBUTED_PREFLIGHT_WRAPPER,
    "azylgo-distributed-preflight",
    distributedPreflightStagedPath,
    distributedPreflightSha256,
    DISTRIBUTED_PREFLIGHT_RUNTIME_PATH,
    "--request",
    `/evidence/${exactPrefix}/request.json`,
    "--output",
    "/tmp/distributed-preflight.json",
    "--output-gcs",
    phaseB.distributedPreflight.evidenceObject,
  ];

  const preflightJobBefore = run("gcloud", ["run", "jobs", "describe", phaseB.distributedPreflight.job,
    "--project", spec.bootstrap.projectId, "--region", spec.region, "--format=json"], { code: "PREFLIGHT_JOB_DESCRIBE_FAILED" });
  assertJobPolicy({ bytes: preflightJobBefore, expectedJob: phaseB.distributedPreflight.job,
    expectedServiceAccount: phaseB.distributedPreflight.serviceAccount,
    expectedPolicySha256: phaseB.distributedPreflight.networkPolicySha256, gpu: false });
  run("gcloud", ["run", "jobs", "update", phaseB.distributedPreflight.job,
    "--project", spec.bootstrap.projectId, "--region", spec.region,
    "--service-account", phaseB.distributedPreflight.serviceAccount,
    "--tasks", "1", "--parallelism", "1", "--max-retries", "0", "--quiet",
    "--container", "distributed-preflight", "--image", phaseB.distributedPreflight.image,
    `--command=${preflightCommand[0]}`, `--args=${preflightArgs.join(",")}`],
  { code: "PREFLIGHT_JOB_UPDATE_FAILED" });
  const preflightJobAfter = run("gcloud", ["run", "jobs", "describe", phaseB.distributedPreflight.job,
    "--project", spec.bootstrap.projectId, "--region", spec.region, "--format=json"],
  { code: "PREFLIGHT_JOB_POST_UPDATE_DESCRIBE_FAILED" });
  assertJobPolicy({ bytes: preflightJobAfter, expectedJob: phaseB.distributedPreflight.job,
    expectedServiceAccount: phaseB.distributedPreflight.serviceAccount,
    expectedPolicySha256: phaseB.distributedPreflight.networkPolicySha256, gpu: false });
  assertExactDistributedPreflightContainer(JSON.parse(preflightJobAfter), {
    image: phaseB.distributedPreflight.image,
    command: preflightCommand,
    args: preflightArgs,
  });
  const preflightExecution = JSON.parse(run("gcloud", ["run", "jobs", "execute", phaseB.distributedPreflight.job,
    "--project", spec.bootstrap.projectId, "--region", spec.region, "--wait", "--format=json"], { code: "PREFLIGHT_JOB_EXECUTION_FAILED" }));
  const preflightExecutionName = assertExecutionSucceeded(preflightExecution, phaseB.distributedPreflight.job);
  const preflightObject = await describeObject(phaseB.distributedPreflight.evidenceObject);
  const preflightPath = resolve(outputDirectory, "distributed-preflight.json");
  run("gcloud", ["storage", "cp", preflightObject, preflightPath], { code: "PREFLIGHT_EVIDENCE_DOWNLOAD_FAILED" });
  const preflightBytes = await readFile(preflightPath);
  const preflight = JSON.parse(preflightBytes.toString("utf8"));
  if (preflight.schemaVersion !== "azylgo.private-ai.cloud-run-distributed-preflight.v1"
    || preflight.status !== "verified" || preflight.activationAllowedByThisRecordAlone !== false
    || canonicalJson(preflight.phaseA) !== canonicalJson(phaseB.phaseA)
    || preflight.sourceSha !== phaseB.sourceSha || preflight.releaseSpecSha256 !== phaseB.specSha256
    || preflight.imageBuildSetSha256 !== phaseA.buildSetSha256
    || preflight.gpuEvidenceSha256 !== sha256Hex(gpuBytes)) fail("DISTRIBUTED_PREFLIGHT_EVIDENCE_INVALID");

  const finalPath = resolve(outputDirectory, "phase-b-evidence.json");
  await writeExclusive(finalPath, canonicalJson({
    schemaVersion: spec.twoPhaseRelease.phaseB.evidenceSchemaVersion,
    status: "verified", phase: "B", activationAllowedByThisRecordAlone: false,
    candidate: { ...phaseB.candidate, status: "candidate-disabled", activationAllowed: false },
    sourceSha: phaseB.sourceSha, specSha256: phaseB.specSha256, executionId: phaseB.executionId,
    phaseA: phaseB.phaseA,
    gpuProof: { evidenceObject: stagedGpuObject, evidenceSha256: sha256Hex(gpuBytes), execution: gpuExecutionName,
      job: phaseB.gpuProof.job, image: phaseB.gpuProof.image, terminalStateVerified: true, dynamicConfigurationScrubbed: true,
      startupDiagnosticsLauncher: {
        object: gpuLauncherUpload.object, sha256: gpuLauncherSha256, repositoryPath: VLLM_STARTUP_DIAGNOSTICS,
      },
      offlineHarmonyVocab: {
        name: HARMONY_VOCAB.name,
        sourceUrl: HARMONY_VOCAB.sourceUrl,
        sizeBytes: HARMONY_VOCAB.sizeBytes,
        sha256: HARMONY_VOCAB.sha256,
        transportObject: harmonyVocabUpload.object,
        transportSha256: HARMONY_VOCAB_TRANSPORT_SHA256,
      } },
    distributedPreflight: { evidenceObject: preflightObject, evidenceSha256: sha256Hex(preflightBytes),
      execution: preflightExecutionName, image: phaseB.distributedPreflight.image },
  }) + "\n");
  const finalObject = `${bucketRoot}/phase-b-evidence.json`;
  const finalUpload = await uploadCreateOnly(finalPath, finalObject);
  const qualifiedFinalObject = finalUpload.object;
  await writeExclusive(resolve(outputDirectory, "phase-b-upload-receipt.json"), canonicalJson({
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-upload-receipt.v1",
    status: "verified",
    activationAllowedByThisRecordAlone: false,
    contentFree: true,
    object: qualifiedFinalObject,
    sha256: await fileSha256(finalPath),
    resumed: finalUpload.resumed === true,
  }) + "\n");
  process.stdout.write(canonicalJson({ status: "ok", phase: "B", activationAllowedByThisRecordAlone: false,
    evidenceIndex: qualifiedFinalObject, evidenceIndexSha256: await fileSha256(finalPath) }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

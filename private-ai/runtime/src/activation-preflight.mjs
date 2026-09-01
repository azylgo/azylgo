import { createReadStream } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { canonicalJson, sha256Hex } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";

const REQUIRED_ROLES = [
  "ocr-layout",
  "document-translation",
  "multilingual-retrieval",
  "structured-reasoning",
  "grounded-drafting",
];
const REQUIRED_MODEL_IDS = Object.freeze({
  "ocr-layout": "PaddlePaddle/PaddleOCR-VL-1.6",
  "document-translation": "google/madlad400-3b-mt",
  "multilingual-retrieval": "BAAI/bge-m3",
  "structured-reasoning": "openai/gpt-oss-20b",
  "grounded-drafting": "openai/gpt-oss-20b",
});
const LICENSE_ALLOWLIST = new Set(["Apache-2.0", "MIT"]);
const REVISION = /^[a-f0-9]{40,64}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GIT_OID = /^[a-f0-9]{40}$/;
const SOURCE_ID = /^[a-z][a-z0-9_-]{1,63}$/;
const UNSAFE_MODEL_SUFFIX = /\.(?:bin|pt|pth|ckpt|pickle|pkl)$/i;
const ARTIFACT_SOURCE_KEYS = Object.freeze([
  "license", "modelId", "repositoryBytes", "repositoryFileCount", "repositoryUrl",
  "requiresSafetensors", "revision", "reviewedUnsafeFiles", "root", "selectedBytes",
  "selectedFileCount", "sourceId",
]);
const ACTIVATION_EVIDENCE_KEYS = Object.freeze([
  "licenseReviewDigest", "sbomDigest", "containerSignatureDigest", "syntheticEvalDigest",
  "noEgressTestDigest", "recoveryExerciseDigest", "dpiaApprovalDigest", "independentReviewDigest",
]);
const LEGACY_SINGLE_GPU_PROFILE = "gcp-g2-single-l4-24gb";
const CLOUD_RUN_SPLIT_PROFILE = "gcp-cloud-run-europe-west4-split-l4-v1";
const APPROVED_DEPLOYMENT_PROFILES = new Set([
  LEGACY_SINGLE_GPU_PROFILE,
  CLOUD_RUN_SPLIT_PROFILE,
]);
const IMAGE = /^[^\s/@]+(?:\/[^\s/@]+)*@sha256:[a-f0-9]{64}$/;
const GCS_GENERATION_OBJECT = /^gs:\/\/[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]\/[A-Za-z0-9][A-Za-z0-9._\/-]{0,900}#[1-9][0-9]*$/;
const ISOLATED_EVIDENCE_SCHEMA = "azylgo.private-ai.isolated-evidence-stage.v1";
const ISOLATED_EVIDENCE_MODE = "isolated-evidence";
const ISOLATED_ACTIVATION_BLOCKERS = new Set([
  "MANIFEST_NOT_ACTIVE",
  "MANIFEST_ACTIVATION_DISABLED",
  "MANIFEST_HAS_BLOCKERS",
  "ACTIVATION_EVIDENCE_SCHEMA_INVALID",
  ...ACTIVATION_EVIDENCE_KEYS.map((key) => "ACTIVATION_EVIDENCE_MISSING:" + key),
]);

const IMAGE_ENV = [
  "AZYLGO_RUNTIME_IMAGE",
  "AZYLGO_OCR_IMAGE",
  "AZYLGO_TRANSLATION_IMAGE",
  "AZYLGO_RETRIEVAL_IMAGE",
  "AZYLGO_GPU_SUPERVISOR_IMAGE",
];

const DIRECTORY_ENV_BY_ROLE = Object.freeze({
  "ocr-layout": "AZYLGO_OCR_MODEL_DIR",
  "document-translation": "AZYLGO_TRANSLATION_MODEL_DIR",
  "multilingual-retrieval": "AZYLGO_RETRIEVAL_MODEL_DIR",
  "structured-reasoning": "AZYLGO_GPU_MODEL_DIR",
  "grounded-drafting": "AZYLGO_GPU_MODEL_DIR",
});

function add(blockers, condition, code) {
  if (condition) blockers.push(code);
}

function validGenerationQualifiedGcsObject(value) {
  if (typeof value !== "string" || !GCS_GENERATION_OBJECT.test(value)) return false;
  const object = value.slice(value.indexOf("/", "gs://".length) + 1, value.lastIndexOf("#"));
  return !object.includes("//") && !object.split("/").some((part) => part === "." || part === "..");
}

function exactObject(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

export function isolatedEvidenceBlockers(manifest, expectedBinding = {}) {
  const blockers = activationBlockers(manifest).filter((code) => !ISOLATED_ACTIVATION_BLOCKERS.has(code));
  add(blockers, manifest?.status !== "candidate-disabled", "ISOLATED_EVIDENCE_MANIFEST_NOT_CANDIDATE");
  add(blockers, !exactObject(manifest?.activation, ["allowed", "blockers"]),
    "ISOLATED_EVIDENCE_ACTIVATION_SCHEMA_INVALID");
  add(blockers, manifest?.activation?.allowed !== false, "ISOLATED_EVIDENCE_ACTIVATION_NOT_DISABLED");
  const activationBlockerList = manifest?.activation?.blockers;
  add(blockers, !Array.isArray(activationBlockerList) || activationBlockerList.length < 1
    || new Set(activationBlockerList).size !== activationBlockerList.length
    || activationBlockerList.some((code) => typeof code !== "string"
      || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,158}[A-Za-z0-9]$/.test(code)),
  "ISOLATED_EVIDENCE_ACTIVATION_BLOCKERS_INVALID");

  const stage = manifest?.isolatedEvidence;
  add(blockers, !exactObject(stage, [
    "schemaVersion", "mode", "allowed", "servingAllowed", "realDossierDataAllowed",
    "imageSourceSha", "phaseBEvidence",
  ]), "ISOLATED_EVIDENCE_SCHEMA_INVALID");
  add(blockers, stage?.schemaVersion !== ISOLATED_EVIDENCE_SCHEMA, "ISOLATED_EVIDENCE_SCHEMA_NOT_APPROVED");
  add(blockers, stage?.mode !== ISOLATED_EVIDENCE_MODE, "ISOLATED_EVIDENCE_MODE_INVALID");
  add(blockers, stage?.allowed !== true, "ISOLATED_EVIDENCE_NOT_ALLOWED");
  add(blockers, stage?.servingAllowed !== false, "ISOLATED_EVIDENCE_SERVING_NOT_DISABLED");
  add(blockers, stage?.realDossierDataAllowed !== false, "ISOLATED_EVIDENCE_REAL_DATA_NOT_DISABLED");
  add(blockers, typeof stage?.imageSourceSha !== "string" || !GIT_OID.test(stage.imageSourceSha),
    "ISOLATED_EVIDENCE_SOURCE_SHA_INVALID");
  add(blockers, !exactObject(stage?.phaseBEvidence, ["object", "sha256"]),
    "ISOLATED_EVIDENCE_PHASE_B_SCHEMA_INVALID");
  add(blockers, !validGenerationQualifiedGcsObject(stage?.phaseBEvidence?.object),
    "ISOLATED_EVIDENCE_PHASE_B_OBJECT_INVALID");
  add(blockers, typeof stage?.phaseBEvidence?.sha256 !== "string" || !SHA256.test(stage.phaseBEvidence.sha256),
    "ISOLATED_EVIDENCE_PHASE_B_SHA256_INVALID");

  const expectedKeys = Object.keys(expectedBinding);
  add(blockers, canonicalJson(expectedKeys.sort()) !== canonicalJson([
    "imageSourceSha", "phaseBEvidenceObject", "phaseBEvidenceSha256",
  ].sort()), "ISOLATED_EVIDENCE_EXPECTED_BINDING_INVALID");
  if (expectedKeys.length === 3) {
    add(blockers, stage?.imageSourceSha !== expectedBinding.imageSourceSha,
      "ISOLATED_EVIDENCE_SOURCE_SHA_MISMATCH");
    add(blockers, stage?.phaseBEvidence?.object !== expectedBinding.phaseBEvidenceObject,
      "ISOLATED_EVIDENCE_PHASE_B_OBJECT_MISMATCH");
    add(blockers, stage?.phaseBEvidence?.sha256 !== expectedBinding.phaseBEvidenceSha256,
      "ISOLATED_EVIDENCE_PHASE_B_SHA256_MISMATCH");
  }
  return [...new Set(blockers)];
}

export function validateIsolatedEvidenceManifest(manifest, expectedBinding) {
  const blockers = isolatedEvidenceBlockers(manifest, expectedBinding);
  if (blockers.length) {
    const error = new RuntimeError("PRIVATE_AI_ISOLATED_EVIDENCE_BLOCKED", 503);
    error.blockers = blockers;
    throw error;
  }
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.isolated-evidence-validation.v1",
    stage: ISOLATED_EVIDENCE_MODE,
    entrypoint: "isolated-evidence-probe",
    allowed: true,
    servingAllowed: false,
    realDossierDataAllowed: false,
    manifestId: manifest.manifestId,
    manifestDigest: sha256Hex(canonicalJson(manifest)),
    imageSourceSha: manifest.isolatedEvidence.imageSourceSha,
    phaseBEvidence: Object.freeze({ ...manifest.isolatedEvidence.phaseBEvidence }),
  });
}

export function activationBlockers(manifest) {
  const blockers = [];
  add(blockers, manifest?.schemaVersion !== "azylgo.private-ai.manifest.v1", "MANIFEST_SCHEMA_NOT_APPROVED");
  add(blockers, typeof manifest?.manifestId !== "string" || !/^[A-Za-z0-9_.:-]{20,160}$/.test(manifest.manifestId),
    "MANIFEST_ID_INVALID");
  add(blockers, manifest?.status !== "production-active", "MANIFEST_NOT_ACTIVE");
  add(blockers, manifest?.activation?.allowed !== true, "MANIFEST_ACTIVATION_DISABLED");
  add(blockers, !Array.isArray(manifest?.activation?.blockers) || manifest.activation.blockers.length !== 0, "MANIFEST_HAS_BLOCKERS");
  const evidenceKeys = manifest?.activation?.evidence
    && typeof manifest.activation.evidence === "object"
    && !Array.isArray(manifest.activation.evidence)
    ? Object.keys(manifest.activation.evidence).sort()
    : [];
  add(blockers, canonicalJson(evidenceKeys) !== canonicalJson([...ACTIVATION_EVIDENCE_KEYS].sort()),
    "ACTIVATION_EVIDENCE_SCHEMA_INVALID");
  for (const evidence of ACTIVATION_EVIDENCE_KEYS) {
    add(blockers, typeof manifest?.activation?.evidence?.[evidence] !== "string"
      || !SHA256.test(manifest.activation.evidence[evidence]), "ACTIVATION_EVIDENCE_MISSING:" + evidence);
  }
  add(blockers, manifest?.dataBoundary?.hosting !== "self-hosted-eu-private-network", "HOSTING_BOUNDARY_INVALID");
  add(blockers, manifest?.dataBoundary?.publicInbound !== false, "PUBLIC_INBOUND_NOT_DENIED");
  add(blockers, manifest?.dataBoundary?.runtimeEgress !== "deny-all", "RUNTIME_EGRESS_NOT_DENIED");
  add(blockers,
    !Array.isArray(manifest?.dataBoundary?.hostedAiProvidersAllowedForDossierContent)
      || manifest.dataBoundary.hostedAiProvidersAllowedForDossierContent.length !== 0,
    "HOSTED_AI_DATA_BOUNDARY_INVALID");
  add(blockers, manifest?.trainingPolicy?.currentMode !== "inference-only", "INFERENCE_ONLY_MODE_REQUIRED");
  add(blockers, manifest?.trainingPolicy?.runtimeTrainingAllowed !== false, "RUNTIME_TRAINING_NOT_DISABLED");
  add(blockers, manifest?.trainingPolicy?.dossierContentMayBecomeTrainingData !== false, "DOSSIER_TRAINING_DATA_NOT_DENIED");
  const models = Array.isArray(manifest?.models) ? manifest.models : [];
  add(blockers, models.length !== REQUIRED_ROLES.length, "MODEL_ROLE_SET_INCOMPLETE");
  const byRole = new Map();
  for (const model of models) {
    if (typeof model?.role !== "string" || byRole.has(model.role)) {
      blockers.push("MODEL_ROLE_DUPLICATE_OR_INVALID");
      continue;
    }
    byRole.set(model.role, model);
  }
  for (const role of REQUIRED_ROLES) {
    const model = byRole.get(role);
    if (!model) {
      blockers.push("MODEL_ROLE_MISSING:" + role);
      continue;
    }
    add(blockers, typeof model.modelId !== "string" || model.modelId.length < 3 || model.modelId.length > 200,
      "MODEL_ID_INVALID:" + role);
    add(blockers, model.modelId !== REQUIRED_MODEL_IDS[role], "MODEL_ID_NOT_APPROVED:" + role);
    add(blockers, !LICENSE_ALLOWLIST.has(model.license), "MODEL_LICENSE_NOT_ALLOWED:" + role);
    add(blockers, model.futureFineTunable !== true, "MODEL_NOT_FINE_TUNE_READY:" + role);
    add(blockers, typeof model.artifact?.revision !== "string" || !REVISION.test(model.artifact.revision),
      "MODEL_REVISION_NOT_PINNED:" + role);
    add(blockers, typeof model.artifact?.sha256 !== "string" || !SHA256.test(model.artifact.sha256),
      "MODEL_ARTIFACT_NOT_PINNED:" + role);
    add(blockers, typeof model.runtime?.engine !== "string" || model.runtime.engine.length < 2,
      "MODEL_ENGINE_INVALID:" + role);
    add(blockers, typeof model.runtime?.version !== "string" || model.runtime.version.length < 1,
      "MODEL_RUNTIME_VERSION_NOT_PINNED:" + role);
    add(blockers, typeof model.runtime?.quantization !== "string" || model.runtime.quantization.length < 1,
      "MODEL_QUANTIZATION_NOT_FIXED:" + role);
    const expectedDevice = role === "structured-reasoning" || role === "grounded-drafting" ? "serial-gpu" : "cpu";
    add(blockers, model.runtime?.executionDevice !== expectedDevice, "MODEL_EXECUTION_DEVICE_INVALID:" + role);
    add(blockers, !Number.isSafeInteger(model.runtime?.gpuResidentMiB) || model.runtime.gpuResidentMiB < 0,
      "MODEL_GPU_RESIDENCY_NOT_MEASURED:" + role);
    if (expectedDevice === "cpu") add(blockers, model.runtime?.gpuResidentMiB !== 0, "CPU_MODEL_RESERVES_GPU:" + role);
    else add(blockers, model.runtime?.gpuResidentMiB < 1, "GPU_MODEL_RESIDENCY_NOT_MEASURED:" + role);
  }
  const reasoning = byRole.get("structured-reasoning");
  const drafting = byRole.get("grounded-drafting");
  if (reasoning && drafting) {
    add(blockers, reasoning.artifact?.revision !== drafting.artifact?.revision
      || reasoning.artifact?.sha256 !== drafting.artifact?.sha256,
    "SHARED_GPU_ARTIFACT_IDENTITY_MISMATCH");
    add(blockers, reasoning.runtime?.engine !== drafting.runtime?.engine
      || reasoning.runtime?.version !== drafting.runtime?.version
      || reasoning.runtime?.quantization !== drafting.runtime?.quantization
      || reasoning.runtime?.gpuResidentMiB !== drafting.runtime?.gpuResidentMiB,
    "SHARED_GPU_RUNTIME_IDENTITY_MISMATCH");
  }
  const profile = manifest?.deploymentProfile;
  add(blockers, !APPROVED_DEPLOYMENT_PROFILES.has(profile?.profileId), "DEPLOYMENT_PROFILE_INVALID");
  if (profile?.profileId === LEGACY_SINGLE_GPU_PROFILE) {
    add(blockers, profile?.machineType !== "g2-standard-32", "DEPLOYMENT_MACHINE_TYPE_INVALID");
  } else if (profile?.profileId === CLOUD_RUN_SPLIT_PROFILE) {
    add(blockers, profile?.platform !== "gcp-cloud-run", "DEPLOYMENT_PLATFORM_INVALID");
    add(blockers, profile?.resourceType !== "service", "DEPLOYMENT_RESOURCE_TYPE_INVALID");
    add(blockers, profile?.region !== "europe-west4", "DEPLOYMENT_REGION_INVALID");
    add(blockers, profile?.cpu !== 8, "DEPLOYMENT_CPU_INVALID");
    add(blockers, profile?.memoryMiB !== 32768, "DEPLOYMENT_MEMORY_INVALID");
    add(blockers, profile?.containerConcurrency !== 1, "DEPLOYMENT_CONTAINER_CONCURRENCY_INVALID");
    add(blockers, profile?.minimumInstances !== 0 || profile?.maximumInstances !== 1,
      "DEPLOYMENT_SCALING_INVALID");
    add(blockers, profile?.scaleToZero !== true, "DEPLOYMENT_SCALE_TO_ZERO_INVALID");
    add(blockers, profile?.ingress !== "internal" || profile?.defaultUrlEnabled !== false,
      "DEPLOYMENT_PRIVATE_INGRESS_INVALID");
    add(blockers, profile?.privateOrigin !== "regional-internal-https-alb-serverless-neg",
      "DEPLOYMENT_PRIVATE_ORIGIN_INVALID");
  }
  add(blockers, profile?.gpuModel !== "NVIDIA L4", "DEPLOYMENT_GPU_MODEL_INVALID");
  add(blockers, profile?.gpuCount !== 1, "DEPLOYMENT_GPU_COUNT_INVALID");
  add(blockers, profile?.minimumVramMiB !== 23000, "DEPLOYMENT_VRAM_FLOOR_INVALID");
  add(blockers, profile?.reservedVramMiB !== 4096,
    "DEPLOYMENT_VRAM_RESERVE_INVALID");
  add(blockers, profile?.scheduler !== "single-resident-shared-roles", "DEPLOYMENT_GPU_SCHEDULER_INVALID");
  add(blockers, profile?.maxConcurrentGpuModels !== 1, "DEPLOYMENT_GPU_CONCURRENCY_INVALID");
  add(blockers, profile?.supervisorRequired !== true, "DEPLOYMENT_GPU_SUPERVISOR_REQUIRED");
  add(blockers, typeof profile?.evidenceDigest !== "string" || !SHA256.test(profile.evidenceDigest),
    "DEPLOYMENT_GPU_EVIDENCE_MISSING");
  add(blockers, !Array.isArray(profile?.residentSets) || profile.residentSets.length !== 1,
    "DEPLOYMENT_RESIDENT_SETS_INVALID");
  return [...new Set(blockers)];
}

export function gpuProfileBlockers(manifest, environment, inventory) {
  const blockers = [];
  const profile = manifest?.deploymentProfile;
  if (!APPROVED_DEPLOYMENT_PROFILES.has(environment.AZYLGO_DEPLOYMENT_PROFILE)
    || environment.AZYLGO_DEPLOYMENT_PROFILE !== profile?.profileId) blockers.push("DEPLOYMENT_PROFILE_MISMATCH");
  if (!Array.isArray(inventory) || inventory.length !== 1) return [...blockers, "GPU_COUNT_NOT_ONE"];
  const gpu = inventory[0];
  if (typeof gpu?.name !== "string" || !/^NVIDIA L4$/i.test(gpu.name.trim())) blockers.push("GPU_MODEL_NOT_APPROVED");
  if (!Number.isSafeInteger(gpu?.memoryTotalMiB) || gpu.memoryTotalMiB < profile.minimumVramMiB) {
    blockers.push("GPU_VRAM_BELOW_PROFILE");
    return blockers;
  }
  const usableVramMiB = gpu.memoryTotalMiB - profile.reservedVramMiB;
  const models = new Map(manifest.models.map((model) => [model.role, model]));
  const gpuRoles = new Set(manifest.models.filter((model) => model.runtime.executionDevice === "serial-gpu").map((model) => model.role));
  const scheduled = new Set();
  for (const residentSet of profile.residentSets) {
    if (!Array.isArray(residentSet) || residentSet.length < 1) {
      blockers.push("GPU_RESIDENT_SET_CONCURRENCY_EXCEEDED");
      continue;
    }
    let residentMiB = 0;
    const uniqueRoles = new Set();
    const uniqueModels = new Map();
    for (const role of residentSet) {
      const model = models.get(role);
      if (!model || uniqueRoles.has(role) || model.runtime.executionDevice !== "serial-gpu") {
        blockers.push("GPU_RESIDENT_SET_INVALID");
        continue;
      }
      uniqueRoles.add(role);
      scheduled.add(role);
      if (!uniqueModels.has(model.modelId)) uniqueModels.set(model.modelId, model.runtime.gpuResidentMiB);
    }
    if (uniqueModels.size > profile.maxConcurrentGpuModels) blockers.push("GPU_RESIDENT_SET_CONCURRENCY_EXCEEDED");
    for (const measuredMiB of uniqueModels.values()) residentMiB += measuredMiB;
    if (residentMiB > usableVramMiB) blockers.push("GPU_RESIDENT_SET_EXCEEDS_VRAM");
  }
  for (const role of gpuRoles) if (!scheduled.has(role)) blockers.push("GPU_ROLE_NOT_SCHEDULED:" + role);
  return [...new Set(blockers)];
}

export function validateActiveManifest(manifest) {
  const blockers = activationBlockers(manifest);
  if (blockers.length) {
    const error = new RuntimeError("PRIVATE_AI_ACTIVATION_BLOCKED", 503);
    error.blockers = blockers;
    throw error;
  }
  return manifest;
}

export function imagePinBlockers(environment) {
  return IMAGE_ENV.filter((name) => typeof environment[name] !== "string" || !IMAGE.test(environment[name]))
    .map((name) => "IMAGE_NOT_PINNED:" + name);
}

export function transportProfileBlockers(environment) {
  const profile = environment.AZYLGO_TRANSPORT_PROFILE;
  const hasHmac = typeof environment.AZYLGO_HMAC_SECRET_PATH === "string" && environment.AZYLGO_HMAC_SECRET_PATH.length > 0;
  const hasMtlsCa = typeof environment.AZYLGO_TLS_CA_PATH === "string" && environment.AZYLGO_TLS_CA_PATH.length > 0;
  const hasMtlsFingerprints = typeof environment.AZYLGO_CLIENT_FINGERPRINTS_PATH === "string"
    && environment.AZYLGO_CLIENT_FINGERPRINTS_PATH.length > 0;
  if (profile === "mtls") {
    return hasMtlsCa && hasMtlsFingerprints && !hasHmac ? [] : ["TRANSPORT_PROFILE_AMBIGUOUS_OR_INCOMPLETE"];
  }
  if (profile === "private-tunnel-hmac") {
    return hasHmac && !hasMtlsCa && !hasMtlsFingerprints ? [] : ["TRANSPORT_PROFILE_AMBIGUOUS_OR_INCOMPLETE"];
  }
  return ["TRANSPORT_PROFILE_INVALID"];
}

function isPrivateBindAddress(value) {
  if (isIP(value) === 4) {
    const parts = value.split(".").map(Number);
    return parts[0] === 10 || parts[0] === 127 || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31);
  }
  if (isIP(value) === 6) return value === "::1" || /^(?:fc|fd)[0-9a-f]{2}:/i.test(value);
  return false;
}

async function digestFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function safeArtifactPath(root, filePath) {
  if (typeof filePath !== "string" || filePath.length < 1 || filePath.length > 500 || isAbsolute(filePath)
    || filePath.includes("\\") || filePath.split("/").includes("..")) {
    throw new RuntimeError("MODEL_ARTIFACT_PATH_INVALID", 503);
  }
  const target = resolve(root, filePath);
  const fromRoot = relative(resolve(root), target);
  if (fromRoot.startsWith(".." + sep) || fromRoot === "..") throw new RuntimeError("MODEL_ARTIFACT_PATH_INVALID", 503);
  return target;
}

function hasExactKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function validLockRelativePath(value, { allowEmpty = false } = {}) {
  if (allowEmpty && value === "") return true;
  return typeof value === "string" && value.length > 0 && value.length <= 500 && !isAbsolute(value)
    && !value.includes("\\") && !value.split("/").some((part) => !part || part === "." || part === "..");
}

export async function verifyModelArtifact(model, directory) {
  const root = await realpath(directory);
  const lockPath = join(root, "artifact-lock.json");
  let lock;
  try { lock = JSON.parse(await readFile(lockPath, "utf8")); }
  catch (error) { throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503, { cause: error }); }
  if (!hasExactKeys(lock, ["artifactId", "files", "primary", "schemaVersion", "sourceSpecSha256", "sources"])
    || lock.schemaVersion !== "azylgo.private-ai.artifact-lock.v2"
    || typeof lock.artifactId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{2,159}$/.test(lock.artifactId)
    || typeof lock.sourceSpecSha256 !== "string" || !SHA256.test(lock.sourceSpecSha256)
    || !hasExactKeys(lock.primary, ["modelId", "revision", "sourceId"])
    || lock.primary.modelId !== model.modelId || lock.primary.revision !== model.artifact.revision
    || !SOURCE_ID.test(lock.primary.sourceId) || !Array.isArray(lock.sources) || lock.sources.length < 1
    || !Array.isArray(lock.files) || lock.files.length < 1) {
    throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
  }
  const sources = new Map();
  let previousSourceId = "";
  for (const source of lock.sources) {
    if (!hasExactKeys(source, ARTIFACT_SOURCE_KEYS) || typeof source.sourceId !== "string"
      || !SOURCE_ID.test(source.sourceId) || source.sourceId <= previousSourceId || sources.has(source.sourceId)
      || typeof source.modelId !== "string" || source.modelId.length < 3 || source.modelId.length > 200
      || typeof source.revision !== "string" || !REVISION.test(source.revision)
      || !["apache-2.0", "mit"].includes(source.license)
      || !validLockRelativePath(source.root, { allowEmpty: true })
      || source.repositoryUrl !== `https://huggingface.co/${source.modelId}/tree/${source.revision}`
      || !Number.isSafeInteger(source.repositoryFileCount) || source.repositoryFileCount < 1
      || !Number.isSafeInteger(source.repositoryBytes) || source.repositoryBytes < 1
      || !Number.isSafeInteger(source.selectedFileCount) || source.selectedFileCount < 1
      || !Number.isSafeInteger(source.selectedBytes) || source.selectedBytes < 1
      || typeof source.requiresSafetensors !== "boolean" || !Array.isArray(source.reviewedUnsafeFiles)) {
      throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
    }
    const reviewedPaths = new Set();
    let previousReviewedPath = "";
    for (const reviewed of source.reviewedUnsafeFiles) {
      if (!hasExactKeys(reviewed, ["path", "reason"]) || !validLockRelativePath(reviewed.path)
        || reviewed.path <= previousReviewedPath || reviewedPaths.has(reviewed.path)
        || !UNSAFE_MODEL_SUFFIX.test(reviewed.path)
        || typeof reviewed.reason !== "string" || !/^[a-z0-9-]{20,160}$/.test(reviewed.reason)) {
        throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
      }
      reviewedPaths.add(reviewed.path);
      previousReviewedPath = reviewed.path;
    }
    sources.set(source.sourceId, { source, reviewedPaths, selectedFiles: 0, selectedBytes: 0, unsafeUsed: new Set(), safetensors: 0 });
    previousSourceId = source.sourceId;
  }
  const primary = sources.get(lock.primary.sourceId)?.source;
  if (!primary || primary.modelId !== lock.primary.modelId || primary.revision !== lock.primary.revision) {
    throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
  }
  const seen = new Set();
  let previous = "";
  for (const entry of lock.files) {
    if (!hasExactKeys(entry, ["bytes", "path", "sha256", "sourceId", "upstream"])
      || !validLockRelativePath(entry.path) || typeof entry.sha256 !== "string" || !SHA256.test(entry.sha256)
      || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || typeof entry.sourceId !== "string"
      || !sources.has(entry.sourceId) || !hasExactKeys(entry.upstream, ["gitOid", "lfsSha256"])
      || typeof entry.upstream.gitOid !== "string" || !GIT_OID.test(entry.upstream.gitOid)
      || !(entry.upstream.lfsSha256 === null
        || (typeof entry.upstream.lfsSha256 === "string" && SHA256.test(entry.upstream.lfsSha256)))
      || seen.has(entry.path) || entry.path < previous) {
      throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
    }
    const sourceState = sources.get(entry.sourceId);
    const sourceRelative = sourceState.source.root
      ? entry.path.startsWith(sourceState.source.root + "/")
        ? entry.path.slice(sourceState.source.root.length + 1)
        : null
      : entry.path;
    if (!sourceRelative || !validLockRelativePath(sourceRelative)) {
      throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
    }
    if (UNSAFE_MODEL_SUFFIX.test(sourceRelative)) {
      if (!sourceState.reviewedPaths.has(sourceRelative)) {
        throw new RuntimeError("MODEL_ARTIFACT_UNSAFE_FORMAT_NOT_REVIEWED:" + model.role, 503);
      }
      sourceState.unsafeUsed.add(sourceRelative);
    }
    if (sourceRelative.endsWith(".safetensors")) sourceState.safetensors += 1;
    sourceState.selectedFiles += 1;
    sourceState.selectedBytes += entry.bytes;
    seen.add(entry.path);
    previous = entry.path;
    const path = safeArtifactPath(root, entry.path);
    let cursor = root;
    const components = entry.path.split("/");
    let stats;
    for (let index = 0; index < components.length; index += 1) {
      cursor = join(cursor, components[index]);
      stats = await lstat(cursor);
      if (stats.isSymbolicLink() || (index < components.length - 1 && !stats.isDirectory())) {
        throw new RuntimeError("MODEL_ARTIFACT_PATH_INVALID", 503);
      }
    }
    if (!stats?.isFile() || stats.size !== entry.bytes || await digestFile(path) !== entry.sha256) {
      throw new RuntimeError("MODEL_ARTIFACT_DIGEST_MISMATCH:" + model.role, 503);
    }
  }
  for (const { source, reviewedPaths, selectedFiles, selectedBytes, unsafeUsed, safetensors } of sources.values()) {
    if (source.selectedFileCount !== selectedFiles || source.selectedBytes !== selectedBytes
      || reviewedPaths.size !== unsafeUsed.size || (source.requiresSafetensors && safetensors < 1)) {
      throw new RuntimeError("MODEL_ARTIFACT_LOCK_INVALID:" + model.role, 503);
    }
  }
  const rootDigest = sha256Hex(canonicalJson(lock));
  if (rootDigest !== model.artifact.sha256) throw new RuntimeError("MODEL_ARTIFACT_ROOT_DIGEST_MISMATCH:" + model.role, 503);
  return { role: model.role, modelId: model.modelId, revision: model.artifact.revision, rootDigest, directory: basename(root) };
}

export async function verifyActivation({ manifest, environment, verifyArtifacts = true, gpuInventory }) {
  validateActiveManifest(manifest);
  const blockers = imagePinBlockers(environment);
  blockers.push(...transportProfileBlockers(environment));
  blockers.push(...gpuProfileBlockers(manifest, environment, gpuInventory));
  if (!isPrivateBindAddress(environment.AZYLGO_GATEWAY_BIND_IP)) blockers.push("GATEWAY_BIND_ADDRESS_NOT_PRIVATE");
  if (environment.AZYLGO_TRAINING_ALLOWED !== "false" || environment.AZYLGO_RUNTIME_MODE !== "inference-only") {
    blockers.push("RUNTIME_TRAINING_POLICY_INVALID");
  }
  if (blockers.length) {
    const error = new RuntimeError("PRIVATE_AI_ACTIVATION_BLOCKED", 503);
    error.blockers = blockers;
    throw error;
  }
  const artifacts = [];
  if (verifyArtifacts) {
    const verified = new Set();
    for (const model of manifest.models) {
      const variable = DIRECTORY_ENV_BY_ROLE[model.role];
      if (!variable || typeof environment[variable] !== "string" || environment[variable].length < 1) {
        throw new RuntimeError("MODEL_DIRECTORY_MISSING:" + model.role, 503);
      }
      const key = canonicalJson({
        directory: environment[variable],
        modelId: model.modelId,
        revision: model.artifact.revision,
        sha256: model.artifact.sha256,
      });
      if (!verified.has(key)) {
        artifacts.push(await verifyModelArtifact(model, environment[variable]));
        verified.add(key);
      }
    }
  }
  const images = Object.fromEntries(IMAGE_ENV.map((name) => [name, environment[name]]));
  return {
    schemaVersion: "azylgo.private-ai.preflight.v1",
    manifestId: manifest.manifestId,
    manifestDigest: sha256Hex(canonicalJson(manifest)),
    modelCount: manifest.models.length,
    inferenceOnly: true,
    transportProfile: environment.AZYLGO_TRANSPORT_PROFILE,
    deploymentProfile: manifest.deploymentProfile.profileId,
    deploymentDigest: sha256Hex(canonicalJson({
      images,
      artifacts,
      gpuInventory,
      deploymentProfile: manifest.deploymentProfile,
      transportProfile: environment.AZYLGO_TRANSPORT_PROFILE,
    })),
  };
}

export const activationContract = Object.freeze({
  roles: Object.freeze([...REQUIRED_ROLES]),
  imageEnvironment: Object.freeze([...IMAGE_ENV]),
  directoryEnvironmentByRole: DIRECTORY_ENV_BY_ROLE,
  deploymentProfiles: Object.freeze([...APPROVED_DEPLOYMENT_PROFILES]),
  modelIds: REQUIRED_MODEL_IDS,
  activationEvidenceKeys: ACTIVATION_EVIDENCE_KEYS,
  isolatedEvidence: Object.freeze({
    schemaVersion: ISOLATED_EVIDENCE_SCHEMA,
    mode: ISOLATED_EVIDENCE_MODE,
    servingAllowed: false,
    realDossierDataAllowed: false,
  }),
});

import { createHash } from "node:crypto";

const SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const BUILD_ID = /^[A-Za-z0-9._-]{8,128}$/;
const DIGEST_REFERENCE = /^[a-z0-9.-]+\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/;
const QUALIFIED_GCS_OBJECT = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])\/([A-Za-z0-9._/-]+)#([1-9]\d*)$/;

function fail(code) { throw new Error(code); }

function normalize(value, depth = 0) {
  if (depth > 48) fail("JSON_DEPTH_EXCEEDED");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return Object.is(value, -0) ? 0 : value;
  if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) fail("UNSUPPORTED_JSON_VALUE");
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key], depth + 1)]));
}

export function canonicalJson(value) { return JSON.stringify(normalize(value)); }
export function sha256Hex(value) { return createHash("sha256").update(value).digest("hex"); }

export function parseQualifiedGcsObject(value, code = "GCS_OBJECT_NOT_GENERATION_QUALIFIED") {
  const match = QUALIFIED_GCS_OBJECT.exec(value || "");
  if (!match) fail(code);
  return { bucket: match[1], name: match[2], generation: match[3], qualified: value };
}

function exactObjectPrefix(spec, sourceSha, specSha256, buildId) {
  return `gs://${spec.bootstrap.releaseEvidenceBucket}/${spec.twoPhaseRelease.phaseA.evidencePrefix}/${sourceSha}/${specSha256}/${buildId}`;
}

function validateImageRecord(record, name, definition, spec) {
  const expectedPrefix = `${spec.region}-docker.pkg.dev/${spec.bootstrap.projectId}/${spec.bootstrap.artifactRegistryRepository}/${definition.target}@sha256:`;
  const expectedRuntimeKeys = Object.keys(definition.runtimeVersions).sort();
  if (record?.imageName !== name || record.verified !== true || !DIGEST_REFERENCE.test(record.reference || "")
    || !record.reference.startsWith(expectedPrefix) || record.reference.includes(":latest")
    || record.manifestDigest !== `sha256:${record.reference.slice(-64)}` || !SHA256.test(record.sbomSha256 || "")
    || !SHA256.test(record.signatureBundleSha256 || "") || !SHA256.test(record.provenanceSha256 || "")
    || record.signerPublicKeySha256 !== spec.bootstrap.cosignPublicKeySha256
    || !record.runtimeVersions || canonicalJson(Object.keys(record.runtimeVersions).sort()) !== canonicalJson(expectedRuntimeKeys)
    || Object.entries(record.runtimeVersions).some(([key, value]) => typeof value !== "string" || !value || value === "probe-after-build"
      || (definition.runtimeVersions[key] !== "probe-after-build" && value !== definition.runtimeVersions[key]))) {
    fail("PHASE_A_IMAGE_RECORD_INVALID:" + name);
  }
}

export function validatePhaseABuildSet({ spec, index, buildSet }) {
  if (buildSet?.schemaVersion !== "azylgo.private-ai.cloud-run-image-build-set.v2"
    || buildSet.repository !== spec.repository || buildSet.ref !== spec.ref
    || buildSet.sourceSha !== index.sourceSha || buildSet.specSha256 !== index.specSha256
    || buildSet.region !== spec.region || buildSet.profileId !== spec.cloudRunProfileId
    || buildSet.builderExecution?.provider !== "gcp-cloud-build"
    || buildSet.builderExecution?.buildId !== index.buildId
    || buildSet.builderExecution?.profileSha256 !== index.executionProfileSha256
    || buildSet.builderExecution?.projectId !== spec.bootstrap.projectId
    || buildSet.builderExecution?.region !== spec.region
    || buildSet.builderExecution?.executorImage !== spec.cloudBuildExecution.executorImage
    || buildSet.builderExecution?.retryCount !== 0
    || buildSet.builderExecution?.buildServiceAccount !== spec.bootstrap.cloudBuildServiceAccount) {
    fail("PHASE_A_BUILD_SET_BINDING_INVALID");
  }
  const imageNames = Object.keys(spec.images).sort();
  const dependencyNames = Object.keys(spec.buildDependencies).sort();
  if (canonicalJson(Object.keys(buildSet.images || {}).sort()) !== canonicalJson(imageNames)
    || canonicalJson(Object.keys(buildSet.dependencies || {}).sort()) !== canonicalJson(dependencyNames)) {
    fail("PHASE_A_BUILD_SET_IMAGE_SET_INVALID");
  }
  for (const name of imageNames) validateImageRecord(buildSet.images[name], name, spec.images[name], spec);
  for (const name of dependencyNames) validateImageRecord(buildSet.dependencies[name], name, spec.buildDependencies[name], spec);
  return buildSet;
}

export function validatePhaseAIndexHeader({ spec, index, indexBytes, expectedObject, expectedSha256, sourceSha }) {
  const specSha256 = sha256Hex(canonicalJson(spec));
  if (!GIT_SHA.test(sourceSha || "") || !SHA256.test(expectedSha256 || "")
    || sha256Hex(indexBytes) !== expectedSha256) fail("PHASE_A_INDEX_DIGEST_MISMATCH");
  const parsedIndexObject = parseQualifiedGcsObject(expectedObject, "PHASE_A_INDEX_OBJECT_NOT_GENERATION_QUALIFIED");
  if (index?.schemaVersion !== spec.twoPhaseRelease.phaseA.evidenceSchemaVersion
    || index.status !== "verified" || index.phase !== "A"
    || index.activationAllowedByThisRecordAlone !== false || index.postBuildEvidenceConsumed !== false
    || index.repository !== spec.repository || index.ref !== spec.ref || index.region !== spec.region
    || index.profileId !== spec.cloudRunProfileId || index.sourceSha !== sourceSha
    || index.specSha256 !== specSha256 || !BUILD_ID.test(index.buildId || "")
    || !SHA256.test(index.executionProfileSha256 || "")
    || index.candidate?.manifestStatus !== "candidate-disabled"
    || index.candidate?.manifestActivationAllowed !== false
    || index.candidate?.profileStatus !== "candidate-disabled"
    || index.candidate?.profileActivationAllowed !== false
    || !SHA256.test(index.candidate?.manifestSha256 || "") || !SHA256.test(index.candidate?.profileSha256 || "")) {
    fail("PHASE_A_INDEX_BINDING_INVALID");
  }
  const prefix = exactObjectPrefix(spec, sourceSha, specSha256, index.buildId);
  if (`gs://${parsedIndexObject.bucket}/${parsedIndexObject.name}` !== `${prefix}/phase-a-evidence.json`) {
    fail("PHASE_A_INDEX_OBJECT_PATH_INVALID");
  }
  if (!Array.isArray(index.objects) || index.objects.length < 3) fail("PHASE_A_INDEX_OBJECT_SET_INVALID");
  const seen = new Set();
  for (const item of index.objects) {
    const parsed = parseQualifiedGcsObject(item?.object, "PHASE_A_EVIDENCE_OBJECT_NOT_GENERATION_QUALIFIED");
    if (!SHA256.test(item?.sha256 || "") || typeof item?.relativePath !== "string"
      || !/^[A-Za-z0-9._/-]+$/.test(item.relativePath) || item.relativePath.includes("..") || seen.has(item.relativePath)
      || `gs://${parsed.bucket}/${parsed.name}` !== `${prefix}/${item.relativePath}`) {
      fail("PHASE_A_INDEX_OBJECT_SET_INVALID");
    }
    seen.add(item.relativePath);
  }
  if (index.buildSet?.relativePath !== "build-set.json" || !SHA256.test(index.buildSet?.sha256 || "")
    || !seen.has("build-set.json")
    || canonicalJson(index.buildSet) !== canonicalJson(index.objects.find((item) => item.relativePath === "build-set.json"))) {
    fail("PHASE_A_BUILD_SET_OBJECT_INVALID");
  }
  return {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-a-verification.v1",
    status: "header-verified",
    activationAllowedByThisRecordAlone: false,
    sourceSha,
    specSha256,
    buildId: index.buildId,
    phaseAIndexObject: expectedObject,
    phaseAIndexSha256: expectedSha256,
    buildSetObject: index.buildSet.object,
    buildSetSha256: index.buildSet.sha256,
    candidateManifestSha256: index.candidate.manifestSha256,
    candidateProfileSha256: index.candidate.profileSha256,
    objects: index.objects,
  };
}

export function verifyPhaseAEvidence(values) {
  const header = validatePhaseAIndexHeader(values);
  if (!values.buildSetBytes || sha256Hex(values.buildSetBytes) !== header.buildSetSha256) {
    fail("PHASE_A_BUILD_SET_DIGEST_MISMATCH");
  }
  const buildSet = JSON.parse(Buffer.from(values.buildSetBytes).toString("utf8"));
  validatePhaseABuildSet({ spec: values.spec, index: values.index, buildSet });
  const indexed = new Map(values.index.objects.map((item) => [item.relativePath, item.sha256]));
  for (const [name, record] of [
    ...Object.entries(buildSet.dependencies), ...Object.entries(buildSet.images),
  ]) {
    for (const [relativePath, expected] of [
      [`${name}/sbom.spdx.json`, record.sbomSha256],
      [`${name}/signature.bundle.json`, record.signatureBundleSha256],
      [`${name}/slsa-provenance.json`, record.provenanceSha256],
    ]) if (indexed.get(relativePath) !== expected) fail("PHASE_A_INDEXED_ATTESTATION_MISSING:" + relativePath);
  }
  return { ...header, status: "verified", gpuSupervisorImage: buildSet.images.gpu_supervisor.reference,
    gpuSupervisorSignatureBundleSha256: buildSet.images.gpu_supervisor.signatureBundleSha256,
    gpuSupervisorSignerPublicKeySha256: buildSet.images.gpu_supervisor.signerPublicKeySha256,
    distributedPreflightImage: buildSet.dependencies.distributed_preflight.reference };
}

export function validateProductionGpuEvidence({ spec, phaseA, buildSet, evidence, expectedJobName, expectedExecutionName }) {
  const artifact = spec.artifacts.find((item) => item.artifactId === "openai-gpt-oss-20b-mxfp4");
  if (!artifact || evidence?.schemaVersion !== "azylgo.private-ai.cloud-run-production-gpu-evidence.v1"
    || evidence.status !== "passed" || evidence.activation?.allowed !== false
    || evidence.activationAllowedByThisRecordAlone !== false || evidence.servingAllowed !== false
    || evidence.sourceSha !== phaseA.sourceSha || evidence.specSha256 !== phaseA.specSha256
    || evidence.phaseA?.evidenceIndexObject !== phaseA.phaseAIndexObject
    || evidence.phaseA?.evidenceIndexSha256 !== phaseA.phaseAIndexSha256
    || evidence.phaseA?.buildSetSha256 !== phaseA.buildSetSha256
    || evidence.candidate?.manifestSha256 !== phaseA.candidateManifestSha256
    || evidence.candidate?.status !== "candidate-disabled" || evidence.candidate?.activationAllowed !== false
    || evidence.imageReference !== buildSet.images.gpu_supervisor.reference
    || evidence.image?.reference !== buildSet.images.gpu_supervisor.reference
    || evidence.image?.manifestDigest !== buildSet.images.gpu_supervisor.manifestDigest
    || evidence.image?.signatureBundleSha256 !== buildSet.images.gpu_supervisor.signatureBundleSha256
    || evidence.image?.signerPublicKeySha256 !== buildSet.images.gpu_supervisor.signerPublicKeySha256
    || evidence.artifactId !== artifact.artifactId || evidence.artifactRootDigest !== artifact.rootDigest
    || evidence.modelId !== artifact.modelId || evidence.modelRevision !== artifact.revision
    || evidence.profileId !== spec.cloudRunProfileId || evidence.region !== spec.region
    || evidence.gpu?.model !== "NVIDIA L4" || evidence.gpu?.count !== 1
    || !Number.isInteger(evidence.gpu?.readinessDurationMs) || evidence.gpu.readinessDurationMs < 1
    || !Number.isInteger(evidence.gpu?.inferenceDurationMs) || evidence.gpu.inferenceDurationMs < 1
    || evidence.execution?.resourceType !== "job"
    || typeof evidence.execution?.jobName !== "string" || !evidence.execution.jobName
    || typeof evidence.execution?.executionName !== "string" || !evidence.execution.executionName
    || evidence.execution?.taskIndex !== 0 || evidence.execution?.taskCount !== 1
    || evidence.execution?.parallelism !== 1 || evidence.execution?.maxRetries !== 0
    || (expectedJobName !== undefined && evidence.execution.jobName !== expectedJobName)
    || (expectedExecutionName !== undefined && evidence.execution.executionName !== expectedExecutionName)
    || !/^sha256:[a-f0-9]{64}$/.test(evidence.syntheticOutputDigest || "")) {
    fail("PHASE_B_GPU_EVIDENCE_INVALID");
  }
  const serialized = canonicalJson(evidence);
  if (/prompt|documentText|requestBody|responseBody|tokenText|bytesBase64/i.test(serialized)) fail("PHASE_B_GPU_EVIDENCE_NOT_CONTENT_FREE");
  return evidence;
}

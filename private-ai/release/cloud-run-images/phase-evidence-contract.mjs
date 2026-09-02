import { createHash } from "node:crypto";

const SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const BUILD_ID = /^[A-Za-z0-9._-]{8,128}$/;
const DIGEST_REFERENCE = /^[a-z0-9.-]+\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/;
const QUALIFIED_GCS_OBJECT = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])\/([A-Za-z0-9._/-]+)#([1-9]\d*)$/;

export const SBOM_REFERENCE_SCHEMA_VERSION = "azylgo.private-ai.sbom-reference.v1";
export const SBOM_REFERENCE_PREDICATE_TYPE = "https://azylgo.pl/schemas/private-ai/sbom-reference.v1.json";
export const SBOM_FORMAT = "spdx-json";
export const SBOM_MEDIA_TYPE = "application/spdx+json";
export const IN_TOTO_STATEMENT_TYPE = "https://in-toto.io/Statement/v0.1";
export const IN_TOTO_PAYLOAD_TYPE = "application/vnd.in-toto+json";
export const SIGSTORE_BUNDLE_MEDIA_TYPE = "application/vnd.dev.sigstore.bundle.v0.3+json";
const SUPPORTED_REKOR_KIND_VERSIONS = new Set(["dsse/0.0.1", "hashedrekord/0.0.2"]);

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

function exactKeys(value, keys, code) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || canonicalJson(Object.keys(value).sort()) !== canonicalJson([...keys].sort())) fail(code);
}

function decodeBase64(value, code) {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) fail(code);
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) fail(code);
  return bytes;
}

function expectedSbomReferencePredicate(values) {
  const { imageName, reference, manifestDigest, repository, ref, sourceSha, specSha256,
    sbomRelativePath, sbomSha256, sbomBytes } = values;
  if (typeof imageName !== "string" || !/^[a-z0-9_]+$/.test(imageName)
    || !DIGEST_REFERENCE.test(reference || "") || !/^sha256:[a-f0-9]{64}$/.test(manifestDigest || "")
    || reference.slice(reference.lastIndexOf("@") + 1) !== manifestDigest
    || typeof repository !== "string" || !repository || typeof ref !== "string" || !ref
    || !GIT_SHA.test(sourceSha || "") || !SHA256.test(specSha256 || "")
    || sbomRelativePath !== `${imageName}/sbom.spdx.json` || !SHA256.test(sbomSha256 || "")
    || !Number.isSafeInteger(sbomBytes) || sbomBytes < 1) fail("SBOM_REFERENCE_INPUT_INVALID");
  return {
    schemaVersion: SBOM_REFERENCE_SCHEMA_VERSION,
    subject: { imageName, reference, manifestDigest },
    source: { repository, ref, sourceSha, specSha256 },
    sbom: {
      format: SBOM_FORMAT,
      mediaType: SBOM_MEDIA_TYPE,
      relativePath: sbomRelativePath,
      sha256: sbomSha256,
      bytes: sbomBytes,
    },
  };
}

export function createSbomReferencePredicate(values) {
  return expectedSbomReferencePredicate(values);
}

export function validateSbomReferencePredicate({ predicate, ...values }) {
  exactKeys(predicate, ["schemaVersion", "subject", "source", "sbom"], "SBOM_REFERENCE_PREDICATE_INVALID");
  exactKeys(predicate.subject, ["imageName", "reference", "manifestDigest"], "SBOM_REFERENCE_PREDICATE_INVALID");
  exactKeys(predicate.source, ["repository", "ref", "sourceSha", "specSha256"], "SBOM_REFERENCE_PREDICATE_INVALID");
  exactKeys(predicate.sbom, ["format", "mediaType", "relativePath", "sha256", "bytes"], "SBOM_REFERENCE_PREDICATE_INVALID");
  if (canonicalJson(predicate) !== canonicalJson(expectedSbomReferencePredicate(values))) {
    fail("SBOM_REFERENCE_PREDICATE_INVALID");
  }
  return predicate;
}

function expectedSbomReferenceStatement(values) {
  const predicate = expectedSbomReferencePredicate(values);
  return {
    _type: IN_TOTO_STATEMENT_TYPE,
    subject: [{
      name: values.reference.slice(0, values.reference.lastIndexOf("@")),
      digest: { sha256: values.manifestDigest.slice("sha256:".length) },
    }],
    predicateType: SBOM_REFERENCE_PREDICATE_TYPE,
    predicate,
  };
}

export function validateSbomReferenceStatement({ statement, ...values }) {
  exactKeys(statement, ["_type", "subject", "predicateType", "predicate"], "SBOM_REFERENCE_STATEMENT_INVALID");
  if (!Array.isArray(statement.subject) || statement.subject.length !== 1) fail("SBOM_REFERENCE_STATEMENT_INVALID");
  exactKeys(statement.subject[0], ["name", "digest"], "SBOM_REFERENCE_STATEMENT_INVALID");
  exactKeys(statement.subject[0].digest, ["sha256"], "SBOM_REFERENCE_STATEMENT_INVALID");
  validateSbomReferencePredicate({ predicate: statement.predicate, ...values });
  if (canonicalJson(statement) !== canonicalJson(expectedSbomReferenceStatement(values))) {
    fail("SBOM_REFERENCE_STATEMENT_INVALID");
  }
  return statement;
}

function statementFromDsseEnvelope(envelope, values, code) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)
    || envelope.payloadType !== IN_TOTO_PAYLOAD_TYPE || !Array.isArray(envelope.signatures)
    || envelope.signatures.length < 1 || envelope.signatures.some((item) => typeof item?.sig !== "string" || !item.sig)) fail(code);
  let statement;
  try { statement = JSON.parse(decodeBase64(envelope.payload, code).toString("utf8")); } catch { fail(code); }
  try { return validateSbomReferenceStatement({ statement, ...values }); } catch { fail(code); }
}

export function validateSbomAttestationBundle({ bundle, ...values }) {
  if (bundle?.mediaType !== SIGSTORE_BUNDLE_MEDIA_TYPE) fail("SBOM_ATTESTATION_BUNDLE_INVALID");
  statementFromDsseEnvelope(bundle.dsseEnvelope, values, "SBOM_ATTESTATION_BUNDLE_INVALID");
  const entries = bundle.verificationMaterial?.tlogEntries;
  if (!Array.isArray(entries) || entries.length < 1) fail("SBOM_ATTESTATION_TLOG_MISSING");
  for (const entry of entries) {
    const rekorKindVersion = `${entry?.kindVersion?.kind || ""}/${entry?.kindVersion?.version || ""}`;
    if (!entry || typeof entry !== "object" || !/^(0|[1-9]\d*)$/.test(entry.logIndex || "")
      || !/^(0|[1-9]\d*)$/.test(entry.integratedTime || "") || typeof entry.logId?.keyId !== "string" || !entry.logId.keyId
      || !SUPPORTED_REKOR_KIND_VERSIONS.has(rekorKindVersion)
      || typeof entry.canonicalizedBody !== "string" || !entry.canonicalizedBody
      || (!entry.inclusionPromise?.signedEntryTimestamp && !entry.inclusionProof?.rootHash)) {
      fail("SBOM_ATTESTATION_TLOG_INVALID");
    }
  }
  return bundle;
}

function jsonDocuments(value) {
  const text = Buffer.isBuffer(value) ? value.toString("utf8").trim() : String(value || "").trim();
  if (!text) fail("SBOM_VERIFY_OUTPUT_INVALID");
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    try { return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)); } catch { fail("SBOM_VERIFY_OUTPUT_INVALID"); }
  }
}

export function validateCosignSbomVerificationOutput({ output, ...values }) {
  const documents = jsonDocuments(output);
  for (const document of documents) {
    const envelope = document?.dsseEnvelope || document;
    try {
      statementFromDsseEnvelope(envelope, values, "SBOM_VERIFY_OUTPUT_INVALID");
      return document;
    } catch { /* A stale attestation of the same type is not sufficient. */ }
  }
  fail("SBOM_EXACT_ATTESTATION_NOT_VERIFIED");
}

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
    || !Number.isSafeInteger(record.sbomBytes) || record.sbomBytes < 1 || record.sbomFormat !== SBOM_FORMAT
    || record.sbomAttestationPredicateType !== SBOM_REFERENCE_PREDICATE_TYPE
    || !SHA256.test(record.sbomReferencePredicateSha256 || "")
    || !SHA256.test(record.sbomAttestationBundleSha256 || "")
    || !SHA256.test(record.signatureBundleSha256 || "") || !SHA256.test(record.provenanceSha256 || "")
    || record.signerPublicKeySha256 !== spec.bootstrap.cosignPublicKeySha256
    || !record.runtimeVersions || canonicalJson(Object.keys(record.runtimeVersions).sort()) !== canonicalJson(expectedRuntimeKeys)
    || Object.entries(record.runtimeVersions).some(([key, value]) => typeof value !== "string" || !value || value === "probe-after-build"
      || (definition.runtimeVersions[key] !== "probe-after-build" && value !== definition.runtimeVersions[key]))) {
    fail("PHASE_A_IMAGE_RECORD_INVALID:" + name);
  }
}

export function validatePhaseABuildSet({ spec, index, buildSet }) {
  if (buildSet?.schemaVersion !== "azylgo.private-ai.cloud-run-image-build-set.v3"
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
      [`${name}/sbom-reference.json`, record.sbomReferencePredicateSha256],
      [`${name}/sbom-reference.bundle.json`, record.sbomAttestationBundleSha256],
      [`${name}/signature.bundle.json`, record.signatureBundleSha256],
      [`${name}/slsa-provenance.json`, record.provenanceSha256],
    ]) if (indexed.get(relativePath) !== expected) fail("PHASE_A_INDEXED_ATTESTATION_MISSING:" + relativePath);
    if (values.evidenceBytes) {
      const sbomRelativePath = `${name}/sbom.spdx.json`;
      const predicateRelativePath = `${name}/sbom-reference.json`;
      const bundleRelativePath = `${name}/sbom-reference.bundle.json`;
      const sbomBytes = values.evidenceBytes.get(sbomRelativePath);
      const predicateBytes = values.evidenceBytes.get(predicateRelativePath);
      const bundleBytes = values.evidenceBytes.get(bundleRelativePath);
      if (!sbomBytes || sha256Hex(sbomBytes) !== record.sbomSha256 || sbomBytes.length !== record.sbomBytes) {
        fail("PHASE_A_SBOM_CONTENT_INVALID:" + name);
      }
      if (!predicateBytes || sha256Hex(predicateBytes) !== record.sbomReferencePredicateSha256) {
        fail("PHASE_A_SBOM_REFERENCE_DIGEST_INVALID:" + name);
      }
      if (!bundleBytes || sha256Hex(bundleBytes) !== record.sbomAttestationBundleSha256) {
        fail("PHASE_A_SBOM_BUNDLE_DIGEST_INVALID:" + name);
      }
      const expected = {
        imageName: name,
        reference: record.reference,
        manifestDigest: record.manifestDigest,
        repository: buildSet.repository,
        ref: buildSet.ref,
        sourceSha: buildSet.sourceSha,
        specSha256: buildSet.specSha256,
        sbomRelativePath,
        sbomSha256: record.sbomSha256,
        sbomBytes: record.sbomBytes,
      };
      let predicate;
      let bundle;
      try { predicate = JSON.parse(Buffer.from(predicateBytes).toString("utf8")); } catch { fail("PHASE_A_SBOM_REFERENCE_INVALID:" + name); }
      try { bundle = JSON.parse(Buffer.from(bundleBytes).toString("utf8")); } catch { fail("PHASE_A_SBOM_BUNDLE_INVALID:" + name); }
      try { validateSbomReferencePredicate({ predicate, ...expected }); } catch { fail("PHASE_A_SBOM_REFERENCE_INVALID:" + name); }
      try { validateSbomAttestationBundle({ bundle, ...expected }); } catch { fail("PHASE_A_SBOM_BUNDLE_INVALID:" + name); }
    }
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

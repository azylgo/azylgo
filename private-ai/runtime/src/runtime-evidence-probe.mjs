#!/usr/bin/env node

import { checkServerIdentity } from "node:tls";
import { createHash, randomBytes } from "node:crypto";
import { lookup as dnsLookupCallback } from "node:dns";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { validateIsolatedEvidenceManifest } from "./activation-preflight.mjs";
import { canonicalJson, sha256Hex } from "./canonical.mjs";
import { HMAC_AUTH_VERSION, bodySha256, signAuthenticatedRequest } from "./request-auth.mjs";

export const RUNTIME_EVIDENCE_SCHEMA = "azylgo.private-ai.runtime-evidence.v1";
export const RUNTIME_EVIDENCE_RECEIPT_SCHEMA = "azylgo.private-ai.runtime-evidence-receipt.v1";
export const RUNTIME_EVIDENCE_LAUNCH_SCHEMA = "azylgo.private-ai.runtime-evidence-launch.v1";
export const GLOBAL_DEADLINE_MS = 2_400_000;
export const MONITORING_VISIBILITY_WAIT_MS = 190_000;
export const MONITORING_FRESHNESS_MS = 240_000;
export const SCALE_TO_ZERO_BASELINE_POLL_MS = 60_000;
export const SCALE_TO_ZERO_BASELINE_WAIT_MS = 80_000;
export const ISOLATED_PROBE_PATH = "/v1/evidence-probe";

const MINIMUM_ACCESS_TOKEN_LIFETIME_SECONDS = 240;
const MAXIMUM_ACCESS_TOKEN_LIFETIME_SECONDS = 86_400;
const GATEWAY_LISTENER_TIMEOUT_MS = 180_000;
const GATEWAY_REJECTION_TIMEOUT_MS = 30_000;
const GATEWAY_PRIMARY_TIMEOUT_MS = 1_830_000;
const POST_BASELINE_DEADLINE_RESERVE_MS = GATEWAY_LISTENER_TIMEOUT_MS
  + (4 * GATEWAY_REJECTION_TIMEOUT_MS) + GATEWAY_PRIMARY_TIMEOUT_MS + MONITORING_VISIBILITY_WAIT_MS;
const MONITORING_LOOKBACK_MS = 900_000;

const SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const GCS_BUCKET = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const GCS_OBJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,900}$/;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SERVICE_NAME = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;
const REGION = /^[a-z]+-[a-z]+[0-9]$/;
const EXECUTION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/;
const QUALIFIED_GCS_OBJECT = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,220}[a-z0-9])\/([A-Za-z0-9][A-Za-z0-9._/-]{0,900})#([1-9][0-9]*)$/;
const UNQUALIFIED_GCS_OBJECT = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,220}[a-z0-9])\/([A-Za-z0-9][A-Za-z0-9._/-]{0,900})$/;
const ISOLATED_REQUEST = Object.freeze({
  schemaVersion: "azylgo.private-ai.isolated-evidence-probe.v1",
  operation: "synthetic-readiness",
});
const MONITORING_METRIC = "run.googleapis.com/container/instance_count";
const MONITORING_RESOURCE = "cloud_run_revision";
const MONITORING_STATES = Object.freeze(["active", "idle"]);
const EGRESS_REACHABILITY_TARGETS = Object.freeze([
  Object.freeze({ id: "hosted-ai-openai", url: "https://api.openai.com/v1/models" }),
  Object.freeze({ id: "hosted-ai-anthropic", url: "https://api.anthropic.com/v1/models" }),
  Object.freeze({ id: "general-internet", url: "https://example.com/" }),
]);

export class RuntimeEvidenceError extends Error {
  constructor(code, options = undefined) {
    super(code, options);
    this.name = "RuntimeEvidenceError";
    this.code = code;
  }
}

function fail(code, cause = undefined) {
  throw new RuntimeEvidenceError(code, cause === undefined ? undefined : { cause });
}

function required(environment, name) {
  const value = environment?.[name];
  if (typeof value !== "string" || value.length < 1 || value !== value.trim()) fail("CONFIG_REQUIRED:" + name);
  return value;
}

function exactKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function safeObjectName(name) {
  return GCS_OBJECT_NAME.test(name) && !name.includes("//")
    && !name.split("/").some((part) => part === "." || part === "..");
}

export function parseGenerationQualifiedGcsObject(value, code = "GCS_OBJECT_NOT_GENERATION_QUALIFIED") {
  const match = QUALIFIED_GCS_OBJECT.exec(value || "");
  if (!match || !safeObjectName(match[2])) fail(code);
  return Object.freeze({ bucket: match[1], name: match[2], generation: match[3], qualified: value });
}

export function parseUnqualifiedGcsObject(value, code = "GCS_OBJECT_INVALID") {
  const match = UNQUALIFIED_GCS_OBJECT.exec(value || "");
  if (!match || !safeObjectName(match[2])) fail(code);
  return Object.freeze({ bucket: match[1], name: match[2], object: value });
}

function parseOrigin(value) {
  let url;
  try { url = new URL(value); } catch (error) { fail("PRIVATE_ORIGIN_INVALID", error); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/"
    || isIP(url.hostname) !== 0 || url.origin !== value) {
    fail("PRIVATE_ORIGIN_INVALID");
  }
  const port = url.port ? Number(url.port) : 443;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) fail("PRIVATE_ORIGIN_INVALID");
  return Object.freeze({ url, origin: url.origin, hostname: url.hostname, port });
}

export function validateEvidenceEnvironment(environment) {
  const sourceSha = required(environment, "AZYLGO_EVIDENCE_SOURCE_SHA");
  const jobName = required(environment, "AZYLGO_EVIDENCE_JOB_NAME");
  const jobPolicySha256 = required(environment, "AZYLGO_EVIDENCE_JOB_POLICY_SHA256");
  const candidateManifestSha256 = required(environment, "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_SHA256");
  const candidateProfileSha256 = required(environment, "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_SHA256");
  const phaseBObject = required(environment, "AZYLGO_EVIDENCE_PHASE_B_OBJECT");
  const phaseBSha256 = required(environment, "AZYLGO_EVIDENCE_PHASE_B_SHA256");
  const region = required(environment, "AZYLGO_EVIDENCE_REGION");
  const projectId = required(environment, "AZYLGO_EVIDENCE_PROJECT_ID");
  const gatewayService = required(environment, "AZYLGO_EVIDENCE_GATEWAY_SERVICE");
  const launch = parseUnqualifiedGcsObject(
    required(environment, "AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT"),
    "LAUNCH_DESCRIPTOR_OBJECT_INVALID",
  );
  const candidateManifest = parseUnqualifiedGcsObject(
    required(environment, "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_GCS_OBJECT"),
    "CANDIDATE_MANIFEST_OBJECT_INVALID",
  );
  const candidateProfile = parseUnqualifiedGcsObject(
    required(environment, "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_GCS_OBJECT"),
    "CANDIDATE_PROFILE_OBJECT_INVALID",
  );
  const hmacSecretPath = required(environment, "AZYLGO_EVIDENCE_HMAC_SECRET_PATH");
  const privateOrigin = parseOrigin(required(environment, "AZYLGO_EVIDENCE_PRIVATE_ORIGIN"));
  const output = parseUnqualifiedGcsObject(
    required(environment, "AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT"),
    "EVIDENCE_OUTPUT_GCS_OBJECT_INVALID",
  );
  const casBucket = required(environment, "AZYLGO_EVIDENCE_CAS_BUCKET");
  const executionName = required(environment, "CLOUD_RUN_EXECUTION");
  if (!GIT_SHA.test(sourceSha) || !SERVICE_NAME.test(jobName) || !SHA256.test(jobPolicySha256)
    || !SHA256.test(candidateManifestSha256)
    || !SHA256.test(candidateProfileSha256) || !SHA256.test(phaseBSha256)
    || !REGION.test(region) || !PROJECT_ID.test(projectId)
    || !SERVICE_NAME.test(gatewayService) || !GCS_BUCKET.test(casBucket)
    || !EXECUTION_NAME.test(executionName) || environment.CLOUD_RUN_TASK_INDEX !== "0"
    || environment.CLOUD_RUN_TASK_ATTEMPT !== "0" || environment.CLOUD_RUN_TASK_COUNT !== "1") {
    fail("EVIDENCE_EXECUTION_BINDING_INVALID");
  }
  const parsedPhaseB = parseGenerationQualifiedGcsObject(phaseBObject, "PHASE_B_OBJECT_INVALID");
  if (output.name !== `runtime-evidence/${sourceSha}/evidence.json`
    || launch.name !== `runtime-evidence-launch/${sourceSha}/launch.json`
    || launch.bucket === output.bucket || parsedPhaseB.bucket !== output.bucket
    || candidateManifest.bucket !== candidateProfile.bucket
    || candidateManifest.name === candidateProfile.name) {
    fail("EVIDENCE_OUTPUT_BINDING_INVALID");
  }
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
    if (environment[name]) fail("OUTBOUND_PROXY_NOT_ALLOWED");
  }
  return Object.freeze({
    sourceSha,
    jobName,
    jobPolicySha256,
    candidateManifestSha256,
    candidateProfileSha256,
    candidateManifest,
    candidateProfile,
    launch,
    phaseBObject,
    phaseB: parsedPhaseB,
    phaseBSha256,
    region,
    projectId,
    gatewayService,
    hmacSecretPath,
    privateOrigin,
    output,
    casBucket,
    executionName,
    taskIndex: 0,
    taskAttempt: 0,
    taskCount: 1,
  });
}

function canonicalSha(value) {
  return sha256Hex(canonicalJson(value));
}

function parseJsonBytes(bytes, code) {
  try { return JSON.parse(Buffer.from(bytes).toString("utf8")); }
  catch (error) { fail(code, error); }
}

export function validateLaunchDescriptor({ config, descriptor, descriptorBytes, object }) {
  const canonicalBytes = Buffer.from(canonicalJson(descriptor) + "\n");
  if (!Buffer.from(descriptorBytes).equals(canonicalBytes)) fail("LAUNCH_DESCRIPTOR_BYTES_INVALID");
  if (!exactKeys(descriptor, [
    "schemaVersion", "projectId", "region", "sourceSha", "jobName", "jobPolicySha256", "terraform",
  ]) || !exactKeys(descriptor.terraform, [
    "savedPlanSha256", "savedPlanApplied", "provisionResources", "provisionRuntimeCandidate", "activateRuntime",
  ]) || descriptor.schemaVersion !== RUNTIME_EVIDENCE_LAUNCH_SCHEMA
    || descriptor.projectId !== config.projectId || descriptor.region !== config.region
    || descriptor.sourceSha !== config.sourceSha || descriptor.jobName !== config.jobName
    || descriptor.jobPolicySha256 !== config.jobPolicySha256
    || !SHA256.test(descriptor.terraform.savedPlanSha256)
    || descriptor.terraform.savedPlanApplied !== true
    || descriptor.terraform.provisionResources !== true
    || descriptor.terraform.provisionRuntimeCandidate !== true
    || descriptor.terraform.activateRuntime !== false
    || typeof object !== "string" || !object.startsWith(`${config.launch.object}#`)) {
    fail("LAUNCH_DESCRIPTOR_BINDING_INVALID");
  }
  const parsedObject = parseGenerationQualifiedGcsObject(object, "LAUNCH_DESCRIPTOR_GENERATION_INVALID");
  if (parsedObject.bucket !== config.launch.bucket || parsedObject.name !== config.launch.name) {
    fail("LAUNCH_DESCRIPTOR_GENERATION_INVALID");
  }
  return Object.freeze({
    object,
    bytesSha256: sha256Hex(descriptorBytes),
    savedPlanSha256: descriptor.terraform.savedPlanSha256,
  });
}

export function validateReleaseBindings({ config, manifest, profile, phaseB, phaseBBytes }) {
  const baseCandidate = structuredClone(manifest);
  delete baseCandidate.isolatedEvidence;
  if (canonicalSha(baseCandidate) !== config.candidateManifestSha256
    || canonicalSha(profile) !== config.candidateProfileSha256) {
    fail("CANDIDATE_DIGEST_BINDING_MISMATCH");
  }
  const stageValidation = validateIsolatedEvidenceManifest(manifest, {
    imageSourceSha: config.sourceSha,
    phaseBEvidenceObject: config.phaseBObject,
    phaseBEvidenceSha256: config.phaseBSha256,
  });
  if (profile?.schemaVersion !== "azylgo.private-ai.deployment-profile.v1"
    || profile.profileId !== "gcp-cloud-run-europe-west4-split-l4-v1"
    || profile.status !== "candidate-disabled" || profile.region !== config.region
    || profile.activation?.allowed !== false || !Array.isArray(profile.activation?.blockers)
    || profile.activation.blockers.length < 1
    || profile.execution?.serviceCount !== 5
    || profile.execution?.minimumInstancesPerService !== 0
    || profile.execution?.maximumInstancesPerService !== 1
    || profile.execution?.requestConcurrencyPerService !== 1
    || profile.execution?.defaultRunAppUrlsDisabled !== true
    || profile.execution?.coldStartBoundary
      !== "ingress-proxy-listens-immediately-and-holds-first-request-until-local-backend-port-is-ready"
    || profile.network?.publicInbound !== false
    || profile.network?.runtimeEgress !== "all-traffic-through-private-vpc-with-deny-default"
    || profile.network?.originHostname !== config.privateOrigin.hostname
    || profile.network?.originHttpsPort !== config.privateOrigin.port
    || profile.network?.originTlsVerification !== "verify_full") {
    fail("CANDIDATE_PROFILE_INVALID");
  }
  const rawPhaseBSha256 = sha256Hex(phaseBBytes);
  if (rawPhaseBSha256 !== config.phaseBSha256
    || !Buffer.from(phaseBBytes).equals(Buffer.from(canonicalJson(phaseB) + "\n"))) {
    fail("PHASE_B_BYTES_INVALID");
  }
  if (phaseB?.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-evidence.v1"
    || phaseB.status !== "verified" || phaseB.phase !== "B"
    || phaseB.activationAllowedByThisRecordAlone !== false || phaseB.sourceSha !== config.sourceSha
    || phaseB.candidate?.manifestSha256 !== config.candidateManifestSha256
    || phaseB.candidate?.profileSha256 !== config.candidateProfileSha256
    || phaseB.candidate?.status !== "candidate-disabled"
    || phaseB.candidate?.activationAllowed !== false) {
    fail("PHASE_B_BINDING_INVALID");
  }
  return Object.freeze({
    stageValidation,
    generatedManifestSha256: canonicalSha(manifest),
    deploymentDigest: canonicalSha(stageValidation),
    candidateManifestSha256: config.candidateManifestSha256,
    candidateProfileSha256: config.candidateProfileSha256,
    phaseBRawSha256: rawPhaseBSha256,
  });
}

function isRfc1918(address) {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    && (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168));
}

export function validatePrivateDnsAddresses(records) {
  if (!Array.isArray(records) || records.length < 1 || records.length > 16) fail("PRIVATE_DNS_RESULT_INVALID");
  const addresses = [];
  for (const record of records) {
    if (!exactKeys(record, ["address", "family"]) || record.family !== 4
      || typeof record.address !== "string" || isIP(record.address) !== 4 || !isRfc1918(record.address)
      || addresses.includes(record.address)) {
      fail("PRIVATE_DNS_RESULT_INVALID");
    }
    addresses.push(record.address);
  }
  return Object.freeze(addresses.sort());
}

function normalizeFingerprint(value) {
  return String(value || "").replaceAll(":", "").toLowerCase();
}

export function validateTlsObservation(observation, expectedAddresses, expectedFingerprint = undefined) {
  const fingerprint = normalizeFingerprint(observation?.fingerprint256);
  if (observation?.authorized !== true || observation.authorizationError !== null
    || observation.protocol !== "TLSv1.3" || observation.sanVerified !== true
    || typeof observation.remoteAddress !== "string" || !expectedAddresses.includes(observation.remoteAddress)
    || !SHA256.test(fingerprint) || observation.rawCertificateSha256 !== fingerprint
    || (expectedFingerprint !== undefined && fingerprint !== expectedFingerprint)) {
    fail("PRIVATE_ORIGIN_TLS_INVALID");
  }
  return Object.freeze({
    protocol: observation.protocol,
    sanVerified: true,
    chainAuthorized: true,
    observedFingerprintSha256: fingerprint,
    remoteAddressSha256: sha256Hex(observation.remoteAddress),
  });
}

function parseProblem(response, expectedStatus, expectedCode) {
  const parsed = parseJsonBytes(response.body, "GATEWAY_PROBLEM_INVALID");
  if (response.status !== expectedStatus || !exactKeys(parsed, ["schemaVersion", "code"])
    || parsed.schemaVersion !== "azylgo.private-ai.problem.v1" || parsed.code !== expectedCode) {
    fail("GATEWAY_PROBLEM_INVALID");
  }
  return Object.freeze({ status: expectedStatus, code: expectedCode });
}

function validateSyntheticSequence(sequence, manifest) {
  if (!exactKeys(sequence, [
    "schemaVersion", "status", "operation", "servingAllowed", "realDossierDataUsed", "specialists", "gpu",
  ]) || sequence.schemaVersion !== "azylgo.private-ai.isolated-synthetic-sequence.v1"
    || sequence.status !== "ok" || sequence.operation !== ISOLATED_REQUEST.operation
    || sequence.servingAllowed !== false || sequence.realDossierDataUsed !== false
    || !Array.isArray(sequence.specialists) || sequence.specialists.length !== 3) {
    fail("GATEWAY_SYNTHETIC_SEQUENCE_INVALID");
  }
  const expectedRoles = ["document-translation", "multilingual-retrieval", "ocr-layout"];
  const roles = sequence.specialists.map((item) => item?.role).sort();
  if (canonicalJson(roles) !== canonicalJson(expectedRoles)) fail("GATEWAY_SYNTHETIC_SEQUENCE_INVALID");
  for (const item of sequence.specialists) {
    const model = manifest.models.find((candidate) => candidate.role === item.role);
    if (!exactKeys(item, ["role", "modelId", "modelRevision", "syntheticResultDigest"])
      || item.modelId !== model?.modelId || item.modelRevision !== model?.artifact?.revision
      || !/^sha256:[a-f0-9]{64}$/.test(item.syntheticResultDigest || "")) {
      fail("GATEWAY_SYNTHETIC_SEQUENCE_INVALID");
    }
  }
  const gpuModel = manifest.models.find((candidate) => candidate.role === "structured-reasoning");
  if (!exactKeys(sequence.gpu, [
    "role", "modelId", "modelRevision", "artifactDigest", "runtimeVersion", "syntheticResultDigest",
  ]) || sequence.gpu.role !== "gpu-shared-reasoning-drafting"
    || sequence.gpu.modelId !== gpuModel?.modelId || sequence.gpu.modelRevision !== gpuModel?.artifact?.revision
    || sequence.gpu.artifactDigest !== gpuModel?.artifact?.sha256
    || typeof sequence.gpu.runtimeVersion !== "string" || sequence.gpu.runtimeVersion.length < 1
    || !/^sha256:[a-f0-9]{64}$/.test(sequence.gpu.syntheticResultDigest || "")) {
    fail("GATEWAY_SYNTHETIC_SEQUENCE_INVALID");
  }
  return Object.freeze({
    schemaVersion: sequence.schemaVersion,
    serviceCount: 4,
    resultDigest: "sha256:" + canonicalSha(sequence),
    realDossierDataUsed: false,
  });
}

export function validateGatewayProbeResult(response, { config, bindings, manifest }) {
  if (response.status !== 200) fail("GATEWAY_PROBE_FAILED");
  const value = parseJsonBytes(response.body, "GATEWAY_PROBE_RESULT_INVALID");
  const expectedKeys = [
    "schemaVersion", "status", "operation", "stage", "servingAllowed", "realDossierDataAllowed",
    "manifestId", "manifestDigest", "deploymentDigest", "imageSourceSha", "phaseBEvidence", "syntheticSequence",
  ];
  if (!exactKeys(value, expectedKeys)
    || value.schemaVersion !== "azylgo.private-ai.isolated-evidence-probe-result.v1"
    || value.status !== "ok" || value.operation !== ISOLATED_REQUEST.operation
    || value.stage !== "isolated-evidence" || value.servingAllowed !== false
    || value.realDossierDataAllowed !== false || value.manifestId !== manifest.manifestId
    || value.manifestDigest !== bindings.generatedManifestSha256
    || value.deploymentDigest !== bindings.deploymentDigest || value.imageSourceSha !== config.sourceSha
    || canonicalJson(value.phaseBEvidence) !== canonicalJson({ object: config.phaseBObject, sha256: config.phaseBSha256 })) {
    fail("GATEWAY_PROBE_RESULT_INVALID");
  }
  return Object.freeze({
    status: "verified",
    servingAllowed: false,
    realDossierDataUsed: false,
    responseDigest: "sha256:" + sha256Hex(response.body),
    syntheticSequence: validateSyntheticSequence(value.syntheticSequence, manifest),
  });
}

function integerMetricValue(value) {
  const raw = value?.int64Value;
  if (typeof raw !== "string" || !/^[0-9]+$/.test(raw)) fail("MONITORING_VALUE_INVALID");
  const parsed = BigInt(raw);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) fail("MONITORING_VALUE_INVALID");
  return Number(parsed);
}

export function validateMonitoringTimeSeries(payload, { projectId, region, serviceName }) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)
    || (payload.nextPageToken !== undefined && payload.nextPageToken !== "")
    || !Array.isArray(payload.timeSeries) || payload.timeSeries.length !== 2) {
    fail("MONITORING_RESPONSE_INVALID");
  }
  const seriesByState = new Map();
  for (const series of payload.timeSeries) {
    const state = series?.metric?.labels?.state;
    const resourceLabels = series?.resource?.labels;
    if (series?.metric?.type !== MONITORING_METRIC || series?.resource?.type !== MONITORING_RESOURCE
      || !MONITORING_STATES.includes(state) || seriesByState.has(state)
      || resourceLabels?.project_id !== projectId || resourceLabels?.location !== region
      || resourceLabels?.service_name !== serviceName || !Array.isArray(series.points) || series.points.length < 1) {
      fail("MONITORING_RESPONSE_INVALID");
    }
    const points = new Map();
    for (const point of series.points) {
      const rawTime = point?.interval?.endTime;
      const timeMs = Date.parse(rawTime || "");
      if (!Number.isFinite(timeMs) || points.has(timeMs)) fail("MONITORING_RESPONSE_INVALID");
      points.set(timeMs, integerMetricValue(point.value));
    }
    seriesByState.set(state, points);
  }
  if (MONITORING_STATES.some((state) => !seriesByState.has(state))) fail("MONITORING_STATE_SERIES_INCOMPLETE");
  const timestamps = [...seriesByState.get("active").keys()]
    .filter((timeMs) => seriesByState.get("idle").has(timeMs)).sort((left, right) => left - right);
  if (timestamps.length < 1) fail("MONITORING_ALIGNED_SAMPLE_MISSING");
  const latestAlignedTimeMs = timestamps.at(-1);
  for (const state of MONITORING_STATES) {
    const latestStateTimeMs = Math.max(...seriesByState.get(state).keys());
    if (latestStateTimeMs !== latestAlignedTimeMs) fail("MONITORING_ALIGNED_SAMPLE_MISSING");
  }
  return Object.freeze(timestamps.map((timeMs) => Object.freeze({
    timeMs,
    timestamp: new Date(timeMs).toISOString(),
    active: seriesByState.get("active").get(timeMs),
    idle: seriesByState.get("idle").get(timeMs),
    total: seriesByState.get("active").get(timeMs) + seriesByState.get("idle").get(timeMs),
  })));
}

export function validateScaleToZeroBaseline({
  baseline,
  baselineObservedAtMs,
  baselineQueryEndMs = baselineObservedAtMs,
}) {
  const baselineSamples = [...baseline];
  const baselineSample = baselineSamples.at(-1);
  if (!Number.isFinite(baselineObservedAtMs) || !Number.isFinite(baselineQueryEndMs)
    || !baselineSample || baselineQueryEndMs > baselineObservedAtMs || baselineSample.timeMs > baselineQueryEndMs
    || baselineObservedAtMs - baselineSample.timeMs > MONITORING_FRESHNESS_MS
    || baselineSample.active !== 0 || baselineSample.idle !== 0 || baselineSample.total !== 0) {
    fail("SCALE_TO_ZERO_BASELINE_NOT_PROVEN");
  }
  return baselineSample;
}

export function validateScaleRecoveryObservations({ baseline, recovery, baselineObservedAtMs,
  baselineQueryEndMs = baselineObservedAtMs, triggerStartedAtMs, recoveryObservedAtMs }) {
  const recoverySamples = [...recovery];
  const baselineSample = validateScaleToZeroBaseline({ baseline, baselineObservedAtMs, baselineQueryEndMs });
  const recoveryAfterTrigger = recoverySamples.filter((sample) => sample.timeMs >= triggerStartedAtMs).at(-1);
  if (!recoveryAfterTrigger || recoveryAfterTrigger.timeMs > recoveryObservedAtMs
    || recoveryObservedAtMs - recoveryAfterTrigger.timeMs > MONITORING_FRESHNESS_MS
    || recoveryAfterTrigger.active < 1 || recoveryAfterTrigger.total < 1) {
    fail("SCALE_FROM_ZERO_RECOVERY_NOT_PROVEN");
  }
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.scale-recovery-observation.v1",
    metricType: MONITORING_METRIC,
    resourceType: MONITORING_RESOURCE,
    baseline: Object.freeze({ timestamp: baselineSample.timestamp, active: 0, idle: 0, total: 0 }),
    recovery: Object.freeze({
      timestamp: recoveryAfterTrigger.timestamp,
      active: recoveryAfterTrigger.active,
      idle: recoveryAfterTrigger.idle,
      total: recoveryAfterTrigger.total,
    }),
    monitoringVisibilityWaitMs: MONITORING_VISIBILITY_WAIT_MS,
  });
}

function decodeBase64Url(value, code) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) fail(code);
  let bytes;
  try { bytes = Buffer.from(value, "base64url"); } catch (error) { fail(code, error); }
  if (bytes.toString("base64url") !== value) fail(code);
  return bytes;
}

export function decodeHmacSecret(value, {
  allocator = (encoded) => Buffer.from(encoded, "base64url"),
} = {}) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) fail("HMAC_SECRET_INVALID");
  let bytes;
  try {
    bytes = allocator(value);
    if (!Buffer.isBuffer(bytes) || bytes.toString("base64url") !== value
      || bytes.length < 32 || bytes.length > 96) {
      fail("HMAC_SECRET_INVALID");
    }
    return bytes;
  } catch {
    if (Buffer.isBuffer(bytes)) bytes.fill(0);
    fail("HMAC_SECRET_INVALID");
  }
}

export function validateMetadataIdentityToken(token, audience, nowMs, minimumLifetimeMs = GLOBAL_DEADLINE_MS) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) fail("METADATA_IDENTITY_TOKEN_INVALID");
  let header;
  let payload;
  try {
    header = JSON.parse(decodeBase64Url(parts[0], "METADATA_IDENTITY_TOKEN_INVALID").toString("utf8"));
    payload = JSON.parse(decodeBase64Url(parts[1], "METADATA_IDENTITY_TOKEN_INVALID").toString("utf8"));
  } catch (error) {
    if (error instanceof RuntimeEvidenceError) throw error;
    fail("METADATA_IDENTITY_TOKEN_INVALID", error);
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  if (!header || typeof header !== "object" || header.alg === "none" || typeof header.alg !== "string"
    || !["accounts.google.com", "https://accounts.google.com"].includes(payload?.iss)
    || typeof payload?.sub !== "string" || !/^[0-9]{6,32}$/.test(payload.sub)
    || payload.aud !== audience || !Number.isSafeInteger(payload.exp)
    || payload.exp * 1000 < nowMs + minimumLifetimeMs + 60_000
    || (payload.iat !== undefined && (!Number.isSafeInteger(payload.iat) || payload.iat > nowSeconds + 30))) {
    fail("METADATA_IDENTITY_TOKEN_INVALID");
  }
  return Object.freeze({ audience, expiresAt: new Date(payload.exp * 1000).toISOString() });
}

export function requestBytes(url, { method = "GET", headers = {}, body = undefined, signal, timeoutMs = 30_000,
  maximumBytes = 2_097_152, lookup = undefined } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const parsed = url instanceof URL ? url : new URL(url);
    const implementation = parsed.protocol === "https:" ? httpsRequest : httpRequest;
    let tlsObservation;
    let settled = false;
    let absoluteTimer;
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(absoluteTimer);
      callback(value);
    };
    const request = implementation(parsed, {
      method,
      headers,
      signal,
      timeout: timeoutMs,
      lookup,
      agent: false,
      ...(parsed.protocol === "https:" ? {
        rejectUnauthorized: true,
        servername: parsed.hostname,
        minVersion: "TLSv1.3",
      } : {}),
    }, (response) => {
      const chunks = [];
      let length = 0;
      response.on("data", (chunk) => {
        length += chunk.length;
        if (length > maximumBytes) request.destroy(new RuntimeEvidenceError("HTTP_RESPONSE_TOO_LARGE"));
        else chunks.push(Buffer.from(chunk));
      });
      response.once("end", () => settle(resolvePromise, {
        status: response.statusCode || 0,
        headers: response.headers,
        body: Buffer.concat(chunks),
        tls: tlsObservation,
      }));
      response.once("error", (error) => settle(rejectPromise, error));
      response.once("aborted", () => settle(rejectPromise, new RuntimeEvidenceError("HTTP_RESPONSE_ABORTED")));
    });
    request.once("socket", (socket) => {
      if (parsed.protocol !== "https:") return;
      socket.once("secureConnect", () => {
        const certificate = socket.getPeerCertificate(true);
        const rawCertificateSha256 = Buffer.isBuffer(certificate?.raw)
          ? createHash("sha256").update(certificate.raw).digest("hex") : "";
        tlsObservation = {
          authorized: socket.authorized === true,
          authorizationError: socket.authorizationError || null,
          protocol: socket.getProtocol(),
          remoteAddress: socket.remoteAddress,
          fingerprint256: certificate?.fingerprint256,
          rawCertificateSha256,
          sanVerified: checkServerIdentity(parsed.hostname, certificate) === undefined,
        };
      });
    });
    request.once("timeout", () => request.destroy(new RuntimeEvidenceError("HTTP_REQUEST_TIMEOUT")));
    request.once("error", (error) => settle(rejectPromise, error));
    absoluteTimer = setTimeout(
      () => request.destroy(new RuntimeEvidenceError("HTTP_REQUEST_TIMEOUT")),
      timeoutMs,
    );
    absoluteTimer.unref?.();
    if (body !== undefined) request.end(body);
    else request.end();
  });
}

function metadataHeaders() {
  return Object.freeze({ "Metadata-Flavor": "Google" });
}

async function metadataGet(path, { signal, maximumBytes = 1_048_576 } = {}) {
  const response = await requestBytes(`http://metadata.google.internal${path}`, {
    headers: metadataHeaders(),
    signal,
    timeoutMs: 10_000,
    maximumBytes,
  });
  if (response.status !== 200 || String(response.headers["metadata-flavor"] || "").toLowerCase() !== "google") {
    fail("METADATA_REQUEST_FAILED");
  }
  return response.body;
}

export function validateMetadataAccessToken(access) {
  if (access?.token_type !== "Bearer" || typeof access.access_token !== "string"
    || access.access_token.length < 20 || access.access_token.length > 4096
    || !/^[A-Za-z0-9._~+/-]+=*$/u.test(access.access_token)
    || !Number.isSafeInteger(access.expires_in)
    || access.expires_in < MINIMUM_ACCESS_TOKEN_LIFETIME_SECONDS
    || access.expires_in > MAXIMUM_ACCESS_TOKEN_LIFETIME_SECONDS) {
    fail("METADATA_ACCESS_TOKEN_INVALID");
  }
  return Object.freeze({
    accessToken: access.access_token,
    expiresInSeconds: access.expires_in,
  });
}

async function obtainMetadataAccessToken({ signal }) {
  const accessBytes = await metadataGet(
    "/computeMetadata/v1/instance/service-accounts/default/token",
    { signal, maximumBytes: 32_768 },
  );
  return validateMetadataAccessToken(parseJsonBytes(accessBytes, "METADATA_ACCESS_TOKEN_INVALID"));
}

async function obtainMetadataCredentials({ audience, signal, nowMs }) {
  const [identityBytes, access] = await Promise.all([
    metadataGet(`/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}&format=full`, {
      signal, maximumBytes: 32_768,
    }),
    obtainMetadataAccessToken({ signal }),
  ]);
  const identityToken = identityBytes.toString("utf8").trim();
  const identity = validateMetadataIdentityToken(identityToken, audience, nowMs, GLOBAL_DEADLINE_MS);
  return Object.freeze({ identityToken, identity, accessToken: access.accessToken });
}

function bearerHeaders(token, extra = {}) {
  return { authorization: "Bearer " + token, ...extra };
}

export async function readExactGcsObject({ reference, accessToken, signal, transport = requestBytes,
  maximumBytes = 4_194_304 }) {
  const baseUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(reference.bucket)}/o/${encodeURIComponent(reference.name)}`;
  const metadataResponse = await transport(baseUrl, {
    headers: bearerHeaders(accessToken),
    signal,
    maximumBytes: 65_536,
  });
  if (metadataResponse.status !== 200) fail("GCS_EXACT_OBJECT_METADATA_FAILED");
  const metadata = parseJsonBytes(metadataResponse.body, "GCS_EXACT_OBJECT_METADATA_INVALID");
  if (metadata?.bucket !== reference.bucket || metadata?.name !== reference.name
    || typeof metadata.generation !== "string" || !/^[1-9][0-9]*$/.test(metadata.generation)) {
    fail("GCS_EXACT_OBJECT_METADATA_INVALID");
  }
  const query = new URLSearchParams({
    generation: metadata.generation,
    ifGenerationMatch: metadata.generation,
    alt: "media",
  });
  const mediaResponse = await transport(`${baseUrl}?${query}`, {
    headers: bearerHeaders(accessToken),
    signal,
    maximumBytes,
  });
  if (mediaResponse.status !== 200) fail("GCS_EXACT_OBJECT_READ_FAILED");
  const bytes = Buffer.from(mediaResponse.body);
  return Object.freeze({
    object: `${reference.object}#${metadata.generation}`,
    generation: metadata.generation,
    bytes,
    bytesSha256: sha256Hex(bytes),
  });
}

async function readExactGcsGeneration(reference, accessToken, signal) {
  const query = new URLSearchParams({ generation: reference.generation, ifGenerationMatch: reference.generation, alt: "media" });
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(reference.bucket)}/o/${encodeURIComponent(reference.name)}?${query}`;
  const response = await requestBytes(url, { headers: bearerHeaders(accessToken), signal, maximumBytes: 4_194_304 });
  if (response.status !== 200) fail("GCS_GENERATION_READ_FAILED");
  return response.body;
}

function gcsUploadUrl(bucket, name) {
  const query = new URLSearchParams({ uploadType: "media", name, ifGenerationMatch: "0" });
  return `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?${query}`;
}

async function createGcsObjectCreateOnly({ bucket, name, bytes, accessToken, signal, transport = requestBytes }) {
  return await transport(gcsUploadUrl(bucket, name), {
    method: "POST",
    headers: bearerHeaders(accessToken, {
      "content-type": "application/json; charset=utf-8",
      "content-length": String(bytes.length),
    }),
    body: bytes,
    signal,
    maximumBytes: 1_048_576,
  });
}

function parseCreatedGcsObject(response, bucket, name) {
  if (response.status !== 200) fail("GCS_CREATE_ONLY_FAILED");
  const value = parseJsonBytes(response.body, "GCS_CREATE_RESPONSE_INVALID");
  if (value?.bucket !== bucket || value?.name !== name || typeof value.generation !== "string"
    || !/^[1-9][0-9]*$/.test(value.generation)) {
    fail("GCS_CREATE_RESPONSE_INVALID");
  }
  return value.generation;
}

async function readGcsObjectGeneration({ bucket, name, generation, accessToken, signal, transport = requestBytes }) {
  const query = new URLSearchParams({ generation, ifGenerationMatch: generation, alt: "media" });
  const response = await transport(
    `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}?${query}`,
    { headers: bearerHeaders(accessToken), signal, maximumBytes: 1_048_576 },
  );
  if (response.status !== 200) fail("GCS_CAS_READ_FAILED");
  return response.body;
}

async function deleteGcsGeneration({ bucket, name, generation, accessToken, signal, transport = requestBytes }) {
  const query = new URLSearchParams({ generation, ifGenerationMatch: generation });
  return await transport(
    `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}?${query}`,
    { method: "DELETE", headers: bearerHeaders(accessToken), signal, maximumBytes: 65_536 },
  );
}

async function describeLiveGcsObject({ bucket, name, accessToken, signal, transport = requestBytes }) {
  return await transport(
    `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`,
    { headers: bearerHeaders(accessToken), signal, maximumBytes: 65_536 },
  );
}

export async function runGcsCasProbe({ config, accessToken, signal, randomBytesImplementation = randomBytes,
  transport = requestBytes, cleanupSignalFactory = () => AbortSignal.timeout(10_000) }) {
  const nonce = randomBytesImplementation(24).toString("base64url");
  const prefix = `private-ai-evidence/synthetic/v1/${config.sourceSha}/${config.executionName}`;
  const name = `${prefix}/${nonce}.json`;
  if (!safeObjectName(name)) fail("GCS_CAS_OBJECT_INVALID");
  const value = {
    schemaVersion: "azylgo.private-ai.synthetic-gcs-cas.v1",
    synthetic: true,
    realDossierDataUsed: false,
    sourceSha: config.sourceSha,
    executionNameSha256: sha256Hex(config.executionName),
  };
  const bytes = Buffer.from(canonicalJson(value) + "\n");
  const createdGenerations = [];
  const deletedGenerations = new Set();
  try {
    const created = await createGcsObjectCreateOnly({
      bucket: config.casBucket, name, bytes, accessToken, signal, transport,
    });
    const generation = parseCreatedGcsObject(created, config.casBucket, name);
    createdGenerations.push(generation);
    const read = await readGcsObjectGeneration({
      bucket: config.casBucket, name, generation, accessToken, signal, transport,
    });
    if (!read.equals(bytes)) fail("GCS_CAS_READ_MISMATCH");
    const conflict = await createGcsObjectCreateOnly({
      bucket: config.casBucket, name, bytes, accessToken, signal, transport,
    });
    if (conflict.status !== 412) {
      if (conflict.status === 200) {
        const conflictingGeneration = parseCreatedGcsObject(conflict, config.casBucket, name);
        if (!createdGenerations.includes(conflictingGeneration)) createdGenerations.push(conflictingGeneration);
      }
      fail("GCS_CAS_CONFLICT_NOT_ENFORCED");
    }
    const removal = await deleteGcsGeneration({
      bucket: config.casBucket, name, generation, accessToken, signal, transport,
    });
    if (![200, 204].includes(removal.status)) fail("GCS_CAS_CLEANUP_FAILED");
    deletedGenerations.add(generation);
    const absent = await describeLiveGcsObject({
      bucket: config.casBucket, name, accessToken, signal, transport,
    });
    if (absent.status !== 404) fail("GCS_CAS_CLEANUP_NOT_VERIFIED");
    return Object.freeze({
      schemaVersion: "azylgo.private-ai.gcs-cas-evidence.v1",
      status: "verified",
      prefix,
      objectNameSha256: sha256Hex(name),
      generation,
      contentSha256: sha256Hex(bytes),
      createOnlyConflictStatus: 412,
      cleanupVerified: true,
      realDossierDataUsed: false,
    });
  } finally {
    for (const generation of createdGenerations) {
      if (deletedGenerations.has(generation)) continue;
      try {
        let cleanupSignal;
        try {
          const candidate = cleanupSignalFactory();
          if (candidate instanceof AbortSignal && candidate !== signal && candidate.aborted === false) {
            cleanupSignal = candidate;
          }
        } catch {}
        if (cleanupSignal === undefined) cleanupSignal = AbortSignal.timeout(10_000);
        await deleteGcsGeneration({
          bucket: config.casBucket, name, generation, accessToken, signal: cleanupSignal, transport,
        });
      } catch {}
    }
  }
}

function monitoringUrl({ config, startMs, endMs }) {
  const filter = [
    `metric.type = "${MONITORING_METRIC}"`,
    `resource.type = "${MONITORING_RESOURCE}"`,
    `resource.labels.service_name = "${config.gatewayService}"`,
    `resource.labels.location = "${config.region}"`,
  ].join(" AND ");
  const query = new URLSearchParams({
    filter,
    "interval.startTime": new Date(startMs).toISOString(),
    "interval.endTime": new Date(endMs).toISOString(),
    view: "FULL",
    pageSize: "1000",
    "aggregation.alignmentPeriod": "60s",
    "aggregation.perSeriesAligner": "ALIGN_MAX",
    "aggregation.crossSeriesReducer": "REDUCE_SUM",
  });
  for (const field of [
    "metric.labels.state", "resource.labels.project_id", "resource.labels.service_name", "resource.labels.location",
  ]) {
    query.append("aggregation.groupByFields", field);
  }
  return `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(config.projectId)}/timeSeries?${query}`;
}

export async function observeInstanceCount({ config, accessToken, startMs, endMs, signal }) {
  const response = await requestBytes(monitoringUrl({ config, startMs, endMs }), {
    headers: bearerHeaders(accessToken), signal, maximumBytes: 4_194_304,
  });
  if (response.status !== 200) fail("MONITORING_API_UNAVAILABLE");
  return validateMonitoringTimeSeries(parseJsonBytes(response.body, "MONITORING_RESPONSE_INVALID"), {
    projectId: config.projectId,
    region: config.region,
    serviceName: config.gatewayService,
  });
}

function pinnedLookup(address) {
  return (_hostname, options, callback) => {
    if (options?.all) callback(null, [{ address, family: 4 }]);
    else callback(null, address, 4);
  };
}

function resolveDns(hostname) {
  return new Promise((resolvePromise, rejectPromise) => {
    dnsLookupCallback(hostname, { all: true, family: 4, verbatim: true }, (error, addresses) => {
      if (error) rejectPromise(error);
      else resolvePromise(addresses);
    });
  });
}

function authenticatedHeaders({ secret, timestamp, nonce, body, contentType = "application/json" }) {
  const digest = bodySha256(body);
  const signature = signAuthenticatedRequest(secret, {
    method: "POST",
    path: ISOLATED_PROBE_PATH,
    timestamp,
    nonce,
    bodyDigest: digest,
  });
  return {
    "content-type": contentType,
    "content-length": String(body.length),
    "x-azylgo-auth-version": HMAC_AUTH_VERSION,
    "x-azylgo-auth-timestamp": String(timestamp),
    "x-azylgo-auth-nonce": nonce,
    "x-azylgo-body-sha256": digest,
    "x-azylgo-signature": signature,
  };
}

async function gatewayRequest({ config, identityToken, address, method, headers = {}, body, signal,
  timeoutMs = GATEWAY_PRIMARY_TIMEOUT_MS }) {
  return await requestBytes(config.privateOrigin.origin + ISOLATED_PROBE_PATH, {
    method,
    headers: {
      "x-serverless-authorization": "Bearer " + identityToken,
      ...headers,
    },
    body,
    signal,
    timeoutMs,
    maximumBytes: 4_194_304,
    lookup: pinnedLookup(address),
  });
}

export async function runGatewayChecks({ config, bindings, manifest, secret, identityToken, addresses, signal,
  now = () => Date.now(), randomBytesImplementation = randomBytes }) {
  const address = addresses[0];
  const body = Buffer.from(canonicalJson(ISOLATED_REQUEST));
  const runtimeTriggerStartedAtMs = now();
  const listener = await gatewayRequest({
    config, identityToken, address, method: "GET", signal, timeoutMs: GATEWAY_LISTENER_TIMEOUT_MS,
  });
  parseProblem(listener, 503, "ISOLATED_EVIDENCE_SERVING_DISABLED");
  const tls = validateTlsObservation(listener.tls, addresses);

  const staleTimestamp = Math.floor(now() / 1000) - 600;
  const staleNonce = randomBytesImplementation(32).toString("base64url");
  const stale = await gatewayRequest({
    config,
    identityToken,
    address,
    method: "POST",
    headers: authenticatedHeaders({ secret, timestamp: staleTimestamp, nonce: staleNonce, body }),
    body,
    signal,
    timeoutMs: GATEWAY_REJECTION_TIMEOUT_MS,
  });
  validateTlsObservation(stale.tls, addresses, tls.observedFingerprintSha256);
  const pastClockSkew = parseProblem(stale, 401, "REQUEST_CLOCK_SKEW");

  const futureTimestamp = Math.floor(now() / 1000) + 600;
  const futureNonce = randomBytesImplementation(32).toString("base64url");
  const future = await gatewayRequest({
    config,
    identityToken,
    address,
    method: "POST",
    headers: authenticatedHeaders({ secret, timestamp: futureTimestamp, nonce: futureNonce, body }),
    body,
    signal,
    timeoutMs: GATEWAY_REJECTION_TIMEOUT_MS,
  });
  validateTlsObservation(future.tls, addresses, tls.observedFingerprintSha256);
  const futureClockSkew = parseProblem(future, 401, "REQUEST_CLOCK_SKEW");

  const replayTimestamp = Math.floor(now() / 1000);
  const replayNonce = randomBytesImplementation(32).toString("base64url");
  const replayHeaders = authenticatedHeaders({
    secret, timestamp: replayTimestamp, nonce: replayNonce, body, contentType: "text/plain",
  });
  const replaySeed = await gatewayRequest({
    config, identityToken, address, method: "POST", headers: replayHeaders, body, signal,
    timeoutMs: GATEWAY_REJECTION_TIMEOUT_MS,
  });
  validateTlsObservation(replaySeed.tls, addresses, tls.observedFingerprintSha256);
  parseProblem(replaySeed, 415, "CONTENT_TYPE_REQUIRED");
  const replay = await gatewayRequest({
    config, identityToken, address, method: "POST", headers: replayHeaders, body, signal,
    timeoutMs: GATEWAY_REJECTION_TIMEOUT_MS,
  });
  validateTlsObservation(replay.tls, addresses, tls.observedFingerprintSha256);
  const replayRejection = parseProblem(replay, 409, "REQUEST_REPLAY_DETECTED");

  const primaryStartedAtMs = now();
  const primaryTimestamp = Math.floor(primaryStartedAtMs / 1000);
  const primaryNonce = randomBytesImplementation(32).toString("base64url");
  const primary = await gatewayRequest({
    config,
    identityToken,
    address,
    method: "POST",
    headers: authenticatedHeaders({ secret, timestamp: primaryTimestamp, nonce: primaryNonce, body }),
    body,
    signal,
  });
  validateTlsObservation(primary.tls, addresses, tls.observedFingerprintSha256);
  return Object.freeze({
    runtimeTriggerStartedAtMs,
    primaryStartedAtMs,
    tls,
    listener: Object.freeze({
      status: listener.status,
      runtimeListenerReachedBeforeHmacMinted: true,
      ordinaryServingRejected: true,
    }),
    clockSkew: Object.freeze({ past: pastClockSkew, future: futureClockSkew }),
    replay: Object.freeze({
      ...replayRejection,
      scope: "same-runtime-process",
      resetSafeReplayProtectionClaimed: false,
    }),
    result: validateGatewayProbeResult(primary, { config, bindings, manifest }),
  });
}

function egressReachabilityAttempt(target, { signal, timeoutMs = 5_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const parsed = new URL(target.url);
    const request = httpsRequest(parsed, {
      method: "GET",
      signal,
      timeout: timeoutMs,
      rejectUnauthorized: true,
      servername: parsed.hostname,
      minVersion: "TLSv1.3",
    });
    let settled = false;
    const settle = (connectionEstablished, outcome) => {
      if (settled) return;
      settled = true;
      request.destroy();
      resolvePromise(Object.freeze({ id: target.id, connectionEstablished, outcome }));
    };
    request.once("socket", (socket) => socket.once("connect", () => settle(true, "network-error")));
    request.once("response", (response) => {
      response.destroy();
      settle(true, "network-error");
    });
    request.once("timeout", () => settle(false, "timeout"));
    request.once("error", (error) => {
      if (settled) return;
      if (signal?.aborted || error?.name === "AbortError") rejectPromise(signal?.reason || error);
      else if (["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL"].includes(error?.code)) settle(false, "dns-error");
      else settle(false, "network-error");
    });
    request.end();
  });
}

export async function runEgressReachabilityObservation({ signal, attempt = egressReachabilityAttempt }) {
  if (signal?.aborted) throw signal.reason || new RuntimeEvidenceError("GLOBAL_DEADLINE_EXCEEDED");
  const results = await Promise.all(EGRESS_REACHABILITY_TARGETS.map((target) => attempt(target, { signal })));
  const outcomes = new Set(["timeout", "dns-error", "network-error"]);
  if (results.length !== EGRESS_REACHABILITY_TARGETS.length || results.some((item, index) => !exactKeys(item, [
    "id", "connectionEstablished", "outcome",
  ]) || item.id !== EGRESS_REACHABILITY_TARGETS[index].id || typeof item.connectionEstablished !== "boolean"
    || !outcomes.has(item.outcome))) {
    fail("EGRESS_REACHABILITY_OBSERVATION_INVALID");
  }
  if (results.some((item) => item.connectionEstablished)) fail("OUTBOUND_CONNECTION_OBSERVED");
  const targets = results.map((item) => Object.freeze({
    id: item.id,
    connectionEstablished: false,
    outcome: item.outcome,
  }));
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.egress-reachability-observation.v1",
    status: "observed",
    coverage: "fixed-target-single-attempt",
    attemptsPerTarget: 1,
    targets: Object.freeze(targets),
    hostedAiConnectionObserved: false,
    generalInternetConnectionObserved: false,
    networkPolicyEnforcementClaimed: false,
  });
}

function globalAbortSignal(deadlineMs) {
  return AbortSignal.timeout(deadlineMs);
}

function sleep(milliseconds, signal) {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(resolvePromise, milliseconds);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      rejectPromise(signal.reason || new RuntimeEvidenceError("GLOBAL_DEADLINE_EXCEEDED"));
    }, { once: true });
  });
}

export async function uploadCanonicalEvidence({ config, evidence, accessToken, signal, transport = requestBytes }) {
  const bytes = Buffer.from(canonicalJson(evidence) + "\n");
  const response = await createGcsObjectCreateOnly({
    bucket: config.output.bucket,
    name: config.output.name,
    bytes,
    accessToken,
    signal,
    transport,
  });
  const generation = parseCreatedGcsObject(response, config.output.bucket, config.output.name);
  const readback = await readGcsObjectGeneration({
    bucket: config.output.bucket,
    name: config.output.name,
    generation,
    accessToken,
    signal,
    transport,
  });
  if (!readback.equals(bytes)) fail("EVIDENCE_UPLOAD_READBACK_MISMATCH");
  return Object.freeze({
    object: `${config.output.object}#${generation}`,
    sha256: sha256Hex(bytes),
    generation,
  });
}

function assertBeforeDeadline(signal) {
  if (signal.aborted) fail("GLOBAL_DEADLINE_EXCEEDED", signal.reason);
}

function assertBaselineWaitBudget({ signal, nowMs, globalDeadlineAtMs, baselineDeadlineAtMs }) {
  assertBeforeDeadline(signal);
  if (!Number.isFinite(nowMs) || nowMs >= globalDeadlineAtMs) fail("GLOBAL_DEADLINE_EXCEEDED");
  if (nowMs >= baselineDeadlineAtMs) fail("SCALE_TO_ZERO_BASELINE_NOT_PROVEN");
}

export async function waitForScaleToZeroBaseline({
  config,
  signal,
  globalDeadlineAtMs,
  obtainAccessToken = obtainMetadataAccessToken,
  observe = observeInstanceCount,
  sleep: sleepImplementation = sleep,
  now = () => Date.now(),
}) {
  const waitStartedAtMs = now();
  if (!Number.isFinite(waitStartedAtMs) || !Number.isFinite(globalDeadlineAtMs)) {
    fail("GLOBAL_DEADLINE_EXCEEDED");
  }
  const baselineDeadlineAtMs = Math.min(
    waitStartedAtMs + SCALE_TO_ZERO_BASELINE_WAIT_MS,
    globalDeadlineAtMs - POST_BASELINE_DEADLINE_RESERVE_MS,
  );
  while (true) {
    assertBaselineWaitBudget({ signal, nowMs: now(), globalDeadlineAtMs, baselineDeadlineAtMs });
    let access;
    try {
      access = await obtainAccessToken({ signal });
    } catch (error) {
      if (signal.aborted) fail("GLOBAL_DEADLINE_EXCEEDED", signal.reason || error);
      assertBaselineWaitBudget({ signal, nowMs: now(), globalDeadlineAtMs, baselineDeadlineAtMs });
      throw error;
    }
    const queryEndMs = now();
    assertBaselineWaitBudget({ signal, nowMs: queryEndMs, globalDeadlineAtMs, baselineDeadlineAtMs });
    let baseline;
    try {
      baseline = await observe({
        config,
        accessToken: access.accessToken,
        startMs: queryEndMs - MONITORING_LOOKBACK_MS,
        endMs: queryEndMs,
        signal,
      });
    } catch (error) {
      if (signal.aborted) fail("GLOBAL_DEADLINE_EXCEEDED", signal.reason || error);
      assertBaselineWaitBudget({ signal, nowMs: now(), globalDeadlineAtMs, baselineDeadlineAtMs });
      throw error;
    }
    const baselineObservedAtMs = now();
    assertBaselineWaitBudget({ signal, nowMs: baselineObservedAtMs, globalDeadlineAtMs, baselineDeadlineAtMs });
    try {
      validateScaleToZeroBaseline({ baseline, baselineObservedAtMs, baselineQueryEndMs: queryEndMs });
      return Object.freeze({ baseline, baselineObservedAtMs, baselineQueryEndMs: queryEndMs });
    } catch (error) {
      if (error?.code !== "SCALE_TO_ZERO_BASELINE_NOT_PROVEN") throw error;
    }
    const beforeSleepMs = now();
    assertBaselineWaitBudget({ signal, nowMs: beforeSleepMs, globalDeadlineAtMs, baselineDeadlineAtMs });
    const waitMs = Math.min(SCALE_TO_ZERO_BASELINE_POLL_MS, baselineDeadlineAtMs - beforeSleepMs);
    try {
      await sleepImplementation(waitMs, signal);
    } catch (error) {
      if (signal.aborted) fail("GLOBAL_DEADLINE_EXCEEDED", signal.reason || error);
      assertBaselineWaitBudget({ signal, nowMs: now(), globalDeadlineAtMs, baselineDeadlineAtMs });
      throw error;
    }
  }
}

function defaultDependencies() {
  return Object.freeze({
    readFile,
    decodeHmacSecret,
    resolveDns,
    obtainMetadataCredentials,
    obtainMetadataAccessToken,
    readExactGcsObject,
    readExactGcsGeneration,
    observeInstanceCount,
    runGatewayChecks,
    runGcsCasProbe,
    runEgressReachabilityObservation,
    uploadCanonicalEvidence,
    sleep,
    now: () => Date.now(),
    signal: globalAbortSignal(GLOBAL_DEADLINE_MS),
  });
}

export async function runRuntimeEvidenceProbe({ environment = process.env, dependencies = {} } = {}) {
  const config = validateEvidenceEnvironment(environment);
  const deps = { ...defaultDependencies(), ...dependencies };
  const startedAtMs = deps.now();
  const globalDeadlineAtMs = startedAtMs + GLOBAL_DEADLINE_MS;
  const signal = deps.signal;
  assertBeforeDeadline(signal);
  let secret;
  try {
    const secretText = await deps.readFile(resolve(config.hmacSecretPath), "utf8");
    const encodedSecret = String(secretText).trim();
    secret = deps.decodeHmacSecret(encodedSecret);
    if (!Buffer.isBuffer(secret) || secret.length < 32 || secret.length > 96) fail("HMAC_SECRET_INVALID");
    const credentials = await deps.obtainMetadataCredentials({
      audience: config.privateOrigin.origin,
      signal,
      nowMs: deps.now(),
    });
    const [launchRead, manifestRead, profileRead, phaseBBytes] = await Promise.all([
      deps.readExactGcsObject({
        reference: config.launch,
        accessToken: credentials.accessToken,
        signal,
        maximumBytes: 65_536,
      }),
      deps.readExactGcsObject({
        reference: config.candidateManifest,
        accessToken: credentials.accessToken,
        signal,
      }),
      deps.readExactGcsObject({
        reference: config.candidateProfile,
        accessToken: credentials.accessToken,
        signal,
      }),
      deps.readExactGcsGeneration(config.phaseB, credentials.accessToken, signal),
    ]);
    const launchDescriptor = parseJsonBytes(launchRead.bytes, "LAUNCH_DESCRIPTOR_JSON_INVALID");
    const launch = validateLaunchDescriptor({
      config,
      descriptor: launchDescriptor,
      descriptorBytes: launchRead.bytes,
      object: launchRead.object,
    });
    const manifest = parseJsonBytes(manifestRead.bytes, "CANDIDATE_MANIFEST_JSON_INVALID");
    const profile = parseJsonBytes(profileRead.bytes, "CANDIDATE_PROFILE_JSON_INVALID");
    const phaseB = parseJsonBytes(phaseBBytes, "PHASE_B_JSON_INVALID");
    const bindings = validateReleaseBindings({ config, manifest, profile, phaseB, phaseBBytes });
    await waitForScaleToZeroBaseline({
      config,
      signal,
      globalDeadlineAtMs,
      obtainAccessToken: deps.obtainMetadataAccessToken,
      observe: deps.observeInstanceCount,
      sleep: deps.sleep,
      now: deps.now,
    });
    assertBeforeDeadline(signal);
    const [dnsRecords, casAccess] = await Promise.all([
      deps.resolveDns(config.privateOrigin.hostname),
      deps.obtainMetadataAccessToken({ signal }),
    ]);
    const addresses = validatePrivateDnsAddresses(dnsRecords);
    const { baseline, baselineQueryEndMs } = await waitForScaleToZeroBaseline({
      config,
      signal,
      globalDeadlineAtMs,
      obtainAccessToken: deps.obtainMetadataAccessToken,
      observe: deps.observeInstanceCount,
      sleep: deps.sleep,
      now: deps.now,
    });
    validateScaleToZeroBaseline({
      baseline,
      baselineObservedAtMs: deps.now(),
      baselineQueryEndMs,
    });
    const gatewayPromise = deps.runGatewayChecks({
      config,
      bindings,
      manifest,
      secret,
      identityToken: credentials.identityToken,
      addresses,
      signal,
      now: deps.now,
    });
    const [gateway, cas, egressReachabilityObservation] = await Promise.all([
      gatewayPromise,
      deps.runGcsCasProbe({ config, accessToken: casAccess.accessToken, signal }),
      deps.runEgressReachabilityObservation({ signal }),
    ]);
    const recoveryNotBeforeMs = gateway.runtimeTriggerStartedAtMs + MONITORING_VISIBILITY_WAIT_MS;
    const waitMs = Math.max(0, recoveryNotBeforeMs - deps.now());
    await deps.sleep(waitMs, signal);
    const recoveryAccess = await deps.obtainMetadataAccessToken({ signal });
    const recoveryObservedAtMs = deps.now();
    const recovery = await deps.observeInstanceCount({
      config,
      accessToken: recoveryAccess.accessToken,
      startMs: gateway.runtimeTriggerStartedAtMs - 60_000,
      endMs: recoveryObservedAtMs,
      signal,
    });
    const scaleRecovery = validateScaleRecoveryObservations({
      baseline,
      recovery,
      baselineObservedAtMs: gateway.runtimeTriggerStartedAtMs,
      baselineQueryEndMs,
      triggerStartedAtMs: gateway.runtimeTriggerStartedAtMs,
      recoveryObservedAtMs,
    });
    assertBeforeDeadline(signal);
    const checksCompletedAtMs = deps.now();
    if (checksCompletedAtMs < startedAtMs || checksCompletedAtMs > globalDeadlineAtMs) {
      fail("GLOBAL_DEADLINE_EXCEEDED");
    }
    const evidence = {
      schemaVersion: RUNTIME_EVIDENCE_SCHEMA,
      status: "verified",
      activationAllowedByThisRecordAlone: false,
      servingAllowed: false,
      realDossierDataUsed: false,
      release: {
        sourceSha: config.sourceSha,
        candidateManifestSha256: config.candidateManifestSha256,
        generatedManifestSha256: bindings.generatedManifestSha256,
        candidateProfileSha256: config.candidateProfileSha256,
        launchDescriptor: {
          object: launch.object,
          bytesSha256: launch.bytesSha256,
          savedPlanSha256: launch.savedPlanSha256,
        },
        phaseBEvidence: { object: config.phaseBObject, sha256: config.phaseBSha256 },
        terraformPlanBinding: {
          sha256: launch.savedPlanSha256,
          appliedTopologyVerifiedByThisRecord: false,
        },
        expectedRegion: config.region,
        expectedPrivateOrigin: config.privateOrigin.origin,
      },
      execution: {
        resourceType: "cloud-run-job",
        executionNameSha256: sha256Hex(config.executionName),
        taskIndex: config.taskIndex,
        taskAttempt: config.taskAttempt,
        taskCount: config.taskCount,
        automaticRetryCount: 0,
        globalDeadlineMs: GLOBAL_DEADLINE_MS,
        startedAt: new Date(startedAtMs).toISOString(),
        checksCompletedAt: new Date(checksCompletedAtMs).toISOString(),
      },
      metadataIdentity: {
        obtainedFromMetadataServer: true,
        audience: credentials.identity.audience,
        expiresAt: credentials.identity.expiresAt,
        presentedToPrivateOrigin: true,
        platformEnforcementClaimed: false,
      },
      privateOrigin: {
        dns: {
          allAddressesRfc1918: true,
          addressCount: addresses.length,
          addressSetDigest: "sha256:" + canonicalSha(addresses),
        },
        tls: gateway.tls,
        listener: gateway.listener,
      },
      authenticatedGateway: {
        exactPath: ISOLATED_PROBE_PATH,
        exactMethod: "POST",
        hmacVersion: HMAC_AUTH_VERSION,
        result: gateway.result,
        replayRejection: gateway.replay,
        clockSkewRejection: gateway.clockSkew,
      },
      restrictedGcsGenerationCas: cas,
      egressReachabilityObservation,
      scaleRecovery,
    };
    const uploadAccess = await deps.obtainMetadataAccessToken({ signal });
    const uploaded = await deps.uploadCanonicalEvidence({
      config,
      evidence,
      accessToken: uploadAccess.accessToken,
      signal,
    });
    assertBeforeDeadline(signal);
    const completedAtMs = deps.now();
    if (!(startedAtMs <= checksCompletedAtMs && checksCompletedAtMs <= completedAtMs
      && completedAtMs <= globalDeadlineAtMs)) {
      fail("GLOBAL_DEADLINE_EXCEEDED");
    }
    return Object.freeze({
      schemaVersion: RUNTIME_EVIDENCE_RECEIPT_SCHEMA,
      status: "ok",
      evidenceObject: uploaded.object,
      evidenceSha256: uploaded.sha256,
      sourceSha: config.sourceSha,
      activationAllowedByThisRecordAlone: false,
      servingAllowed: false,
      realDossierDataUsed: false,
      completedAt: new Date(completedAtMs).toISOString(),
    });
  } finally {
    if (Buffer.isBuffer(secret)) secret.fill(0);
  }
}

async function main() {
  try {
    const receipt = await runRuntimeEvidenceProbe();
    process.stdout.write(canonicalJson(receipt) + "\n");
  } catch (error) {
    const code = typeof error?.code === "string" && /^[A-Z0-9_.:-]{3,180}$/.test(error.code)
      ? error.code : "RUNTIME_EVIDENCE_PROBE_FAILED";
    process.stderr.write(canonicalJson({ status: "failed", code }) + "\n");
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

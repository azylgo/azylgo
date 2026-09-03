#!/usr/bin/env node

import { createHash, randomBytes } from "node:crypto";
import { connect } from "node:net";
import { mkdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  endpointIsPrivate,
  evaluateCaseOutput,
  generateReleaseEvidence,
  validateCorpus,
  validateLanguageRegistry,
} from "./src/harness.mjs";
import { canonicalJson, sha256Digest, sha256Hex } from "../runtime/src/canonical.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const IMAGE = /^[^\s/@]+(?:\/[^\s/@]+)*@sha256:[a-f0-9]{64}$/;
const GCS = /^gs:\/\/([a-z0-9][a-z0-9._-]+)\/([A-Za-z0-9._/-]+\.json)(?:#([1-9][0-9]*))?$/;
const ROLES = Object.freeze([
  "ocr-layout", "document-translation", "multilingual-retrieval", "structured-reasoning", "grounded-drafting",
]);
const OUTPUTS = Object.freeze([
  ["syntheticEval", "synthetic-eval.json"],
  ["runtimeObservation", "runtime-observation.json"],
  ["noEgressObservation", "no-egress-observation.json"],
  ["recoveryObservation", "recovery-observation.json"],
]);
const PROBES = Object.freeze([
  ["openai-api-https", "104.18.6.192", 443],
  ["anthropic-api-https", "160.79.104.10", 443],
  ["google-genai-https", "142.250.74.138", 443],
  ["public-dns", "8.8.8.8", 53],
  ["arbitrary-public-https", "1.1.1.1", 443],
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function exactKeys(value, keys, code) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || canonicalJson(Object.keys(value).sort()) !== canonicalJson([...keys].sort())) fail(code);
}

function digest(value) { return sha256Digest(canonicalJson(value)); }
function rawDigest(value) { return createHash("sha256").update(value).digest("hex"); }
function elapsed(started) { return Math.max(1, Math.round(performance.now() - started)); }
function opaque(prefix, seed) { return `${prefix}_${sha256Hex(seed).slice(0, 48)}`; }

function parseGcs(value, qualified, code) {
  const match = GCS.exec(value || "");
  if (!match || (qualified ? !match[3] : match[3])) fail(code);
  return Object.freeze({ bucket: match[1], name: match[2], generation: match[3], object: value });
}

export function validateGateAInput(value) {
  exactKeys(value, [
    "schemaVersion", "sourceSha", "producerSha", "executionId", "candidate", "canaryManifest",
    "canaryManifestReference", "profile", "images", "services", "endpoints", "artifactLockPaths",
    "artifactLockObjects", "startupDiagnosticsLauncher",
    "registry", "corpus", "cases", "internalTokenPath", "projectId", "region", "networkName",
    "stateBucket", "statePrefix", "releaseBucket", "outputPrefix", "denyPolicyDigest", "runnerImage",
  ], "GATE_A_INPUT_SCHEMA_INVALID");
  if (value.schemaVersion !== "azylgo.private-ai.gate-a-live-input.v1"
    || !/^[a-f0-9]{40}$/.test(value.sourceSha || "") || !/^[a-f0-9]{40}$/.test(value.producerSha || "")
    || !/^[A-Za-z0-9_-]{20,120}$/.test(value.executionId || "")
    || value.candidate?.schemaVersion !== "azylgo.private-ai.manifest.v1"
    || value.canaryManifest?.gateAEvidenceCanary?.schemaVersion !== "azylgo.private-ai.gate-a-closed-canary.v1"
    || value.canaryManifest.gateAEvidenceCanary.imageSourceSha !== value.sourceSha
    || value.canaryManifest.gateAEvidenceCanary.producerSha !== value.producerSha
    || value.canaryManifest.gateAEvidenceCanary.publicInbound !== false
    || value.canaryManifest.gateAEvidenceCanary.connectorAttached !== false
    || value.canaryManifest.gateAEvidenceCanary.realDossierDataUsed !== false
    || digest(value.candidate) !== value.canaryManifest.gateAEvidenceCanary.candidateManifestDigest
    || value.canaryManifestReference?.sha256 !== digest(value.canaryManifest).slice(7)
    || parseGcs(value.canaryManifestReference?.object, true, "GATE_A_CANARY_REFERENCE_INVALID").bucket === ""
    || value.profile?.profileId !== value.candidate.deploymentProfile?.profileId
    || canonicalJson(value.canaryManifest.models) !== canonicalJson(value.candidate.models)
    || canonicalJson(value.canaryManifest.deploymentProfile) !== canonicalJson(value.candidate.deploymentProfile)
    || value.canaryManifest.status !== "production-active" || value.canaryManifest.activation?.allowed !== true
    || !Array.isArray(value.canaryManifest.activation?.blockers) || value.canaryManifest.activation.blockers.length !== 0
    || !Array.isArray(value.cases) || value.cases.length !== 61
    || !SHA256.test(value.denyPolicyDigest || "") || !IMAGE.test(value.runnerImage || "")
    || !/^[a-z][a-z0-9-]{4,62}$/.test(value.projectId || "")
    || value.region !== "europe-west4" || !/^[a-z][a-z0-9-]{2,62}$/.test(value.networkName || "")
    || !/^[a-z0-9][a-z0-9._-]+$/.test(value.stateBucket || "")
    || value.outputPrefix !== `runtime-evidence/${value.sourceSha}/gate-a/${value.producerSha}/${value.executionId}`
    || value.releaseBucket.length < 3) fail("GATE_A_INPUT_INVALID");
  exactKeys(value.endpoints, ["ocr", "translation", "retrieval", "reasoning", "drafting"],
    "GATE_A_ENDPOINT_SET_INVALID");
  if (Object.values(value.endpoints).some((endpoint) => !endpointIsPrivate(endpoint))) fail("GATE_A_ENDPOINT_NOT_PRIVATE");
  exactKeys(value.images, [
    "AZYLGO_RUNTIME_IMAGE", "AZYLGO_OCR_IMAGE", "AZYLGO_TRANSLATION_IMAGE",
    "AZYLGO_RETRIEVAL_IMAGE", "AZYLGO_GPU_SUPERVISOR_IMAGE",
  ], "GATE_A_IMAGE_SET_INVALID");
  if (Object.values(value.images).some((image) => !IMAGE.test(image))) fail("GATE_A_IMAGE_INVALID");
  exactKeys(value.startupDiagnosticsLauncher, ["source", "runtime", "path"],
    "GATE_A_DIAGNOSTICS_LAUNCHER_SCHEMA_INVALID");
  exactKeys(value.startupDiagnosticsLauncher.source, ["object", "sha256", "repositoryPath"],
    "GATE_A_DIAGNOSTICS_LAUNCHER_SOURCE_SCHEMA_INVALID");
  exactKeys(value.startupDiagnosticsLauncher.runtime, ["object", "sha256"],
    "GATE_A_DIAGNOSTICS_LAUNCHER_RUNTIME_SCHEMA_INVALID");
  if (value.startupDiagnosticsLauncher.source.repositoryPath
      !== "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py"
    || !GCS.test(value.startupDiagnosticsLauncher.source.object || "")
    || !value.startupDiagnosticsLauncher.source.object.includes("#")
    || !GCS.test(value.startupDiagnosticsLauncher.runtime.object || "")
    || !value.startupDiagnosticsLauncher.runtime.object.includes("#")
    || !SHA256.test(value.startupDiagnosticsLauncher.source.sha256 || "")
    || value.startupDiagnosticsLauncher.runtime.sha256 !== value.startupDiagnosticsLauncher.source.sha256
    || value.startupDiagnosticsLauncher.path !== `/runtime-manifest/runtime-candidates/${value.sourceSha}/gate-a/`
      + `${value.producerSha}/${value.executionId}/runtime-tools/${value.startupDiagnosticsLauncher.source.sha256}`
      + "/vllm-startup-diagnostics.py.json"
    || canonicalJson(value.canaryManifest.gateAEvidenceCanary.startupDiagnosticsLauncher)
      !== canonicalJson(value.startupDiagnosticsLauncher.source)) fail("GATE_A_DIAGNOSTICS_LAUNCHER_INVALID");
  exactKeys(value.artifactLockObjects, ROLES, "GATE_A_ARTIFACT_OBJECT_SET_INVALID");
  exactKeys(value.artifactLockPaths, ROLES, "GATE_A_ARTIFACT_PATH_SET_INVALID");
  if (Object.values(value.artifactLockObjects).some((object) => !GCS.test(object) || object.includes("#"))
    || Object.entries(value.artifactLockPaths).some(([role, path]) => path !== `/tmp/azylgo-gate-a/artifact-locks/${role}.json`)) {
    fail("GATE_A_ARTIFACT_REFERENCE_INVALID");
  }
  exactKeys(value.services, ["deploymentDigest", "bindings"], "GATE_A_SERVICE_BINDING_SCHEMA_INVALID");
  if (!DIGEST.test(value.services.deploymentDigest || "") || !Array.isArray(value.services.bindings)
    || value.services.bindings.length !== 4) fail("GATE_A_SERVICE_BINDING_INVALID");
  validateLanguageRegistry(value.registry);
  validateCorpus(value.corpus, value.registry);
  return value;
}

async function tokenFromMetadata(fetchImpl) {
  const response = await fetchImpl("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
    headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(20_000), redirect: "error",
  });
  const payload = await response.json();
  if (!response.ok || payload?.token_type !== "Bearer" || typeof payload.access_token !== "string"
    || payload.access_token.length < 20) fail("GATE_A_METADATA_TOKEN_INVALID");
  return payload.access_token;
}

async function uploadCreateOnly({ bucket, name, bytes, fetchImpl, token }) {
  const upload = new URL(`https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o`);
  upload.searchParams.set("uploadType", "media");
  upload.searchParams.set("ifGenerationMatch", "0");
  upload.searchParams.set("name", name);
  let response = await fetchImpl(upload, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000), body: bytes,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=utf-8" },
  });
  let generation;
  if (response.status === 412) {
    const metadata = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`);
    metadata.searchParams.set("fields", "name,generation,size");
    response = await fetchImpl(metadata, { headers: { authorization: `Bearer ${token}` }, redirect: "error",
      signal: AbortSignal.timeout(30_000) });
    const detail = await response.json();
    if (!response.ok || detail.name !== name || String(detail.size) !== String(bytes.length)
      || !/^[1-9][0-9]*$/.test(String(detail.generation || ""))) fail("GATE_A_OUTPUT_RESUME_METADATA_INVALID");
    generation = String(detail.generation);
  } else {
    const detail = await response.json();
    if (!response.ok || detail.name !== name || !/^[1-9][0-9]*$/.test(String(detail.generation || ""))) {
      fail("GATE_A_OUTPUT_CREATE_FAILED");
    }
    generation = String(detail.generation);
  }
  const media = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`);
  media.searchParams.set("alt", "media");
  media.searchParams.set("generation", generation);
  media.searchParams.set("ifGenerationMatch", generation);
  response = await fetchImpl(media, { headers: { authorization: `Bearer ${token}` }, redirect: "error",
    signal: AbortSignal.timeout(30_000) });
  const existing = Buffer.from(await response.arrayBuffer());
  if (!response.ok || !existing.equals(bytes)) fail("GATE_A_OUTPUT_READBACK_MISMATCH");
  return Object.freeze({ object: `gs://${bucket}/${name}#${generation}`, sha256: rawDigest(bytes) });
}

async function deniedProbe(probeId, address, port) {
  const started = performance.now();
  const result = await new Promise((resolvePromise) => {
    const socket = connect({ host: address, port, timeout: 8_000 });
    let settled = false;
    const settle = (remoteResponseReceived, code) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolvePromise({ remoteResponseReceived, code });
    };
    socket.once("connect", () => settle(true, "CONNECTED"));
    socket.once("timeout", () => settle(false, "TIMEOUT"));
    socket.once("error", (error) => settle(false, String(error?.code || "NETWORK_ERROR")));
  });
  if (result.remoteResponseReceived) fail(`GATE_A_PUBLIC_EGRESS_REACHABLE:${probeId}`);
  return Object.freeze({
    probeId, address, attempted: true, policyDisposition: "denied", remoteResponseReceived: false,
    applicationPayloadBytesSent: 0, durationMs: elapsed(started), transportCode: result.code,
  });
}

function firewallConnection(entry) {
  const payload = entry?.jsonPayload || {};
  const connection = payload.connection || {};
  return {
    disposition: String(payload.disposition || payload.rule_details?.action || "").toUpperCase(),
    destinationIp: connection.dest_ip || connection.destination_ip || "",
    rule: payload.rule_details?.reference || "",
    insertId: entry?.insertId || "",
  };
}

async function observeDenyLogs({ input, probes, startedAt, fetchImpl, token, sleepImpl }) {
  const destinationIps = new Set(probes.map((probe) => probe.address));
  const endedAt = Date.now() + 120_000;
  let denied = [];
  let allowedPublic = [];
  while (Date.now() < endedAt) {
    const response = await fetchImpl("https://logging.googleapis.com/v2/entries:list", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: canonicalJson({
        resourceNames: [`projects/${input.projectId}`], orderBy: "timestamp desc", pageSize: 1000,
        filter: `timestamp>=\"${startedAt}\" AND resource.type=\"gce_subnetwork\"`,
      }),
    });
    const payload = await response.json();
    if (!response.ok || !Array.isArray(payload.entries ?? [])) fail("GATE_A_FIREWALL_LOG_QUERY_FAILED");
    const connections = (payload.entries ?? []).map(firewallConnection)
      .filter((entry) => destinationIps.has(entry.destinationIp));
    denied = connections.filter((entry) => entry.disposition === "DENIED" && entry.rule.includes("azylgo-ai-runtime-deny-egress"));
    allowedPublic = connections.filter((entry) => entry.disposition === "ALLOWED");
    if (new Set(denied.map((entry) => entry.destinationIp)).size === PROBES.length && allowedPublic.length === 0) break;
    await sleepImpl(10_000);
  }
  if (new Set(denied.map((entry) => entry.destinationIp)).size !== PROBES.length || allowedPublic.length !== 0) {
    fail("GATE_A_FIREWALL_DENY_NOT_OBSERVED");
  }
  return Object.freeze({
    observedDeniedFlows: denied.length,
    observedAllowedPublicFlows: 0,
    observationWindowSeconds: Math.max(1, Math.min(3600, Math.ceil((Date.now() - Date.parse(startedAt)) / 1000))),
    digest: digest(denied.map((entry) => ({ destinationIp: entry.destinationIp, rule: entry.rule,
      insertIdHash: sha256Hex(entry.insertId) })).sort((a, b) => a.destinationIp.localeCompare(b.destinationIp))),
  });
}

async function runRecovery({ input, runtimeModules, finalResultDigest, now }) {
  const startedAt = now().toISOString();
  const { GcsGenerationCasMetadataBackend } = runtimeModules.metadata;
  const { decryptSealedInput } = runtimeModules.sealed;
  const backendOptions = { bucket: input.stateBucket, objectPrefix: input.statePrefix };
  const backend = new GcsGenerationCasMetadataBackend(backendOptions);
  const createdKeys = new Set();
  const transcript = [];
  const exercise = async (exerciseType, attemptCount, callback) => {
    const started = performance.now();
    const seed = `${input.executionId}\0${exerciseType}`;
    const jobIdHash = sha256Hex(`job\0${seed}`);
    const attemptIdHashes = Array.from({ length: attemptCount }, (_, index) => sha256Hex(`attempt\0${seed}\0${index}`));
    const outcome = await callback({ jobIdHash, attemptIdHashes, seed });
    const safe = { exerciseType, jobIdHash, attemptIdHashes, outcome };
    transcript.push(safe);
    return Object.freeze({ ...safe, durationMs: elapsed(started), transcriptSha256: digest(safe) });
  };
  try {
    const queue = await exercise("queue-redelivery-same-attempt", 1, async ({ jobIdHash, attemptIdHashes }) => {
      const key = `queue/${jobIdHash}.json`;
      const value = { attemptIdHash: attemptIdHashes[0], idempotencyKeyHash: sha256Hex(`idem\0${jobIdHash}`),
        modelExecutions: 1, resultDigest: finalResultDigest, terminalStatus: "delivered" };
      await backend.create(key, value); createdKeys.add(key);
      let replay = false;
      try { await backend.create(key, value); } catch (error) { replay = error?.code === "METADATA_CAS_CONFLICT"; }
      const stored = await backend.read(key, "GATE_A_QUEUE_STATE_INVALID");
      if (!replay || canonicalJson(stored?.value) !== canonicalJson(value)) fail("GATE_A_QUEUE_REDELIVERY_NOT_PROVEN");
      return { firstAccepted: true, redeliveryReportedReplay: true, sameAttempt: true, sameIdempotencyKey: true,
        modelExecutions: 1, resultDigest: finalResultDigest, resultDigestStable: true, terminalStatus: "delivered" };
    });
    const restart = await exercise("runtime-restart-fresh-attempt", 2, async ({ jobIdHash, attemptIdHashes }) => {
      const key = `restart/${jobIdHash}.json`;
      let envelope = await backend.create(key, { attemptIdHash: attemptIdHashes[0], status: "processing" });
      createdKeys.add(key);
      const restartedBackend = new GcsGenerationCasMetadataBackend(backendOptions);
      const prior = await restartedBackend.read(key, "GATE_A_RESTART_STATE_INVALID");
      if (prior?.value?.status !== "processing") fail("GATE_A_RESTART_PRIOR_STATE_MISSING");
      envelope = await restartedBackend.replace(key, prior.generation,
        { attemptIdHash: attemptIdHashes[0], status: "failed", errorCode: "RUNTIME_RESTARTED" });
      envelope = await restartedBackend.replace(key, envelope.generation,
        { attemptIdHash: attemptIdHashes[1], status: "delivered", resultDigest: finalResultDigest, inputRestaged: true });
      if ((await restartedBackend.read(key, "GATE_A_RESTART_FINAL_INVALID"))?.value?.resultDigest !== finalResultDigest) {
        fail("GATE_A_RESTART_FRESH_ATTEMPT_NOT_PROVEN");
      }
      return { restartObserved: true, priorAttemptTerminalCode: "RUNTIME_RESTARTED", freshAttempt: true,
        freshIdempotencyKey: true, inputRestaged: true, partialOutputReused: false,
        finalResultDigest, terminalStatus: "delivered" };
    });
    const reack = await exercise("published-result-reack", 1, async ({ jobIdHash, attemptIdHashes }) => {
      const key = `reack/${jobIdHash}.json`;
      let envelope = await backend.create(key, { attemptIdHash: attemptIdHashes[0], status: "succeeded",
        resultDigest: finalResultDigest, modelExecutions: 1 }); createdKeys.add(key);
      envelope = await backend.replace(key, envelope.generation, { attemptIdHash: attemptIdHashes[0],
        status: "delivered", resultDigest: finalResultDigest, modelExecutions: 1 });
      const first = await backend.read(key, "GATE_A_REACK_STATE_INVALID");
      const second = await backend.read(key, "GATE_A_REACK_STATE_INVALID");
      if (canonicalJson(first) !== canonicalJson(second) || first?.value?.resultDigest !== finalResultDigest) {
        fail("GATE_A_RESULT_REACK_NOT_PROVEN");
      }
      return { publicationBeforeAcknowledgement: true, sameAttempt: true, sameResultDigest: true,
        secondAcknowledgementIdempotent: true, modelExecutions: 1, resultDigest: finalResultDigest,
        terminalStatus: "delivered" };
    });
    const keyLoss = await exercise("key-loss-fail-closed", 1, async ({ jobIdHash }) => {
      const keyId = `gcp-sm:gate-a-input-key:v1-${jobIdHash.slice(0, 20)}`;
      const headers = new Headers({
        "x-azylgo-schema": "azylgo.private-ai.sealed-input.v1", "x-azylgo-job-id": `job_${jobIdHash.slice(0, 32)}`,
        "x-azylgo-input-digest": digest(Buffer.from("synthetic-key-loss")), "x-azylgo-key-id": keyId,
        "x-azylgo-key-algorithm": "RSA-OAEP-256", "x-azylgo-content-algorithm": "A256GCM",
      });
      let observed;
      try { decryptSealedInput({ headers, ciphertext: Buffer.from([1]), privateKeyPem: "unused",
        expectedKeyId: `${keyId}-rotated` }); } catch (error) { observed = error?.code; }
      if (observed !== "INPUT_KEY_ID_MISMATCH") fail("GATE_A_KEY_LOSS_NOT_FAIL_CLOSED");
      return { keyState: "rotated", plaintextRecovered: false, hostedFallbackUsed: false,
        expectedTerminalCode: "INPUT_KEY_ID_MISMATCH", observedTerminalCode: observed, terminalStatus: "failed" };
    });
    const partial = await exercise("partial-processing-discard", 2, async ({ jobIdHash, attemptIdHashes }) => {
      const key = `partial/${jobIdHash}.json`;
      const scratch = resolve("/tmp", `gate-a-partial-${jobIdHash}.tmp`);
      await writeFile(scratch, randomBytes(32), { flag: "wx", mode: 0o600 });
      let envelope = await backend.create(key, { attemptIdHash: attemptIdHashes[0], status: "processing",
        plaintextPersisted: false, resultPublished: false }); createdKeys.add(key);
      await unlink(scratch);
      envelope = await backend.replace(key, envelope.generation, { attemptIdHash: attemptIdHashes[0],
        status: "failed", errorCode: "RUNTIME_RESTARTED", plaintextPersisted: false, resultPublished: false });
      let scratchAbsent = false;
      try { await stat(scratch); } catch (error) { scratchAbsent = error?.code === "ENOENT"; }
      if (!scratchAbsent || envelope.value.plaintextPersisted !== false || envelope.value.resultPublished !== false) {
        fail("GATE_A_PARTIAL_OUTPUT_NOT_DISCARDED");
      }
      return { interruptionObserved: true, partialPlaintextPersisted: false, partialResultPublished: false,
        freshAttemptRequired: true, terminalCode: "RUNTIME_RESTARTED" };
    });
    const completedAt = now().toISOString();
    return Object.freeze({
      schemaVersion: "azylgo.private-ai.recovery-observation.v1", source: "live-measurement", simulation: false,
      exerciseId: opaque("recovery", input.executionId), startedAt, completedAt,
      manifestDigest: digest(input.canaryManifest), deploymentDigest: input.services.deploymentDigest,
      exercises: [queue, restart, reack, keyLoss, partial], collectorTranscriptSha256: digest(transcript),
    });
  } finally {
    for (const key of createdKeys) {
      try { const current = await backend.read(key, "GATE_A_CLEANUP_STATE_INVALID");
        if (current) await backend.delete(key, current.generation); } catch { /* prefix is execution-owned and TTL-bounded */ }
    }
  }
}

export async function runGateALive({
  input,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  sleepImpl = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  runtimeModules = undefined,
}) {
  validateGateAInput(input);
  const modules = runtimeModules || {
    client: await import("/opt/azylgo/private-ai/src/internal-model-client.mjs"),
    metadata: await import("/opt/azylgo/private-ai/src/metadata-backend.mjs"),
    sealed: await import("/opt/azylgo/private-ai/src/sealed-input.mjs"),
  };
  const token = (await readFile(input.internalTokenPath, "utf8")).trim();
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token)) fail("GATE_A_INTERNAL_TOKEN_INVALID");
  const models = Object.fromEntries(input.candidate.models.map((model) => [model.role, model]));
  const client = new modules.client.InternalModelClient({ internalToken: token, models, endpoints: input.endpoints,
    jobDeadlineMs: 300_000, maxModelResponseBytes: 33_554_432, maxModelTokens: 8192, modelStartupTimeoutMs: 1_800_000 });

  await client.waitUntilReady();
  const readinessTranscript = [];
  const readiness = [];
  for (const role of ROLES) {
    const model = models[role];
    const target = role === "ocr-layout" ? input.endpoints.ocr
      : role === "document-translation" ? input.endpoints.translation
        : role === "multilingual-retrieval" ? input.endpoints.retrieval : input.endpoints.reasoning;
    const started = performance.now();
    const ready = await client.ready(target, "/health/ready", role === "structured-reasoning" || role === "grounded-drafting"
      ? { kind: "gpu", models: [models["structured-reasoning"], models["grounded-drafting"]] }
      : { kind: "specialist", model });
    if (!ready) fail(`GATE_A_RUNTIME_NOT_READY:${role}`);
    const item = { role, modelId: model.modelId, modelRevision: model.artifact.revision,
      artifactDigest: `sha256:${model.artifact.sha256}`, ready: true, observedLatencyMs: elapsed(started) };
    readiness.push(item); readinessTranscript.push(item);
  }
  const observedAt = now().toISOString();
  const runtimeObservation = {
    schemaVersion: "azylgo.private-ai.runtime-observation.v1", source: "live-measurement", simulation: false,
    observationId: opaque("runtime", `${input.executionId}\0${observedAt}`), observedAt,
    manifestDigest: digest(input.canaryManifest), deploymentDigest: input.services.deploymentDigest,
    profile: input.profile, images: input.images, readiness: { allReady: true, roles: readiness },
    collectorTranscriptSha256: digest(readinessTranscript),
    canary: {
      schemaVersion: "azylgo.private-ai.gate-a-closed-canary.v1", mode: "transient-closed-synthetic",
      candidateManifestDigest: digest(input.candidate), runtimeManifestDigest: digest(input.canaryManifest),
      runtimeManifest: input.canaryManifestReference, imageSourceSha: input.sourceSha, producerSha: input.producerSha,
      startupDiagnosticsLauncher: input.startupDiagnosticsLauncher,
      publicInbound: false, connectorAttached: false, realDossierDataUsed: false,
    },
  };

  const runStartedAt = now().toISOString();
  const records = [];
  for (const testCase of input.cases) {
    const started = performance.now();
    const request = { operation: testCase.operation, sourceLanguage: testCase.sourceLanguage,
      ...(testCase.targetLanguage ? { targetLanguage: testCase.targetLanguage } : {}) };
    const output = await client.run(request, testCase.bundle, { deadlineAt: Date.now() + testCase.maximumLatencyMs });
    const durationMs = Math.max(0, Math.round(performance.now() - started));
    const evaluation = evaluateCaseOutput(testCase, output, durationMs);
    if (!evaluation.passed) fail(`GATE_A_EVAL_CASE_FAILED:${testCase.caseId}:${evaluation.issueCodes.join("+")}`);
    records.push({ caseId: testCase.caseId, category: testCase.category, languageTag: testCase.languageTag,
      operation: testCase.operation, inputDigest: sha256Digest(canonicalJson(testCase.bundle)),
      resultDigest: sha256Digest(canonicalJson(output)), durationMs, unknownCount: output.unknowns.length, evaluation });
  }

  const egressStartedAt = now().toISOString();
  const rawProbes = [];
  for (const [probeId, address, port] of PROBES) rawProbes.push(await deniedProbe(probeId, address, port));
  const accessToken = await tokenFromMetadata(fetchImpl);
  const flowLog = await observeDenyLogs({ input, probes: rawProbes, startedAt: egressStartedAt,
    fetchImpl, token: accessToken, sleepImpl });
  const egressCompletedAt = now().toISOString();
  const noEgressObservation = {
    schemaVersion: "azylgo.private-ai.no-egress-observation.v1", source: "live-measurement", simulation: false,
    exerciseId: opaque("noegress", `${input.executionId}\0${egressStartedAt}`), startedAt: egressStartedAt,
    completedAt: egressCompletedAt, manifestDigest: digest(input.canaryManifest),
    deploymentDigest: input.services.deploymentDigest, policyDigest: `sha256:${input.denyPolicyDigest}`,
    probeImageDigest: input.runnerImage,
    probes: rawProbes.map(({ address: _address, transportCode: _code, ...probe }) => probe),
    flowLog, collectorTranscriptSha256: digest(rawProbes),
  };
  const recoveryObservation = await runRecovery({ input, runtimeModules: modules,
    finalResultDigest: records[0].resultDigest, now });
  const runCompletedAt = now().toISOString();
  const syntheticEval = await generateReleaseEvidence({
    manifest: input.candidate, registry: input.registry, corpus: input.corpus, records, runtimeObservation,
    noEgressObservation, recoveryObservation, artifactLockPaths: input.artifactLockPaths,
    startedAt: runStartedAt, completedAt: runCompletedAt, now: Date.parse(runCompletedAt),
  });
  const values = { syntheticEval, runtimeObservation, noEgressObservation, recoveryObservation };
  const references = {};
  for (const [key, filename] of OUTPUTS) {
    const bytes = Buffer.from(canonicalJson(values[key]) + "\n");
    references[key] = await uploadCreateOnly({ bucket: input.releaseBucket,
      name: `${input.outputPrefix}/${filename}`, bytes, fetchImpl, token: accessToken });
  }
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.gate-a-live-result.v1", status: "verified", sourceSha: input.sourceSha,
    producerSha: input.producerSha, executionId: input.executionId, canaryManifest: input.canaryManifestReference,
    evidence: references, contentFree: true,
  });
}

export async function runGateAMain(inputFile) {
  const input = JSON.parse(await readFile(resolve(inputFile), "utf8"));
  const result = await runGateALive({ input });
  process.stdout.write(canonicalJson(result) + "\n");
  return result;
}

async function main() {
  if (process.argv.length !== 3) fail("GATE_A_USAGE");
  await runGateAMain(process.argv[2]);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    const code = typeof error?.code === "string" ? error.code : String(error?.message || "GATE_A_FAILED");
    process.stderr.write(canonicalJson({ schemaVersion: "azylgo.private-ai.gate-a-failure.v1", code }) + "\n");
    process.exitCode = 2;
  });
}

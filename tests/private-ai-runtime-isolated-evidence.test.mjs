import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  isolatedEvidenceBlockers,
  validateIsolatedEvidenceManifest,
} from "../private-ai/runtime/src/activation-preflight.mjs";
import { validateRuntimeStageManifest } from "../private-ai/runtime/src/config.mjs";
import { createContentFreeLogger } from "../private-ai/runtime/src/content-free-log.mjs";
import {
  startPrivateAiRuntime,
  waitsForModelsBeforeListening,
} from "../private-ai/runtime/src/main.mjs";
import {
  createIsolatedEvidenceReadinessGate,
  isolatedEvidenceProbeResult,
  validateIsolatedEvidenceProbeRequest,
} from "../private-ai/runtime/src/server.mjs";

const candidateUrl = new URL("../private-ai/model-manifest.candidate.json", import.meta.url);
const sourceSha = "a".repeat(40);
const evidenceObject = `gs://azylgo-release-evidence/phase-b/${sourceSha}/release.json#17`;
const evidenceSha256 = "b".repeat(64);
const syntheticSequence = Object.freeze({
  schemaVersion: "azylgo.private-ai.isolated-synthetic-sequence.v1",
  status: "ok",
  operation: "synthetic-readiness",
  servingAllowed: false,
  realDossierDataUsed: false,
  specialists: [],
  gpu: {},
});

async function isolatedManifest() {
  const manifest = JSON.parse(await readFile(candidateUrl, "utf8"));
  for (const model of manifest.models) {
    const gpu = ["structured-reasoning", "grounded-drafting"].includes(model.role);
    model.runtime.version = "synthetic-runtime-v1";
    model.runtime.quantization ||= "none";
    model.runtime.executionDevice = gpu ? "serial-gpu" : "cpu";
    model.runtime.gpuResidentMiB = gpu ? 16000 : 0;
  }
  manifest.deploymentProfile.evidenceDigest = "c".repeat(64);
  manifest.isolatedEvidence = {
    schemaVersion: "azylgo.private-ai.isolated-evidence-stage.v1",
    mode: "isolated-evidence",
    allowed: true,
    servingAllowed: false,
    realDossierDataAllowed: false,
    imageSourceSha: sourceSha,
    phaseBEvidence: { object: evidenceObject, sha256: evidenceSha256 },
  };
  return manifest;
}

function isolatedEnvironment() {
  return {
    AZYLGO_RUNTIME_STAGE: "isolated-evidence",
    AZYLGO_RUNTIME_ENTRYPOINT: "isolated-evidence-probe",
    AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA: sourceSha,
    AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT: evidenceObject,
    AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256: evidenceSha256,
  };
}

function activeManifest(candidate) {
  const manifest = structuredClone(candidate);
  manifest.status = "production-active";
  manifest.activation = {
    allowed: true,
    blockers: [],
    evidence: Object.fromEntries([
      "licenseReviewDigest", "sbomDigest", "containerSignatureDigest", "syntheticEvalDigest",
      "noEgressTestDigest", "recoveryExerciseDigest", "dpiaApprovalDigest", "independentReviewDigest",
    ].map((name, index) => [name, String(index + 1).repeat(64)])),
  };
  delete manifest.isolatedEvidence;
  return manifest;
}

test("isolated evidence stage is candidate-disabled, non-serving, and exact Phase-B bound", async () => {
  const manifest = await isolatedManifest();
  const environment = isolatedEnvironment();
  assert.deepEqual(isolatedEvidenceBlockers(manifest, {
    imageSourceSha: sourceSha,
    phaseBEvidenceObject: evidenceObject,
    phaseBEvidenceSha256: evidenceSha256,
  }), []);
  const validation = validateRuntimeStageManifest(manifest, environment);
  assert.equal(validation.stage, "isolated-evidence");
  assert.equal(validation.entrypoint, "isolated-evidence-probe");
  assert.equal(validation.allowed, true);
  assert.equal(validation.servingAllowed, false);
  assert.equal(validation.realDossierDataAllowed, false);
  assert.equal(validation.imageSourceSha, sourceSha);
  assert.deepEqual(validation.phaseBEvidence, { object: evidenceObject, sha256: evidenceSha256 });
  assert.match(validation.manifestDigest, /^[a-f0-9]{64}$/);
});

test("isolated evidence stage rejects every missing or byte-mismatched external pin", async () => {
  const manifest = await isolatedManifest();
  const missingEntrypoint = isolatedEnvironment();
  delete missingEntrypoint.AZYLGO_RUNTIME_ENTRYPOINT;
  assert.throws(() => validateRuntimeStageManifest(manifest, missingEntrypoint), {
    code: "ISOLATED_EVIDENCE_ENTRYPOINT_REQUIRED",
  });
  for (const name of [
    "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA",
    "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT",
    "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256",
  ]) {
    const missing = isolatedEnvironment();
    delete missing[name];
    assert.throws(() => validateRuntimeStageManifest(manifest, missing), {
      code: "CONFIG_REQUIRED:" + name,
    });
    const mismatch = isolatedEnvironment();
    mismatch[name] += "x";
    assert.throws(
      () => validateRuntimeStageManifest(manifest, mismatch),
      (error) => error.code === "PRIVATE_AI_ISOLATED_EVIDENCE_BLOCKED"
        && error.blockers.some((code) => code.endsWith("_MISMATCH")),
    );
  }
});

test("isolated evidence manifest rejects serving, real data, mutable objects, and activation drift", async () => {
  const manifest = await isolatedManifest();
  const expected = {
    imageSourceSha: sourceSha,
    phaseBEvidenceObject: evidenceObject,
    phaseBEvidenceSha256: evidenceSha256,
  };
  for (const mutate of [
    (value) => { value.isolatedEvidence.servingAllowed = true; },
    (value) => { value.isolatedEvidence.realDossierDataAllowed = true; },
    (value) => { value.isolatedEvidence.phaseBEvidence.object = evidenceObject.replace(/#17$/, ""); },
    (value) => { value.activation.allowed = true; },
    (value) => { value.activation.blockers = []; },
    (value) => { value.isolatedEvidence.unexpected = true; },
  ]) {
    const invalid = structuredClone(manifest);
    mutate(invalid);
    assert.throws(() => validateIsolatedEvidenceManifest(invalid, expected), {
      code: "PRIVATE_AI_ISOLATED_EVIDENCE_BLOCKED",
    });
  }
});

test("production activation path remains active-only and rejects the isolated entrypoint", async () => {
  const candidate = await isolatedManifest();
  const active = activeManifest(candidate);
  const validation = validateRuntimeStageManifest(active, {
    AZYLGO_RUNTIME_STAGE: "production",
    AZYLGO_RUNTIME_ENTRYPOINT: "application-serving",
  });
  assert.equal(validation.servingAllowed, true);
  assert.equal(validation.stage, "production");
  assert.throws(() => validateRuntimeStageManifest(active, isolatedEnvironment()), {
    code: "PRIVATE_AI_ISOLATED_EVIDENCE_BLOCKED",
  });
  assert.throws(() => validateRuntimeStageManifest(active, {
    AZYLGO_RUNTIME_STAGE: "production",
    AZYLGO_RUNTIME_ENTRYPOINT: "isolated-evidence-probe",
  }), { code: "RUNTIME_ENTRYPOINT_INVALID" });
  assert.throws(() => validateRuntimeStageManifest(candidate, {
    AZYLGO_RUNTIME_STAGE: "production",
    AZYLGO_RUNTIME_ENTRYPOINT: "application-serving",
  }), { code: "PRIVATE_AI_ACTIVATION_BLOCKED" });
});

test("isolated server contract accepts only the explicit synthetic probe and no dossier routes", async () => {
  const manifest = await isolatedManifest();
  const stageValidation = validateRuntimeStageManifest(manifest, isolatedEnvironment());
  const config = {
    runtimeStage: "isolated-evidence",
    servingAllowed: false,
    realDossierDataAllowed: false,
    manifest,
    manifestDigest: stageValidation.manifestDigest,
    deploymentDigest: "d".repeat(64),
    stageValidation,
  };
  const exact = Buffer.from(JSON.stringify({
    schemaVersion: "azylgo.private-ai.isolated-evidence-probe.v1",
    operation: "synthetic-readiness",
  }));
  assert.equal(validateIsolatedEvidenceProbeRequest({
    config, method: "POST", pathname: "/v1/evidence-probe", contentType: "application/json", body: exact,
  }).operation, "synthetic-readiness");
  const result = isolatedEvidenceProbeResult(config, syntheticSequence);
  assert.equal(result.servingAllowed, false);
  assert.equal(result.realDossierDataAllowed, false);
  assert.equal(result.imageSourceSha, sourceSha);
  assert.deepEqual(result.phaseBEvidence, { object: evidenceObject, sha256: evidenceSha256 });

  for (const [method, pathname] of [
    ["GET", "/v1/evidence-probe"],
    ["GET", "/v1/capabilities"],
    ["PUT", "/v1/job-inputs/job_12345678901234567890"],
    ["POST", "/v1/jobs"],
    ["GET", "/v1/jobs/job_12345678901234567890/result"],
  ]) {
    assert.throws(() => validateIsolatedEvidenceProbeRequest({
      config, method, pathname, contentType: "application/json", body: exact,
    }), { code: "ISOLATED_EVIDENCE_SERVING_DISABLED", status: 503 });
  }
  for (const body of [
    {},
    { schemaVersion: "azylgo.private-ai.isolated-evidence-probe.v1", operation: "draft" },
    { ...JSON.parse(exact), dossier: "not-allowed" },
  ]) {
    assert.throws(() => validateIsolatedEvidenceProbeRequest({
      config, method: "POST", pathname: "/v1/evidence-probe", contentType: "application/json", body,
    }), { code: "ISOLATED_EVIDENCE_PROBE_INVALID" });
  }
});

function startupHarness(runtimeStage, logger = undefined) {
  const events = [];
  const config = {
    runtimeStage,
    manifest: { manifestId: `azylgo.private-ai.${runtimeStage}.manifest` },
    healthPort: 9090,
    port: 8443,
    bindHost: "10.0.0.8",
  };
  const store = {
    async initialize() { events.push("store.initialize"); },
    async expireInterruptedJobs() { events.push("store.expire"); return 0; },
  };
  const modelClient = {
    async waitUntilReady() { events.push("models.ready"); },
    async runIsolatedEvidenceProbe() { events.push("models.synthetic"); return syntheticSequence; },
  };
  const servers = { health: { id: "health" }, gateway: { id: "gateway" } };
  return {
    config,
    events,
    modelClient,
    start: () => startPrivateAiRuntime({
      environment: Object.freeze({}),
      logger: logger ?? { emit(name) { events.push(name); } },
      loadConfig: async () => config,
      createStore: () => store,
      createModelClient: () => modelClient,
      createOrchestrator: () => ({ queueDepth: 0 }),
      createServers: () => servers,
      listenServer: async (server) => { events.push(`listen.${server.id}`); },
      closeServer: async (server) => { events.push(`close.${server.id}`); },
      registerSignalHandlers: false,
    }),
  };
}

test("runtime startup emits its stage through the real content-free logger", async () => {
  const lines = [];
  const logger = createContentFreeLogger((line) => lines.push(line));
  const isolated = startupHarness("isolated-evidence", logger);
  const runtime = await isolated.start();
  const started = JSON.parse(lines[0]);
  assert.equal(started.event, "runtime.started");
  assert.equal(started.runtimeStage, "isolated-evidence");
  assert.equal(started.result, "ok");
  assert.throws(
    () => logger.emit("runtime.started", { runtimeStage: "isolated-evidence", arbitraryField: "forbidden" }),
    { code: "UNSAFE_LOG_FIELD" },
  );
  await runtime.shutdown();
});

test("isolated stage listens before model readiness while production still waits", async () => {
  const isolated = startupHarness("isolated-evidence");
  assert.equal(waitsForModelsBeforeListening(isolated.config), false);
  const isolatedRuntime = await isolated.start();
  assert.deepEqual(isolated.events.slice(0, 2), ["listen.health", "listen.gateway"]);
  assert.equal(isolated.events.includes("store.initialize"), false);
  assert.equal(isolated.events.includes("store.expire"), false);
  assert.equal(isolated.events.includes("models.ready"), false);
  await isolatedRuntime.shutdown();

  const production = startupHarness("production");
  assert.equal(waitsForModelsBeforeListening(production.config), true);
  const productionRuntime = await production.start();
  assert.ok(production.events.indexOf("models.ready") < production.events.indexOf("listen.health"));
  assert.ok(production.events.indexOf("models.ready") < production.events.indexOf("listen.gateway"));
  await productionRuntime.shutdown();
});

test("isolated readiness is one bounded sequence and cannot be restarted", async () => {
  let calls = 0;
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const gate = createIsolatedEvidenceReadinessGate({
    async runIsolatedEvidenceProbe() { calls += 1; await waiting; return syntheticSequence; },
  });
  const first = gate();
  assert.equal(calls, 1);
  await assert.rejects(gate(), {
    code: "ISOLATED_EVIDENCE_PROBE_ALREADY_STARTED",
    status: 409,
  });
  release();
  assert.deepEqual(await first, syntheticSequence);
  assert.equal(calls, 1);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import test from "node:test";

import { canonicalJson, sha256Hex } from "../private-ai/runtime/src/canonical.mjs";
import { InternalModelClient } from "../private-ai/runtime/src/internal-model-client.mjs";
import {
  decodeHmacSecret,
  GLOBAL_DEADLINE_MS,
  MONITORING_FRESHNESS_MS,
  MONITORING_VISIBILITY_WAIT_MS,
  SCALE_TO_ZERO_BASELINE_POLL_MS,
  SCALE_TO_ZERO_BASELINE_WAIT_MS,
  parseGenerationQualifiedGcsObject,
  parseUnqualifiedGcsObject,
  readExactGcsObject,
  requestBytes,
  runEgressReachabilityObservation,
  runGcsCasProbe,
  runRuntimeEvidenceProbe,
  uploadCanonicalEvidence,
  waitForScaleToZeroBaseline,
  validateEvidenceEnvironment,
  validateGatewayProbeResult,
  validateLaunchDescriptor,
  validateMetadataAccessToken,
  validateMetadataIdentityToken,
  validateMonitoringTimeSeries,
  validatePrivateDnsAddresses,
  validateReleaseBindings,
  validateScaleToZeroBaseline,
  validateScaleRecoveryObservations,
  validateTlsObservation,
} from "../private-ai/runtime/src/runtime-evidence-probe.mjs";

const sourceSha = "a".repeat(40);
const planSha = "b".repeat(64);
const jobPolicySha = "f".repeat(64);
const phaseBSha = "c".repeat(64);
const phaseBObject = `gs://release-evidence-bucket-123/phase-b/${sourceSha}/evidence.json#900719925474099312345`;
const launchObject = `gs://azylgo-prod-12345-runtime-evidence-launch-eu/runtime-evidence-launch/${sourceSha}/launch.json`;
const candidateManifestObject = "gs://runtime-manifest-bucket-123/releases/generated-manifest.json";
const candidateProfileObject = "gs://runtime-manifest-bucket-123/releases/profile.release.json";
const candidateUrl = new URL("../private-ai/model-manifest.candidate.json", import.meta.url);
const profileUrl = new URL("../private-ai/infra/gcp-cloud-run/profile.release.json", import.meta.url);
const nowMs = Date.parse("2026-09-01T12:00:00.000Z");

async function releaseFixture() {
  const [candidate, profile] = await Promise.all([
    readFile(candidateUrl, "utf8").then(JSON.parse),
    readFile(profileUrl, "utf8").then(JSON.parse),
  ]);
  for (const model of candidate.models) {
    const gpu = ["structured-reasoning", "grounded-drafting"].includes(model.role);
    model.runtime.version = "synthetic-runtime-v1";
    model.runtime.quantization ||= "none";
    model.runtime.executionDevice = gpu ? "serial-gpu" : "cpu";
    model.runtime.gpuResidentMiB = gpu ? 16000 : 0;
  }
  candidate.deploymentProfile.evidenceDigest = "d".repeat(64);
  const candidateManifestSha256 = sha256Hex(canonicalJson(candidate));
  const candidateProfileSha256 = sha256Hex(canonicalJson(profile));
  const manifest = structuredClone(candidate);
  manifest.isolatedEvidence = {
    schemaVersion: "azylgo.private-ai.isolated-evidence-stage.v1",
    mode: "isolated-evidence",
    allowed: true,
    servingAllowed: false,
    realDossierDataAllowed: false,
    imageSourceSha: sourceSha,
    phaseBEvidence: { object: phaseBObject, sha256: phaseBSha },
  };
  const phaseB = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-evidence.v1",
    status: "verified",
    phase: "B",
    activationAllowedByThisRecordAlone: false,
    sourceSha,
    specSha256: "e".repeat(64),
    executionId: "phase-b-test-execution",
    candidate: {
      manifestPath: "/evidence/model-manifest.candidate.json",
      manifestSha256: candidateManifestSha256,
      profilePath: "/evidence/profile.release.json",
      profileSha256: candidateProfileSha256,
      status: "candidate-disabled",
      activationAllowed: false,
    },
    phaseA: {},
    gpuProof: {},
    distributedPreflight: {},
  };
  const phaseBBytes = Buffer.from(canonicalJson(phaseB) + "\n");
  const config = {
    sourceSha,
    candidateManifestSha256,
    candidateProfileSha256,
    phaseBObject,
    phaseBSha256: sha256Hex(phaseBBytes),
    privateOrigin: {
      origin: "https://private-ai-origin.azylgo.pl:8443",
      hostname: "private-ai-origin.azylgo.pl",
      port: 8443,
    },
    region: "europe-west4",
  };
  manifest.isolatedEvidence.phaseBEvidence.sha256 = config.phaseBSha256;
  return { candidate, profile, manifest, phaseB, phaseBBytes, config };
}

async function environmentFixture() {
  const fixture = await releaseFixture();
  const launchDescriptor = {
    schemaVersion: "azylgo.private-ai.runtime-evidence-launch.v1",
    projectId: "azylgo-prod-12345",
    region: "europe-west4",
    sourceSha,
    jobName: "azylgo-private-ai-runtime-evidence",
    jobPolicySha256: jobPolicySha,
    terraform: {
      savedPlanSha256: planSha,
      savedPlanApplied: true,
      provisionResources: true,
      provisionRuntimeCandidate: true,
      activateRuntime: false,
    },
  };
  const launchDescriptorBytes = Buffer.from(canonicalJson(launchDescriptor) + "\n");
  return {
    fixture,
    launchDescriptor,
    launchDescriptorBytes,
    environment: {
      AZYLGO_EVIDENCE_SOURCE_SHA: sourceSha,
      AZYLGO_EVIDENCE_JOB_NAME: "azylgo-private-ai-runtime-evidence",
      AZYLGO_EVIDENCE_JOB_POLICY_SHA256: jobPolicySha,
      AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT: launchObject,
      AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_SHA256: fixture.config.candidateManifestSha256,
      AZYLGO_EVIDENCE_CANDIDATE_PROFILE_SHA256: fixture.config.candidateProfileSha256,
      AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_GCS_OBJECT: candidateManifestObject,
      AZYLGO_EVIDENCE_CANDIDATE_PROFILE_GCS_OBJECT: candidateProfileObject,
      AZYLGO_EVIDENCE_PHASE_B_OBJECT: phaseBObject,
      AZYLGO_EVIDENCE_PHASE_B_SHA256: fixture.config.phaseBSha256,
      AZYLGO_EVIDENCE_PRIVATE_ORIGIN: "https://private-ai-origin.azylgo.pl:8443",
      AZYLGO_EVIDENCE_REGION: "europe-west4",
      AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT:
        `gs://release-evidence-bucket-123/runtime-evidence/${sourceSha}/evidence.json`,
      AZYLGO_EVIDENCE_HMAC_SECRET_PATH: "C:/secrets/hmac",
      AZYLGO_EVIDENCE_PROJECT_ID: "azylgo-prod-12345",
      AZYLGO_EVIDENCE_GATEWAY_SERVICE: "azylgo-private-ai-gateway",
      AZYLGO_EVIDENCE_CAS_BUCKET: "runtime-cas-bucket-123",
      CLOUD_RUN_EXECUTION: "runtime-evidence-execution-001",
      CLOUD_RUN_TASK_INDEX: "0",
      CLOUD_RUN_TASK_ATTEMPT: "0",
      CLOUD_RUN_TASK_COUNT: "1",
    },
  };
}

function assertCode(callback, code) {
  assert.throws(callback, (error) => error?.code === code);
}

function jsonResponse(status, value) {
  return { status, headers: {}, body: Buffer.from(canonicalJson(value)) };
}

function scriptedTransport(steps) {
  let index = 0;
  const calls = [];
  const transport = async (url, options = {}) => {
    if (index >= steps.length) throw new Error(`UNEXPECTED_TRANSPORT_CALL:${url}`);
    const call = { url, options };
    calls.push(call);
    const step = steps[index];
    index += 1;
    return await step(call);
  };
  transport.calls = calls;
  transport.assertDone = () => assert.equal(index, steps.length, "all scripted GCS calls consumed");
  return transport;
}

function sortedQuery(url) {
  return [...new URL(url).searchParams.entries()].sort(([left], [right]) => left.localeCompare(right));
}

function assertGcsRequest(call, { base, method = "GET", query = {}, body }) {
  const parsed = new URL(call.url);
  assert.equal(parsed.origin + parsed.pathname, base);
  assert.deepEqual(sortedQuery(call.url), Object.entries(query).sort(([left], [right]) => left.localeCompare(right)));
  assert.equal(call.options.method || "GET", method);
  assert.equal(call.options.headers.authorization, "Bearer synthetic-access-token");
  if (body !== undefined) {
    assert.deepEqual(call.options.body, body);
    assert.equal(call.options.headers["content-type"], "application/json; charset=utf-8");
    assert.equal(call.options.headers["content-length"], String(body.length));
  }
}

function gcsCasFixture() {
  const config = {
    sourceSha,
    executionName: "runtime-evidence-execution-001",
    casBucket: "runtime-cas-bucket-123",
  };
  const nonceBytes = Buffer.alloc(24, 9);
  const nonce = nonceBytes.toString("base64url");
  const prefix = `private-ai-evidence/synthetic/v1/${sourceSha}/${config.executionName}`;
  const name = `${prefix}/${nonce}.json`;
  const value = {
    schemaVersion: "azylgo.private-ai.synthetic-gcs-cas.v1",
    synthetic: true,
    realDossierDataUsed: false,
    sourceSha,
    executionNameSha256: sha256Hex(config.executionName),
  };
  const bytes = Buffer.from(canonicalJson(value) + "\n");
  const uploadBase = `https://storage.googleapis.com/upload/storage/v1/b/${config.casBucket}/o`;
  const objectBase = `https://storage.googleapis.com/storage/v1/b/${config.casBucket}/o/${encodeURIComponent(name)}`;
  return { config, nonceBytes, prefix, name, bytes, uploadBase, objectBase };
}

function monitoringPayload({ timestamp, active, idle, projectId = "azylgo-prod-12345",
  serviceName = "azylgo-private-ai-gateway", region = "europe-west4" }) {
  return {
    timeSeries: [
      ["active", active],
      ["idle", idle],
    ].map(([state, value]) => ({
      metric: { type: "run.googleapis.com/container/instance_count", labels: { state } },
      resource: {
        type: "cloud_run_revision",
        labels: { project_id: projectId, location: region, service_name: serviceName },
      },
      points: [{ interval: { endTime: new Date(timestamp).toISOString() }, value: { int64Value: String(value) } }],
    })),
  };
}

function syntheticSequence(manifest) {
  const roles = ["ocr-layout", "document-translation", "multilingual-retrieval"];
  const specialists = roles.map((role, index) => {
    const model = manifest.models.find((item) => item.role === role);
    return {
      role,
      modelId: model.modelId,
      modelRevision: model.artifact.revision,
      syntheticResultDigest: "sha256:" + String(index + 1).repeat(64),
    };
  });
  const gpu = manifest.models.find((item) => item.role === "structured-reasoning");
  return {
    schemaVersion: "azylgo.private-ai.isolated-synthetic-sequence.v1",
    status: "ok",
    operation: "synthetic-readiness",
    servingAllowed: false,
    realDossierDataUsed: false,
    specialists,
    gpu: {
      role: "gpu-shared-reasoning-drafting",
      modelId: gpu.modelId,
      modelRevision: gpu.artifact.revision,
      artifactDigest: gpu.artifact.sha256,
      runtimeVersion: "synthetic-vllm-v1",
      syntheticResultDigest: "sha256:" + "4".repeat(64),
    },
  };
}

test("HMAC decoder wipes an allocated Buffer on canonical round-trip mismatch", () => {
  const sentinel = Buffer.alloc(32, 0x5a);
  const encoded = Buffer.alloc(32, 0x6b).toString("base64url");
  let caught;
  try {
    decodeHmacSecret(encoded, { allocator: () => sentinel });
  } catch (error) {
    caught = error;
  }
  assert.equal(caught?.code, "HMAC_SECRET_INVALID");
  assert.ok(sentinel.every((byte) => byte === 0));
  const exposedError = JSON.stringify({
    name: caught?.name,
    message: caught?.message,
    code: caught?.code,
    cause: caught?.cause,
  });
  assert.equal(exposedError.includes(encoded), false);
  assert.doesNotMatch(exposedError, /secretBytes|secretContent|base64Content/);
});

test("HMAC decoder wipes canonical allocated Buffers outside the 32..96-byte boundary", () => {
  for (const size of [31, 97]) {
    const sentinel = Buffer.alloc(size, size);
    const encoded = sentinel.toString("base64url");
    let caught;
    try {
      decodeHmacSecret(encoded, { allocator: () => sentinel });
    } catch (error) {
      caught = error;
    }
    assert.equal(caught?.code, "HMAC_SECRET_INVALID", String(size));
    assert.ok(sentinel.every((byte) => byte === 0), String(size));
    assert.equal(String(caught).includes(encoded), false, String(size));
  }
});

test("runtime probe wipes a valid HMAC Buffer when a downstream stage fails", async () => {
  const { environment } = await environmentFixture();
  const sentinel = Buffer.alloc(32, 0x2d);
  const encoded = sentinel.toString("base64url");
  let caught;
  await assert.rejects(runRuntimeEvidenceProbe({
    environment,
    dependencies: {
      signal: new AbortController().signal,
      now: () => nowMs,
      readFile: async () => encoded,
      decodeHmacSecret: (value) => decodeHmacSecret(value, { allocator: () => sentinel }),
      obtainMetadataCredentials: async () => {
        assert.ok(sentinel.some((byte) => byte !== 0));
        throw new Error("SYNTHETIC_DOWNSTREAM_FAILURE");
      },
    },
  }), (error) => {
    caught = error;
    return error?.message === "SYNTHETIC_DOWNSTREAM_FAILURE";
  });
  assert.ok(sentinel.every((byte) => byte === 0));
  assert.equal(String(caught).includes(encoded), false);
});

test("evidence execution and GCS bindings are exact and retry attempts fail before probes", async () => {
  const { environment } = await environmentFixture();
  const config = validateEvidenceEnvironment(environment);
  assert.equal(config.taskAttempt, 0);
  assert.equal(config.phaseB.generation, "900719925474099312345");
  assert.equal(config.launch.object, launchObject);
  assert.notEqual(config.launch.bucket, config.output.bucket);
  assert.equal(config.candidateManifest.object, candidateManifestObject);
  assert.equal(config.candidateProfile.object, candidateProfileObject);
  assert.equal(config.jobPolicySha256, jobPolicySha);
  assert.equal(parseGenerationQualifiedGcsObject(phaseBObject).generation, "900719925474099312345");

  for (const [name, value, code] of [
    ["CLOUD_RUN_TASK_INDEX", "1", "EVIDENCE_EXECUTION_BINDING_INVALID"],
    ["CLOUD_RUN_TASK_ATTEMPT", "1", "EVIDENCE_EXECUTION_BINDING_INVALID"],
    ["CLOUD_RUN_TASK_COUNT", "2", "EVIDENCE_EXECUTION_BINDING_INVALID"],
    ["HTTPS_PROXY", "http://proxy.invalid", "OUTBOUND_PROXY_NOT_ALLOWED"],
  ]) {
    assertCode(() => validateEvidenceEnvironment({ ...environment, [name]: value }), code);
  }
  assertCode(() => parseGenerationQualifiedGcsObject(phaseBObject.replace(/#.+$/, "#0")),
    "GCS_OBJECT_NOT_GENERATION_QUALIFIED");
  assertCode(() => parseGenerationQualifiedGcsObject(phaseBObject.replace("/phase-b/", "/../")),
    "GCS_OBJECT_NOT_GENERATION_QUALIFIED");
  for (const value of [
    `gs://release-evidence-bucket-123/runtime-evidence/${sourceSha}/${planSha}/evidence.json`,
    `gs://release-evidence-bucket-123/prefix/runtime-evidence/${sourceSha}/evidence.json`,
    `gs://release-evidence-bucket-123/runtime-evidence/${sourceSha}/extra/evidence.json`,
    `gs://release-evidence-bucket-123/runtime-evidence/${"d".repeat(40)}/evidence.json`,
  ]) {
    assertCode(() => validateEvidenceEnvironment({
      ...environment,
      AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT: value,
    }), "EVIDENCE_OUTPUT_BINDING_INVALID");
  }
  assertCode(() => validateEvidenceEnvironment({
    ...environment,
    AZYLGO_EVIDENCE_JOB_POLICY_SHA256: "",
  }), "CONFIG_REQUIRED:AZYLGO_EVIDENCE_JOB_POLICY_SHA256");
  assertCode(() => validateEvidenceEnvironment({
    ...environment,
    AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT:
      `gs://azylgo-prod-12345-runtime-evidence-launch-eu/runtime-evidence-launch/${"d".repeat(40)}/launch.json`,
  }), "EVIDENCE_OUTPUT_BINDING_INVALID");
});

test("launch descriptor is canonical, exact-keyed, post-apply and bound to the immutable Job policy", async () => {
  const { environment, launchDescriptor, launchDescriptorBytes } = await environmentFixture();
  const config = validateEvidenceEnvironment(environment);
  const object = `${launchObject}#900719925474099312348`;
  const validated = validateLaunchDescriptor({ config, descriptor: launchDescriptor, descriptorBytes: launchDescriptorBytes, object });
  assert.equal(validated.object, object);
  assert.equal(validated.savedPlanSha256, planSha);
  assert.equal(validated.bytesSha256, sha256Hex(launchDescriptorBytes));

  for (const descriptor of [
    { ...launchDescriptor, unexpected: true },
    { ...launchDescriptor, jobPolicySha256: "0".repeat(64) },
    { ...launchDescriptor, sourceSha: "d".repeat(40) },
    { ...launchDescriptor, terraform: { ...launchDescriptor.terraform, savedPlanApplied: false } },
    { ...launchDescriptor, terraform: { ...launchDescriptor.terraform, activateRuntime: true } },
  ]) {
    const bytes = Buffer.from(canonicalJson(descriptor) + "\n");
    assertCode(() => validateLaunchDescriptor({ config, descriptor, descriptorBytes: bytes, object }),
      "LAUNCH_DESCRIPTOR_BINDING_INVALID");
  }
  assertCode(() => validateLaunchDescriptor({
    config,
    descriptor: launchDescriptor,
    descriptorBytes: Buffer.from(JSON.stringify(launchDescriptor)),
    object,
  }), "LAUNCH_DESCRIPTOR_BYTES_INVALID");
  assertCode(() => validateLaunchDescriptor({
    config,
    descriptor: launchDescriptor,
    descriptorBytes: launchDescriptorBytes,
    object: `${launchObject.replace("azylgo-prod-12345-runtime-evidence-launch-eu", "wrong-launch-bucket-123")}#900719925474099312348`,
  }), "LAUNCH_DESCRIPTOR_BINDING_INVALID");
  assertCode(() => validateLaunchDescriptor({
    config,
    descriptor: launchDescriptor,
    descriptorBytes: launchDescriptorBytes,
    object: `${launchObject}#0`,
  }), "LAUNCH_DESCRIPTOR_GENERATION_INVALID");
});

test("exact GCS reader performs metadata and generation-bound media GETs without listing", async () => {
  const reference = parseUnqualifiedGcsObject(candidateManifestObject);
  const generation = "900719925474099312349";
  const mediaBytes = Buffer.from("exact-generation-bytes");
  const calls = [];
  const transport = async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) {
      return {
        status: 200,
        headers: {},
        body: Buffer.from(JSON.stringify({ bucket: reference.bucket, name: reference.name, generation })),
      };
    }
    return { status: 200, headers: {}, body: mediaBytes };
  };
  const result = await readExactGcsObject({
    reference,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    transport,
  });
  assert.equal(calls.length, 2);
  const exactBase = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(reference.bucket)}/o/${encodeURIComponent(reference.name)}`;
  assert.equal(calls[0].url, exactBase);
  const mediaUrl = new URL(calls[1].url);
  assert.equal(mediaUrl.origin + mediaUrl.pathname, exactBase);
  assert.equal(mediaUrl.searchParams.get("generation"), generation);
  assert.equal(mediaUrl.searchParams.get("ifGenerationMatch"), generation);
  assert.equal(mediaUrl.searchParams.get("alt"), "media");
  assert.deepEqual([...mediaUrl.searchParams.keys()].sort(), ["alt", "generation", "ifGenerationMatch"]);
  assert.ok(calls.every((call) => call.options.headers.authorization === "Bearer synthetic-access-token"));
  assert.ok(calls.every((call) => !/\/o\?(?:prefix|delimiter|pageToken)=/.test(call.url)));
  assert.equal(result.object, `${candidateManifestObject}#${generation}`);
  assert.deepEqual(result.bytes, mediaBytes);

  await assert.rejects(readExactGcsObject({
    reference,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    transport: async () => ({
      status: 200,
      headers: {},
      body: Buffer.from(JSON.stringify({ bucket: reference.bucket, name: "wrong/object.json", generation })),
    }),
  }), { code: "GCS_EXACT_OBJECT_METADATA_INVALID" });

  let generationMismatchCall = 0;
  await assert.rejects(readExactGcsObject({
    reference,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    transport: async () => {
      generationMismatchCall += 1;
      if (generationMismatchCall === 1) {
        return {
          status: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ bucket: reference.bucket, name: reference.name, generation })),
        };
      }
      return { status: 412, headers: {}, body: Buffer.alloc(0) };
    },
  }), { code: "GCS_EXACT_OBJECT_READ_FAILED" });
});

test("GCS CAS probe uses create-only, exact-generation read/delete, and preserves large generation strings", async () => {
  const fixture = gcsCasFixture();
  const generation = "900719925474099312349";
  const transport = scriptedTransport([
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.uploadBase,
        method: "POST",
        query: { uploadType: "media", name: fixture.name, ifGenerationMatch: "0" },
        body: fixture.bytes,
      });
      return jsonResponse(200, { bucket: fixture.config.casBucket, name: fixture.name, generation });
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        query: { generation, ifGenerationMatch: generation, alt: "media" },
      });
      return { status: 200, headers: {}, body: fixture.bytes };
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.uploadBase,
        method: "POST",
        query: { uploadType: "media", name: fixture.name, ifGenerationMatch: "0" },
        body: fixture.bytes,
      });
      return { status: 412, headers: {}, body: Buffer.alloc(0) };
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation, ifGenerationMatch: generation },
      });
      return { status: 204, headers: {}, body: Buffer.alloc(0) };
    },
    async (call) => {
      assertGcsRequest(call, { base: fixture.objectBase });
      return { status: 404, headers: {}, body: Buffer.alloc(0) };
    },
  ]);
  const result = await runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  });
  transport.assertDone();
  assert.equal(result.generation, generation);
  assert.equal(result.prefix, fixture.prefix);
  assert.equal(result.contentSha256, sha256Hex(fixture.bytes));
  assert.equal(result.cleanupVerified, true);
});

test("GCS CAS probe rejects byte mismatch and cleans only the exact created generation", async () => {
  const fixture = gcsCasFixture();
  const generation = "900719925474099312349";
  const transport = scriptedTransport([
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.uploadBase,
        method: "POST",
        query: { uploadType: "media", name: fixture.name, ifGenerationMatch: "0" },
        body: fixture.bytes,
      });
      return jsonResponse(200, { bucket: fixture.config.casBucket, name: fixture.name, generation });
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        query: { generation, ifGenerationMatch: generation, alt: "media" },
      });
      return { status: 200, headers: {}, body: Buffer.from("wrong-bytes") };
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation, ifGenerationMatch: generation },
      });
      return { status: 204, headers: {}, body: Buffer.alloc(0) };
    },
  ]);
  await assert.rejects(runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  }), { code: "GCS_CAS_READ_MISMATCH" });
  transport.assertDone();
});

test("GCS CAS probe stops after an initial create-only conflict", async () => {
  const fixture = gcsCasFixture();
  const transport = scriptedTransport([
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.uploadBase,
        method: "POST",
        query: { uploadType: "media", name: fixture.name, ifGenerationMatch: "0" },
        body: fixture.bytes,
      });
      return { status: 412, headers: {}, body: Buffer.alloc(0) };
    },
  ]);
  await assert.rejects(runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  }), { code: "GCS_CREATE_ONLY_FAILED" });
  transport.assertDone();
});

test("GCS CAS conflict failure cleans every returned generation with exact qualifiers", async () => {
  const fixture = gcsCasFixture();
  const firstGeneration = "900719925474099312349";
  const secondGeneration = "900719925474099399999";
  const mainSignal = new AbortController().signal;
  const cleanupControllers = [new AbortController(), new AbortController()];
  let cleanupFactoryCalls = 0;
  const transport = scriptedTransport([
    async () => jsonResponse(200, {
      bucket: fixture.config.casBucket, name: fixture.name, generation: firstGeneration,
    }),
    async () => ({ status: 200, headers: {}, body: fixture.bytes }),
    async () => jsonResponse(200, {
      bucket: fixture.config.casBucket, name: fixture.name, generation: secondGeneration,
    }),
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation: firstGeneration, ifGenerationMatch: firstGeneration },
      });
      assert.equal(call.options.signal, cleanupControllers[0].signal);
      cleanupControllers[0].abort(new DOMException("first cleanup timeout", "AbortError"));
      throw new DOMException("first cleanup timeout", "AbortError");
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation: secondGeneration, ifGenerationMatch: secondGeneration },
      });
      assert.equal(call.options.signal, cleanupControllers[1].signal);
      assert.notEqual(call.options.signal, cleanupControllers[0].signal);
      assert.equal(call.options.signal.aborted, false);
      return { status: 204, headers: {}, body: Buffer.alloc(0) };
    },
  ]);
  await assert.rejects(runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: mainSignal,
    cleanupSignalFactory: () => cleanupControllers[cleanupFactoryCalls++].signal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  }), { code: "GCS_CAS_CONFLICT_NOT_ENFORCED" });
  transport.assertDone();
  assert.equal(cleanupFactoryCalls, 2);
  assert.equal(transport.calls.some((call) => new URL(call.url).search === "" && call.options.method !== "POST"), false);
});

test("GCS CAS cleanup survives main-signal abort without masking the original AbortError", async () => {
  const fixture = gcsCasFixture();
  const generation = "900719925474099312349";
  const mainController = new AbortController();
  const cleanupSignal = new AbortController().signal;
  const sentinel = new DOMException("sentinel abort", "AbortError");
  const transport = scriptedTransport([
    async () => jsonResponse(200, { bucket: fixture.config.casBucket, name: fixture.name, generation }),
    async (call) => {
      assert.equal(call.options.signal, mainController.signal);
      mainController.abort(sentinel);
      throw sentinel;
    },
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation, ifGenerationMatch: generation },
      });
      assert.equal(call.options.signal, cleanupSignal);
      assert.notEqual(call.options.signal, mainController.signal);
      throw new Error("synthetic cleanup failure");
    },
  ]);
  await assert.rejects(runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: mainController.signal,
    cleanupSignalFactory: () => cleanupSignal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  }), (error) => error === sentinel);
  transport.assertDone();
});

test("GCS CAS cleanup replaces a distinct already-aborted factory signal", async () => {
  const fixture = gcsCasFixture();
  const generation = "900719925474099312349";
  const mainSignal = new AbortController().signal;
  const alreadyAborted = new AbortController();
  alreadyAborted.abort(new DOMException("expired cleanup budget", "AbortError"));
  const transport = scriptedTransport([
    async () => jsonResponse(200, { bucket: fixture.config.casBucket, name: fixture.name, generation }),
    async () => ({ status: 200, headers: {}, body: Buffer.from("wrong-bytes") }),
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation, ifGenerationMatch: generation },
      });
      assert.notEqual(call.options.signal, alreadyAborted.signal);
      assert.notEqual(call.options.signal, mainSignal);
      assert.equal(call.options.signal.aborted, false);
      return { status: 204, headers: {}, body: Buffer.alloc(0) };
    },
  ]);
  await assert.rejects(runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: mainSignal,
    cleanupSignalFactory: () => alreadyAborted.signal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  }), { code: "GCS_CAS_READ_MISMATCH" });
  transport.assertDone();
});

test("GCS CAS cleanup replaces the main signal with a fresh non-aborted budget", async () => {
  const fixture = gcsCasFixture();
  const generation = "900719925474099312349";
  const mainSignal = new AbortController().signal;
  const transport = scriptedTransport([
    async () => jsonResponse(200, { bucket: fixture.config.casBucket, name: fixture.name, generation }),
    async () => ({ status: 200, headers: {}, body: Buffer.from("wrong-bytes") }),
    async (call) => {
      assertGcsRequest(call, {
        base: fixture.objectBase,
        method: "DELETE",
        query: { generation, ifGenerationMatch: generation },
      });
      assert.notEqual(call.options.signal, mainSignal);
      assert.equal(call.options.signal.aborted, false);
      return { status: 204, headers: {}, body: Buffer.alloc(0) };
    },
  ]);
  await assert.rejects(runGcsCasProbe({
    config: fixture.config,
    accessToken: "synthetic-access-token",
    signal: mainSignal,
    cleanupSignalFactory: () => mainSignal,
    randomBytesImplementation: () => fixture.nonceBytes,
    transport,
  }), { code: "GCS_CAS_READ_MISMATCH" });
  transport.assertDone();
});

test("GCS CAS cleanup falls back after every invalid or throwing factory result", async () => {
  const plainDuckTypedSignal = { aborted: false, addEventListener() {} };
  const proxiedSignal = new Proxy(new AbortController().signal, {
    get(target, property, receiver) {
      if (property === "aborted") throw new Error("throwing aborted getter");
      return Reflect.get(target, property, receiver);
    },
  });
  const cases = [
    ["factory throws", () => { throw new Error("factory failure"); }, undefined],
    ["null", () => null, null],
    ["primitive", () => 7, 7],
    ["plain duck-typed object", () => plainDuckTypedSignal, plainDuckTypedSignal],
    ["Proxy with throwing aborted getter", () => proxiedSignal, proxiedSignal],
  ];
  for (const [label, cleanupSignalFactory, invalidResult] of cases) {
    const fixture = gcsCasFixture();
    const generation = "900719925474099312349";
    const mainSignal = new AbortController().signal;
    let factoryCalls = 0;
    const transport = scriptedTransport([
      async () => jsonResponse(200, { bucket: fixture.config.casBucket, name: fixture.name, generation }),
      async () => ({ status: 200, headers: {}, body: Buffer.from("wrong-bytes") }),
      async (call) => {
        assertGcsRequest(call, {
          base: fixture.objectBase,
          method: "DELETE",
          query: { generation, ifGenerationMatch: generation },
        });
        assert.ok(call.options.signal instanceof AbortSignal, label);
        assert.notEqual(call.options.signal, mainSignal, label);
        assert.notEqual(call.options.signal, invalidResult, label);
        assert.equal(call.options.signal.aborted, false, label);
        return { status: 204, headers: {}, body: Buffer.alloc(0) };
      },
    ]);
    await assert.rejects(runGcsCasProbe({
      config: fixture.config,
      accessToken: "synthetic-access-token",
      signal: mainSignal,
      cleanupSignalFactory: () => {
        factoryCalls += 1;
        return cleanupSignalFactory();
      },
      randomBytesImplementation: () => fixture.nonceBytes,
      transport,
    }), { code: "GCS_CAS_READ_MISMATCH" }, label);
    transport.assertDone();
    assert.equal(factoryCalls, 1, label);
  }
});

test("canonical evidence upload uses create-only plus exact-generation readback", async () => {
  const generation = "900719925474099312349";
  const config = {
    output: {
      bucket: "release-evidence-bucket-123",
      name: `runtime-evidence/${sourceSha}/evidence.json`,
      object: `gs://release-evidence-bucket-123/runtime-evidence/${sourceSha}/evidence.json`,
    },
  };
  const evidence = { schemaVersion: "synthetic.evidence.v1", status: "observed" };
  const bytes = Buffer.from(canonicalJson(evidence) + "\n");
  const uploadBase = `https://storage.googleapis.com/upload/storage/v1/b/${config.output.bucket}/o`;
  const objectBase = `https://storage.googleapis.com/storage/v1/b/${config.output.bucket}/o/${encodeURIComponent(config.output.name)}`;
  const transport = scriptedTransport([
    async (call) => {
      assertGcsRequest(call, {
        base: uploadBase,
        method: "POST",
        query: { uploadType: "media", name: config.output.name, ifGenerationMatch: "0" },
        body: bytes,
      });
      return jsonResponse(200, { bucket: config.output.bucket, name: config.output.name, generation });
    },
    async (call) => {
      assertGcsRequest(call, {
        base: objectBase,
        query: { generation, ifGenerationMatch: generation, alt: "media" },
      });
      return { status: 200, headers: {}, body: bytes };
    },
  ]);
  const result = await uploadCanonicalEvidence({
    config,
    evidence,
    accessToken: "synthetic-access-token",
    signal: new AbortController().signal,
    transport,
  });
  transport.assertDone();
  assert.equal(result.object, `${config.output.object}#${generation}`);
  assert.equal(result.generation, generation);
  assert.equal(result.sha256, sha256Hex(bytes));

  for (const [createStatus, readback, code] of [
    [412, undefined, "GCS_CREATE_ONLY_FAILED"],
    [200, Buffer.from("wrong-readback"), "EVIDENCE_UPLOAD_READBACK_MISMATCH"],
  ]) {
    const failureSteps = [async () => createStatus === 200
      ? jsonResponse(200, { bucket: config.output.bucket, name: config.output.name, generation })
      : { status: createStatus, headers: {}, body: Buffer.alloc(0) }];
    if (readback !== undefined) {
      failureSteps.push(async (call) => {
        assertGcsRequest(call, {
          base: objectBase,
          query: { generation, ifGenerationMatch: generation, alt: "media" },
        });
        return { status: 200, headers: {}, body: readback };
      });
    }
    const failureTransport = scriptedTransport(failureSteps);
    await assert.rejects(uploadCanonicalEvidence({
      config,
      evidence,
      accessToken: "synthetic-access-token",
      signal: new AbortController().signal,
      transport: failureTransport,
    }), { code });
    failureTransport.assertDone();
  }
});

test("candidate, generated manifest, profile, and canonical Phase-B bytes are jointly bound", async () => {
  const fixture = await releaseFixture();
  const bindings = validateReleaseBindings(fixture);
  assert.equal(bindings.candidateManifestSha256, fixture.config.candidateManifestSha256);
  assert.equal(bindings.candidateProfileSha256, fixture.config.candidateProfileSha256);
  assert.match(bindings.generatedManifestSha256, /^[a-f0-9]{64}$/);

  const wrongProfile = structuredClone(fixture.profile);
  wrongProfile.status = "release-approved";
  assertCode(() => validateReleaseBindings({ ...fixture, profile: wrongProfile }),
    "CANDIDATE_DIGEST_BINDING_MISMATCH");
  assertCode(() => validateReleaseBindings({ ...fixture, phaseBBytes: Buffer.from(canonicalJson(fixture.phaseB)) }),
    "PHASE_B_BYTES_INVALID");
  const wrongPhaseB = structuredClone(fixture.phaseB);
  wrongPhaseB.candidate.activationAllowed = true;
  const wrongBytes = Buffer.from(canonicalJson(wrongPhaseB) + "\n");
  const wrongManifest = structuredClone(fixture.manifest);
  wrongManifest.isolatedEvidence.phaseBEvidence.sha256 = sha256Hex(wrongBytes);
  assertCode(() => validateReleaseBindings({
    ...fixture,
    manifest: wrongManifest,
    phaseB: wrongPhaseB,
    phaseBBytes: wrongBytes,
    config: { ...fixture.config, phaseBSha256: sha256Hex(wrongBytes) },
  }), "PHASE_B_BINDING_INVALID");
});

test("private DNS and TLS validators reject mixed routing, rebinding, SAN, and protocol drift", () => {
  const addresses = validatePrivateDnsAddresses([
    { address: "10.12.0.8", family: 4 },
    { address: "172.20.0.9", family: 4 },
  ]);
  assert.deepEqual(addresses, ["10.12.0.8", "172.20.0.9"]);
  assertCode(() => validatePrivateDnsAddresses([
    { address: "10.12.0.8", family: 4 },
    { address: "203.0.113.4", family: 4 },
  ]), "PRIVATE_DNS_RESULT_INVALID");
  const observation = {
    authorized: true,
    authorizationError: null,
    protocol: "TLSv1.3",
    sanVerified: true,
    remoteAddress: "10.12.0.8",
    fingerprint256: "AB:".repeat(31) + "AB",
    rawCertificateSha256: "ab".repeat(32),
  };
  const tls = validateTlsObservation(observation, addresses);
  assert.equal(tls.observedFingerprintSha256, "ab".repeat(32));
  assertCode(() => validateTlsObservation({ ...observation, remoteAddress: "10.12.0.99" }, addresses),
    "PRIVATE_ORIGIN_TLS_INVALID");
  assertCode(() => validateTlsObservation({ ...observation, protocol: "TLSv1.2" }, addresses),
    "PRIVATE_ORIGIN_TLS_INVALID");
  assertCode(() => validateTlsObservation({ ...observation, sanVerified: false }, addresses),
    "PRIVATE_ORIGIN_TLS_INVALID");
});

test("metadata identity validation binds Google issuer, exact audience, and remaining global lifetime", () => {
  const audience = "https://private-ai-origin.azylgo.pl:8443";
  const jwt = (payload) => [
    Buffer.from(canonicalJson({ alg: "RS256", typ: "JWT" })).toString("base64url"),
    Buffer.from(canonicalJson(payload)).toString("base64url"),
    Buffer.from("synthetic-signature").toString("base64url"),
  ].join(".");
  const payload = {
    iss: "https://accounts.google.com",
    sub: "123456789012345678901",
    aud: audience,
    iat: Math.floor(nowMs / 1000),
    exp: Math.floor((nowMs + GLOBAL_DEADLINE_MS + 600_000) / 1000),
  };
  assert.equal(validateMetadataIdentityToken(jwt(payload), audience, nowMs).audience, audience);
  assertCode(() => validateMetadataIdentityToken(jwt({ ...payload, aud: "https://wrong.invalid" }), audience, nowMs),
    "METADATA_IDENTITY_TOKEN_INVALID");
  assertCode(() => validateMetadataIdentityToken(jwt({
    ...payload, exp: Math.floor((nowMs + GLOBAL_DEADLINE_MS) / 1000),
  }), audience, nowMs), "METADATA_IDENTITY_TOKEN_INVALID");
  assertCode(() => validateMetadataIdentityToken(jwt({ ...payload, iss: "synthetic.invalid" }), audience, nowMs),
    "METADATA_IDENTITY_TOKEN_INVALID");
});

test("metadata access-token validation accepts a cached token without requiring the global job lifetime", () => {
  const access = {
    access_token: `ya29.${"a".repeat(80)}`,
    expires_in: 300,
    token_type: "Bearer",
  };
  assert.deepEqual(validateMetadataAccessToken(access), {
    accessToken: access.access_token,
    expiresInSeconds: 300,
  });
  assert.equal(validateMetadataAccessToken({ ...access, access_token: `${"a".repeat(20)}==` }).accessToken,
    `${"a".repeat(20)}==`);
  assert.equal(validateMetadataAccessToken({ ...access, expires_in: 240 }).expiresInSeconds, 240);
  assertCode(() => validateMetadataAccessToken({ ...access, expires_in: 239 }), "METADATA_ACCESS_TOKEN_INVALID");
  assertCode(() => validateMetadataAccessToken({ ...access, expires_in: 86_401 }), "METADATA_ACCESS_TOKEN_INVALID");
  assertCode(() => validateMetadataAccessToken({ ...access, expires_in: "300" }), "METADATA_ACCESS_TOKEN_INVALID");
  assertCode(() => validateMetadataAccessToken({ ...access, expires_in: 300.5 }), "METADATA_ACCESS_TOKEN_INVALID");
  assertCode(() => validateMetadataAccessToken({ ...access, token_type: "bearer" }), "METADATA_ACCESS_TOKEN_INVALID");
  assertCode(() => validateMetadataAccessToken({ ...access, access_token: "x".repeat(19) }),
    "METADATA_ACCESS_TOKEN_INVALID");
});

test("runtime HTTP transport applies an absolute deadline to a continuously streaming response", async (context) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/octet-stream" });
    const interval = setInterval(() => response.write("x"), 5);
    response.once("close", () => clearInterval(interval));
  });
  await new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  context.after(() => new Promise((resolvePromise) => server.close(resolvePromise)));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const startedAt = performance.now();
  await assert.rejects(requestBytes(`http://127.0.0.1:${address.port}/slow`, {
    timeoutMs: 40,
    maximumBytes: 4096,
  }), (error) => error?.code === "HTTP_REQUEST_TIMEOUT");
  assert.ok(performance.now() - startedAt < 500);
});

test("Monitoring observations require aligned active and idle series, fresh zero baseline, and active recovery", () => {
  const baselineObservedAtMs = nowMs;
  const triggerStartedAtMs = nowMs + 1_000;
  const recoveryObservedAtMs = triggerStartedAtMs + MONITORING_VISIBILITY_WAIT_MS;
  const baseline = validateMonitoringTimeSeries(monitoringPayload({
    timestamp: nowMs - 60_000, active: 0, idle: 0,
  }), {
    projectId: "azylgo-prod-12345", region: "europe-west4", serviceName: "azylgo-private-ai-gateway",
  });
  const recovery = validateMonitoringTimeSeries(monitoringPayload({
    timestamp: triggerStartedAtMs + 120_000, active: 1, idle: 0,
  }), {
    projectId: "azylgo-prod-12345", region: "europe-west4", serviceName: "azylgo-private-ai-gateway",
  });
  const proof = validateScaleRecoveryObservations({
    baseline, recovery, baselineObservedAtMs, triggerStartedAtMs, recoveryObservedAtMs,
  });
  assert.equal(proof.baseline.total, 0);
  assert.equal(proof.recovery.active, 1);

  const missingIdle = monitoringPayload({ timestamp: nowMs, active: 0, idle: 0 });
  missingIdle.timeSeries.pop();
  assertCode(() => validateMonitoringTimeSeries(missingIdle, {
    projectId: "azylgo-prod-12345", region: "europe-west4", serviceName: "azylgo-private-ai-gateway",
  }), "MONITORING_RESPONSE_INVALID");
  for (const stateIndex of [0, 1]) {
    const unmatchedNewestPoint = monitoringPayload({ timestamp: nowMs, active: 0, idle: 0 });
    unmatchedNewestPoint.timeSeries[stateIndex].points.unshift({
      interval: { endTime: new Date(nowMs + 60_000).toISOString() },
      value: { int64Value: "0" },
    });
    assertCode(() => validateMonitoringTimeSeries(unmatchedNewestPoint, {
      projectId: "azylgo-prod-12345", region: "europe-west4", serviceName: "azylgo-private-ai-gateway",
    }), "MONITORING_ALIGNED_SAMPLE_MISSING");
  }
  const nonzeroBaseline = baseline.map((sample) => ({ ...sample, idle: 1, total: 1 }));
  assertCode(() => validateScaleToZeroBaseline({
    baseline: [{ ...baseline[0], timeMs: baselineObservedAtMs + 1 }],
    baselineObservedAtMs,
  }), "SCALE_TO_ZERO_BASELINE_NOT_PROVEN");
  assertCode(() => validateScaleToZeroBaseline({
    baseline: [{ ...baseline[0], timeMs: baselineObservedAtMs - MONITORING_FRESHNESS_MS - 1 }],
    baselineObservedAtMs,
  }), "SCALE_TO_ZERO_BASELINE_NOT_PROVEN");
  assertCode(() => validateScaleToZeroBaseline({
    baseline: [{ ...baseline[0], timeMs: baselineObservedAtMs - 1 }],
    baselineObservedAtMs,
    baselineQueryEndMs: baselineObservedAtMs - 2,
  }), "SCALE_TO_ZERO_BASELINE_NOT_PROVEN");
  assertCode(() => validateScaleRecoveryObservations({
    baseline: nonzeroBaseline, recovery, baselineObservedAtMs, triggerStartedAtMs, recoveryObservedAtMs,
  }), "SCALE_TO_ZERO_BASELINE_NOT_PROVEN");
  const noRecovery = recovery.map((sample) => ({ ...sample, active: 0, total: 0 }));
  assertCode(() => validateScaleRecoveryObservations({
    baseline, recovery: noRecovery, baselineObservedAtMs, triggerStartedAtMs, recoveryObservedAtMs,
  }), "SCALE_FROM_ZERO_RECOVERY_NOT_PROVEN");
});

test("scale-to-zero baseline wait measures freshness at request completion and refreshes its access token", async () => {
  let currentTime = nowMs;
  let attempt = 0;
  const accessTokens = [];
  const observationWindows = [];
  const sleeps = [];
  const signal = new AbortController().signal;
  const result = await waitForScaleToZeroBaseline({
    config: { gatewayService: "azylgo-private-ai-gateway" },
    signal,
    globalDeadlineAtMs: nowMs + GLOBAL_DEADLINE_MS,
    now: () => currentTime,
    obtainAccessToken: async ({ signal: attemptSignal }) => {
      assert.equal(attemptSignal, signal);
      const accessToken = `access-token-${attempt + 1}`;
      accessTokens.push(accessToken);
      return { accessToken };
    },
    observe: async ({ accessToken, startMs, endMs, signal: attemptSignal }) => {
      attempt += 1;
      assert.equal(attemptSignal, signal);
      assert.equal(accessToken, `access-token-${attempt}`);
      observationWindows.push({ startMs, endMs });
      const attributes = attempt === 1
        ? { timeMs: endMs - MONITORING_FRESHNESS_MS + 2_000, active: 0, idle: 0, total: 0 }
        : { timeMs: endMs - 60_000, active: 0, idle: 0, total: 0 };
      currentTime += 5_000;
      return [{ ...attributes, timestamp: new Date(attributes.timeMs).toISOString() }];
    },
    sleep: async (milliseconds, attemptSignal) => {
      assert.equal(attemptSignal, signal);
      sleeps.push(milliseconds);
      currentTime += milliseconds;
    },
  });
  assert.equal(attempt, 2);
  assert.deepEqual(accessTokens, ["access-token-1", "access-token-2"]);
  assert.deepEqual(sleeps, [SCALE_TO_ZERO_BASELINE_POLL_MS]);
  assert.deepEqual(observationWindows.map(({ startMs, endMs }) => endMs - startMs), [900_000, 900_000]);
  assert.deepEqual(observationWindows.map(({ endMs }) => endMs), [
    nowMs,
    nowMs + SCALE_TO_ZERO_BASELINE_POLL_MS + 5_000,
  ]);
  assert.equal(result.baselineObservedAtMs, observationWindows.at(-1).endMs + 5_000);
  assert.equal(result.baselineQueryEndMs, observationWindows.at(-1).endMs);
  assert.equal(result.baseline.at(-1).total, 0);
});

test("scale-to-zero baseline wait stops at its safe bound without triggering another observation", async () => {
  let currentTime = nowMs;
  let tokenAttempts = 0;
  let observations = 0;
  const sleeps = [];
  await assert.rejects(waitForScaleToZeroBaseline({
    config: { gatewayService: "azylgo-private-ai-gateway" },
    signal: new AbortController().signal,
    globalDeadlineAtMs: nowMs + GLOBAL_DEADLINE_MS,
    now: () => currentTime,
    obtainAccessToken: async () => ({ accessToken: `access-token-${++tokenAttempts}` }),
    observe: async ({ endMs }) => {
      observations += 1;
      return [{
        timeMs: endMs - 60_000,
        timestamp: new Date(endMs - 60_000).toISOString(),
        active: 1,
        idle: 0,
        total: 1,
      }];
    },
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      currentTime += milliseconds;
    },
  }), { code: "SCALE_TO_ZERO_BASELINE_NOT_PROVEN" });
  assert.equal(currentTime, nowMs + SCALE_TO_ZERO_BASELINE_WAIT_MS);
  assert.equal(observations, Math.ceil(SCALE_TO_ZERO_BASELINE_WAIT_MS / SCALE_TO_ZERO_BASELINE_POLL_MS));
  assert.equal(tokenAttempts, observations);
  assert.equal(sleeps.length, observations);
  assert.equal(sleeps.reduce((total, milliseconds) => total + milliseconds, 0), SCALE_TO_ZERO_BASELINE_WAIT_MS);
});

test("scale-to-zero baseline wait maps aborts to the global deadline and never retries Monitoring failures", async () => {
  const monitoringFailure = Object.assign(new Error("synthetic monitoring failure"), {
    code: "MONITORING_API_UNAVAILABLE",
  });
  let monitoringAttempts = 0;
  let sleeps = 0;
  await assert.rejects(waitForScaleToZeroBaseline({
    config: { gatewayService: "azylgo-private-ai-gateway" },
    signal: new AbortController().signal,
    globalDeadlineAtMs: nowMs + GLOBAL_DEADLINE_MS,
    now: () => nowMs,
    obtainAccessToken: async () => ({ accessToken: "access-token" }),
    observe: async () => {
      monitoringAttempts += 1;
      throw monitoringFailure;
    },
    sleep: async () => { sleeps += 1; },
  }), (error) => error === monitoringFailure);
  assert.equal(monitoringAttempts, 1);
  assert.equal(sleeps, 0);

  let expiredDeadlineTokenAttempts = 0;
  await assert.rejects(waitForScaleToZeroBaseline({
    config: { gatewayService: "azylgo-private-ai-gateway" },
    signal: new AbortController().signal,
    globalDeadlineAtMs: nowMs,
    now: () => nowMs,
    obtainAccessToken: async () => {
      expiredDeadlineTokenAttempts += 1;
      return { accessToken: "access-token" };
    },
  }), { code: "GLOBAL_DEADLINE_EXCEEDED" });
  assert.equal(expiredDeadlineTokenAttempts, 0);

  const controller = new AbortController();
  await assert.rejects(waitForScaleToZeroBaseline({
    config: { gatewayService: "azylgo-private-ai-gateway" },
    signal: controller.signal,
    globalDeadlineAtMs: nowMs + GLOBAL_DEADLINE_MS,
    now: () => nowMs,
    obtainAccessToken: async () => ({ accessToken: "access-token" }),
    observe: async () => [{
      timeMs: nowMs - 60_000,
      timestamp: new Date(nowMs - 60_000).toISOString(),
      active: 1,
      idle: 0,
      total: 1,
    }],
    sleep: async (_milliseconds, signal) => {
      controller.abort(new DOMException("synthetic abort", "AbortError"));
      throw signal.reason;
    },
  }), { code: "GLOBAL_DEADLINE_EXCEEDED" });
});

test("gateway result accepts only the exact non-serving synthetic sequence and release binding", async () => {
  const fixture = await releaseFixture();
  const bindings = validateReleaseBindings(fixture);
  const result = {
    schemaVersion: "azylgo.private-ai.isolated-evidence-probe-result.v1",
    status: "ok",
    operation: "synthetic-readiness",
    stage: "isolated-evidence",
    servingAllowed: false,
    realDossierDataAllowed: false,
    manifestId: fixture.manifest.manifestId,
    manifestDigest: bindings.generatedManifestSha256,
    deploymentDigest: bindings.deploymentDigest,
    imageSourceSha: sourceSha,
    phaseBEvidence: { object: phaseBObject, sha256: fixture.config.phaseBSha256 },
    syntheticSequence: syntheticSequence(fixture.manifest),
  };
  const response = { status: 200, body: Buffer.from(canonicalJson(result)) };
  const validated = validateGatewayProbeResult(response, {
    config: fixture.config, bindings, manifest: fixture.manifest,
  });
  assert.equal(validated.realDossierDataUsed, false);
  assert.equal(validated.syntheticSequence.serviceCount, 4);
  assertCode(() => validateGatewayProbeResult({
    ...response, body: Buffer.from(canonicalJson({ ...result, unexpected: true })),
  }, { config: fixture.config, bindings, manifest: fixture.manifest }), "GATEWAY_PROBE_RESULT_INVALID");
  const wrongSequence = structuredClone(result);
  wrongSequence.syntheticSequence.gpu.modelId = "wrong/model";
  assertCode(() => validateGatewayProbeResult({ status: 200, body: Buffer.from(canonicalJson(wrongSequence)) }, {
    config: fixture.config, bindings, manifest: fixture.manifest,
  }), "GATEWAY_SYNTHETIC_SEQUENCE_INVALID");
});

test("internal isolated sequence sends exact role-specific synthetic inputs and validates GPU protocol", async () => {
  const fixture = await releaseFixture();
  const calls = [];
  const stageValidation = validateReleaseBindings(fixture).stageValidation;
  const config = {
    runtimeStage: "isolated-evidence",
    servingAllowed: false,
    realDossierDataAllowed: false,
    jobDeadlineMs: 60_000,
    maxModelResponseBytes: 1_048_576,
    internalToken: "synthetic-internal-token",
    manifestDigest: stageValidation.manifestDigest,
    stageValidation,
    endpoints: {
      ocr: "http://localhost:18081",
      translation: "http://localhost:18082",
      retrieval: "http://localhost:18083",
      reasoning: "http://localhost:18084",
    },
    models: Object.fromEntries(fixture.manifest.models.map((model) => [model.role, model])),
  };
  const client = new InternalModelClient(config, async (url, options) => {
    const request = JSON.parse(options.body);
    calls.push({ url, request, signal: options.signal });
    const headers = { "content-type": "application/json", "x-azylgo-runtime-protocol": "private-ai-runtime-v1" };
    if (url.endsWith("/v1/evidence-probe")) {
      const model = config.models["structured-reasoning"];
      return new Response(canonicalJson({
        schemaVersion: "azylgo.private-ai.gpu-isolated-evidence-result.v1",
        status: "ok",
        operation: "synthetic-readiness",
        stage: "isolated-evidence",
        servingAllowed: false,
        realDossierDataAllowed: false,
        manifestDigest: config.manifestDigest,
        imageSourceSha: stageValidation.imageSourceSha,
        phaseBEvidence: stageValidation.phaseBEvidence,
        model: {
          modelId: model.modelId,
          modelRevision: model.artifact.revision,
          artifactDigest: model.artifact.sha256,
          runtimeVersion: "synthetic-vllm-v1",
        },
        syntheticResultDigest: "sha256:" + "9".repeat(64),
      }), { status: 200, headers });
    }
    return new Response(canonicalJson({
      schemaVersion: "azylgo.private-ai.internal-result.v1",
      modelId: request.modelId,
      modelRevision: request.modelRevision,
      output: { claims: [], unknowns: [] },
    }), { status: 200, headers });
  });
  const result = await client.runIsolatedEvidenceProbe();
  assert.equal(result.realDossierDataUsed, false);
  assert.equal(calls.length, 4);
  const translation = calls.find((call) => call.request.modelId === config.models["document-translation"].modelId);
  const retrieval = calls.find((call) => call.request.modelId === config.models["multilingual-retrieval"].modelId);
  const ocr = calls.find((call) => call.request.modelId === config.models["ocr-layout"].modelId);
  assert.equal(translation.request.operation, "synthetic-readiness");
  assert.equal(translation.request.targetLanguage, "pl");
  assert.equal(retrieval.request.input.task.query, "AzylGo synthetic readiness");
  assert.match(ocr.request.input.sources[0].bytesBase64, /^[A-Za-z0-9+/]+=*$/);
  assert.ok(calls.every((call) => call.signal instanceof AbortSignal));

  const missingProtocol = new InternalModelClient(config, async (url, options) => {
    const request = JSON.parse(options.body);
    if (url.endsWith("/v1/evidence-probe")) {
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(canonicalJson({
      schemaVersion: "azylgo.private-ai.internal-result.v1",
      modelId: request.modelId,
      modelRevision: request.modelRevision,
      output: { claims: [], unknowns: [] },
    }), { status: 200, headers: {
      "content-type": "application/json", "x-azylgo-runtime-protocol": "private-ai-runtime-v1",
    } });
  });
  await assert.rejects(missingProtocol.runIsolatedEvidenceProbe(), { code: "MODEL_PROTOCOL_MISMATCH" });
});

test("egress reachability observation reports fixed single attempts without claiming policy enforcement", async () => {
  const calls = [];
  const outcomes = ["timeout", "dns-error", "network-error"];
  const observation = await runEgressReachabilityObservation({
    signal: new AbortController().signal,
    attempt: async (target) => {
      calls.push(target.id);
      return { id: target.id, connectionEstablished: false, outcome: outcomes[calls.length - 1] };
    },
  });
  assert.deepEqual(calls, ["hosted-ai-openai", "hosted-ai-anthropic", "general-internet"]);
  assert.deepEqual(observation, {
    schemaVersion: "azylgo.private-ai.egress-reachability-observation.v1",
    status: "observed",
    coverage: "fixed-target-single-attempt",
    attemptsPerTarget: 1,
    targets: [
      { id: "hosted-ai-openai", connectionEstablished: false, outcome: "timeout" },
      { id: "hosted-ai-anthropic", connectionEstablished: false, outcome: "dns-error" },
      { id: "general-internet", connectionEstablished: false, outcome: "network-error" },
    ],
    hostedAiConnectionObserved: false,
    generalInternetConnectionObserved: false,
    networkPolicyEnforcementClaimed: false,
  });
});

test("egress reachability observation rejects malformed results and observed connections", async () => {
  await assert.rejects(runEgressReachabilityObservation({
    signal: new AbortController().signal,
    attempt: async (target) => ({
      id: target.id === "hosted-ai-openai" ? "wrong-order" : target.id,
      connectionEstablished: false,
      outcome: "timeout",
    }),
  }), { code: "EGRESS_REACHABILITY_OBSERVATION_INVALID" });
  await assert.rejects(runEgressReachabilityObservation({
    signal: new AbortController().signal,
    attempt: async (target) => ({
      id: target.id,
      connectionEstablished: target.id === "general-internet",
      outcome: "network-error",
    }),
  }), { code: "OUTBOUND_CONNECTION_OBSERVED" });
});

test("egress reachability observation propagates AbortError unchanged", async () => {
  const sentinel = new DOMException("sentinel abort", "AbortError");
  await assert.rejects(runEgressReachabilityObservation({
    signal: new AbortController().signal,
    attempt: async (target) => {
      if (target.id === "hosted-ai-openai") throw sentinel;
      return { id: target.id, connectionEstablished: false, outcome: "timeout" };
    },
  }), (error) => error === sentinel);
});

async function runOrchestrationScenario({ forceDeadlineOverrun = false, baselineNeverZero = false } = {}) {
  const { fixture, environment, launchDescriptorBytes } = await environmentFixture();
  let currentTime = nowMs;
  const calls = [];
  const baseline = [{
    timeMs: nowMs - 60_000,
    timestamp: new Date(nowMs - 60_000).toISOString(),
    active: 0,
    idle: 0,
    total: 0,
  }];
  const activeBaseline = baseline.map((sample) => ({ ...sample, active: 1, total: 1 }));
  const primaryStartedAtMs = nowMs + SCALE_TO_ZERO_BASELINE_POLL_MS + 3_000;
  const recoveryTime = primaryStartedAtMs + 120_000;
  const recovery = [{
    timeMs: recoveryTime,
    timestamp: new Date(recoveryTime).toISOString(),
    active: 1,
    idle: 0,
    total: 1,
  }];
  const signal = new AbortController().signal;
  let observations = 0;
  let initialAcceptedBaselineTimeMs;
  let uploadedEvidence;
  let stageSecret;
  const secretBytes = Buffer.alloc(32, 7);
  const encodedSecret = secretBytes.toString("base64url");
  const probe = runRuntimeEvidenceProbe({
    environment,
    dependencies: {
      signal,
      now: () => currentTime,
      readFile: async (path, encoding) => {
        calls.push("readFile");
        if (encoding === "utf8" && String(path).endsWith("hmac")) return encodedSecret;
        throw new Error("UNEXPECTED_PATH");
      },
      decodeHmacSecret: (value) => {
        assert.equal(value, encodedSecret);
        return decodeHmacSecret(value, { allocator: () => secretBytes });
      },
      obtainMetadataCredentials: async () => {
        calls.push("metadata");
        return {
          identityToken: "synthetic.identity.token",
          accessToken: "initial-access-token",
          identity: {
            audience: "https://private-ai-origin.azylgo.pl:8443",
            expiresAt: new Date(nowMs + 3_600_000).toISOString(),
          },
        };
      },
      obtainMetadataAccessToken: async () => {
        calls.push("accessRefresh");
        const refresh = calls.filter((item) => item === "accessRefresh").length;
        return { accessToken: `refreshed-access-token-${refresh}`, expiresInSeconds: 900 };
      },
      readExactGcsObject: async ({ reference, accessToken }) => {
        assert.equal(accessToken, "initial-access-token");
        const generation = "900719925474099312348";
        if (reference.object === launchObject) {
          calls.push("launch");
          return { object: `${reference.object}#${generation}`, generation, bytes: launchDescriptorBytes };
        }
        if (reference.object === candidateManifestObject) {
          calls.push("manifest");
          return { object: `${reference.object}#${generation}`, generation, bytes: Buffer.from(canonicalJson(fixture.manifest)) };
        }
        if (reference.object === candidateProfileObject) {
          calls.push("profile");
          return { object: `${reference.object}#${generation}`, generation, bytes: Buffer.from(canonicalJson(fixture.profile)) };
        }
        throw new Error("UNEXPECTED_GCS_OBJECT");
      },
      readExactGcsGeneration: async (_reference, accessToken) => {
        calls.push("phaseB");
        assert.equal(accessToken, "initial-access-token");
        return fixture.phaseBBytes;
      },
      observeInstanceCount: async ({ accessToken, endMs }) => {
        calls.push("monitoring");
        observations += 1;
        if (baselineNeverZero) {
          assert.equal(accessToken, `refreshed-access-token-${observations}`);
          return activeBaseline;
        }
        const expectedAccessToken = observations <= 2
          ? `refreshed-access-token-${observations}`
          : observations === 3 ? "refreshed-access-token-4" : "refreshed-access-token-5";
        assert.equal(accessToken, expectedAccessToken);
        if (observations === 1) return activeBaseline;
        if (observations === 2) {
          const timeMs = endMs - MONITORING_FRESHNESS_MS + 1_000;
          initialAcceptedBaselineTimeMs = timeMs;
          return [{ timeMs, timestamp: new Date(timeMs).toISOString(), active: 0, idle: 0, total: 0 }];
        }
        return observations === 3 ? baseline : recovery;
      },
      resolveDns: async () => {
        calls.push("dns");
        currentTime += 2_000;
        assert.ok(currentTime - initialAcceptedBaselineTimeMs > MONITORING_FRESHNESS_MS);
        return [{ address: "10.12.0.8", family: 4 }];
      },
      runGatewayChecks: async ({ secret }) => {
        calls.push("gateway");
        stageSecret = secret;
        assert.equal(secret, secretBytes);
        assert.ok(secret.some((byte) => byte !== 0));
        currentTime = primaryStartedAtMs;
        return {
          runtimeTriggerStartedAtMs: primaryStartedAtMs,
          primaryStartedAtMs,
          tls: {
            protocol: "TLSv1.3",
            sanVerified: true,
            chainAuthorized: true,
            observedFingerprintSha256: "1".repeat(64),
            remoteAddressSha256: "2".repeat(64),
          },
          listener: {
            status: 503,
            runtimeListenerReachedBeforeHmacMinted: true,
            ordinaryServingRejected: true,
          },
          clockSkew: {
            past: { status: 401, code: "REQUEST_CLOCK_SKEW" },
            future: { status: 401, code: "REQUEST_CLOCK_SKEW" },
          },
          replay: {
            status: 409,
            code: "REQUEST_REPLAY_DETECTED",
            scope: "same-runtime-process",
            resetSafeReplayProtectionClaimed: false,
          },
          result: {
            status: "verified",
            servingAllowed: false,
            realDossierDataUsed: false,
            responseDigest: "sha256:" + "3".repeat(64),
            syntheticSequence: {
              schemaVersion: "azylgo.private-ai.isolated-synthetic-sequence.v1",
              serviceCount: 4,
              resultDigest: "sha256:" + "4".repeat(64),
              realDossierDataUsed: false,
            },
          },
        };
      },
      runGcsCasProbe: async ({ accessToken }) => {
        calls.push("cas");
        assert.equal(accessToken, "refreshed-access-token-3");
        return {
          schemaVersion: "azylgo.private-ai.gcs-cas-evidence.v1",
          status: "verified",
          prefix: `private-ai-evidence/synthetic/v1/${sourceSha}/runtime-evidence-execution-001`,
          objectNameSha256: "5".repeat(64),
          generation: "900719925474099312346",
          contentSha256: "6".repeat(64),
          createOnlyConflictStatus: 412,
          cleanupVerified: true,
          realDossierDataUsed: false,
        };
      },
      runEgressReachabilityObservation: async () => {
        calls.push("egress");
        return {
          schemaVersion: "azylgo.private-ai.egress-reachability-observation.v1",
          status: "observed",
          coverage: "fixed-target-single-attempt",
          attemptsPerTarget: 1,
          targets: [
            { id: "hosted-ai-openai", connectionEstablished: false, outcome: "timeout" },
            { id: "hosted-ai-anthropic", connectionEstablished: false, outcome: "dns-error" },
            { id: "general-internet", connectionEstablished: false, outcome: "network-error" },
          ],
          hostedAiConnectionObserved: false,
          generalInternetConnectionObserved: false,
          networkPolicyEnforcementClaimed: false,
        };
      },
      sleep: async (milliseconds) => {
        calls.push("sleep");
        const sleepAttempt = calls.filter((item) => item === "sleep").length;
        const expectedWaitMs = baselineNeverZero
          ? Math.min(SCALE_TO_ZERO_BASELINE_POLL_MS,
            SCALE_TO_ZERO_BASELINE_WAIT_MS - ((sleepAttempt - 1) * SCALE_TO_ZERO_BASELINE_POLL_MS))
          : sleepAttempt === 1 ? SCALE_TO_ZERO_BASELINE_POLL_MS : MONITORING_VISIBILITY_WAIT_MS;
        assert.equal(milliseconds, expectedWaitMs);
        currentTime += milliseconds;
      },
      uploadCanonicalEvidence: async ({ evidence, accessToken }) => {
        calls.push("upload");
        assert.equal(accessToken, "refreshed-access-token-6");
        uploadedEvidence = structuredClone(evidence);
        const serialized = canonicalJson(evidence);
        assert.doesNotMatch(serialized, /identityToken|accessToken|nonce|requestBody|responseBody|synthetic readiness only/i);
        assert.equal(serialized.includes(encodedSecret), false);
        assert.equal(evidence.activationAllowedByThisRecordAlone, false);
        assert.equal(evidence.realDossierDataUsed, false);
        assert.equal(evidence.release.launchDescriptor.object, `${launchObject}#900719925474099312348`);
        assert.equal(evidence.release.launchDescriptor.bytesSha256, sha256Hex(launchDescriptorBytes));
        assert.equal(evidence.release.launchDescriptor.savedPlanSha256, planSha);
        assert.equal(evidence.release.terraformPlanBinding.sha256, planSha);
        assert.equal(evidence.release.terraformPlanBinding.appliedTopologyVerifiedByThisRecord, false);
        assert.equal(evidence.metadataIdentity.platformEnforcementClaimed, false);
        assert.equal(evidence.authenticatedGateway.replayRejection.resetSafeReplayProtectionClaimed, false);
        assert.equal(evidence.scaleRecovery.baseline.timestamp, baseline[0].timestamp);
        assert.notEqual(evidence.scaleRecovery.baseline.timestamp,
          new Date(initialAcceptedBaselineTimeMs).toISOString());
        assert.ok(primaryStartedAtMs - Date.parse(evidence.scaleRecovery.baseline.timestamp)
          <= MONITORING_FRESHNESS_MS);
        assert.equal(Object.hasOwn(evidence.execution, "checksCompletedAt"), true);
        assert.equal(Object.hasOwn(evidence.execution, "completedAt"), false);
        assert.equal(Object.hasOwn(evidence, "egressReachabilityObservation"), true);
        assert.equal(evidence.egressReachabilityObservation.status, "observed");
        if (forceDeadlineOverrun) currentTime = nowMs + GLOBAL_DEADLINE_MS + 1;
        else currentTime += 500;
        return {
          object: `${environment.AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT}#900719925474099312347`,
          sha256: "7".repeat(64),
        };
      },
    },
  });
  if (baselineNeverZero) {
    await assert.rejects(probe, { code: "SCALE_TO_ZERO_BASELINE_NOT_PROVEN" });
    assert.ok(secretBytes.every((byte) => byte === 0));
    return { calls };
  }
  if (forceDeadlineOverrun) {
    await assert.rejects(probe, { code: "GLOBAL_DEADLINE_EXCEEDED" });
    assert.ok(uploadedEvidence);
    assert.ok(secretBytes.every((byte) => byte === 0));
    return { calls, uploadedEvidence };
  }
  const receipt = await probe;
  assert.equal(receipt.status, "ok");
  assert.equal(receipt.realDossierDataUsed, false);
  assert.equal(receipt.activationAllowedByThisRecordAlone, false);
  assert.equal(calls.filter((item) => item === "monitoring").length, 4);
  for (const stage of [
    "metadata", "launch", "manifest", "profile", "phaseB", "dns", "gateway", "cas", "egress", "upload",
  ]) {
    assert.equal(calls.filter((item) => item === stage).length, 1, stage);
  }
  assert.equal(calls.filter((item) => item === "sleep").length, 2);
  assert.equal(calls.filter((item) => item === "accessRefresh").length, 6);
  assert.ok(calls.indexOf("accessRefresh") < calls.indexOf("sleep"));
  assert.ok(calls.lastIndexOf("accessRefresh") > calls.indexOf("sleep"));
  const monitoringIndexes = calls.flatMap((item, index) => item === "monitoring" ? [index] : []);
  assert.ok(calls.indexOf("dns") > monitoringIndexes[1], "dns");
  for (const downstreamStage of ["gateway", "cas", "egress"]) {
    assert.ok(calls.indexOf(downstreamStage) > monitoringIndexes[2], downstreamStage);
  }
  assert.ok(uploadedEvidence);
  assert.equal(stageSecret, secretBytes);
  assert.ok(secretBytes.every((byte) => byte === 0));
  assert.equal(canonicalJson(receipt).includes(encodedSecret), false);
  assert.equal(canonicalJson(uploadedEvidence).includes(encodedSecret), false);
  assert.equal(Object.hasOwn(uploadedEvidence.execution, "completedAt"), false);
  assert.ok(Date.parse(receipt.completedAt) >= Date.parse(uploadedEvidence.execution.checksCompletedAt));
  return { calls, receipt, uploadedEvidence };
}

test("one-shot orchestration makes one call per stage and completes only after evidence readback", async () => {
  const { receipt, uploadedEvidence } = await runOrchestrationScenario();
  assert.equal(
    Date.parse(receipt.completedAt),
    Date.parse(uploadedEvidence.execution.checksCompletedAt) + 500,
  );
});

test("one-shot orchestration rejects when evidence upload finishes past the global deadline", async () => {
  const { calls, uploadedEvidence } = await runOrchestrationScenario({ forceDeadlineOverrun: true });
  assert.equal(calls.filter((item) => item === "upload").length, 1);
  assert.equal(Object.hasOwn(uploadedEvidence.execution, "completedAt"), false);
});

test("one-shot orchestration never triggers runtime work when the zero baseline deadline expires", async () => {
  const { calls } = await runOrchestrationScenario({ baselineNeverZero: true });
  assert.equal(calls.filter((item) => item === "monitoring").length,
    Math.ceil(SCALE_TO_ZERO_BASELINE_WAIT_MS / SCALE_TO_ZERO_BASELINE_POLL_MS));
  for (const forbiddenStage of ["dns", "gateway", "cas", "egress", "upload"]) {
    assert.equal(calls.includes(forbiddenStage), false, forbiddenStage);
  }
});

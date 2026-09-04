import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  prepareInterruptedState,
  recoverInterruptedState,
} from "../private-ai/evals/gate-a-recovery-worker.mjs";
import {
  runRecovery,
  validateGateAInput,
} from "../private-ai/evals/gate-a-live-runner.mjs";
import {
  isRfc1918Ipv4,
  validateOfflineHarmonyVocabSource,
} from "../private-ai/release/cloud-run-runtime/run-gate-a-evidence.mjs";
import * as sealed from "../private-ai/runtime/src/sealed-input.mjs";
import { canonicalJson, sha256Digest, sha256Hex } from "../private-ai/runtime/src/canonical.mjs";
import { IdempotencyStore } from "../private-ai/runtime/src/idempotency-store.mjs";

class SharedGenerationCasBackend {
  static objects = new Map();
  static nextGeneration = 1;

  constructor({ bucket, objectPrefix }) {
    assert.equal(bucket, "gate-a-recovery-test-bucket");
    assert.match(objectPrefix, /^gate-a\/test\/execution\/gate-a-recovery-(?:store|evidence)$/u);
    this.objectPrefix = objectPrefix;
    this.distributed = true;
  }

  initialize() {}

  storageKey(key) {
    assert.match(key, /^(?:records|job-pointers)\/[a-f0-9]{64}\.json$/u);
    return `${this.objectPrefix}/${key}`;
  }

  async read(key) {
    const value = SharedGenerationCasBackend.objects.get(this.storageKey(key));
    return value ? structuredClone(value) : null;
  }

  async create(key, value) {
    const storageKey = this.storageKey(key);
    if (SharedGenerationCasBackend.objects.has(storageKey)) {
      const error = new Error("METADATA_CAS_CONFLICT");
      error.code = "METADATA_CAS_CONFLICT";
      throw error;
    }
    const result = { value: structuredClone(value), generation: String(SharedGenerationCasBackend.nextGeneration++) };
    SharedGenerationCasBackend.objects.set(storageKey, result);
    return structuredClone(result);
  }

  async replace(key, generation, value) {
    const storageKey = this.storageKey(key);
    const current = SharedGenerationCasBackend.objects.get(storageKey);
    if (!current || current.generation !== generation) {
      const error = new Error("METADATA_CAS_CONFLICT");
      error.code = "METADATA_CAS_CONFLICT";
      throw error;
    }
    const result = { value: structuredClone(value), generation: String(SharedGenerationCasBackend.nextGeneration++) };
    SharedGenerationCasBackend.objects.set(storageKey, result);
    return structuredClone(result);
  }

  async delete(key, generation) {
    const storageKey = this.storageKey(key);
    const current = SharedGenerationCasBackend.objects.get(storageKey);
    if (!current || current.generation !== generation) return false;
    SharedGenerationCasBackend.objects.delete(storageKey);
    return true;
  }

  async list() {
    throw new Error("GATE_A_RECOVERY_DELEGATE_LIST_FORBIDDEN");
  }
}

const workerInput = Object.freeze({
  schemaVersion: "azylgo.private-ai.gate-a-recovery-worker-input.v1",
  stateBucket: "gate-a-recovery-test-bucket",
  statePrefix: "gate-a/test/execution",
  executionId: `gate-a-${"a".repeat(32)}`,
  modelInvocation: Object.freeze({
    caseIdHash: sha256Hex("real-synthetic-case"),
    count: 1,
    resultDigest: sha256Digest("real-synthetic-result"),
  }),
});

function runRecoveryFixture(mode, inputPath, root) {
  const fixture = new URL("./fixtures/gate-a-recovery-process.mjs", import.meta.url);
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [fileURLToPath(fixture), mode, inputPath, root], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const pid = child.pid;
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    child.once("error", rejectPromise);
    child.once("close", (code, signal) => resolvePromise({
      code,
      signal,
      pid,
      stdout: Buffer.concat(stdout),
      stderr: Buffer.concat(stderr),
    }));
  });
}

async function filesBelow(root) {
  const files = [];
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else files.push(path);
    }
  }
  return files.sort();
}

test("Gate-A recovery crosses a forced process boundary and uses only valid exact CAS record keys", async () => {
  SharedGenerationCasBackend.objects.clear();
  SharedGenerationCasBackend.nextGeneration = 1;
  const metadata = { GcsGenerationCasMetadataBackend: SharedGenerationCasBackend };
  const root = await mkdtemp(join(tmpdir(), "azylgo-gate-a-recovery-unit-"));
  const interrupted = new Error("TEST_SIGKILL_BOUNDARY");
  try {
    await assert.rejects(prepareInterruptedState(workerInput, {
      metadata,
      idempotency: { IdempotencyStore },
      sealed,
      scratchDirectory: join(root, "scratch"),
      now: () => new Date("2026-09-03T01:02:03.000Z"),
      processId: 1001,
      terminate: () => { throw interrupted; },
    }), interrupted);
    assert.equal(SharedGenerationCasBackend.objects.size, 12);
    const result = await recoverInterruptedState(workerInput, {
      metadata,
      idempotency: { IdempotencyStore },
      sealed,
      scratchDirectory: join(root, "scratch"),
      now: () => new Date("2026-09-03T01:03:03.000Z"),
      sleepImpl: async () => {},
      processId: 1002,
    });
    assert.equal(result.status, "verified");
    assert.equal(result.cleanupVerified, true);
    assert.deepEqual(result.exercises.map((item) => item.exerciseType), [
      "queue-redelivery-same-attempt",
      "runtime-restart-fresh-attempt",
      "published-result-reack",
      "key-loss-fail-closed",
      "partial-processing-discard",
    ]);
    assert.equal(result.exercises[0].outcome.resultDigest, workerInput.modelInvocation.resultDigest);
    assert.equal(result.exercises[0].outcome.modelExecutions, 1);
    assert.equal(result.exercises[1].outcome.priorAttemptTerminalCode, "RUNTIME_RESTARTED");
    assert.equal(result.exercises[2].outcome.secondAcknowledgementIdempotent, true);
    assert.equal(result.exercises[2].outcome.modelExecutions, 1);
    assert.equal(result.exercises[3].outcome.observedTerminalCode, "INPUT_KEY_ID_MISMATCH");
    assert.equal(result.exercises[4].outcome.partialPlaintextPersisted, false);
    assert.notEqual(result.processBoundary.interruptedProcessIdentityHash,
      result.processBoundary.recoveryProcessIdentityHash);
    assert.equal(new Set(result.exercises.map((item) => item.transcriptSha256)).size, 5);
    assert.equal(SharedGenerationCasBackend.objects.size, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Gate-A recovery process fixture survives a real SIGKILL and cleans shared scratch and exact metadata", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-gate-a-recovery-process-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inputPath = join(root, "input.json");
  await writeFile(inputPath, canonicalJson(workerInput) + "\n", { flag: "wx", mode: 0o600 });

  const interrupted = await runRecoveryFixture("prepare", inputPath, root);
  assert.equal(interrupted.stdout.length, 0);
  assert.equal(interrupted.stderr.length, 0);
  if (process.platform === "win32") assert.notEqual(interrupted.code, 0);
  else {
    assert.equal(interrupted.code, null);
    assert.equal(interrupted.signal, "SIGKILL");
  }

  const recovered = await runRecoveryFixture("recover", inputPath, root);
  assert.equal(recovered.code, 0, recovered.stderr.toString("utf8"));
  assert.equal(recovered.signal, null);
  assert.equal(recovered.stderr.length, 0);
  const result = JSON.parse(recovered.stdout.toString("utf8"));
  assert.equal(result.status, "verified");
  assert.equal(result.processBoundary.interruptedProcessIdentityHash,
    sha256Hex(`${workerInput.executionId}\0${interrupted.pid}`));
  assert.equal(result.processBoundary.recoveryProcessIdentityHash,
    sha256Hex(`${workerInput.executionId}\0${recovered.pid}`));
  assert.equal(result.exercises[1].outcome.inputRestaged, true);
  assert.equal(result.exercises[1].outcome.freshAttempt, true);
  assert.equal(result.exercises[2].outcome.secondAcknowledgementIdempotent, true);
  assert.deepEqual(await filesBelow(join(root, "scratch")), []);
  assert.deepEqual(await filesBelow(join(root, "metadata")), []);
});

test("Gate-A recovery observation requires an observed SIGKILL and a fresh successful process", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-gate-a-recovery-test-"));
  const exercises = Array.from({ length: 5 }, (_, index) => ({ index }));
  const workerResult = {
    schemaVersion: "azylgo.private-ai.gate-a-recovery-worker-result.v1",
    status: "verified",
    exercises,
    processBoundary: {
      interruptedProcessIdentityHash: "3".repeat(64),
      recoveryProcessIdentityHash: "4".repeat(64),
      interruptedExitRequired: "SIGKILL",
    },
    cleanupVerified: true,
    contentFree: true,
  };
  const input = {
    executionId: workerInput.executionId,
    stateBucket: workerInput.stateBucket,
    statePrefix: workerInput.statePrefix,
    canaryManifest: { schemaVersion: "test" },
    services: { deploymentDigest: sha256Digest("deployment") },
  };
  const modelInvocation = workerInput.modelInvocation;
  try {
    const calls = [];
    const observation = await runRecovery({
      input,
      modelInvocation,
      workDirectory: directory,
      now: () => new Date("2026-09-03T01:02:03.000Z"),
      workerRunner: async (mode) => {
        calls.push(mode);
        return mode === "prepare"
          ? { code: null, signal: "SIGKILL", timedOut: false, pidHash: "3".repeat(64),
            stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
          : { code: 0, signal: null, timedOut: false, pidHash: "4".repeat(64),
            stdout: Buffer.from(canonicalJson(workerResult) + "\n"), stderr: Buffer.alloc(0) };
      },
    });
    assert.deepEqual(calls, ["prepare", "recover"]);
    assert.equal(observation.source, "live-measurement");
    assert.equal(observation.simulation, false);
    assert.deepEqual(observation.exercises, exercises);

    await assert.rejects(runRecovery({
      input,
      modelInvocation,
      workDirectory: directory,
      now: () => new Date("2026-09-03T01:02:03.000Z"),
      workerRunner: async () => ({ code: 0, signal: null, timedOut: false, pidHash: "5".repeat(64),
        stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }),
    }), /GATE_A_RECOVERY_FORCED_EXIT_NOT_OBSERVED/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Gate-A accepts every RFC1918 range and rejects malformed or public IPv4 addresses", () => {
  for (const value of ["10.94.2.3", "172.16.0.1", "172.31.255.254", "192.168.1.9"]) {
    assert.equal(isRfc1918Ipv4(value), true, value);
  }
  for (const value of ["10.94.2", "10.94.2.999", "172.32.0.1", "192.169.1.1", "8.8.8.8", "01.2.3.4"]) {
    assert.equal(isRfc1918Ipv4(value), false, value);
  }
});

test("Gate-A pins the exact Phase-B Harmony transport generation before staging", () => {
  const sourceSha = "1".repeat(40);
  const specSha = "2".repeat(64);
  const phaseAIndexSha = "3".repeat(64);
  const phaseBDirectory = `private-ai-release/phase-b/${sourceSha}/${specSha}/${phaseAIndexSha}`;
  const phaseBObject = `gs://azylgo-private-ai-20260831-release-evidence-eu/${phaseBDirectory}/phase-b-evidence.json#41`;
  const exact = {
    name: "o200k_base.tiktoken",
    sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
    sizeBytes: 3_613_922,
    sha256: "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
    transportObject: `gs://azylgo-private-ai-20260831-release-evidence-eu/${phaseBDirectory}`
      + "/runtime-tools/harmony/446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d/"
      + "o200k_base.tiktoken.json#42",
    transportSha256: "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f",
  };
  assert.deepEqual(validateOfflineHarmonyVocabSource(exact, phaseBObject), {
    object: exact.transportObject,
    sha256: exact.transportSha256,
  });
  assert.throws(() => validateOfflineHarmonyVocabSource({ ...exact, sizeBytes: exact.sizeBytes - 1 }, phaseBObject),
    /GATE_A_HARMONY_VOCAB_BINDING_INVALID/u);
  assert.throws(() => validateOfflineHarmonyVocabSource({
    ...exact,
    transportObject: exact.transportObject.replace("/runtime-tools/harmony/", "/runtime-tools/unbound/"),
  }, phaseBObject), /GATE_A_HARMONY_VOCAB_BINDING_INVALID/u);
  assert.throws(() => validateOfflineHarmonyVocabSource({ ...exact, invented: true }, phaseBObject),
    /GATE_A_HARMONY_VOCAB_SCHEMA_INVALID/u);
});

test("Gate-A live input binds the staged Harmony bytes to the canary manifest mount", async () => {
  const [candidate, registry, corpus] = await Promise.all([
    readFile(new URL("../private-ai/model-manifest.candidate.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../private-ai/evals/language-registry.v1.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../private-ai/evals/corpus.v1.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const sourceSha = "1".repeat(40);
  const producerSha = "2".repeat(40);
  const executionId = "gatea_123456789_1_abcdef123456";
  const toolingRoot = `runtime-candidates/${sourceSha}/gate-a/${producerSha}/${executionId}`;
  const harmonySource = {
    name: "o200k_base.tiktoken",
    sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
    sizeBytes: 3_613_922,
    sha256: "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
    transportObject: "gs://azylgo-private-ai-20260831-release-evidence-eu/private-ai-release/phase-b/"
      + `${sourceSha}/${"3".repeat(64)}/${"4".repeat(64)}/runtime-tools/harmony/`
      + "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d/o200k_base.tiktoken.json#31",
    transportSha256: "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f",
  };
  const launcherSource = {
    object: "gs://azylgo-private-ai-20260831-release-evidence-eu/private-ai-release/phase-b/launcher.json#32",
    sha256: "5".repeat(64),
    repositoryPath: "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py",
  };
  const canaryManifest = structuredClone(candidate);
  canaryManifest.status = "production-active";
  canaryManifest.activation = { allowed: true, blockers: [], evidence: {} };
  canaryManifest.gateAEvidenceCanary = {
    schemaVersion: "azylgo.private-ai.gate-a-closed-canary.v1",
    mode: "transient-closed-synthetic",
    candidateManifestDigest: sha256Digest(canonicalJson(candidate)),
    imageSourceSha: sourceSha,
    producerSha,
    publicInbound: false,
    connectorAttached: false,
    realDossierDataUsed: false,
    activationEvidenceCompatibilityOnly: true,
    startupDiagnosticsLauncher: launcherSource,
    offlineHarmonyVocab: harmonySource,
  };
  const harmonyRuntimeName = `${toolingRoot}/runtime-tools/harmony/${harmonySource.sha256}/${harmonySource.name}.json`;
  const input = {
    schemaVersion: "azylgo.private-ai.gate-a-live-input.v1",
    sourceSha,
    producerSha,
    executionId,
    candidate,
    canaryManifest,
    canaryManifestReference: {
      object: `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${toolingRoot}/canary-manifest.json#33`,
      sha256: sha256Digest(canonicalJson(canaryManifest)).slice(7),
    },
    profile: { profileId: candidate.deploymentProfile.profileId },
    images: Object.fromEntries([
      "AZYLGO_RUNTIME_IMAGE", "AZYLGO_OCR_IMAGE", "AZYLGO_TRANSLATION_IMAGE",
      "AZYLGO_RETRIEVAL_IMAGE", "AZYLGO_GPU_SUPERVISOR_IMAGE",
    ].map((key, index) => [key, `europe-west4-docker.pkg.dev/project/repo/image-${index}@sha256:${String(index + 1).repeat(64)}`])),
    services: { deploymentDigest: sha256Digest("deployment"), bindings: [{}, {}, {}, {}] },
    endpoints: { ocr: "http://10.0.0.2:18081", translation: "http://10.0.0.2:18082",
      retrieval: "http://10.0.0.2:18083", reasoning: "http://10.0.0.2:18084", drafting: "http://10.0.0.2:18084" },
    artifactLockPaths: Object.fromEntries(candidate.models.map(({ role }) => [role, `/tmp/azylgo-gate-a/artifact-locks/${role}.json`])),
    artifactLockObjects: Object.fromEntries(candidate.models.map(({ role }) => [role,
      `gs://azylgo-private-ai-models-eu-20260831/model/${role}/artifact-lock.json`])),
    startupDiagnosticsLauncher: {
      source: launcherSource,
      runtime: { object: `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${toolingRoot}`
        + `/runtime-tools/${launcherSource.sha256}/vllm-startup-diagnostics.py.json#34`, sha256: launcherSource.sha256 },
      path: `/runtime-manifest/${toolingRoot}/runtime-tools/${launcherSource.sha256}/vllm-startup-diagnostics.py.json`,
    },
    offlineHarmonyVocab: {
      source: harmonySource,
      runtime: { object: `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${harmonyRuntimeName}#35`,
        sha256: harmonySource.transportSha256 },
      path: `/runtime-manifest/${harmonyRuntimeName}`,
    },
    registry,
    corpus,
    cases: Array.from({ length: 61 }, (_, index) => ({ index })),
    internalTokenPath: "/runtime-secrets/internal/internal_model_token",
    projectId: "azylgo-private-ai-20260831",
    region: "europe-west4",
    networkName: "azylgo-ai-cloud-run-private",
    subnetworkName: "azylgo-ai-run-runtime-eu",
    denyFirewallRuleName: "azylgo-ai-runtime-deny-egress",
    stateBucket: "azylgo-private-ai-state-eu-20260901",
    statePrefix: `gate-a/${sourceSha}/${producerSha}/${executionId}`,
    releaseBucket: "azylgo-private-ai-20260831-release-evidence-eu",
    outputPrefix: `runtime-evidence/${sourceSha}/gate-a/${producerSha}/${executionId}`,
    denyPolicyDigest: "6".repeat(64),
    runnerImage: `europe-west4-docker.pkg.dev/project/repo/runtime@sha256:${"7".repeat(64)}`,
  };
  assert.equal(validateGateAInput(input), input);
  const detached = structuredClone(input);
  detached.offlineHarmonyVocab.runtime.object = detached.offlineHarmonyVocab.runtime.object
    .replace("/runtime-tools/harmony/", "/runtime-tools/detached/");
  assert.throws(() => validateGateAInput(detached), /GATE_A_HARMONY_VOCAB_INVALID/u);
});

test("Gate-A bootstrap and review bind the recovery worker to exact R bytes", async () => {
  const [producer, bootstrap, reviewer, worker] = await Promise.all([
    readFile(new URL("../private-ai/release/cloud-run-runtime/run-gate-a-evidence.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/evals/gate-a-bootstrap.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-evidence-review.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/evals/gate-a-recovery-worker.mjs", import.meta.url), "utf8"),
  ]);
  for (const text of [producer, reviewer]) assert.match(text, /private-ai\/evals\/gate-a-recovery-worker\.mjs/u);
  assert.match(producer, /runtime-tools\/harmony\/\$\{offlineHarmonyVocab\.sha256\}/u);
  assert.match(producer, /harmonyTransportRecord: downloadedRecord\(harmonyTransportRecord, harmonyTransportRef\)/u);
  assert.match(reviewer, /records\.download\(harmonyTransportRef, "REVIEW_HARMONY_TRANSPORT"\)/u);
  assert.match(reviewer, /GATE_A_HARMONY_VOCAB_EVIDENCE_CHAIN_INVALID/u);
  assert.doesNotMatch(producer, /AZYLGO_VLLM_STARTUP_DIAGNOSTICS_SHA256/u);
  assert.match(bootstrap, /descriptor\.files\.length !== 6/u);
  assert.match(worker, /new dependencies\.idempotency\.IdempotencyStore/u);
  assert.match(worker, /class ExactKnownKeyMetadataBackend/u);
  assert.doesNotMatch(worker, /delegate\.list\(/u);
  assert.match(worker, /gate-a-recovery-generation-transcript\.v1/u);
  assert.match(worker, /terminate = \(\) => process\.kill\(process\.pid, "SIGKILL"\)/u);
  assert.match(reviewer, /sourceReference\.sha256 !== rawSha256\(sourceBytes\[sourcePath\]\)/u);
  assert.match(producer, /producerSha: stageProducerSha/u);
  assert.match(producer,
    /\["merge-base", "--is-ancestor", sourceSha, stageProducerSha\]/u);
  assert.match(producer,
    /\["merge-base", "--is-ancestor", stageProducerSha, workflow\.workflowSha\]/u);
});

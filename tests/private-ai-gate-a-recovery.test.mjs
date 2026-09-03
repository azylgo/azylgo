import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  prepareInterruptedState,
  recoverInterruptedState,
} from "../private-ai/evals/gate-a-recovery-worker.mjs";
import {
  runRecovery,
} from "../private-ai/evals/gate-a-live-runner.mjs";
import {
  isRfc1918Ipv4,
} from "../private-ai/release/cloud-run-runtime/run-gate-a-evidence.mjs";
import * as sealed from "../private-ai/runtime/src/sealed-input.mjs";
import { canonicalJson, sha256Digest, sha256Hex } from "../private-ai/runtime/src/canonical.mjs";

class SharedGenerationCasBackend {
  static objects = new Map();
  static nextGeneration = 1;

  constructor({ bucket, objectPrefix }) {
    assert.equal(bucket, "gate-a-recovery-test-bucket");
    assert.equal(objectPrefix, "gate-a/test/execution");
  }

  async read(key) {
    assert.match(key, /^records\/[a-f0-9]{64}\.json$/u);
    const value = SharedGenerationCasBackend.objects.get(key);
    return value ? structuredClone(value) : null;
  }

  async create(key, value) {
    assert.match(key, /^records\/[a-f0-9]{64}\.json$/u);
    if (SharedGenerationCasBackend.objects.has(key)) {
      const error = new Error("METADATA_CAS_CONFLICT");
      error.code = "METADATA_CAS_CONFLICT";
      throw error;
    }
    const result = { value: structuredClone(value), generation: String(SharedGenerationCasBackend.nextGeneration++) };
    SharedGenerationCasBackend.objects.set(key, result);
    return structuredClone(result);
  }

  async replace(key, generation, value) {
    const current = SharedGenerationCasBackend.objects.get(key);
    if (!current || current.generation !== generation) {
      const error = new Error("METADATA_CAS_CONFLICT");
      error.code = "METADATA_CAS_CONFLICT";
      throw error;
    }
    const result = { value: structuredClone(value), generation: String(SharedGenerationCasBackend.nextGeneration++) };
    SharedGenerationCasBackend.objects.set(key, result);
    return structuredClone(result);
  }

  async delete(key, generation) {
    const current = SharedGenerationCasBackend.objects.get(key);
    if (!current || current.generation !== generation) return false;
    SharedGenerationCasBackend.objects.delete(key);
    return true;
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

test("Gate-A recovery crosses a forced process boundary and uses only valid exact CAS record keys", async () => {
  SharedGenerationCasBackend.objects.clear();
  SharedGenerationCasBackend.nextGeneration = 1;
  const metadata = { GcsGenerationCasMetadataBackend: SharedGenerationCasBackend };
  const interrupted = new Error("TEST_SIGKILL_BOUNDARY");
  await assert.rejects(prepareInterruptedState(workerInput, {
    metadata,
    sealed,
    processId: 1001,
    terminate: () => { throw interrupted; },
  }), interrupted);
  assert.equal(SharedGenerationCasBackend.objects.size, 5);
  const result = await recoverInterruptedState(workerInput, { metadata, sealed, processId: 1002 });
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
  assert.equal(result.exercises[1].outcome.priorAttemptTerminalCode, "RUNTIME_RESTARTED");
  assert.equal(result.exercises[2].outcome.secondAcknowledgementIdempotent, true);
  assert.equal(result.exercises[3].outcome.observedTerminalCode, "INPUT_KEY_ID_MISMATCH");
  assert.equal(result.exercises[4].outcome.partialPlaintextPersisted, false);
  assert.notEqual(result.processBoundary.interruptedProcessIdentityHash,
    result.processBoundary.recoveryProcessIdentityHash);
  assert.equal(SharedGenerationCasBackend.objects.size, 0);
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

test("Gate-A bootstrap and review bind the recovery worker to exact R bytes", async () => {
  const [producer, bootstrap, reviewer, worker] = await Promise.all([
    readFile(new URL("../private-ai/release/cloud-run-runtime/run-gate-a-evidence.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/evals/gate-a-bootstrap.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-evidence-review.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/evals/gate-a-recovery-worker.mjs", import.meta.url), "utf8"),
  ]);
  for (const text of [producer, reviewer]) assert.match(text, /private-ai\/evals\/gate-a-recovery-worker\.mjs/u);
  assert.match(bootstrap, /descriptor\.files\.length !== 6/u);
  assert.match(worker, /records\/\$\{sha256Hex\(/u);
  assert.doesNotMatch(worker, /`(?:queue|restart|reack|partial)\//u);
  assert.match(worker, /terminate = \(\) => process\.kill\(process\.pid, "SIGKILL"\)/u);
  assert.match(reviewer, /sourceReference\.sha256 !== rawSha256\(sourceBytes\[sourcePath\]\)/u);
});

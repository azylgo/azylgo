#!/usr/bin/env node

import {
  constants,
  createCipheriv,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { readFile, readdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

import { canonicalJson, sha256Digest, sha256Hex } from "../runtime/src/canonical.mjs";

const DIGEST = /^sha256:[a-f0-9]{64}$/u;
const EXECUTION_ID = /^[A-Za-z0-9_-]{20,120}$/u;
const BUCKET = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/u;
const PREFIX = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/u;
const LOGICAL_KEY = /^(?:records|job-pointers)\/[a-f0-9]{64}\.json$/u;
const RUNTIME_MODULE_ROOT = "/opt/azylgo/private-ai/src";
const DEFAULT_WORK_DIRECTORY = "/tmp/azylgo-gate-a";
const LEASE_TTL_MS = 30_000;
const EXERCISE_TYPES = Object.freeze([
  "queue-redelivery-same-attempt",
  "runtime-restart-fresh-attempt",
  "published-result-reack",
  "key-loss-fail-closed",
  "partial-processing-discard",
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

function elapsed(started) {
  return Math.max(1, Math.round(performance.now() - started));
}

function recordKey(idempotencyKey) {
  return `records/${sha256Hex(`idempotency\0${idempotencyKey}`)}.json`;
}

function pointerKey(jobId) {
  return `job-pointers/${sha256Hex(`job\0${jobId}`)}.json`;
}

function evidenceKey(input, label) {
  return `records/${sha256Hex(`gate-a-recovery-evidence\0${input.executionId}\0${label}`)}.json`;
}

function descriptor(input, exerciseType, attemptCount) {
  const seed = `${input.executionId}\0${exerciseType}`;
  const jobId = `job_${sha256Hex(`job-id\0${seed}`).slice(0, 48)}`;
  const attemptIds = Array.from({ length: attemptCount }, (_, index) => (
    `attempt_${sha256Hex(`attempt-id\0${seed}\0${index}`).slice(0, 48)}`
  ));
  const idempotencyKeys = Array.from({ length: attemptCount }, (_, index) => (
    `gate-a-recovery-${sha256Hex(`idempotency-key\0${seed}\0${index}`)}`
  ));
  const inputBytes = Buffer.from(canonicalJson({
    schemaVersion: "azylgo.private-ai.gate-a-recovery-synthetic-input.v1",
    exerciseType,
    caseIdHash: input.modelInvocation.caseIdHash,
  }));
  const inputDigest = sha256Digest(inputBytes);
  const request = (index) => Object.freeze({
    schemaVersion: "azylgo.private-ai.job.v1",
    jobId,
    attemptId: attemptIds[index],
    operation: "extract-facts",
    manifestId: `gate-a-recovery-${sha256Hex(input.executionId).slice(0, 32)}`,
    inputRef: `private://job-input/${jobId}`,
    inputDigest,
    idempotencyKey: idempotencyKeys[index],
  });
  return Object.freeze({
    exerciseType,
    jobId,
    jobIdHash: sha256Hex(jobId),
    attemptIds,
    attemptIdHashes: attemptIds.map((value) => sha256Hex(value)),
    idempotencyKeys,
    recordKeys: idempotencyKeys.map(recordKey),
    pointerKey: pointerKey(jobId),
    inputBytes,
    inputDigest,
    request,
  });
}

function descriptors(input) {
  return Object.freeze({
    queue: descriptor(input, EXERCISE_TYPES[0], 1),
    restart: descriptor(input, EXERCISE_TYPES[1], 2),
    reack: descriptor(input, EXERCISE_TYPES[2], 1),
    keyLoss: descriptor(input, EXERCISE_TYPES[3], 1),
    partial: descriptor(input, EXERCISE_TYPES[4], 2),
  });
}

function validateInput(value) {
  exactKeys(value, [
    "schemaVersion", "stateBucket", "statePrefix", "executionId", "modelInvocation",
  ], "GATE_A_RECOVERY_WORKER_INPUT_SCHEMA_INVALID");
  exactKeys(value.modelInvocation, ["caseIdHash", "count", "resultDigest"],
    "GATE_A_RECOVERY_WORKER_MODEL_INVOCATION_SCHEMA_INVALID");
  if (value.schemaVersion !== "azylgo.private-ai.gate-a-recovery-worker-input.v1"
    || !BUCKET.test(value.stateBucket || "") || !PREFIX.test(value.statePrefix || "")
    || value.statePrefix.endsWith("/") || value.statePrefix.split("/").some((part) => part === "..")
    || !EXECUTION_ID.test(value.executionId || "") || !DIGEST.test(value.modelInvocation.resultDigest || "")
    || !/^[a-f0-9]{64}$/u.test(value.modelInvocation.caseIdHash || "") || value.modelInvocation.count !== 1) {
    fail("GATE_A_RECOVERY_WORKER_INPUT_INVALID");
  }
  return value;
}

async function runtimeModules() {
  const [metadata, sealed, idempotency] = await Promise.all([
    import(pathToFileURL(`${RUNTIME_MODULE_ROOT}/metadata-backend.mjs`).href),
    import(pathToFileURL(`${RUNTIME_MODULE_ROOT}/sealed-input.mjs`).href),
    import(pathToFileURL(`${RUNTIME_MODULE_ROOT}/idempotency-store.mjs`).href),
  ]);
  if (typeof metadata.GcsGenerationCasMetadataBackend !== "function"
    || typeof sealed.decryptSealedInput !== "function"
    || typeof idempotency.IdempotencyStore !== "function") fail("GATE_A_RECOVERY_RUNTIME_MODULE_INVALID");
  return { metadata, sealed, idempotency };
}

export function recoveryScratchDirectory(input, workDirectory = DEFAULT_WORK_DIRECTORY) {
  return resolve(workDirectory, `recovery-scratch-${sha256Hex(input.executionId)}`);
}

class ExactKnownKeyMetadataBackend {
  constructor(delegate, knownKeys) {
    this.delegate = delegate;
    this.knownKeys = Object.freeze([...new Set(knownKeys)].sort());
    if (this.knownKeys.length === 0 || this.knownKeys.some((key) => !LOGICAL_KEY.test(key))) {
      fail("GATE_A_RECOVERY_KNOWN_KEY_SET_INVALID");
    }
    this.allowed = new Set(this.knownKeys);
    this.distributed = delegate.distributed === true;
  }

  assertKnown(key) {
    if (!this.allowed.has(key)) fail("GATE_A_RECOVERY_UNKNOWN_METADATA_KEY");
    return key;
  }

  initialize() {
    return this.delegate.initialize();
  }

  read(key, code) {
    return this.delegate.read(this.assertKnown(key), code);
  }

  create(key, value) {
    return this.delegate.create(this.assertKnown(key), value);
  }

  replace(key, generation, value) {
    return this.delegate.replace(this.assertKnown(key), generation, value);
  }

  delete(key, generation) {
    return this.delegate.delete(this.assertKnown(key), generation);
  }

  async list(prefix, code) {
    if (prefix !== "records/" && prefix !== "job-pointers/") fail("GATE_A_RECOVERY_PREFIX_INVALID");
    const entries = [];
    // The store's scan API is intentionally satisfied from the reviewed finite
    // key set. The GCS delegate's bucket-list operation is never invoked.
    for (const key of this.knownKeys) {
      if (!key.startsWith(prefix)) continue;
      const value = await this.delegate.read(key, code);
      if (value) entries.push(Object.freeze({ key, ...value }));
    }
    return entries;
  }
}

function knownStoreKeys(items) {
  return Object.values(items)
    .filter((item) => item.exerciseType !== "key-loss-fail-closed")
    .flatMap((item) => [item.pointerKey, ...item.recordKeys]);
}

function evidenceKeys(input) {
  return Object.freeze([
    evidenceKey(input, "prepare-checkpoint"),
    evidenceKey(input, "key-loss-state"),
    evidenceKey(input, "model-counter-queue"),
    evidenceKey(input, "model-counter-restart"),
    evidenceKey(input, "model-counter-reack"),
  ]);
}

async function createResources(input, dependencies, processId) {
  const items = descriptors(input);
  const storeDelegate = new dependencies.metadata.GcsGenerationCasMetadataBackend({
    bucket: input.stateBucket,
    objectPrefix: `${input.statePrefix}/gate-a-recovery-store`,
  });
  const storeBackend = new ExactKnownKeyMetadataBackend(storeDelegate, knownStoreKeys(items));
  const evidenceDelegate = new dependencies.metadata.GcsGenerationCasMetadataBackend({
    bucket: input.stateBucket,
    objectPrefix: `${input.statePrefix}/gate-a-recovery-evidence`,
  });
  const evidenceBackend = new ExactKnownKeyMetadataBackend(evidenceDelegate, evidenceKeys(input));
  const processIdentityHash = sha256Hex(`${input.executionId}\0${processId}`);
  const scratchDirectory = dependencies.scratchDirectory
    || recoveryScratchDirectory(input, dependencies.workDirectory || DEFAULT_WORK_DIRECTORY);
  const store = new dependencies.idempotency.IdempotencyStore({
    metadataDirectory: "generation-cas-only",
    metadataBackend: storeBackend,
    scratchDirectory,
    stagedInputTtlMs: 300_000,
    leaseTtlMs: dependencies.leaseTtlMs || LEASE_TTL_MS,
    instanceId: processIdentityHash,
    now: dependencies.now || (() => new Date()),
  });
  await Promise.all([store.initialize(), evidenceBackend.initialize()]);
  return Object.freeze({
    items,
    store,
    storeBackend,
    evidenceBackend,
    processIdentityHash,
    scratchDirectory,
    leaseTtlMs: dependencies.leaseTtlMs || LEASE_TTL_MS,
  });
}

async function requireAbsent(backend, keys) {
  for (const key of keys) {
    if (await backend.read(key, "GATE_A_RECOVERY_STATE_INVALID") !== null) {
      fail("GATE_A_RECOVERY_STATE_ALREADY_EXISTS");
    }
  }
}

async function envelope(backend, key, code) {
  const value = await backend.read(key, code);
  if (!value || typeof value.generation !== "string") fail(code);
  return value;
}

async function executeMeasuredModelCall(evidenceBackend, input, label, processIdentityHash, item, attemptIndex) {
  const key = evidenceKey(input, `model-counter-${label}`);
  const before = await evidenceBackend.read(key, "GATE_A_RECOVERY_MODEL_COUNTER_INVALID");
  const value = Object.freeze({
    schemaVersion: "azylgo.private-ai.gate-a-recovery-model-counter.v1",
    count: (before?.value?.count || 0) + 1,
    resultDigest: input.modelInvocation.resultDigest,
    sourceCaseIdHash: input.modelInvocation.caseIdHash,
    jobIdHash: item.jobIdHash,
    attemptIdHash: item.attemptIdHashes[attemptIndex],
    inputDigest: item.inputDigest,
    lastProcessIdentityHash: processIdentityHash,
  });
  const after = before
    ? await evidenceBackend.replace(key, before.generation, value)
    : await evidenceBackend.create(key, value);
  return Object.freeze({
    count: value.count,
    resultDigest: value.resultDigest,
    sourceCaseIdHash: value.sourceCaseIdHash,
    jobIdHash: value.jobIdHash,
    attemptIdHash: value.attemptIdHash,
    inputDigest: value.inputDigest,
    processIdentityHash: value.lastProcessIdentityHash,
    beforeGeneration: before?.generation || null,
    afterGeneration: after.generation,
  });
}

function syntheticResult(item, attemptIndex, resultDigest) {
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.gate-a-recovery-synthetic-result.v1",
    jobId: item.jobId,
    attemptId: item.attemptIds[attemptIndex],
    resultDigest,
  });
}

async function runDeliveredAttempt({ store, storeBackend, evidenceBackend, input, item, counterLabel,
  processIdentityHash, proveReplay }) {
  const staged = await store.stageInput(item.jobId, item.inputDigest, Buffer.from(item.inputBytes));
  const firstClaim = await store.claim(item.request(0));
  const claimed = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_CLAIM_STATE_INVALID");
  let replayClaim = null;
  let replayEnvelope = null;
  if (proveReplay) {
    replayClaim = await store.claim(item.request(0));
    replayEnvelope = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_REPLAY_STATE_INVALID");
  }
  await store.update(item.jobId, item.attemptIds[0], ["accepted"], { status: "processing", errorCode: null });
  const processing = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_PROCESSING_STATE_INVALID");
  const model = await executeMeasuredModelCall(
    evidenceBackend, input, counterLabel, processIdentityHash, item, 0,
  );
  await store.complete(item.jobId, item.attemptIds[0], syntheticResult(item, 0, model.resultDigest));
  const succeeded = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_SUCCEEDED_STATE_INVALID");
  const persistedResult = await store.readResult(item.jobId);
  if (persistedResult.resultDigest !== model.resultDigest) fail("GATE_A_RECOVERY_RESULT_DIGEST_INVALID");
  let delivered = null;
  if (proveReplay) {
    await store.acknowledgeResult(item.jobId, item.attemptIds[0], model.resultDigest);
    delivered = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_DELIVERED_STATE_INVALID");
  }
  return Object.freeze({
    staged,
    firstClaim: { replay: firstClaim.replay, owned: firstClaim.owned },
    replayClaim: replayClaim && { replay: replayClaim.replay, owned: replayClaim.owned },
    generations: {
      claimed: claimed.generation,
      replay: replayEnvelope?.generation || null,
      processing: processing.generation,
      succeeded: succeeded.generation,
      delivered: delivered?.generation || null,
    },
    model,
    pointerGeneration: (await envelope(storeBackend, item.pointerKey,
      "GATE_A_RECOVERY_POINTER_STATE_INVALID")).generation,
  });
}

async function prepareActiveAttempt(store, storeBackend, item) {
  const staged = await store.stageInput(item.jobId, item.inputDigest, Buffer.from(item.inputBytes));
  const claimed = await store.claim(item.request(0));
  const accepted = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_ACCEPTED_STATE_INVALID");
  await store.update(item.jobId, item.attemptIds[0], ["accepted"], { status: "processing", errorCode: null });
  const processing = await envelope(storeBackend, item.recordKeys[0], "GATE_A_RECOVERY_PROCESSING_STATE_INVALID");
  return Object.freeze({
    staged,
    claim: { replay: claimed.replay, owned: claimed.owned },
    generations: { accepted: accepted.generation, processing: processing.generation },
    pointerGeneration: (await envelope(storeBackend, item.pointerKey,
      "GATE_A_RECOVERY_POINTER_STATE_INVALID")).generation,
  });
}

async function createKeyLossState(input, evidenceBackend, sealed, processIdentityHash, item) {
  const originalKeyId = `gcp-sm:gate-a-input-key:v1-${item.jobIdHash.slice(0, 20)}`;
  const plaintext = Buffer.from(`synthetic-key-loss:${input.executionId}`, "utf8");
  const contentKey = randomBytes(32);
  const iv = randomBytes(12);
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const metadataHeaders = {
    schemaVersion: "azylgo.private-ai.sealed-input.v1",
    jobId: item.jobId,
    inputDigest: sha256Digest(plaintext),
    keyId: originalKeyId,
  };
  const cipher = createCipheriv("aes-256-gcm", contentKey, iv);
  cipher.setAAD(sealed.sealedInputAad(metadataHeaders));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const wrappedKey = publicEncrypt({
    key: publicKey,
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: "sha256",
  }, contentKey);
  const headers = {
    "x-azylgo-schema": metadataHeaders.schemaVersion,
    "x-azylgo-job-id": metadataHeaders.jobId,
    "x-azylgo-input-digest": metadataHeaders.inputDigest,
    "x-azylgo-key-id": metadataHeaders.keyId,
    "x-azylgo-key-algorithm": "RSA-OAEP-256",
    "x-azylgo-content-algorithm": "A256GCM",
    "x-azylgo-wrapped-key": wrappedKey.toString("base64url"),
    "x-azylgo-iv": iv.toString("base64url"),
    "x-azylgo-auth-tag": authTag.toString("base64url"),
  };
  const verified = sealed.decryptSealedInput({
    headers: new Headers(headers),
    ciphertext,
    privateKeyPem: privateKey,
    expectedKeyId: originalKeyId,
  });
  if (!verified.plaintext.equals(plaintext)) fail("GATE_A_RECOVERY_SEALED_INPUT_SELF_TEST_FAILED");
  verified.plaintext.fill(0);
  const created = await evidenceBackend.create(evidenceKey(input, "key-loss-state"), {
    headers,
    ciphertext: ciphertext.toString("base64url"),
    originalPublicKeySha256: sha256Hex(publicKey.export({ type: "spki", format: "der" })),
    privateKeyPersisted: false,
    producerProcessIdentityHash: processIdentityHash,
  });
  plaintext.fill(0);
  contentKey.fill(0);
  void privateKey;
  return created.generation;
}

export async function prepareInterruptedState(input, dependencies) {
  const {
    metadata,
    sealed,
    idempotency,
    terminate = () => process.kill(process.pid, "SIGKILL"),
    processId = process.pid,
  } = dependencies;
  const resources = await createResources(input, { ...dependencies, metadata, sealed, idempotency }, processId);
  const { items, store, storeBackend, evidenceBackend, processIdentityHash } = resources;
  await Promise.all([
    requireAbsent(storeBackend, storeBackend.knownKeys),
    requireAbsent(evidenceBackend, evidenceBackend.knownKeys),
  ]);

  const queue = await runDeliveredAttempt({
    store, storeBackend, evidenceBackend, input, item: items.queue, counterLabel: "queue",
    processIdentityHash, proveReplay: true,
  });
  const restart = await prepareActiveAttempt(store, storeBackend, items.restart);
  const reack = await runDeliveredAttempt({
    store, storeBackend, evidenceBackend, input, item: items.reack, counterLabel: "reack",
    processIdentityHash, proveReplay: false,
  });
  const partial = await prepareActiveAttempt(store, storeBackend, items.partial);
  const partialBuffer = randomBytes(32);
  const keyLossGeneration = await createKeyLossState(
    input, evidenceBackend, sealed, processIdentityHash, items.keyLoss,
  );
  const checkpoint = Object.freeze({
    schemaVersion: "azylgo.private-ai.gate-a-recovery-prepare-checkpoint.v1",
    processIdentityHash,
    queue,
    restart,
    reack,
    partial: {
      ...partial,
      memoryBufferDigest: sha256Digest(partialBuffer),
      plaintextPersisted: false,
      resultPublished: false,
    },
    keyLossGeneration,
  });
  await evidenceBackend.create(evidenceKey(input, "prepare-checkpoint"), checkpoint);
  void partialBuffer;
  terminate();
  fail("GATE_A_RECOVERY_SIGKILL_NOT_DELIVERED");
}

function exerciseRecord(descriptorValue, started, outcome, transcript) {
  const identity = {
    exerciseType: descriptorValue.exerciseType,
    jobIdHash: descriptorValue.jobIdHash,
    attemptIdHashes: descriptorValue.attemptIdHashes,
  };
  return Object.freeze({
    ...identity,
    durationMs: elapsed(started),
    outcome,
    transcriptSha256: sha256Digest({
      schemaVersion: "azylgo.private-ai.gate-a-recovery-generation-transcript.v1",
      ...identity,
      transcript,
    }),
  });
}

function assertChanged(values, code) {
  if (values.some((value) => typeof value !== "string") || new Set(values).size !== values.length) fail(code);
}

async function waitForInterruptedLeases(storeBackend, checkpoint, now, sleepImpl, leaseTtlMs, items) {
  const restart = await envelope(storeBackend, items.restart.recordKeys[0], "GATE_A_RESTART_STATE_INVALID");
  const reack = await envelope(storeBackend, items.reack.recordKeys[0], "GATE_A_REACK_STATE_INVALID");
  const partial = await envelope(storeBackend, items.partial.recordKeys[0], "GATE_A_PARTIAL_STATE_INVALID");
  if (restart.generation !== checkpoint.restart.generations.processing
    || reack.generation !== checkpoint.reack.generations.succeeded
    || partial.generation !== checkpoint.partial.generations.processing) {
    fail("GATE_A_RECOVERY_PREPARE_GENERATION_MISMATCH");
  }
  const expiry = Math.max(
    Date.parse(restart.value.leaseExpiresAt || ""),
    Date.parse(partial.value.leaseExpiresAt || ""),
    Date.parse(reack.value.updatedAt || "") + leaseTtlMs,
  );
  if (!Number.isFinite(expiry)) fail("GATE_A_RECOVERY_LEASE_INVALID");
  const waitMs = Math.max(0, expiry - now().getTime() + 25);
  if (waitMs > leaseTtlMs + 1000) fail("GATE_A_RECOVERY_LEASE_WAIT_INVALID");
  if (waitMs > 0) await sleepImpl(waitMs);
  return Object.freeze({ restart, reack, partial, waitedMs: waitMs });
}

async function cleanupBackend(backend) {
  for (const key of backend.knownKeys) {
    const current = await backend.read(key, "GATE_A_RECOVERY_CLEANUP_READ_INVALID");
    if (current && !(await backend.delete(key, current.generation))) fail("GATE_A_RECOVERY_CLEANUP_FAILED");
    if (await backend.read(key, "GATE_A_RECOVERY_CLEANUP_VERIFY_INVALID") !== null) {
      fail("GATE_A_RECOVERY_CLEANUP_VERIFY_FAILED");
    }
  }
}

async function cleanupResources(storeBackend, evidenceBackend, scratchDirectory) {
  let firstError;
  for (const cleanup of [
    () => cleanupBackend(storeBackend),
    () => cleanupBackend(evidenceBackend),
    () => rm(scratchDirectory, { recursive: true, force: true }),
  ]) {
    try { await cleanup(); }
    catch (error) { firstError ||= error; }
  }
  if (firstError) throw firstError;
}

async function scratchEntries(scratchDirectory) {
  const entries = [];
  for (const child of ["inputs", "results"]) {
    try {
      for (const name of await readdir(join(scratchDirectory, child))) entries.push(`${child}/${name}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return entries;
}

export async function recoverInterruptedState(input, dependencies) {
  const {
    metadata,
    sealed,
    idempotency,
    processId = process.pid,
    now = () => new Date(),
    sleepImpl = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  } = dependencies;
  const resources = await createResources(input, { ...dependencies, metadata, sealed, idempotency, now }, processId);
  const {
    items, store, storeBackend, evidenceBackend, processIdentityHash: recoveryProcessIdentityHash,
    scratchDirectory, leaseTtlMs,
  } = resources;
  let result;
  try {
    const checkpointEnvelope = await envelope(evidenceBackend, evidenceKey(input, "prepare-checkpoint"),
      "GATE_A_RECOVERY_CHECKPOINT_INVALID");
    const checkpoint = checkpointEnvelope.value;
    exactKeys(checkpoint, [
      "schemaVersion", "processIdentityHash", "queue", "restart", "reack", "partial", "keyLossGeneration",
    ], "GATE_A_RECOVERY_CHECKPOINT_SCHEMA_INVALID");
    if (checkpoint.schemaVersion !== "azylgo.private-ai.gate-a-recovery-prepare-checkpoint.v1"
      || !/^[a-f0-9]{64}$/u.test(checkpoint.processIdentityHash || "")
      || checkpoint.processIdentityHash === recoveryProcessIdentityHash) fail("GATE_A_RECOVERY_PROCESS_BOUNDARY_INVALID");
    const interruptedProcessIdentityHash = checkpoint.processIdentityHash;
    if (checkpoint.restart?.staged?.replay !== false || checkpoint.restart?.claim?.replay !== false
      || checkpoint.restart?.claim?.owned !== true
      || checkpoint.reack?.staged?.replay !== false || checkpoint.reack?.firstClaim?.replay !== false
      || checkpoint.reack?.firstClaim?.owned !== true || checkpoint.reack?.model?.count !== 1
      || checkpoint.partial?.staged?.replay !== false || checkpoint.partial?.claim?.replay !== false
      || checkpoint.partial?.claim?.owned !== true) {
      fail("GATE_A_RECOVERY_PREPARE_MEASUREMENT_INVALID");
    }

    const prior = await waitForInterruptedLeases(
      storeBackend, checkpoint, now, sleepImpl, leaseTtlMs, items,
    );
    const expired = await store.expireInterruptedJobs();
    if (expired !== 3) fail("GATE_A_RECOVERY_INTERRUPTED_JOB_COUNT_INVALID");
    const restartFailed = await envelope(storeBackend, items.restart.recordKeys[0], "GATE_A_RESTART_STATE_INVALID");
    const reackFailed = await envelope(storeBackend, items.reack.recordKeys[0], "GATE_A_REACK_STATE_INVALID");
    const partialFailed = await envelope(storeBackend, items.partial.recordKeys[0], "GATE_A_PARTIAL_STATE_INVALID");
    for (const value of [restartFailed, reackFailed, partialFailed]) {
      if (value.value.status !== "failed" || value.value.errorCode !== "RUNTIME_RESTARTED") {
        fail("GATE_A_RECOVERY_INTERRUPTED_STATE_INVALID");
      }
    }

    const exercises = [];
    let started = performance.now();
    const queueState = await envelope(storeBackend, items.queue.recordKeys[0], "GATE_A_QUEUE_STATE_INVALID");
    const queueCounter = await envelope(evidenceBackend, evidenceKey(input, "model-counter-queue"),
      "GATE_A_RECOVERY_MODEL_COUNTER_INVALID");
    assertChanged([
      checkpoint.queue.generations.claimed,
      checkpoint.queue.generations.processing,
      checkpoint.queue.generations.succeeded,
      checkpoint.queue.generations.delivered,
    ], "GATE_A_QUEUE_GENERATION_TRANSITION_INVALID");
    if (checkpoint.queue.staged.replay !== false || checkpoint.queue.firstClaim.replay !== false
      || checkpoint.queue.firstClaim.owned !== true
      || checkpoint.queue.replayClaim?.replay !== true || checkpoint.queue.replayClaim?.owned !== true
      || checkpoint.queue.generations.claimed !== checkpoint.queue.generations.replay
      || queueState.generation !== checkpoint.queue.generations.delivered
      || queueState.value.status !== "delivered" || queueState.value.resultDigest !== input.modelInvocation.resultDigest
      || queueCounter.generation !== checkpoint.queue.model.afterGeneration
      || queueCounter.value.count !== 1 || queueCounter.value.resultDigest !== input.modelInvocation.resultDigest
      || queueCounter.value.sourceCaseIdHash !== input.modelInvocation.caseIdHash
      || queueCounter.value.jobIdHash !== items.queue.jobIdHash
      || queueCounter.value.attemptIdHash !== items.queue.attemptIdHashes[0]
      || queueCounter.value.inputDigest !== items.queue.inputDigest
      || queueCounter.value.lastProcessIdentityHash !== interruptedProcessIdentityHash) {
      fail("GATE_A_QUEUE_REDELIVERY_NOT_PROVEN");
    }
    exercises.push(exerciseRecord(items.queue, started, {
      firstAccepted: true,
      redeliveryReportedReplay: true,
      sameAttempt: true,
      sameIdempotencyKey: true,
      modelExecutions: queueCounter.value.count,
      resultDigest: queueState.value.resultDigest,
      resultDigestStable: true,
      terminalStatus: queueState.value.status,
    }, {
      prepareCheckpointGeneration: checkpointEnvelope.generation,
      recordGenerations: checkpoint.queue.generations,
      pointerGeneration: checkpoint.queue.pointerGeneration,
      modelCounterGeneration: queueCounter.generation,
      claims: { first: checkpoint.queue.firstClaim, redelivery: checkpoint.queue.replayClaim },
    }));

    started = performance.now();
    const restaged = await store.stageInput(items.restart.jobId, items.restart.inputDigest,
      Buffer.from(items.restart.inputBytes));
    const freshClaim = await store.claim(items.restart.request(1));
    const restartAccepted = await envelope(storeBackend, items.restart.recordKeys[1], "GATE_A_RESTART_STATE_INVALID");
    const freshPointer = await envelope(storeBackend, items.restart.pointerKey, "GATE_A_RESTART_POINTER_INVALID");
    await store.update(items.restart.jobId, items.restart.attemptIds[1], ["accepted"], {
      status: "processing", errorCode: null,
    });
    const restartProcessing = await envelope(storeBackend, items.restart.recordKeys[1], "GATE_A_RESTART_STATE_INVALID");
    const restartModel = await executeMeasuredModelCall(
      evidenceBackend, input, "restart", recoveryProcessIdentityHash, items.restart, 1,
    );
    await store.complete(items.restart.jobId, items.restart.attemptIds[1],
      syntheticResult(items.restart, 1, restartModel.resultDigest));
    const restartSucceeded = await envelope(storeBackend, items.restart.recordKeys[1], "GATE_A_RESTART_STATE_INVALID");
    await store.acknowledgeResult(items.restart.jobId, items.restart.attemptIds[1], restartModel.resultDigest);
    const restartDelivered = await envelope(storeBackend, items.restart.recordKeys[1], "GATE_A_RESTART_STATE_INVALID");
    assertChanged([
      checkpoint.restart.generations.processing,
      restartFailed.generation,
    ], "GATE_A_RESTART_PRIOR_GENERATION_TRANSITION_INVALID");
    assertChanged([
      restartAccepted.generation,
      restartProcessing.generation,
      restartSucceeded.generation,
      restartDelivered.generation,
    ], "GATE_A_RESTART_FRESH_GENERATION_TRANSITION_INVALID");
    if (restaged.replay !== false || freshClaim.replay !== false || freshClaim.owned !== true
      || freshPointer.generation === checkpoint.restart.pointerGeneration
      || restartModel.count !== 1 || restartModel.beforeGeneration !== null
      || restartModel.jobIdHash !== items.restart.jobIdHash
      || restartModel.attemptIdHash !== items.restart.attemptIdHashes[1]
      || restartModel.inputDigest !== items.restart.inputDigest
      || restartModel.processIdentityHash !== recoveryProcessIdentityHash
      || restartDelivered.value.status !== "delivered"
      || restartDelivered.value.resultDigest !== input.modelInvocation.resultDigest
      || items.restart.attemptIds[0] === items.restart.attemptIds[1]
      || items.restart.idempotencyKeys[0] === items.restart.idempotencyKeys[1]) {
      fail("GATE_A_RESTART_FRESH_ATTEMPT_NOT_PROVEN");
    }
    exercises.push(exerciseRecord(items.restart, started, {
      restartObserved: true,
      priorAttemptTerminalCode: restartFailed.value.errorCode,
      freshAttempt: true,
      freshIdempotencyKey: true,
      inputRestaged: true,
      partialOutputReused: false,
      finalResultDigest: restartDelivered.value.resultDigest,
      terminalStatus: restartDelivered.value.status,
    }, {
      prepareCheckpointGeneration: checkpointEnvelope.generation,
      priorRecordGenerations: {
        accepted: checkpoint.restart.generations.accepted,
        processing: checkpoint.restart.generations.processing,
        failed: restartFailed.generation,
      },
      pointerGenerations: { prior: checkpoint.restart.pointerGeneration, fresh: freshPointer.generation },
      interruptedLeaseWaitMs: prior.waitedMs,
      freshRecordGenerations: {
        accepted: restartAccepted.generation,
        processing: restartProcessing.generation,
        succeeded: restartSucceeded.generation,
        delivered: restartDelivered.generation,
      },
      restaged,
      freshClaim: { replay: freshClaim.replay, owned: freshClaim.owned },
      modelCounter: restartModel,
    }));

    started = performance.now();
    const reackCounter = await envelope(evidenceBackend, evidenceKey(input, "model-counter-reack"),
      "GATE_A_RECOVERY_MODEL_COUNTER_INVALID");
    const acknowledged = await store.acknowledgeResult(
      items.reack.jobId, items.reack.attemptIds[0], input.modelInvocation.resultDigest,
    );
    const acknowledgedEnvelope = await envelope(storeBackend, items.reack.recordKeys[0], "GATE_A_REACK_STATE_INVALID");
    const secondAcknowledgement = await store.acknowledgeResult(
      items.reack.jobId, items.reack.attemptIds[0], input.modelInvocation.resultDigest,
    );
    const secondEnvelope = await envelope(storeBackend, items.reack.recordKeys[0], "GATE_A_REACK_STATE_INVALID");
    assertChanged([
      checkpoint.reack.generations.claimed,
      checkpoint.reack.generations.processing,
      checkpoint.reack.generations.succeeded,
      reackFailed.generation,
      acknowledgedEnvelope.generation,
    ], "GATE_A_REACK_GENERATION_TRANSITION_INVALID");
    if (reackCounter.generation !== checkpoint.reack.model.afterGeneration
      || reackCounter.value.count !== 1 || reackCounter.value.sourceCaseIdHash !== input.modelInvocation.caseIdHash
      || reackCounter.value.jobIdHash !== items.reack.jobIdHash
      || reackCounter.value.attemptIdHash !== items.reack.attemptIdHashes[0]
      || reackCounter.value.inputDigest !== items.reack.inputDigest
      || reackCounter.value.lastProcessIdentityHash !== interruptedProcessIdentityHash
      || acknowledged.status !== "delivered"
      || secondAcknowledgement.status !== "delivered"
      || acknowledgedEnvelope.generation !== secondEnvelope.generation
      || secondEnvelope.value.resultDigest !== input.modelInvocation.resultDigest) {
      fail("GATE_A_RESULT_REACK_NOT_PROVEN");
    }
    exercises.push(exerciseRecord(items.reack, started, {
      publicationBeforeAcknowledgement: true,
      sameAttempt: true,
      sameResultDigest: true,
      secondAcknowledgementIdempotent: true,
      modelExecutions: reackCounter.value.count,
      resultDigest: secondEnvelope.value.resultDigest,
      terminalStatus: secondEnvelope.value.status,
    }, {
      prepareCheckpointGeneration: checkpointEnvelope.generation,
      recordGenerations: {
        claimed: checkpoint.reack.generations.claimed,
        processing: checkpoint.reack.generations.processing,
        published: checkpoint.reack.generations.succeeded,
        restartFailed: reackFailed.generation,
        acknowledged: acknowledgedEnvelope.generation,
        secondAcknowledgement: secondEnvelope.generation,
      },
      modelCounterGeneration: reackCounter.generation,
      interruptedLeaseWaitMs: prior.waitedMs,
    }));

    started = performance.now();
    const sealedState = await envelope(evidenceBackend, evidenceKey(input, "key-loss-state"),
      "GATE_A_KEY_LOSS_STATE_INVALID");
    exactKeys(sealedState.value, [
      "headers", "ciphertext", "originalPublicKeySha256", "privateKeyPersisted", "producerProcessIdentityHash",
    ], "GATE_A_KEY_LOSS_STATE_SCHEMA_INVALID");
    if (sealedState.generation !== checkpoint.keyLossGeneration || sealedState.value.privateKeyPersisted !== false
      || sealedState.value.producerProcessIdentityHash !== interruptedProcessIdentityHash
      || Object.keys(sealedState.value).some((key) => /private|pem|secret/iu.test(key) && key !== "privateKeyPersisted")) {
      fail("GATE_A_KEY_LOSS_PRIVATE_KEY_PERSISTED");
    }
    const { publicKey: rotatedPublicKey, privateKey: rotatedPrivateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const rotatedPublicKeySha256 = sha256Hex(rotatedPublicKey.export({ type: "spki", format: "der" }));
    if (rotatedPublicKeySha256 === sealedState.value.originalPublicKeySha256) fail("GATE_A_KEY_ROTATION_NOT_OBSERVED");
    const rotatedKeyId = `${sealedState.value.headers["x-azylgo-key-id"]}-rotated`;
    let observedCode;
    try {
      sealed.decryptSealedInput({
        headers: new Headers(sealedState.value.headers),
        ciphertext: Buffer.from(sealedState.value.ciphertext, "base64url"),
        privateKeyPem: rotatedPrivateKey,
        expectedKeyId: rotatedKeyId,
      });
    } catch (error) { observedCode = error?.code; }
    if (observedCode !== "INPUT_KEY_ID_MISMATCH") fail("GATE_A_KEY_LOSS_NOT_FAIL_CLOSED");
    exercises.push(exerciseRecord(items.keyLoss, started, {
      keyState: "rotated",
      plaintextRecovered: false,
      hostedFallbackUsed: false,
      expectedTerminalCode: "INPUT_KEY_ID_MISMATCH",
      observedTerminalCode: observedCode,
      terminalStatus: "failed",
    }, {
      prepareCheckpointGeneration: checkpointEnvelope.generation,
      sealedStateGeneration: sealedState.generation,
      originalPublicKeySha256: sealedState.value.originalPublicKeySha256,
      rotatedPublicKeySha256,
      observedCode,
    }));

    started = performance.now();
    let resultReadCode;
    try { await store.readResult(items.partial.jobId); }
    catch (error) { resultReadCode = error?.code; }
    const partialRestaged = await store.stageInput(
      items.partial.jobId, items.partial.inputDigest, Buffer.from(items.partial.inputBytes),
    );
    const sameAttemptReplay = await store.claim(items.partial.request(0));
    await store.deleteInput(items.partial.jobId);
    assertChanged([
      checkpoint.partial.generations.accepted,
      checkpoint.partial.generations.processing,
      partialFailed.generation,
    ], "GATE_A_PARTIAL_GENERATION_TRANSITION_INVALID");
    if (checkpoint.partial.plaintextPersisted !== false || checkpoint.partial.resultPublished !== false
      || partialFailed.value.status !== "failed" || partialFailed.value.errorCode !== "RUNTIME_RESTARTED"
      || resultReadCode !== "RESULT_EXPIRED" || partialRestaged.replay !== false
      || sameAttemptReplay.replay !== true || sameAttemptReplay.owned !== false) {
      fail("GATE_A_PARTIAL_OUTPUT_NOT_DISCARDED");
    }
    exercises.push(exerciseRecord(items.partial, started, {
      interruptionObserved: true,
      partialPlaintextPersisted: false,
      partialResultPublished: false,
      freshAttemptRequired: true,
      terminalCode: partialFailed.value.errorCode,
    }, {
      prepareCheckpointGeneration: checkpointEnvelope.generation,
      recordGenerations: {
        accepted: checkpoint.partial.generations.accepted,
        processing: checkpoint.partial.generations.processing,
        failed: partialFailed.generation,
        sameAttemptReplay: (await envelope(storeBackend, items.partial.recordKeys[0],
          "GATE_A_PARTIAL_STATE_INVALID")).generation,
      },
      memoryBufferDigest: checkpoint.partial.memoryBufferDigest,
      resultReadCode,
      inputRestage: partialRestaged,
      sameAttemptReplay: { replay: sameAttemptReplay.replay, owned: sameAttemptReplay.owned },
      interruptedLeaseWaitMs: prior.waitedMs,
    }));

    const workloadState = await store.contentFreeWorkloadState();
    const remainingScratchEntries = await scratchEntries(scratchDirectory);
    if (!workloadState.idleSafe || workloadState.activeJobs !== 0 || workloadState.pendingResults !== 0
      || workloadState.stagedInputs !== 0 || remainingScratchEntries.length !== 0) {
      fail("GATE_A_RECOVERY_SCRATCH_NOT_CLEAN");
    }
    result = Object.freeze({
      schemaVersion: "azylgo.private-ai.gate-a-recovery-worker-result.v1",
      status: "verified",
      exercises,
      processBoundary: {
        interruptedProcessIdentityHash,
        recoveryProcessIdentityHash,
        interruptedExitRequired: "SIGKILL",
      },
      cleanupVerified: true,
      contentFree: true,
    });
  } finally {
    await cleanupResources(storeBackend, evidenceBackend, scratchDirectory);
  }
  return result;
}

export async function main(mode, inputPath, modules = undefined) {
  if (!["prepare", "recover"].includes(mode) || typeof inputPath !== "string") {
    fail("GATE_A_RECOVERY_WORKER_USAGE");
  }
  const resolvedInput = resolve(inputPath);
  const input = validateInput(JSON.parse(await readFile(resolvedInput, "utf8")));
  const loaded = modules || await runtimeModules();
  const dependencies = { ...loaded, workDirectory: loaded.workDirectory || dirname(resolvedInput) };
  if (mode === "prepare") return prepareInterruptedState(input, dependencies);
  const result = await recoverInterruptedState(input, dependencies);
  process.stdout.write(canonicalJson(result) + "\n");
  return result;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv[2], process.argv[3]).catch((error) => {
    process.stderr.write(canonicalJson({
      schemaVersion: "azylgo.private-ai.gate-a-recovery-worker-failure.v1",
      code: typeof error?.code === "string" ? error.code : String(error?.message || "GATE_A_RECOVERY_WORKER_FAILED"),
    }) + "\n");
    process.exitCode = 2;
  });
}

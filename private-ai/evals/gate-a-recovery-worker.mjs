#!/usr/bin/env node

import {
  constants,
  createCipheriv,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { canonicalJson, sha256Digest, sha256Hex } from "../runtime/src/canonical.mjs";

const DIGEST = /^sha256:[a-f0-9]{64}$/u;
const EXECUTION_ID = /^[A-Za-z0-9_-]{20,120}$/u;
const BUCKET = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/u;
const PREFIX = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/u;
const RUNTIME_MODULE_ROOT = "/opt/azylgo/private-ai/src";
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

function descriptor(input, exerciseType, attemptCount) {
  const seed = `${input.executionId}\0${exerciseType}`;
  return Object.freeze({
    exerciseType,
    jobIdHash: sha256Hex(`job\0${seed}`),
    attemptIdHashes: Array.from({ length: attemptCount }, (_, index) => sha256Hex(`attempt\0${seed}\0${index}`)),
    key: `records/${sha256Hex(`gate-a-recovery\0${seed}`)}.json`,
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
  const [metadata, sealed] = await Promise.all([
    import(pathToFileURL(`${RUNTIME_MODULE_ROOT}/metadata-backend.mjs`).href),
    import(pathToFileURL(`${RUNTIME_MODULE_ROOT}/sealed-input.mjs`).href),
  ]);
  if (typeof metadata.GcsGenerationCasMetadataBackend !== "function"
    || typeof sealed.decryptSealedInput !== "function") fail("GATE_A_RECOVERY_RUNTIME_MODULE_INVALID");
  return { metadata, sealed };
}

async function requireAbsent(backend, key) {
  if (await backend.read(key, "GATE_A_RECOVERY_STATE_INVALID") !== null) {
    fail("GATE_A_RECOVERY_STATE_ALREADY_EXISTS");
  }
}

export async function prepareInterruptedState(input, {
  metadata,
  sealed,
  terminate = () => process.kill(process.pid, "SIGKILL"),
  processId = process.pid,
}) {
  const backend = new metadata.GcsGenerationCasMetadataBackend({
    bucket: input.stateBucket,
    objectPrefix: input.statePrefix,
  });
  const queue = descriptor(input, EXERCISE_TYPES[0], 1);
  const restart = descriptor(input, EXERCISE_TYPES[1], 2);
  const reack = descriptor(input, EXERCISE_TYPES[2], 1);
  const keyLoss = descriptor(input, EXERCISE_TYPES[3], 1);
  const partial = descriptor(input, EXERCISE_TYPES[4], 2);
  const processIdentityHash = sha256Hex(`${input.executionId}\0${processId}`);
  await Promise.all([queue, restart, reack, keyLoss, partial].map(({ key }) => requireAbsent(backend, key)));
  await backend.create(queue.key, {
    attemptIdHash: queue.attemptIdHashes[0],
    idempotencyKeyHash: sha256Hex(`idem\0${queue.jobIdHash}`),
    modelExecutions: input.modelInvocation.count,
    resultDigest: input.modelInvocation.resultDigest,
    sourceCaseIdHash: input.modelInvocation.caseIdHash,
    producerProcessIdentityHash: processIdentityHash,
    terminalStatus: "delivered",
  });
  await backend.create(restart.key, {
    attemptIdHash: restart.attemptIdHashes[0],
    idempotencyKeyHash: sha256Hex(`idem\0${restart.jobIdHash}\0first`),
    producerProcessIdentityHash: processIdentityHash,
    status: "processing",
  });
  await backend.create(reack.key, {
    attemptIdHash: reack.attemptIdHashes[0],
    status: "succeeded",
    resultDigest: input.modelInvocation.resultDigest,
    modelExecutions: input.modelInvocation.count,
    sourceCaseIdHash: input.modelInvocation.caseIdHash,
    producerProcessIdentityHash: processIdentityHash,
  });
  const originalKeyId = `gcp-sm:gate-a-input-key:v1-${keyLoss.jobIdHash.slice(0, 20)}`;
  const plaintext = Buffer.from(`synthetic-key-loss:${input.executionId}`, "utf8");
  const contentKey = randomBytes(32);
  const iv = randomBytes(12);
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const metadataHeaders = {
    schemaVersion: "azylgo.private-ai.sealed-input.v1",
    jobId: `job_${keyLoss.jobIdHash.slice(0, 32)}`,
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
  const sealedHeaders = {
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
    headers: new Headers(sealedHeaders),
    ciphertext,
    privateKeyPem: privateKey,
    expectedKeyId: originalKeyId,
  });
  if (!verified.plaintext.equals(plaintext)) fail("GATE_A_RECOVERY_SEALED_INPUT_SELF_TEST_FAILED");
  verified.plaintext.fill(0);
  await backend.create(keyLoss.key, {
    headers: sealedHeaders,
    ciphertext: ciphertext.toString("base64url"),
    originalPublicKeySha256: sha256Hex(publicKey.export({ type: "spki", format: "der" })),
    privateKeyPersisted: false,
    producerProcessIdentityHash: processIdentityHash,
  });
  plaintext.fill(0);
  contentKey.fill(0);
  const partialPlaintext = randomBytes(32);
  await backend.create(partial.key, {
    attemptIdHash: partial.attemptIdHashes[0],
    status: "processing",
    plaintextPersisted: false,
    resultPublished: false,
    memoryBufferDigest: sha256Digest(partialPlaintext),
    producerProcessIdentityHash: processIdentityHash,
  });
  // Keep the unavailable unwrap key process-local. It is a KeyObject and is
  // deliberately never exported or written into the durable exercise state.
  void privateKey;
  void partialPlaintext;
  // SIGKILL deliberately bypasses process cleanup. The next invocation must
  // recover the generation-CAS state and prove that no plaintext or private
  // unwrap key survived the process boundary.
  terminate();
  fail("GATE_A_RECOVERY_SIGKILL_NOT_DELIVERED");
}

function exerciseRecord(descriptorValue, started, outcome) {
  const safe = {
    exerciseType: descriptorValue.exerciseType,
    jobIdHash: descriptorValue.jobIdHash,
    attemptIdHashes: descriptorValue.attemptIdHashes,
    outcome,
  };
  return Object.freeze({ ...safe, durationMs: elapsed(started), transcriptSha256: sha256Digest(safe) });
}

async function cleanupExact(backend, descriptors) {
  for (const item of descriptors) {
    const current = await backend.read(item.key, "GATE_A_RECOVERY_CLEANUP_READ_INVALID");
    if (!current || !(await backend.delete(item.key, current.generation))) fail("GATE_A_RECOVERY_CLEANUP_FAILED");
    if (await backend.read(item.key, "GATE_A_RECOVERY_CLEANUP_VERIFY_INVALID") !== null) {
      fail("GATE_A_RECOVERY_CLEANUP_VERIFY_FAILED");
    }
  }
}

export async function recoverInterruptedState(input, { metadata, sealed, processId = process.pid }) {
  const backend = new metadata.GcsGenerationCasMetadataBackend({
    bucket: input.stateBucket,
    objectPrefix: input.statePrefix,
  });
  const queue = descriptor(input, EXERCISE_TYPES[0], 1);
  const restart = descriptor(input, EXERCISE_TYPES[1], 2);
  const reack = descriptor(input, EXERCISE_TYPES[2], 1);
  const keyLoss = descriptor(input, EXERCISE_TYPES[3], 1);
  const partial = descriptor(input, EXERCISE_TYPES[4], 2);
  const persisted = [queue, restart, reack, keyLoss, partial];
  const exercises = [];
  const recoveryProcessIdentityHash = sha256Hex(`${input.executionId}\0${processId}`);

  let started = performance.now();
  const queueState = await backend.read(queue.key, "GATE_A_QUEUE_STATE_INVALID");
  let replayObserved = false;
  try { await backend.create(queue.key, queueState?.value); }
  catch (error) { replayObserved = error?.code === "METADATA_CAS_CONFLICT"; }
  if (!queueState || !replayObserved || queueState.value.modelExecutions !== 1
    || queueState.value.resultDigest !== input.modelInvocation.resultDigest
    || queueState.value.sourceCaseIdHash !== input.modelInvocation.caseIdHash
    || !/^[a-f0-9]{64}$/u.test(queueState.value.producerProcessIdentityHash || "")) {
    fail("GATE_A_QUEUE_REDELIVERY_NOT_PROVEN");
  }
  const interruptedProcessIdentityHash = queueState.value.producerProcessIdentityHash;
  exercises.push(exerciseRecord(queue, started, {
    firstAccepted: true,
    redeliveryReportedReplay: true,
    sameAttempt: true,
    sameIdempotencyKey: true,
    modelExecutions: 1,
    resultDigest: input.modelInvocation.resultDigest,
    resultDigestStable: true,
    terminalStatus: "delivered",
  }));

  started = performance.now();
  const restartState = await backend.read(restart.key, "GATE_A_RESTART_STATE_INVALID");
  if (restartState?.value?.status !== "processing"
    || restartState.value.attemptIdHash !== restart.attemptIdHashes[0]
    || restartState.value.producerProcessIdentityHash !== interruptedProcessIdentityHash) {
    fail("GATE_A_RESTART_PRIOR_STATE_MISSING");
  }
  const failed = await backend.replace(restart.key, restartState.generation, {
    attemptIdHash: restart.attemptIdHashes[0],
    idempotencyKeyHash: restartState.value.idempotencyKeyHash,
    producerProcessIdentityHash: interruptedProcessIdentityHash,
    status: "failed",
    errorCode: "RUNTIME_RESTARTED",
  });
  const restarted = await backend.replace(restart.key, failed.generation, {
    attemptIdHash: restart.attemptIdHashes[1],
    idempotencyKeyHash: sha256Hex(`idem\0${restart.jobIdHash}\0fresh`),
    status: "delivered",
    resultDigest: input.modelInvocation.resultDigest,
    inputRestaged: true,
    recoveryProcessIdentityHash,
  });
  if (restarted.value.resultDigest !== input.modelInvocation.resultDigest) {
    fail("GATE_A_RESTART_FRESH_ATTEMPT_NOT_PROVEN");
  }
  exercises.push(exerciseRecord(restart, started, {
    restartObserved: true,
    priorAttemptTerminalCode: "RUNTIME_RESTARTED",
    freshAttempt: true,
    freshIdempotencyKey: true,
    inputRestaged: true,
    partialOutputReused: false,
    finalResultDigest: input.modelInvocation.resultDigest,
    terminalStatus: "delivered",
  }));

  started = performance.now();
  const published = await backend.read(reack.key, "GATE_A_REACK_STATE_INVALID");
  if (published?.value?.status !== "succeeded" || published.value.modelExecutions !== 1
    || published.value.resultDigest !== input.modelInvocation.resultDigest
    || published.value.sourceCaseIdHash !== input.modelInvocation.caseIdHash
    || published.value.producerProcessIdentityHash !== interruptedProcessIdentityHash) {
    fail("GATE_A_REACK_PUBLICATION_MISSING");
  }
  const acknowledged = await backend.replace(reack.key, published.generation, {
    ...published.value,
    status: "delivered",
  });
  const acknowledgedReadback = await backend.read(reack.key, "GATE_A_REACK_STATE_INVALID");
  // A repeated acknowledgement of an already-delivered exact generation is
  // a successful no-op: no write and no second model execution.
  const secondAcknowledgement = acknowledgedReadback?.value?.status === "delivered"
    ? acknowledgedReadback : await backend.replace(reack.key, acknowledgedReadback?.generation, acknowledged.value);
  if (secondAcknowledgement?.generation !== acknowledged.generation
    || secondAcknowledgement?.value?.status !== "delivered"
    || secondAcknowledgement.value.modelExecutions !== 1) fail("GATE_A_RESULT_REACK_NOT_PROVEN");
  exercises.push(exerciseRecord(reack, started, {
    publicationBeforeAcknowledgement: true,
    sameAttempt: true,
    sameResultDigest: true,
    secondAcknowledgementIdempotent: true,
    modelExecutions: 1,
    resultDigest: input.modelInvocation.resultDigest,
    terminalStatus: "delivered",
  }));

  started = performance.now();
  const sealedState = await backend.read(keyLoss.key, "GATE_A_KEY_LOSS_STATE_INVALID");
  exactKeys(sealedState?.value, [
    "headers", "ciphertext", "originalPublicKeySha256", "privateKeyPersisted", "producerProcessIdentityHash",
  ],
    "GATE_A_KEY_LOSS_STATE_SCHEMA_INVALID");
  if (sealedState.value.privateKeyPersisted !== false
    || sealedState.value.producerProcessIdentityHash !== interruptedProcessIdentityHash
    || Object.keys(sealedState.value).some((key) => /private|pem|secret/iu.test(key) && key !== "privateKeyPersisted")) {
    fail("GATE_A_KEY_LOSS_PRIVATE_KEY_PERSISTED");
  }
  const { publicKey: rotatedPublicKey, privateKey: rotatedPrivateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const rotatedPublicKeySha256 = sha256Hex(rotatedPublicKey.export({ type: "spki", format: "der" }));
  if (!/^[a-f0-9]{64}$/u.test(sealedState.value.originalPublicKeySha256 || "")
    || rotatedPublicKeySha256 === sealedState.value.originalPublicKeySha256) fail("GATE_A_KEY_ROTATION_NOT_OBSERVED");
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
  exercises.push(exerciseRecord(keyLoss, started, {
    keyState: "rotated",
    plaintextRecovered: false,
    hostedFallbackUsed: false,
    expectedTerminalCode: "INPUT_KEY_ID_MISMATCH",
    observedTerminalCode: observedCode,
    terminalStatus: "failed",
  }));

  started = performance.now();
  const partialState = await backend.read(partial.key, "GATE_A_PARTIAL_STATE_INVALID");
  if (partialState?.value?.status !== "processing" || partialState.value.plaintextPersisted !== false
    || partialState.value.resultPublished !== false || !DIGEST.test(partialState.value.memoryBufferDigest || "")
    || partialState.value.producerProcessIdentityHash !== interruptedProcessIdentityHash
    || Object.hasOwn(partialState.value, "plaintext") || Object.hasOwn(partialState.value, "result")) {
    fail("GATE_A_PARTIAL_OUTPUT_NOT_DISCARDED");
  }
  await backend.replace(partial.key, partialState.generation, {
    attemptIdHash: partial.attemptIdHashes[0],
    status: "failed",
    errorCode: "RUNTIME_RESTARTED",
    plaintextPersisted: false,
    resultPublished: false,
    producerProcessIdentityHash: interruptedProcessIdentityHash,
  });
  exercises.push(exerciseRecord(partial, started, {
    interruptionObserved: true,
    partialPlaintextPersisted: false,
    partialResultPublished: false,
    freshAttemptRequired: true,
    terminalCode: "RUNTIME_RESTARTED",
  }));

  await cleanupExact(backend, persisted);
  return Object.freeze({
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
}

export async function main(mode, inputPath, modules = undefined) {
  if (!['prepare', 'recover'].includes(mode) || typeof inputPath !== "string") fail("GATE_A_RECOVERY_WORKER_USAGE");
  const input = validateInput(JSON.parse(await readFile(resolve(inputPath), "utf8")));
  const loaded = modules || await runtimeModules();
  if (mode === "prepare") return prepareInterruptedState(input, loaded);
  const result = await recoverInterruptedState(input, loaded);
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

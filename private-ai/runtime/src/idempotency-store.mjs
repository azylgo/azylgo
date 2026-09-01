import { mkdir, open, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { canonicalJson, sha256Digest, sha256Hex } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";
import { FileMetadataBackend } from "./metadata-backend.mjs";

const STATUSES = new Set(["accepted", "processing", "succeeded", "failed", "delivered"]);
const RETRYABLE_ATTEMPT_ERRORS = new Set([
  "RUNTIME_RESTARTED",
  "JOB_DEADLINE_EXCEEDED",
  "MODEL_ENDPOINT_UNAVAILABLE",
  "MODEL_DEADLINE_EXCEEDED",
]);

async function exists(path) {
  try {
    const handle = await open(path, "r");
    await handle.close();
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export class IdempotencyStore {
  constructor({
    metadataDirectory,
    metadataBackend = new FileMetadataBackend({ directory: metadataDirectory }),
    scratchDirectory,
    stagedInputTtlMs = 300000,
    leaseTtlMs = 90000,
    instanceId = sha256Hex(`runtime-instance\0${randomUUID()}`),
    now = () => new Date(),
  }) {
    this.metadataDirectory = metadataDirectory;
    this.metadata = metadataBackend;
    this.scratchDirectory = scratchDirectory;
    this.now = now;
    this.stagedInputTtlMs = stagedInputTtlMs;
    if (!Number.isSafeInteger(leaseTtlMs) || leaseTtlMs < 30000 || leaseTtlMs > 300000) {
      throw new RuntimeError("METADATA_LEASE_TTL_INVALID", 503);
    }
    if (!/^[a-f0-9]{64}$/.test(instanceId)) throw new RuntimeError("METADATA_INSTANCE_ID_INVALID", 503);
    this.leaseTtlMs = leaseTtlMs;
    this.instanceId = instanceId;
    this.inputExpiryTimers = new Map();
    this.retainedInputs = new Set();
    this.mutationTail = Promise.resolve();
    this.inputsDirectory = join(scratchDirectory, "inputs");
    this.resultsDirectory = join(scratchDirectory, "results");
  }

  async withMutationLock(callback) {
    const previous = this.mutationTail;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    this.mutationTail = previous.then(() => gate, () => gate);
    await previous.catch(() => {});
    try {
      return await callback();
    } finally {
      release();
    }
  }

  async initialize() {
    await Promise.all([
      this.metadata.initialize(),
      mkdir(this.inputsDirectory, { recursive: true, mode: 0o700 }),
      mkdir(this.resultsDirectory, { recursive: true, mode: 0o700 }),
    ]);
  }

  keyHash(idempotencyKey) {
    return sha256Hex("idempotency\u0000" + idempotencyKey);
  }

  jobHash(jobId) {
    return sha256Hex("job\u0000" + jobId);
  }

  recordKey(keyHash) {
    return `records/${keyHash}.json`;
  }

  pointerKey(jobId) {
    return `job-pointers/${this.jobHash(jobId)}.json`;
  }

  inputPath(jobId) {
    return join(this.inputsDirectory, this.jobHash(jobId) + ".json");
  }

  resultPath(jobId) {
    return join(this.resultsDirectory, this.jobHash(jobId) + ".json");
  }

  async stageInput(jobId, inputDigest, plaintext) {
    return this.withMutationLock(async () => {
      if (!Buffer.isBuffer(plaintext) || sha256Digest(plaintext) !== inputDigest) {
        throw new RuntimeError("INPUT_DIGEST_MISMATCH", 422);
      }
      const path = this.inputPath(jobId);
      try {
        await writeFile(path, plaintext, { flag: "wx", mode: 0o600 });
        this.scheduleInputExpiry(jobId);
        return { staged: true, replay: false };
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        const existing = await readFile(path);
        if (sha256Digest(existing) !== inputDigest) throw new RuntimeError("JOB_INPUT_CONFLICT", 409);
        this.scheduleInputExpiry(jobId);
        return { staged: true, replay: true };
      }
    });
  }

  scheduleInputExpiry(jobId) {
    if (this.retainedInputs.has(jobId)) return;
    const existing = this.inputExpiryTimers.get(jobId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => void this.expireStagedInput(jobId).catch(() => {}), this.stagedInputTtlMs);
    timer.unref();
    this.inputExpiryTimers.set(jobId, timer);
  }

  async expireStagedInput(jobId) {
    await this.withMutationLock(async () => {
      this.inputExpiryTimers.delete(jobId);
      if (this.retainedInputs.has(jobId)) return;
      const record = await this.findByJobIdUnlocked(jobId, false);
      if (record && (record.status === "accepted" || record.status === "processing")) return;
      await this.deleteInputUnlocked(jobId);
    });
  }

  releaseInput(jobId) {
    this.retainedInputs.delete(jobId);
    this.scheduleInputExpiry(jobId);
  }

  retainInput(jobId) {
    const timer = this.inputExpiryTimers.get(jobId);
    if (timer) clearTimeout(timer);
    this.inputExpiryTimers.delete(jobId);
    this.retainedInputs.add(jobId);
  }

  async hasInput(jobId, inputDigest) {
    return this.withMutationLock(async () => {
      const path = this.inputPath(jobId);
      if (!await exists(path)) return false;
      return sha256Digest(await readFile(path)) === inputDigest;
    });
  }

  async readInput(jobId, inputDigest) {
    return this.withMutationLock(async () => {
      let bytes;
      try {
        bytes = await readFile(this.inputPath(jobId));
      } catch (error) {
        if (error?.code === "ENOENT") throw new RuntimeError("JOB_INPUT_NOT_STAGED", 409);
        throw error;
      }
      if (sha256Digest(bytes) !== inputDigest) throw new RuntimeError("INPUT_DIGEST_MISMATCH", 422);
      return bytes;
    });
  }

  requestFingerprint(request, idempotencyHash) {
    const fingerprintRequest = { ...request };
    delete fingerprintRequest.idempotencyKey;
    return sha256Digest({ ...fingerprintRequest, idempotencyHash });
  }

  logicalFingerprint(request) {
    const logicalRequest = { ...request };
    delete logicalRequest.idempotencyKey;
    delete logicalRequest.attemptId;
    return sha256Digest(logicalRequest);
  }

  leaseExpiresAt() {
    return new Date(this.now().getTime() + this.leaseTtlMs).toISOString();
  }

  leaseIsExpired(record) {
    const expiresAt = Date.parse(String(record?.leaseExpiresAt || ""));
    return !Number.isFinite(expiresAt) || expiresAt <= this.now().getTime();
  }

  ownsActiveLease(record) {
    return record?.leaseOwner === this.instanceId && !this.leaseIsExpired(record);
  }

  assertActiveLease(record) {
    if (!this.ownsActiveLease(record)) throw new RuntimeError("JOB_LEASE_LOST", 409);
  }

  async attemptIdUsed(jobId, attemptId) {
    const entries = await this.metadata.list("records/", "IDEMPOTENCY_RECORD_CORRUPT");
    for (const { value: record } of entries) {
      if (record.jobId === jobId && (record.attemptId || record.jobId) === attemptId) return true;
    }
    return false;
  }

  async claim(request) {
    return this.withMutationLock(async () => {
      const idempotencyHash = this.keyHash(request.idempotencyKey);
      const requestFingerprint = this.requestFingerprint(request, idempotencyHash);
      const logicalFingerprint = this.logicalFingerprint(request);
      const recordKey = this.recordKey(idempotencyHash);
      const pointerKey = this.pointerKey(request.jobId);
      const existingEnvelope = await this.metadata.read(recordKey, "IDEMPOTENCY_RECORD_CORRUPT");
      const pointerEnvelope = await this.metadata.read(pointerKey, "JOB_POINTER_CORRUPT");
      const existingRecord = existingEnvelope?.value;
      const pointer = pointerEnvelope?.value;

      if (existingRecord) {
        if (existingRecord.requestFingerprint !== requestFingerprint) throw new RuntimeError("IDEMPOTENCY_CONFLICT", 409);
        if (existingRecord.jobId !== request.jobId || (existingRecord.attemptId || existingRecord.jobId) !== request.attemptId) {
          throw new RuntimeError("IDEMPOTENCY_CONFLICT", 409);
        }
        if (pointer && pointer.idempotencyHash !== idempotencyHash) {
          throw new RuntimeError("JOB_ATTEMPT_SUPERSEDED", 409);
        }
        if (!pointer) {
          try {
            await this.metadata.create(pointerKey, { idempotencyHash });
          } catch (error) {
            if (error?.code !== "METADATA_CAS_CONFLICT") throw error;
            const concurrent = await this.metadata.read(pointerKey, "JOB_POINTER_CORRUPT");
            if (concurrent?.value?.idempotencyHash !== idempotencyHash) {
              throw new RuntimeError("JOB_ATTEMPT_SUPERSEDED", 409);
            }
          }
        }
        if (existingRecord.status === "accepted" || existingRecord.status === "processing") {
          if (this.ownsActiveLease(existingRecord)) {
            return { replay: true, owned: true, record: existingRecord };
          }
          if (this.leaseIsExpired(existingRecord)) {
            const reclaimed = {
              ...existingRecord,
              status: "accepted",
              leaseOwner: this.instanceId,
              leaseExpiresAt: this.leaseExpiresAt(),
              updatedAt: this.now().toISOString(),
            };
            try {
              await this.metadata.replace(recordKey, existingEnvelope.generation, reclaimed);
              return { replay: true, owned: true, record: reclaimed };
            } catch (error) {
              if (error?.code !== "METADATA_CAS_CONFLICT") throw error;
            }
          }
        }
        return { replay: true, owned: false, record: existingRecord };
      }

      if (pointer) {
        const currentEnvelope = await this.metadata.read(
          this.recordKey(pointer.idempotencyHash),
          "IDEMPOTENCY_RECORD_CORRUPT",
        );
        if (!currentEnvelope) throw new RuntimeError("JOB_POINTER_CORRUPT", 500);
        const current = currentEnvelope.value;
        if (current.jobId !== request.jobId) throw new RuntimeError("JOB_POINTER_CORRUPT", 500);
        const currentAttemptId = current.attemptId || current.jobId;
        const retryableTerminal = current.status === "failed" && RETRYABLE_ATTEMPT_ERRORS.has(current.errorCode);
        if (!retryableTerminal || currentAttemptId === request.attemptId) throw new RuntimeError("JOB_ID_CONFLICT", 409);
        const sameLogicalJob = current.logicalFingerprint
          ? current.logicalFingerprint === logicalFingerprint
          : current.operation === request.operation && current.manifestId === request.manifestId
            && current.inputDigest === request.inputDigest;
        if (!sameLogicalJob) throw new RuntimeError("JOB_ID_CONFLICT", 409);
      }
      if (await this.attemptIdUsed(request.jobId, request.attemptId)) throw new RuntimeError("ATTEMPT_ID_CONFLICT", 409);

      const timestamp = this.now().toISOString();
      const record = {
        schemaVersion: "azylgo.private-ai.job-record.v1",
        idempotencyHash,
        requestFingerprint,
        logicalFingerprint,
        jobId: request.jobId,
        attemptId: request.attemptId,
        operation: request.operation,
        manifestId: request.manifestId,
        inputDigest: request.inputDigest,
        status: "accepted",
        createdAt: timestamp,
        updatedAt: timestamp,
        resultDigest: null,
        errorCode: null,
        leaseOwner: this.instanceId,
        leaseExpiresAt: this.leaseExpiresAt(),
      };
      let createdRecord;
      try {
        createdRecord = await this.metadata.create(recordKey, record);
      } catch (error) {
        if (error?.code !== "METADATA_CAS_CONFLICT") throw error;
        const concurrent = await this.metadata.read(recordKey, "IDEMPOTENCY_RECORD_CORRUPT");
        if (!concurrent || concurrent.value.requestFingerprint !== requestFingerprint
          || concurrent.value.jobId !== request.jobId
          || (concurrent.value.attemptId || concurrent.value.jobId) !== request.attemptId) {
          throw new RuntimeError("IDEMPOTENCY_CONFLICT", 409);
        }
        const concurrentPointer = await this.metadata.read(pointerKey, "JOB_POINTER_CORRUPT");
        if (concurrentPointer?.value?.idempotencyHash !== idempotencyHash) {
          throw new RuntimeError("METADATA_CAS_CONFLICT", 409);
        }
        return {
          replay: true,
          owned: this.ownsActiveLease(concurrent.value),
          record: concurrent.value,
        };
      }
      try {
        if (pointerEnvelope) {
          await this.metadata.replace(pointerKey, pointerEnvelope.generation, { idempotencyHash });
        } else {
          await this.metadata.create(pointerKey, { idempotencyHash });
        }
      } catch (error) {
        try { await this.metadata.delete(recordKey, createdRecord.generation); } catch {}
        throw error;
      }
      return { replay: false, owned: true, record };
    });
  }

  async findEnvelopeByJobIdUnlocked(jobId, required = true) {
    const pointer = await this.metadata.read(this.pointerKey(jobId), "JOB_POINTER_CORRUPT");
    if (!pointer) {
      if (required) throw new RuntimeError("JOB_NOT_FOUND", 404);
      return null;
    }
    const record = await this.metadata.read(
      this.recordKey(pointer.value.idempotencyHash),
      "IDEMPOTENCY_RECORD_CORRUPT",
    );
    if (!record || record.value.jobId !== jobId) throw new RuntimeError("JOB_POINTER_CORRUPT", 500);
    return record;
  }

  async findByJobIdUnlocked(jobId, required = true) {
    const envelope = await this.findEnvelopeByJobIdUnlocked(jobId, required);
    return envelope?.value ?? null;
  }

  async findByJobId(jobId, required = true) {
    return this.withMutationLock(() => this.findByJobIdUnlocked(jobId, required));
  }

  assertAttempt(record, attemptId) {
    if ((record.attemptId || record.jobId) !== attemptId) throw new RuntimeError("JOB_ATTEMPT_SUPERSEDED", 409);
  }

  validatePatch(patch) {
    const allowedPatch = new Set(["status", "resultDigest", "errorCode"]);
    for (const key of Object.keys(patch)) if (!allowedPatch.has(key)) throw new RuntimeError("UNSAFE_JOB_RECORD_PATCH");
    if (patch.status !== undefined && !STATUSES.has(patch.status)) throw new RuntimeError("INVALID_JOB_STATUS");
  }

  async updateUnlocked(jobId, attemptId, expectedStatuses, patch) {
    const envelope = await this.findEnvelopeByJobIdUnlocked(jobId);
    const current = envelope.value;
    this.assertAttempt(current, attemptId);
    if (!expectedStatuses.includes(current.status)) throw new RuntimeError("JOB_STATE_CONFLICT", 409);
    if (current.status === "accepted" || current.status === "processing") this.assertActiveLease(current);
    this.validatePatch(patch);
    const nextStatus = patch.status ?? current.status;
    const next = {
      ...current,
      ...patch,
      updatedAt: this.now().toISOString(),
      leaseOwner: nextStatus === "accepted" || nextStatus === "processing" ? this.instanceId : null,
      leaseExpiresAt: nextStatus === "accepted" || nextStatus === "processing" ? this.leaseExpiresAt() : null,
    };
    await this.metadata.replace(this.recordKey(current.idempotencyHash), envelope.generation, next);
    return next;
  }

  async update(jobId, attemptId, expectedStatuses, patch) {
    return this.withMutationLock(() => this.updateUnlocked(jobId, attemptId, expectedStatuses, patch));
  }

  startLeaseHeartbeat(jobId, attemptId, onLost = () => {}) {
    const intervalMs = Math.max(10_000, Math.floor(this.leaseTtlMs / 3));
    let stopped = false;
    let running = false;
    const heartbeat = async () => {
      if (stopped || running) return;
      running = true;
      try {
        await this.update(jobId, attemptId, ["processing"], {});
      } catch (error) {
        stopped = true;
        clearInterval(timer);
        onLost(error instanceof RuntimeError ? error : new RuntimeError("JOB_LEASE_LOST", 409));
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void heartbeat(), intervalMs);
    timer.unref();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  async complete(jobId, attemptId, result) {
    return this.withMutationLock(async () => {
      const envelope = await this.findEnvelopeByJobIdUnlocked(jobId);
      const current = envelope.value;
      let currentGeneration = envelope.generation;
      this.assertAttempt(current, attemptId);
      if (current.status !== "processing") throw new RuntimeError("JOB_STATE_CONFLICT", 409);
      this.assertActiveLease(current);
      if (result.jobId !== jobId || result.attemptId !== attemptId) throw new RuntimeError("RESULT_BINDING_MISMATCH", 422);
      const resultPath = this.resultPath(jobId);
      await writeFile(resultPath, canonicalJson(result), { flag: "wx", mode: 0o600 });
      let next;
      try {
        next = {
          ...current,
          status: "succeeded",
          resultDigest: result.resultDigest,
          errorCode: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          updatedAt: this.now().toISOString(),
        };
        const updated = await this.metadata.replace(
          this.recordKey(current.idempotencyHash),
          currentGeneration,
          next,
        );
        currentGeneration = updated.generation;
      } catch (error) {
        try { await unlink(resultPath); } catch {}
        throw error;
      }
      try {
        await this.deleteInputUnlocked(jobId);
      } catch (error) {
        const failed = {
          ...next,
          status: "failed",
          resultDigest: null,
          errorCode: "PLAINTEXT_CLEANUP_FAILED",
          leaseOwner: null,
          leaseExpiresAt: null,
          updatedAt: this.now().toISOString(),
        };
        await this.metadata.replace(this.recordKey(current.idempotencyHash), currentGeneration, failed);
        await this.deleteResultUnlocked(jobId);
        throw new RuntimeError("PLAINTEXT_CLEANUP_FAILED", 500, { cause: error });
      }
      return next;
    });
  }

  async fail(jobId, attemptId, expectedStatuses, errorCode) {
    return this.withMutationLock(async () => {
      const next = await this.updateUnlocked(jobId, attemptId, expectedStatuses, {
        status: "failed",
        errorCode,
      });
      await this.deleteInputUnlocked(jobId);
      await this.deleteResultUnlocked(jobId);
      return next;
    });
  }

  async readResult(jobId) {
    return this.withMutationLock(async () => {
      try {
        return JSON.parse(await readFile(this.resultPath(jobId), "utf8"));
      } catch (error) {
        if (error?.code === "ENOENT") throw new RuntimeError("RESULT_EXPIRED", 410);
        if (error instanceof SyntaxError) throw new RuntimeError("RESULT_CORRUPT", 500, { cause: error });
        throw error;
      }
    });
  }

  async acknowledgeResult(jobId, attemptId, resultDigest) {
    return this.withMutationLock(async () => {
      let record = await this.findByJobIdUnlocked(jobId);
      this.assertAttempt(record, attemptId);
      if (record.resultDigest !== resultDigest) throw new RuntimeError("RESULT_DIGEST_MISMATCH", 409);
      if (record.status === "succeeded") {
        await this.deleteResultUnlocked(jobId);
        record = await this.updateUnlocked(jobId, attemptId, ["succeeded"], { status: "delivered" });
      } else if (record.status === "failed" && record.errorCode === "RUNTIME_RESTARTED"
        && record.resultDigest === resultDigest) {
        // The control plane publishes durably before it acknowledges. A runtime
        // restart may erase tmpfs after that commit, but the exact attempt and
        // digest still prove which already-persisted result is being closed.
        await this.deleteResultUnlocked(jobId);
        record = await this.updateUnlocked(jobId, attemptId, ["failed"], {
          status: "delivered",
          errorCode: null,
        });
      } else if (record.status === "failed" && record.errorCode === "RESULT_TTL_EXPIRED") {
        throw new RuntimeError("RESULT_EXPIRED", 410);
      } else if (record.status !== "delivered") {
        throw new RuntimeError("RESULT_NOT_READY", 409);
      }
      if (record.status === "delivered") await this.deleteResultUnlocked(jobId);
      return record;
    });
  }

  async expireResult(jobId, attemptId) {
    return this.withMutationLock(async () => {
      const record = await this.findByJobIdUnlocked(jobId, false);
      if (!record || (record.attemptId || record.jobId) !== attemptId || record.status !== "succeeded") return false;
      await this.deleteResultUnlocked(jobId);
      await this.updateUnlocked(jobId, attemptId, ["succeeded"], {
        status: "failed",
        errorCode: "RESULT_TTL_EXPIRED",
      });
      return true;
    });
  }

  async deleteInputUnlocked(jobId) {
    const timer = this.inputExpiryTimers.get(jobId);
    if (timer) clearTimeout(timer);
    this.inputExpiryTimers.delete(jobId);
    this.retainedInputs.delete(jobId);
    try { await unlink(this.inputPath(jobId)); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }

  async deleteInput(jobId) {
    return this.withMutationLock(() => this.deleteInputUnlocked(jobId));
  }

  async deleteResultUnlocked(jobId) {
    try { await unlink(this.resultPath(jobId)); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }

  async deleteResult(jobId) {
    return this.withMutationLock(() => this.deleteResultUnlocked(jobId));
  }

  async expireInterruptedJobs() {
    return this.withMutationLock(async () => {
      const entries = await this.metadata.list("records/", "IDEMPOTENCY_RECORD_CORRUPT");
      let expired = 0;
      const interruptedJobIds = new Set();
      for (const entry of entries) {
        const record = entry.value;
        const activeLeaseExpired = (record.status === "accepted" || record.status === "processing")
          && (!this.metadata.distributed || this.leaseIsExpired(record));
        const resultOwnerStale = record.status === "succeeded" && (!this.metadata.distributed
          || Date.parse(String(record.updatedAt || "")) + this.leaseTtlMs <= this.now().getTime());
        if (activeLeaseExpired || resultOwnerStale) {
          const next = {
            ...record,
            attemptId: record.attemptId || record.jobId,
            status: "failed",
            errorCode: "RUNTIME_RESTARTED",
            updatedAt: this.now().toISOString(),
            leaseOwner: null,
            leaseExpiresAt: null,
          };
          await this.metadata.replace(entry.key, entry.generation, next);
          interruptedJobIds.add(record.jobId);
          expired += 1;
        }
      }
      for (const jobId of interruptedJobIds) {
        await this.deleteInputUnlocked(jobId);
        await this.deleteResultUnlocked(jobId);
      }
      return expired;
    });
  }

  async contentFreeWorkloadState() {
    return this.withMutationLock(async () => {
      const statusCounts = Object.fromEntries([...STATUSES].map((status) => [status, 0]));
      const entries = await this.metadata.list("records/", "IDEMPOTENCY_RECORD_CORRUPT");
      for (const { value: record } of entries) {
        if (!STATUSES.has(record.status)) throw new RuntimeError("INVALID_JOB_STATUS");
        statusCounts[record.status] += 1;
      }
      const inputNames = await readdir(this.inputsDirectory);
      const stagedInputs = inputNames.length;
      const activeJobs = statusCounts.accepted + statusCounts.processing;
      const pendingResults = statusCounts.succeeded;
      return Object.freeze({
        activeJobs,
        pendingResults,
        stagedInputs,
        idleSafe: activeJobs === 0 && pendingResults === 0 && stagedInputs === 0,
      });
    });
  }

  statusView(record) {
    return {
      schemaVersion: "azylgo.private-ai.job-status.v1",
      jobId: record.jobId,
      attemptId: record.attemptId || record.jobId,
      manifestId: record.manifestId,
      operation: record.operation,
      status: record.status,
      resultDigest: record.resultDigest,
      errorCode: record.errorCode,
      updatedAt: record.updatedAt,
    };
  }
}

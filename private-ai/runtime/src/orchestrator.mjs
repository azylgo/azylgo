import { errorCode, RuntimeError } from "./errors.mjs";
import { hashJobId } from "./content-free-log.mjs";
import { buildGroundedResult, validateInputBundle } from "./validation.mjs";

export class PrivateAiOrchestrator {
  constructor({ store, modelClient, logger, maxQueueDepth, jobDeadlineMs = 1200000, resultTtlMs = 900000 }) {
    this.store = store;
    this.modelClient = modelClient;
    this.logger = logger;
    this.maxQueueDepth = maxQueueDepth;
    this.jobDeadlineMs = jobDeadlineMs;
    this.resultTtlMs = resultTtlMs;
    this.queue = [];
    this.queuedJobs = new Set();
    this.processing = false;
    this.submissionTail = Promise.resolve();
  }

  get queueDepth() {
    return this.queue.length + (this.processing ? 1 : 0);
  }

  async submit(request) {
    const previous = this.submissionTail;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    this.submissionTail = previous.then(() => gate, () => gate);
    await previous.catch(() => {});
    try {
      const inputStaged = await this.store.hasInput(request.jobId, request.inputDigest);
      if (!inputStaged) {
        const existing = await this.store.findByJobId(request.jobId, false);
        const existingAttemptId = existing?.attemptId || existing?.jobId;
        const terminalReplay = existing && existingAttemptId === request.attemptId
          && ["succeeded", "failed", "delivered"].includes(existing.status);
        if (terminalReplay) {
          const claimed = await this.store.claim(request);
          return { replay: claimed.replay, status: this.store.statusView(claimed.record) };
        }
        throw new RuntimeError("JOB_INPUT_NOT_STAGED", 409);
      }
      if (this.queueDepth >= this.maxQueueDepth) throw new RuntimeError("RUNTIME_BACKPRESSURE", 429);
      this.store.retainInput(request.jobId);
      let claimed;
      try {
        claimed = await this.store.claim(request);
      } catch (error) {
        this.store.releaseInput(request.jobId);
        throw error;
      }
      if (claimed.owned && (claimed.record.status === "accepted" || claimed.record.status === "processing")) {
        this.store.retainInput(request.jobId);
      } else {
        await this.store.deleteInput(request.jobId);
      }
      if (claimed.owned && claimed.record.status === "accepted") this.enqueue(request);
      return { replay: claimed.replay, status: this.store.statusView(claimed.record) };
    } finally {
      release();
    }
  }

  enqueue(request) {
    if (this.queuedJobs.has(request.jobId)) return;
    this.queuedJobs.add(request.jobId);
    this.queue.push(request);
    queueMicrotask(() => void this.drain());
  }

  async drain() {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length) {
        const request = this.queue.shift();
        try {
          await this.process(request);
        } finally {
          this.queuedJobs.delete(request.jobId);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  async process(request) {
    const started = performance.now();
    const logBase = {
      service: "private-ai",
      jobIdHash: hashJobId(request.jobId),
      operation: request.operation,
      manifestId: request.manifestId,
    };
    let deadlineTimer;
    let stopLeaseHeartbeat;
    try {
      const processingRecord = await this.store.update(
        request.jobId,
        request.attemptId,
        ["accepted"],
        { status: "processing", errorCode: null },
      );
      const deadlineAt = Date.parse(processingRecord.createdAt) + this.jobDeadlineMs;
      const remaining = deadlineAt - Date.now();
      if (!Number.isFinite(deadlineAt) || remaining <= 0) throw new RuntimeError("JOB_DEADLINE_EXCEEDED", 504);
      const controller = new AbortController();
      stopLeaseHeartbeat = this.store.startLeaseHeartbeat(request.jobId, request.attemptId, (error) => {
        if (!controller.signal.aborted) controller.abort(error);
      });
      deadlineTimer = setTimeout(() => {
        controller.abort(new RuntimeError("JOB_DEADLINE_EXCEEDED", 504));
      }, remaining);
      deadlineTimer.unref();
      const inputBytes = await this.store.readInput(request.jobId, request.inputDigest);
      let rawBundle;
      let bundle;
      try {
        try { rawBundle = JSON.parse(inputBytes.toString("utf8")); }
        catch (error) { throw new RuntimeError("INVALID_INPUT_BUNDLE", 422, { cause: error }); }
        bundle = validateInputBundle(rawBundle);
      } finally {
        inputBytes.fill(0);
      }
      if (Date.now() >= deadlineAt) throw new RuntimeError("JOB_DEADLINE_EXCEEDED", 504);
      const modelOutput = await this.modelClient.run(request, bundle, {
        signal: controller.signal,
        deadlineAt,
      });
      if (controller.signal.aborted || Date.now() >= deadlineAt) {
        throw controller.signal.reason instanceof RuntimeError
          ? controller.signal.reason
          : new RuntimeError("JOB_DEADLINE_EXCEEDED", 504);
      }
      const result = buildGroundedResult(request, bundle, modelOutput);
      await this.store.complete(request.jobId, request.attemptId, result);
      this.scheduleResultExpiry(request.jobId, request.attemptId);
      this.logger.emit("job.completed", {
        ...logBase,
        result: "ok",
        durationMs: Math.round(performance.now() - started),
        queueDepth: this.queueDepth,
      });
    } catch (error) {
      const code = errorCode(error);
      try {
        await this.store.fail(request.jobId, request.attemptId, ["accepted", "processing"], code);
      } catch {}
      this.logger.emit("job.failed", {
        ...logBase,
        result: "failed",
        errorCode: code,
        durationMs: Math.round(performance.now() - started),
        queueDepth: this.queueDepth,
      });
    } finally {
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (stopLeaseHeartbeat) stopLeaseHeartbeat();
    }
  }

  scheduleResultExpiry(jobId, attemptId) {
    const timer = setTimeout(async () => {
      try {
        if (!await this.store.expireResult(jobId, attemptId)) return;
        this.logger.emit("result.expired", {
          service: "private-ai",
          result: "failed",
          errorCode: "RESULT_TTL_EXPIRED",
          jobIdHash: hashJobId(jobId),
        });
      } catch {}
    }, this.resultTtlMs);
    timer.unref();
  }
}

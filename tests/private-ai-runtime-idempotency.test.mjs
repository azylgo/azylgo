import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { canonicalJson, sha256Digest } from "../private-ai/runtime/src/canonical.mjs";
import { IdempotencyStore } from "../private-ai/runtime/src/idempotency-store.mjs";
import { PrivateAiOrchestrator } from "../private-ai/runtime/src/orchestrator.mjs";
import { buildGroundedResult } from "../private-ai/runtime/src/validation.mjs";

const jobId = "job_abcdefghij0123456789";
const attemptId = "attempt_abcdefghij0123456789";
const sourceText = "synthetic private source text";
const sourceDigest = sha256Digest(Buffer.from(sourceText));
const bundle = {
  schemaVersion: "azylgo.private-ai.input.v1",
  sources: [{
    documentVersionId: "document-version-test",
    page: 1,
    sourceDigest,
    mediaType: "text/plain",
    text: sourceText,
  }],
};
const input = Buffer.from(canonicalJson(bundle));
const request = {
  schemaVersion: "azylgo.private-ai.job.v1",
  jobId,
  attemptId,
  operation: "extract-facts",
  manifestId: "private-ai-release-test",
  inputRef: "private://job-input/" + jobId,
  inputDigest: sha256Digest(input),
  idempotencyKey: "secret-idempotency-key-1234567890",
};

test("idempotency persists no source content or raw key and rejects changed replay", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  assert.deepEqual(await store.stageInput(jobId, request.inputDigest, input), { staged: true, replay: false });
  assert.deepEqual(await store.stageInput(jobId, request.inputDigest, input), { staged: true, replay: true });
  const first = await store.claim(request);
  const replay = await store.claim(request);
  assert.equal(first.replay, false);
  assert.equal(replay.replay, true);
  await assert.rejects(store.claim({ ...request, operation: "draft" }), { code: "IDEMPOTENCY_CONFLICT" });
  const recordNames = await readdir(join(root, "meta", "records"));
  const persisted = await readFile(join(root, "meta", "records", recordNames[0]), "utf8");
  assert.equal(persisted.includes(request.idempotencyKey), false);
  assert.equal(persisted.includes("synthetic private source text"), false);
  assert.equal(persisted.includes("sourceLanguage"), false);
  await store.update(jobId, attemptId, ["accepted"], { status: "processing" });
  await store.update(jobId, attemptId, ["processing"], { status: "failed", errorCode: "SYNTHETIC_FAILURE" });
  assert.equal((await store.findByJobId(jobId)).status, "failed");
});

test("replaying a staged input cannot expire bytes retained by an active job", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-retained-input-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({
    metadataDirectory: join(root, "meta"),
    scratchDirectory: join(root, "scratch"),
    stagedInputTtlMs: 20,
  });
  await store.initialize();
  await store.stageInput(jobId, request.inputDigest, input);
  store.retainInput(jobId);
  assert.deepEqual(await store.stageInput(jobId, request.inputDigest, input), { staged: true, replay: true });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(await store.hasInput(jobId, request.inputDigest), true);
  await store.deleteInput(jobId);
});

test("concurrent claims create one record and one state transition", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-concurrent-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  const claims = await Promise.all(Array.from({ length: 24 }, () => store.claim(request)));
  assert.equal(claims.filter((claim) => !claim.replay).length, 1);
  assert.equal((await readdir(join(root, "meta", "records"))).length, 1);
  const transitions = await Promise.allSettled([
    store.update(jobId, attemptId, ["accepted"], { status: "processing" }),
    store.update(jobId, attemptId, ["accepted"], { status: "processing" }),
  ]);
  assert.equal(transitions.filter((transition) => transition.status === "fulfilled").length, 1);
  assert.equal(transitions.filter((transition) => transition.status === "rejected"
    && transition.reason?.code === "JOB_STATE_CONFLICT").length, 1);
});

test("a restart-failed logical job accepts a fresh runtime attempt without replaying the failure", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-restart-attempt-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  await store.stageInput(jobId, request.inputDigest, input);
  await store.claim(request);
  await store.update(jobId, attemptId, ["accepted"], { status: "processing" });
  assert.equal(await store.expireInterruptedJobs(), 1);
  assert.equal((await store.findByJobId(jobId)).errorCode, "RUNTIME_RESTARTED");

  await assert.rejects(store.claim({
    ...request,
    attemptId: "attempt_changed_01234567890123",
    idempotencyKey: "secret-idempotency-key-changed-1234567890",
    operation: "draft",
  }), { code: "JOB_ID_CONFLICT" });

  await store.stageInput(jobId, request.inputDigest, input);
  const nextAttempt = {
    ...request,
    attemptId: "attempt_retry_0123456789012345",
    idempotencyKey: "secret-idempotency-key-retry-1234567890",
  };
  const claimed = await store.claim(nextAttempt);
  assert.equal(claimed.replay, false);
  assert.equal(claimed.record.status, "accepted");
  assert.equal((await store.findByJobId(jobId)).attemptId, nextAttempt.attemptId);
  await assert.rejects(store.claim(request), { code: "JOB_ATTEMPT_SUPERSEDED" });
});

test("one absolute job deadline aborts model I/O and fails the bound attempt", { timeout: 30_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-deadline-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  const deadlineRequest = {
    ...request,
    jobId: "job_deadline_0123456789012345",
    attemptId: "attempt_deadline_012345678901",
    inputRef: "private://job-input/job_deadline_0123456789012345",
    idempotencyKey: "secret-idempotency-key-deadline-1234567890",
  };
  await store.stageInput(deadlineRequest.jobId, deadlineRequest.inputDigest, input);
  let markModelRunStarted;
  const modelRunStarted = new Promise((resolve) => { markModelRunStarted = resolve; });
  const orchestrator = new PrivateAiOrchestrator({
    store,
    maxQueueDepth: 5,
    jobDeadlineMs: 30,
    logger: { emit() {} },
    modelClient: {
      async run(_request, _bundle, execution) {
        markModelRunStarted();
        execution.signal.throwIfAborted();
        return new Promise((_resolve, reject) => {
          execution.signal.addEventListener("abort", () => reject(execution.signal.reason), { once: true });
        });
      },
    },
  });
  await orchestrator.submit(deadlineRequest);
  await modelRunStarted;
  const stateDeadline = performance.now() + 10_000;
  while (performance.now() < stateDeadline) {
    if ((await store.findByJobId(deadlineRequest.jobId)).status === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const failed = await store.findByJobId(deadlineRequest.jobId);
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "JOB_DEADLINE_EXCEEDED");
  assert.equal(await store.hasInput(deadlineRequest.jobId, deadlineRequest.inputDigest), false);
});

test("result acknowledgement and TTL expiry are one serialized terminal transition", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-result-race-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  await store.stageInput(jobId, request.inputDigest, input);
  await store.claim(request);
  await store.update(jobId, attemptId, ["accepted"], { status: "processing" });
  const result = buildGroundedResult(request, bundle, { claims: [], unknowns: [] });
  await store.complete(jobId, attemptId, result);
  await Promise.allSettled([
    store.acknowledgeResult(jobId, attemptId, result.resultDigest),
    store.expireResult(jobId, attemptId),
  ]);
  const terminal = await store.findByJobId(jobId);
  assert.equal(terminal.status === "delivered"
    || (terminal.status === "failed" && terminal.errorCode === "RESULT_TTL_EXPIRED"), true);
  await assert.rejects(store.readResult(jobId), { code: "RESULT_EXPIRED" });
});

test("a durable caller result can ACK the same digest after runtime restart erased tmpfs", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-restart-ack-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  await store.stageInput(jobId, request.inputDigest, input);
  await store.claim(request);
  await store.update(jobId, attemptId, ["accepted"], { status: "processing" });
  const result = buildGroundedResult(request, bundle, { claims: [], unknowns: [] });
  await store.complete(jobId, attemptId, result);
  assert.equal(await store.expireInterruptedJobs(), 1);
  const restarted = await store.findByJobId(jobId);
  assert.equal(restarted.status, "failed");
  assert.equal(restarted.errorCode, "RUNTIME_RESTARTED");
  assert.equal(restarted.resultDigest, result.resultDigest);
  const delivered = await store.acknowledgeResult(jobId, attemptId, result.resultDigest);
  assert.equal(delivered.status, "delivered");
  assert.equal(delivered.errorCode, null);
  await assert.rejects(store.readResult(jobId), { code: "RESULT_EXPIRED" });
});

test("orchestrator grounds output, deletes input and keeps result only in scratch", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-orchestrator-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new IdempotencyStore({ metadataDirectory: join(root, "meta"), scratchDirectory: join(root, "scratch") });
  await store.initialize();
  await store.stageInput(jobId, request.inputDigest, input);
  const events = [];
  let modelRuns = 0;
  const orchestrator = new PrivateAiOrchestrator({
    store,
    maxQueueDepth: 5,
    logger: { emit: (event, fields) => events.push({ event, fields }) },
    modelClient: {
      async run() {
        modelRuns += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          claims: [{
            claimId: "synthetic-claim",
            value: "synthetic",
            certainty: "observed",
            sourceAnchors: [{
              documentVersionId: "document-version-test",
              page: 1,
              sourceDigest,
              textStart: 0,
              textEnd: 9,
            }],
          }],
          unknowns: [],
        };
      },
    },
  });
  await Promise.all(Array.from({ length: 10 }, () => orchestrator.submit(request)));
  for (let index = 0; index < 100; index += 1) {
    if ((await store.findByJobId(jobId)).status === "succeeded") break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const record = await store.findByJobId(jobId);
  assert.equal(record.status, "succeeded");
  assert.equal(await store.hasInput(jobId, request.inputDigest), false);
  assert.equal((await store.readResult(jobId)).claims[0].claimId, "synthetic-claim");
  assert.equal((await store.readResult(jobId)).attemptId, attemptId);
  assert.equal(modelRuns, 1);
  assert.equal(events[0].event, "job.completed");
  assert.equal(JSON.stringify(events).includes("synthetic private source text"), false);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  claimDossierProcessingJob,
  completeDossierProcessingJob,
  deferDossierProcessingJob,
  ensurePrivateAiRuntimeAttempt,
  listRecoverableDossierJobs,
  persistedPrivateAiResult,
  privateAiAttemptIdempotencyKey,
  rotatePrivateAiRuntimeAttempt,
} from "../db/dossier/processing-jobs.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

class Statement {
  constructor(statement) {
    this.statement = statement;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async run() {
    const result = this.statement.run(...this.values);
    return { meta: { changes: Number(result.changes) } };
  }

  async first() {
    return this.statement.get(...this.values) ?? null;
  }

  async all() {
    return { results: this.statement.all(...this.values) };
  }
}

class D1Fixture {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
  }

  prepare(sql) {
    return new Statement(this.sqlite.prepare(sql));
  }

  async batch(statements) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

function fixture() {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE dossiers (
      id TEXT PRIMARY KEY, status TEXT NOT NULL, revision INTEGER NOT NULL
    );
    CREATE TABLE source_assets (
      id TEXT PRIMARY KEY, storage_key TEXT NOT NULL, sha256 TEXT,
      declared_content_type TEXT NOT NULL, verified_content_type TEXT,
      size_bytes INTEGER NOT NULL, status TEXT NOT NULL
    );
    CREATE TABLE dossier_processing_jobs (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, source_asset_id TEXT NOT NULL,
      stage TEXT NOT NULL, status TEXT NOT NULL, priority INTEGER NOT NULL,
      attempt_count INTEGER NOT NULL, private_ai_attempt_id TEXT,
      private_ai_attempt_number INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT, lease_expires_at TEXT,
      failure_code TEXT NOT NULL, input_version TEXT NOT NULL, revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
    );
    CREATE TABLE dossier_processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL, attempt_number INTEGER NOT NULL,
      processor_release TEXT NOT NULL, status TEXT NOT NULL, failure_code TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL, finished_at TEXT, UNIQUE(job_id, attempt_number)
    );
    CREATE TABLE dossier_extraction_runs (
      processing_job_id TEXT UNIQUE, private_ai_result_digest TEXT,
      private_ai_attempt_id TEXT
    );
    INSERT INTO dossiers VALUES ('dossier_12345678901234567890', 'active', 7);
    INSERT INTO source_assets VALUES (
      'asset_12345678901234567890', 'private/object', NULL,
      'application/pdf', NULL, 123, 'verified'
    );
    INSERT INTO dossier_processing_jobs VALUES (
      'job_12345678901234567890', 'dossier_12345678901234567890',
      'asset_12345678901234567890', 'extraction', 'queued', 50, 0, NULL, 0, NULL, NULL,
      '', 'v1', 1, '2026-08-31T00:00:00.000Z', '2026-08-31T00:00:00.000Z', NULL
    );
  `);
  return db;
}

test("dossier job claim is atomic, leased, deduplicated, and terminal after completion", async () => {
  const db = fixture();
  const now = new Date("2026-08-31T10:00:00.000Z");
  const first = await claimDossierProcessingJob({
    db,
    jobId: "job_12345678901234567890",
    workerId: "processor:first-worker",
    processorRelease: "dossier-processing-v1",
    now,
  });
  assert.equal(first.state, "claimed");
  assert.equal(first.job.attempt_count, 1);
  const duplicate = await claimDossierProcessingJob({
    db,
    jobId: "job_12345678901234567890",
    workerId: "processor:second-worker",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-08-31T10:00:10.000Z"),
  });
  assert.equal(duplicate.state, "busy");
  assert.equal(await completeDossierProcessingJob({
    db,
    jobId: first.job.id,
    runId: first.runId,
    workerId: "processor:first-worker",
    now: new Date("2026-08-31T10:01:00.000Z"),
  }), true);
  const completed = await claimDossierProcessingJob({
    db,
    jobId: "job_12345678901234567890",
    workerId: "processor:third-worker",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-08-31T10:02:00.000Z"),
  });
  assert.deepEqual(completed, { state: "terminal", status: "completed" });
});

test("scheduled recovery selects queued and expired leases without content", async () => {
  const db = fixture();
  db.sqlite.exec(`
    UPDATE dossier_processing_jobs SET status = 'processing', attempt_count = 1,
      lease_owner = 'processor:expired', lease_expires_at = '2026-08-31T09:00:00.000Z';
  `);
  assert.deepEqual(await listRecoverableDossierJobs({
    db,
    now: new Date("2026-08-31T10:00:00.000Z"),
  }), ["job_12345678901234567890"]);
});

test("private runtime attempt survives pending polls and rotates only after a terminal retry", async () => {
  const db = fixture();
  const first = await claimDossierProcessingJob({
    db,
    jobId: "job_12345678901234567890",
    workerId: "processor:first-worker",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-08-31T10:00:00.000Z"),
  });
  assert.equal(first.state, "claimed");
  const attemptId = "runtime_attempt_11111111111111111111111111111111";
  const attempt = await ensurePrivateAiRuntimeAttempt({
    db,
    jobId: first.job.id,
    workerId: "processor:first-worker",
    attemptId,
    now: new Date("2026-08-31T10:00:01.000Z"),
  });
  assert.deepEqual(attempt, { attemptId, attemptNumber: 1 });
  assert.equal((await ensurePrivateAiRuntimeAttempt({
    db,
    jobId: first.job.id,
    workerId: "processor:first-worker",
    attemptId: "runtime_attempt_22222222222222222222222222222222",
  })).attemptId, attemptId);
  assert.equal(privateAiAttemptIdempotencyKey(attemptId), `private-ai-attempt-${attemptId}`);

  assert.equal((await deferDossierProcessingJob({
    db,
    jobId: first.job.id,
    workerId: "processor:first-worker",
    delaySeconds: 30,
    now: new Date("2026-08-31T10:00:02.000Z"),
  })).deferred, true);
  const resumed = await claimDossierProcessingJob({
    db,
    jobId: first.job.id,
    workerId: "processor:resumed-worker",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-08-31T10:00:33.000Z"),
  });
  assert.equal(resumed.state, "claimed");
  assert.equal(resumed.runId, first.runId);
  assert.equal(resumed.job.attempt_count, 1, "a pending poll must not spend the local retry budget");
  assert.equal(resumed.job.private_ai_attempt_id, attemptId);

  const nextAttemptId = "runtime_attempt_33333333333333333333333333333333";
  assert.deepEqual(await rotatePrivateAiRuntimeAttempt({
    db,
    jobId: first.job.id,
    workerId: "processor:resumed-worker",
    previousAttemptId: attemptId,
    nextAttemptId,
    failureCode: "RUNTIME_RESTARTED",
    now: new Date("2026-08-31T10:00:34.000Z"),
  }), { state: "rotated", attemptId: nextAttemptId });
  assert.deepEqual(await rotatePrivateAiRuntimeAttempt({
    db,
    jobId: first.job.id,
    workerId: "processor:resumed-worker",
    previousAttemptId: attemptId,
    nextAttemptId: "runtime_attempt_44444444444444444444444444444444",
    failureCode: "RUNTIME_RESTARTED",
  }), { state: "lost_lease" });
  const persisted = db.sqlite.prepare(`SELECT private_ai_attempt_id, private_ai_attempt_number
    FROM dossier_processing_jobs WHERE id = ?`).get(first.job.id);
  assert.equal(persisted.private_ai_attempt_id, nextAttemptId);
  assert.equal(persisted.private_ai_attempt_number, 2);

  db.sqlite.prepare(`INSERT INTO dossier_extraction_runs
    (processing_job_id, private_ai_result_digest, private_ai_attempt_id) VALUES (?, ?, ?)`
  ).run(first.job.id, `sha256:${"a".repeat(64)}`, nextAttemptId);
  const persistedResult = await persistedPrivateAiResult(db, first.job.id);
  assert.equal(persistedResult.result_digest, `sha256:${"a".repeat(64)}`);
  assert.equal(persistedResult.attempt_id, nextAttemptId);
});

test("a pending private result can finish on the last local processing attempt", async () => {
  const db = fixture();
  db.sqlite.exec("UPDATE dossier_processing_jobs SET attempt_count = 4");
  const claimed = await claimDossierProcessingJob({
    db,
    jobId: "job_12345678901234567890",
    workerId: "processor:last-worker",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-08-31T10:00:00.000Z"),
  });
  assert.equal(claimed.state, "claimed");
  assert.equal(claimed.job.attempt_count, 5);
  await deferDossierProcessingJob({
    db,
    jobId: claimed.job.id,
    workerId: "processor:last-worker",
    delaySeconds: 30,
    now: new Date("2026-08-31T10:00:01.000Z"),
  });
  assert.deepEqual(await listRecoverableDossierJobs({
    db,
    now: new Date("2026-08-31T10:00:32.000Z"),
  }), [claimed.job.id]);
  const resumed = await claimDossierProcessingJob({
    db,
    jobId: claimed.job.id,
    workerId: "processor:last-resume",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-08-31T10:00:33.000Z"),
  });
  assert.equal(resumed.state, "claimed");
  assert.equal(resumed.runId, claimed.runId);
  assert.equal(resumed.job.attempt_count, 5);
});

test("processing deployment keeps Dossier and legacy execution explicitly separated", async () => {
  const [entry, jobs, config] = await Promise.all([
    read("../worker/dossier-processing-entry.ts"),
    read("../db/dossier/processing-jobs.ts"),
    read("../infra/cloudflare/processing.wrangler.jsonc"),
  ]);
  const parsed = JSON.parse(config);
  assert.equal(parsed.main, "../../worker/dossier-processing-entry.ts");
  assert.deepEqual(parsed.services, [{
    binding: "PRIVATE_AI_SERVICE",
    service: "azylgo-private-ai-eu",
  }]);
  assert.deepEqual(parsed.triggers.crons, ["*/5 * * * *"]);
  assert.deepEqual(parsed.queues.producers, [{
    binding: "DOCUMENT_PROCESSING_QUEUE",
    queue: "azylgo-document-processing-eu",
  }]);
  assert.ok(entry.indexOf("dossierProcessingJobExists") < entry.indexOf("routeLegacyIntake(payload"));
  assert.match(entry, /schemaVersion:\s*1,\s*\n\s*jobId/);
  assert.doesNotMatch(entry, /message\.body\.(?:content|text|email|filename)/);
  assert.match(jobs, /status = 'processing'.*attempt_count = attempt_count \+ 1/s);
  assert.match(jobs, /lease_owner = \?.*lease_expires_at = \?/s);
  assert.match(jobs, /RETRY_BUDGET_EXHAUSTED/);
});

export const DOSSIER_PROCESSING_MAX_ATTEMPTS = 5;
export const DOSSIER_PROCESSING_LEASE_SECONDS = 300;

const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const WORKER_ID = /^[A-Za-z0-9:_-]{8,180}$/;
const FAILURE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const PRIVATE_AI_ATTEMPT_ID = /^[A-Za-z0-9_-]{20,120}$/;

export type DossierProcessingJob = {
  id: string;
  dossier_id: string;
  source_asset_id: string;
  stage: "isolation" | "render" | "quality" | "ocr" | "translation"
    | "classification" | "extraction" | "normalized_pdf";
  status: "queued" | "processing" | "completed" | "partial"
    | "manual_required" | "failed" | "cancelled";
  priority: number;
  attempt_count: number;
  private_ai_attempt_id: string | null;
  private_ai_attempt_number: number;
  lease_owner: string | null;
  lease_expires_at: string | null;
  failure_code: string;
  input_version: string;
  revision: number;
  dossier_revision: number;
  dossier_status: string;
  storage_key: string;
  source_sha256: string | null;
  declared_content_type: string;
  verified_content_type: string | null;
  size_bytes: number;
  source_status: string;
};

export type DossierJobClaim =
  | { state: "claimed"; job: DossierProcessingJob; runId: string }
  | { state: "busy"; retryAfterSeconds: number }
  | { state: "terminal"; status: DossierProcessingJob["status"] }
  | { state: "missing" };

function assertJobId(jobId: string) {
  if (!JOB_ID.test(jobId)) throw new Error("INVALID_JOB_ID");
}

function assertWorkerId(workerId: string) {
  if (!WORKER_ID.test(workerId)) throw new Error("INVALID_WORKER_ID");
}

function assertFailureCode(code: string) {
  if (!FAILURE_CODE.test(code)) throw new Error("INVALID_FAILURE_CODE");
}

function iso(date: Date) {
  return date.toISOString();
}

function plusSeconds(date: Date, seconds: number) {
  return iso(new Date(date.getTime() + seconds * 1_000));
}

const JOB_SELECT = `SELECT job.id, job.dossier_id, job.source_asset_id, job.stage,
  job.status, job.priority, job.attempt_count, job.lease_owner, job.lease_expires_at,
  job.failure_code, job.input_version, job.revision,
  job.private_ai_attempt_id, job.private_ai_attempt_number,
  dossier.revision AS dossier_revision, dossier.status AS dossier_status,
  asset.storage_key, asset.sha256 AS source_sha256,
  asset.declared_content_type, asset.verified_content_type,
  asset.size_bytes, asset.status AS source_status
FROM dossier_processing_jobs job
JOIN dossiers dossier ON dossier.id = job.dossier_id
JOIN source_assets asset ON asset.id = job.source_asset_id
WHERE job.id = ?`;

export async function dossierProcessingJobExists(db: D1Database, jobId: string) {
  assertJobId(jobId);
  const row = await db.prepare("SELECT id FROM dossier_processing_jobs WHERE id = ?")
    .bind(jobId).first<{ id: string }>();
  return Boolean(row);
}

export async function readDossierProcessingJobState(db: D1Database, jobId: string) {
  assertJobId(jobId);
  return db.prepare("SELECT stage, status FROM dossier_processing_jobs WHERE id = ?")
    .bind(jobId).first<Pick<DossierProcessingJob, "stage" | "status">>();
}

export async function persistedPrivateAiResult(db: D1Database, jobId: string) {
  assertJobId(jobId);
  return db.prepare(`SELECT private_ai_result_digest AS result_digest,
      private_ai_attempt_id AS attempt_id
    FROM dossier_extraction_runs
    WHERE processing_job_id = ? AND private_ai_result_digest IS NOT NULL
      AND private_ai_attempt_id IS NOT NULL
    LIMIT 1`
  ).bind(jobId).first<{ result_digest: string; attempt_id: string }>();
}

function createPrivateAiAttemptId() {
  return `runtime_attempt_${crypto.randomUUID().replaceAll("-", "")}`;
}

export function privateAiAttemptIdempotencyKey(attemptId: string) {
  if (!PRIVATE_AI_ATTEMPT_ID.test(attemptId)) throw new Error("INVALID_PRIVATE_AI_ATTEMPT_ID");
  return `private-ai-attempt-${attemptId}`;
}

export async function ensurePrivateAiRuntimeAttempt(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  now?: Date;
  attemptId?: string;
}) {
  assertJobId(input.jobId);
  assertWorkerId(input.workerId);
  const candidate = input.attemptId ?? createPrivateAiAttemptId();
  if (!PRIVATE_AI_ATTEMPT_ID.test(candidate) || candidate === input.jobId) {
    throw new Error("INVALID_PRIVATE_AI_ATTEMPT_ID");
  }
  const nowIso = iso(input.now ?? new Date());
  await input.db.prepare(`UPDATE dossier_processing_jobs
    SET private_ai_attempt_id = ?, private_ai_attempt_number = private_ai_attempt_number + 1,
        revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND private_ai_attempt_id IS NULL`
  ).bind(candidate, nowIso, input.jobId, input.workerId).run();
  const row = await input.db.prepare(`SELECT private_ai_attempt_id AS attempt_id,
      private_ai_attempt_number AS attempt_number
    FROM dossier_processing_jobs
    WHERE id = ? AND status = 'processing' AND lease_owner = ?`
  ).bind(input.jobId, input.workerId).first<{ attempt_id: string | null; attempt_number: number }>();
  if (!row || !row.attempt_id || !PRIVATE_AI_ATTEMPT_ID.test(row.attempt_id)
    || !Number.isSafeInteger(row.attempt_number) || row.attempt_number < 1) {
    throw new Error("PRIVATE_AI_ATTEMPT_LEASE_LOST");
  }
  return { attemptId: row.attempt_id, attemptNumber: row.attempt_number };
}

export async function rotatePrivateAiRuntimeAttempt(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  previousAttemptId: string;
  failureCode: string;
  now?: Date;
  nextAttemptId?: string;
}) {
  assertJobId(input.jobId);
  assertWorkerId(input.workerId);
  assertFailureCode(input.failureCode);
  if (!PRIVATE_AI_ATTEMPT_ID.test(input.previousAttemptId)) {
    throw new Error("INVALID_PRIVATE_AI_ATTEMPT_ID");
  }
  const nextAttemptId = input.nextAttemptId ?? createPrivateAiAttemptId();
  if (!PRIVATE_AI_ATTEMPT_ID.test(nextAttemptId)
    || nextAttemptId === input.jobId || nextAttemptId === input.previousAttemptId) {
    throw new Error("INVALID_PRIVATE_AI_ATTEMPT_ID");
  }
  const result = await input.db.prepare(`UPDATE dossier_processing_jobs
    SET private_ai_attempt_id = ?, private_ai_attempt_number = private_ai_attempt_number + 1,
        failure_code = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND private_ai_attempt_id = ?`
  ).bind(
    nextAttemptId, input.failureCode, iso(input.now ?? new Date()),
    input.jobId, input.workerId, input.previousAttemptId,
  ).run();
  return Number(result.meta.changes ?? 0) === 1
    ? { state: "rotated" as const, attemptId: nextAttemptId }
    : { state: "lost_lease" as const };
}

export async function claimDossierProcessingJob(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  processorRelease: string;
  now?: Date;
  leaseSeconds?: number;
}): Promise<DossierJobClaim> {
  assertJobId(input.jobId);
  assertWorkerId(input.workerId);
  if (!/^[A-Za-z0-9_.:@/-]{1,160}$/.test(input.processorRelease)) {
    throw new Error("INVALID_PROCESSOR_RELEASE");
  }
  const now = input.now ?? new Date();
  const nowIso = iso(now);
  const leaseSeconds = Math.min(900, Math.max(60, Math.trunc(
    input.leaseSeconds ?? DOSSIER_PROCESSING_LEASE_SECONDS,
  )));
  const leaseExpiresAt = plusSeconds(now, leaseSeconds);
  const runId = `run_${crypto.randomUUID()}`;
  const resumed = await input.db.prepare(`UPDATE dossier_processing_jobs
    SET lease_owner = ?, lease_expires_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing'
      AND failure_code = 'PRIVATE_AI_PENDING'
      AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?
      AND EXISTS (SELECT 1 FROM dossiers
        WHERE id = dossier_processing_jobs.dossier_id AND status = 'active')`
  ).bind(
    input.workerId, leaseExpiresAt, nowIso, input.jobId, nowIso,
  ).run();
  if (Number(resumed.meta.changes ?? 0) === 1) {
    const job = await input.db.prepare(JOB_SELECT).bind(input.jobId).first<DossierProcessingJob>();
    const activeRun = await input.db.prepare(`SELECT id FROM dossier_processing_runs
      WHERE job_id = ? AND attempt_number = ? AND status = 'started'`
    ).bind(input.jobId, job?.attempt_count ?? -1).first<{ id: string }>();
    if (!job || job.lease_owner !== input.workerId || !activeRun) {
      throw new Error("CLAIM_INTEGRITY_FAILED");
    }
    return { state: "claimed", job, runId: activeRun.id };
  }
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'processing', attempt_count = attempt_count + 1,
          lease_owner = ?, lease_expires_at = ?, failure_code = '',
          revision = revision + 1, updated_at = ?
      WHERE id = ? AND attempt_count < ?
        AND (status IN ('queued','partial')
          OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?))
        AND EXISTS (SELECT 1 FROM dossiers
          WHERE id = dossier_processing_jobs.dossier_id AND status = 'active')`
    ).bind(
      input.workerId, leaseExpiresAt, nowIso, input.jobId,
      DOSSIER_PROCESSING_MAX_ATTEMPTS, nowIso,
    ),
    input.db.prepare(`INSERT INTO dossier_processing_runs
        (id, job_id, attempt_number, processor_release, status, started_at)
      SELECT ?, id, attempt_count, ?, 'started', ? FROM dossier_processing_jobs
      WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at = ?`
    ).bind(
      runId, input.processorRelease, nowIso, input.jobId,
      input.workerId, leaseExpiresAt,
    ),
  ]);
  if (Number(results[0]?.meta.changes ?? 0) > 0) {
    const job = await input.db.prepare(JOB_SELECT).bind(input.jobId).first<DossierProcessingJob>();
    if (!job || job.lease_owner !== input.workerId) throw new Error("CLAIM_INTEGRITY_FAILED");
    return { state: "claimed", job, runId };
  }
  const job = await input.db.prepare(JOB_SELECT).bind(input.jobId).first<DossierProcessingJob>();
  if (!job) return { state: "missing" };
  const exhaustedAndRecoverable = job.attempt_count >= DOSSIER_PROCESSING_MAX_ATTEMPTS
    && (job.status === "queued" || job.status === "partial"
      || (job.status === "processing" && job.failure_code !== "PRIVATE_AI_PENDING"
        && (!job.lease_expires_at || job.lease_expires_at <= nowIso)));
  if (exhaustedAndRecoverable) {
    await input.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'manual_required', failure_code = 'RETRY_BUDGET_EXHAUSTED',
          lease_owner = NULL, lease_expires_at = NULL, revision = revision + 1,
          updated_at = ?
      WHERE id = ? AND attempt_count >= ? AND status IN ('queued','processing','partial')`
    ).bind(nowIso, input.jobId, DOSSIER_PROCESSING_MAX_ATTEMPTS).run();
    return { state: "terminal", status: "manual_required" };
  }
  if (job.status === "processing" && job.lease_expires_at && job.lease_expires_at > nowIso) {
    const seconds = Math.ceil((Date.parse(job.lease_expires_at) - now.getTime()) / 1_000);
    return { state: "busy", retryAfterSeconds: Math.min(300, Math.max(5, seconds)) };
  }
  return { state: "terminal", status: job.status };
}

export async function releaseDossierProcessingJob(input: {
  db: D1Database;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  failureCode: string;
  now?: Date;
}) {
  assertFailureCode(input.failureCode);
  const nowIso = iso(input.now ?? new Date());
  const terminal = input.job.attempt_count >= DOSSIER_PROCESSING_MAX_ATTEMPTS;
  const status = terminal ? "manual_required" : "queued";
  const runStatus = terminal ? "manual_required" : "failed";
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_processing_jobs SET status = ?, failure_code = ?,
        lease_owner = NULL, lease_expires_at = NULL, revision = revision + 1,
        updated_at = ?
      WHERE id = ? AND status = 'processing' AND lease_owner = ?`
    ).bind(status, input.failureCode, nowIso, input.job.id, input.workerId),
    input.db.prepare(`UPDATE dossier_processing_runs SET status = ?, failure_code = ?, finished_at = ?
      WHERE id = ? AND job_id = ? AND status = 'started'`
    ).bind(runStatus, input.failureCode, nowIso, input.runId, input.job.id),
  ]);
  if (Number(results[0]?.meta.changes ?? 0) === 0) return { state: "lost_lease" as const };
  return { state: terminal ? "manual_required" as const : "retry" as const };
}

export async function requireManualDossierProcessing(input: {
  db: D1Database;
  jobId: string;
  runId: string;
  workerId: string;
  failureCode: string;
  now?: Date;
}) {
  assertFailureCode(input.failureCode);
  const nowIso = iso(input.now ?? new Date());
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'manual_required', failure_code = ?, lease_owner = NULL,
          lease_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE id = ? AND status = 'processing' AND lease_owner = ?`
    ).bind(input.failureCode, nowIso, input.jobId, input.workerId),
    input.db.prepare(`UPDATE dossier_processing_runs
      SET status = 'manual_required', failure_code = ?, finished_at = ?
      WHERE id = ? AND job_id = ? AND status = 'started'`
    ).bind(input.failureCode, nowIso, input.runId, input.jobId),
  ]);
  return Number(results[0]?.meta.changes ?? 0) > 0;
}

export async function deferDossierProcessingJob(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  now?: Date;
  delaySeconds?: number;
}) {
  assertJobId(input.jobId);
  assertWorkerId(input.workerId);
  const now = input.now ?? new Date();
  const leaseExpiresAt = plusSeconds(now, Math.min(900, Math.max(30, input.delaySeconds ?? 120)));
  const result = await input.db.prepare(`UPDATE dossier_processing_jobs
    SET failure_code = 'PRIVATE_AI_PENDING', lease_expires_at = ?,
        revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?`
  ).bind(leaseExpiresAt, iso(now), input.jobId, input.workerId).run();
  return { deferred: Number(result.meta.changes ?? 0) > 0, leaseExpiresAt };
}

export async function renewDossierProcessingLease(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  now?: Date;
  leaseSeconds?: number;
}) {
  assertJobId(input.jobId);
  assertWorkerId(input.workerId);
  const now = input.now ?? new Date();
  const leaseExpiresAt = plusSeconds(now, Math.min(900, Math.max(60, Math.trunc(
    input.leaseSeconds ?? DOSSIER_PROCESSING_LEASE_SECONDS,
  ))));
  const result = await input.db.prepare(`UPDATE dossier_processing_jobs
    SET lease_expires_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?`
  ).bind(leaseExpiresAt, iso(now), input.jobId, input.workerId).run();
  return Number(result.meta.changes ?? 0) === 1;
}

export async function completeDossierProcessingJob(input: {
  db: D1Database;
  jobId: string;
  runId: string;
  workerId: string;
  now?: Date;
}) {
  const nowIso = iso(input.now ?? new Date());
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'completed', failure_code = '', lease_owner = NULL,
          lease_expires_at = NULL, revision = revision + 1,
          completed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'processing' AND lease_owner = ?`
    ).bind(nowIso, nowIso, input.jobId, input.workerId),
    input.db.prepare(`UPDATE dossier_processing_runs
      SET status = 'completed', failure_code = '', finished_at = ?
      WHERE id = ? AND job_id = ? AND status = 'started'`
    ).bind(nowIso, input.runId, input.jobId),
  ]);
  return Number(results[0]?.meta.changes ?? 0) > 0;
}

export async function listRecoverableDossierJobs(input: {
  db: D1Database;
  now?: Date;
  limit?: number;
}) {
  const nowIso = iso(input.now ?? new Date());
  const limit = Math.min(250, Math.max(1, Math.trunc(input.limit ?? 100)));
  await input.db.prepare(`UPDATE dossier_processing_jobs
    SET status = 'manual_required', failure_code = 'RETRY_BUDGET_EXHAUSTED',
        lease_owner = NULL, lease_expires_at = NULL, revision = revision + 1,
        updated_at = ?
    WHERE attempt_count >= ? AND status IN ('queued','processing','partial')
      AND NOT (status = 'processing' AND failure_code = 'PRIVATE_AI_PENDING')
      AND (status <> 'processing' OR lease_expires_at IS NULL OR lease_expires_at <= ?)`
  ).bind(nowIso, DOSSIER_PROCESSING_MAX_ATTEMPTS, nowIso).run();
  const rows = await input.db.prepare(`SELECT id FROM dossier_processing_jobs
    WHERE ((attempt_count < ? AND status IN ('queued','partial'))
        OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?
          AND (attempt_count < ? OR failure_code = 'PRIVATE_AI_PENDING')))
    ORDER BY priority ASC, created_at ASC, id ASC LIMIT ?`
  ).bind(
    DOSSIER_PROCESSING_MAX_ATTEMPTS, nowIso, DOSSIER_PROCESSING_MAX_ATTEMPTS, limit,
  ).all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

import type { PortalUser } from "../lib/portal-auth";
import type { AzylGoLocale } from "../lib/azylgo-locale";
import {
  INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS,
  INTAKE_PROCESSING_MALWARE_PURGE_HOURS,
  INTAKE_PROCESSING_LOW_CONFIDENCE_BPS,
  INTAKE_PROCESSING_MAX_RUNS,
  intakeProcessingOcrPlan,
  type IntakeProcessingFinish,
  type IntakeProcessingJobStatus,
  type IntakeProcessingPageCandidate,
  parseIntakeProcessingPageCandidate,
} from "../lib/intake-processing";
import {
  IntakePiiCryptoError,
  encryptIntakePiiJson,
  decryptIntakePiiJson,
  loadIntakePiiKeyring,
} from "../lib/intake-pii-crypto";
import { getOwnedIntakeDocumentUpload } from "./intake-documents";
import { ensureIntakeProcessingSchema } from "./intake-processing-bootstrap";
import { portalBucket, portalDb } from "./portal";

export type IntakeProcessingSourceKind = "INTAKE_DOCUMENT" | "TZTC_CAPTURE";

export type TrustedIntakeProcessingSource = {
  sourceKind: IntakeProcessingSourceKind;
  sourceRefId: string;
  fileId: string | null;
  caseId: string | null;
  accountId: string;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  preferredLocale: AzylGoLocale;
};

export type IntakeProcessingJob = {
  id: string;
  sourceKind: IntakeProcessingSourceKind;
  sourceRefId: string;
  fileId: string | null;
  caseId: string | null;
  accountId: string;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  preferredLocale: AzylGoLocale;
  status: IntakeProcessingJobStatus;
  failureCode: string;
  wakeStatus: "PENDING" | "ACKNOWLEDGED" | "RETRY";
  wakeAttempts: number;
  currentRunId: string | null;
  runCount: number;
};

export type IntakeProcessingImportMetadata = {
  state: "ready";
  jobId: string;
  runId: string;
  processorVersion: string;
  pageCount: number;
};

export type IntakeProcessingImportInspection =
  | IntakeProcessingImportMetadata
  | { state: "pending" }
  | { state: "missing" }
  | { state: "rejected"; failureCode: string }
  | { state: "invalid"; failureCode: string };

export type IntakeProcessingImportPage = {
  pageNumber: number;
  status: IntakeProcessingPageCandidate["status"];
  confidenceBps: number | null;
  language: IntakeProcessingPageCandidate["language"];
  engine: string;
  text: string;
  boxes: IntakeProcessingPageCandidate["boxes"];
  checksumSha256: string;
};

type JobDbRow = {
  id: string;
  source_kind: IntakeProcessingSourceKind;
  source_ref_id: string;
  file_id: string | null;
  case_id: string | null;
  account_id: string;
  source_object_key: string;
  source_content_type: string;
  source_size_bytes: number;
  preferred_locale: AzylGoLocale;
  status: IntakeProcessingJobStatus;
  failure_code: string;
  wake_status: "PENDING" | "ACKNOWLEDGED" | "RETRY";
  wake_attempts: number;
  current_run_id: string | null;
  run_count: number;
};

type AuthorizedRun = {
  jobId: string;
  sourceKind: IntakeProcessingSourceKind;
  runId: string;
  tokenHash: string;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  preferredLocale: AzylGoLocale;
  sourceAvailable: boolean;
};

export class IntakeProcessingStorageError extends Error {
  constructor(readonly code:
    | "SOURCE_NOT_STORED"
    | "SOURCE_CONFLICT"
    | "JOB_NOT_FOUND"
    | "RUN_NOT_AUTHORIZED"
    | "RUN_NOT_ACTIVE"
    | "ENCRYPTION_UNAVAILABLE"
    | "STORAGE_UNAVAILABLE") {
    super(code);
    this.name = "IntakeProcessingStorageError";
  }
}

function mapJob(row: JobDbRow): IntakeProcessingJob {
  return {
    id: row.id,
    sourceKind: row.source_kind,
    sourceRefId: row.source_ref_id,
    fileId: row.file_id,
    caseId: row.case_id,
    accountId: row.account_id,
    objectKey: row.source_object_key,
    contentType: row.source_content_type,
    sizeBytes: Number(row.source_size_bytes),
    preferredLocale: row.preferred_locale,
    status: row.status,
    failureCode: row.failure_code,
    wakeStatus: row.wake_status,
    wakeAttempts: Number(row.wake_attempts),
    currentRunId: row.current_run_id,
    runCount: Number(row.run_count),
  };
}
function processingOcrPlan(source: {
  sourceKind: IntakeProcessingSourceKind; preferredLocale: AzylGoLocale;
}) {
  return intakeProcessingOcrPlan(source.sourceKind === "TZTC_CAPTURE" ? "pl" : source.preferredLocale);
}


const JOB_COLUMNS = `id, source_kind, source_ref_id, file_id, case_id, account_id,
  source_object_key, source_content_type, source_size_bytes, preferred_locale, status,
  failure_code, wake_status, wake_attempts, current_run_id, run_count`;

async function readJobBySource(sourceKind: IntakeProcessingSourceKind, sourceRefId: string) {
  const row = await portalDb().prepare(
    `SELECT ${JOB_COLUMNS} FROM processing_jobs WHERE source_kind = ? AND source_ref_id = ?`,
  ).bind(sourceKind, sourceRefId).first<JobDbRow>();
  return row ? mapJob(row) : null;
}

export async function getIntakeProcessingJob(jobId: string) {
  await ensureIntakeProcessingSchema();
  const row = await portalDb().prepare(
    `SELECT ${JOB_COLUMNS} FROM processing_jobs WHERE id = ?`,
  ).bind(jobId).first<JobDbRow>();
  return row ? mapJob(row) : null;
}

function sameTrustedSource(job: IntakeProcessingJob, source: TrustedIntakeProcessingSource) {
  return job.sourceKind === source.sourceKind
    && job.sourceRefId === source.sourceRefId
    && job.fileId === source.fileId
    && job.caseId === source.caseId
    && job.accountId === source.accountId
    && job.objectKey === source.objectKey
    && job.contentType === source.contentType
    && job.sizeBytes === source.sizeBytes;
}

export async function ensureIntakeProcessingJobForTrustedSource(
  source: TrustedIntakeProcessingSource,
) {
  await ensureIntakeProcessingSchema();
  const preferredLocale = source.sourceKind === "TZTC_CAPTURE" ? "pl" : source.preferredLocale;
  const existing = await readJobBySource(source.sourceKind, source.sourceRefId);
  if (existing) {
    if (!sameTrustedSource(existing, source)) {
      throw new IntakeProcessingStorageError("SOURCE_CONFLICT");
    }
    if (existing.status === "QUEUED" && existing.preferredLocale !== preferredLocale) {
      await portalDb().prepare(
        `UPDATE processing_jobs SET preferred_locale = ?, wake_status = 'PENDING',
          next_wake_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'QUEUED'`,
      ).bind(preferredLocale, existing.id).run();
      return (await getIntakeProcessingJob(existing.id)) ?? existing;
    }
    return existing;
  }

  const id = crypto.randomUUID();
  await portalDb().prepare(
    `INSERT OR IGNORE INTO processing_jobs
      (id, source_kind, source_ref_id, file_id, case_id, account_id, source_object_key,
       source_content_type, source_size_bytes, preferred_locale)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    source.sourceKind,
    source.sourceRefId,
    source.fileId,
    source.caseId,
    source.accountId,
    source.objectKey,
    source.contentType,
    source.sizeBytes,
    preferredLocale,
  ).run();
  const created = await readJobBySource(source.sourceKind, source.sourceRefId);
  if (!created) throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
  if (!sameTrustedSource(created, source)) {
    throw new IntakeProcessingStorageError("SOURCE_CONFLICT");
  }
  return created;
}

export async function ensureIntakeProcessingJobForStoredDocument(
  user: PortalUser,
  fileId: string,
  preferredLocale: AzylGoLocale,
) {
  const file = await getOwnedIntakeDocumentUpload(user, fileId);
  if (file.deleted || file.uploadStatus !== "stored" || !file.verifiedContentType || !file.storedAt) {
    throw new IntakeProcessingStorageError("SOURCE_NOT_STORED");
  }
  return ensureIntakeProcessingJobForTrustedSource({
    sourceKind: "INTAKE_DOCUMENT",
    sourceRefId: file.id,
    fileId: file.id,
    caseId: file.caseId,
    accountId: file.accountId,
    objectKey: file.objectKey,
    contentType: file.verifiedContentType,
    sizeBytes: file.sizeBytes,
    preferredLocale,
  });
}

export async function recordIntakeProcessingWake(jobId: string, accepted: boolean) {
  await ensureIntakeProcessingSchema();
  if (accepted) {
    await portalDb().prepare(
      `UPDATE processing_jobs SET wake_status = 'ACKNOWLEDGED', wake_attempts = wake_attempts + 1,
        updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('QUEUED','PROCESSING')`,
    ).bind(jobId).run();
    return;
  }
  await portalDb().prepare(
    `UPDATE processing_jobs SET wake_status = 'RETRY', wake_attempts = wake_attempts + 1,
      next_wake_at = datetime('now', CASE
        WHEN wake_attempts < 1 THEN '+5 seconds'
        WHEN wake_attempts < 3 THEN '+30 seconds'
        WHEN wake_attempts < 6 THEN '+5 minutes'
        ELSE '+30 minutes' END),
      updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status = 'QUEUED'`,
  ).bind(jobId).run();
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function callbackCredential() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = base64Url(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return { token, hash: bytesToHex(new Uint8Array(digest)) };
}

export type IntakeProcessingClaim =
  | { state: "terminal" | "busy" | "not_ready"; job: IntakeProcessingJob }
  | {
      state: "claimed";
      job: IntakeProcessingJob;
      runId: string;
      callbackToken: string;
      ocrPlan: ReturnType<typeof intakeProcessingOcrPlan>;
    };

export async function claimIntakeProcessingJob(
  jobId: string,
  processorVersion: string,
): Promise<IntakeProcessingClaim> {
  await ensureIntakeProcessingSchema();
  const db = portalDb();
  await db.batch([
    db.prepare(
      `UPDATE processing_runs SET status = 'CANCELLED', failure_code = 'PROCESSOR_UNAVAILABLE',
        finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP)
       WHERE id = (SELECT current_run_id FROM processing_jobs
         WHERE id = ? AND status = 'PROCESSING' AND lease_expires_at <= CURRENT_TIMESTAMP)
         AND status = 'STARTED'`,
    ).bind(jobId),
    db.prepare(
      `UPDATE processing_jobs SET
        status = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'MANUAL_REQUIRED' ELSE 'QUEUED' END,
        failure_code = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'PROCESSOR_UNAVAILABLE' ELSE 'NONE' END,
        completed_at = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN CURRENT_TIMESTAMP ELSE completed_at END,
        current_run_id = NULL, lease_expires_at = NULL,
        wake_status = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'ACKNOWLEDGED' ELSE 'PENDING' END,
        next_wake_at = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN next_wake_at ELSE CURRENT_TIMESTAMP END,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'PROCESSING' AND lease_expires_at <= CURRENT_TIMESTAMP`,
    ).bind(jobId),
    db.prepare(
      `UPDATE processing_jobs SET status = 'CANCELLED', failure_code = 'SOURCE_WITHDRAWN',
        completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND source_kind = 'INTAKE_DOCUMENT'
         AND EXISTS (SELECT 1 FROM intake_document_tombstones t WHERE t.file_id = processing_jobs.file_id)
         AND status IN ('QUEUED','PROCESSING')`,
    ).bind(jobId),
  ]);
  const before = await getIntakeProcessingJob(jobId);
  if (!before) throw new IntakeProcessingStorageError("JOB_NOT_FOUND");
  if (["AUTO_COMPLETE", "AUTO_PARTIAL", "AUTO_FAILED", "MANUAL_REQUIRED", "CANCELLED"].includes(before.status)) {
    return { state: "terminal", job: before };
  }
  if (before.status === "PROCESSING") return { state: "busy", job: before };

  const credential = await callbackCredential();
  const runId = crypto.randomUUID();
  const leaseModifier = `+${INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS} seconds`;
  const claimed = await db.prepare(
    `UPDATE processing_jobs SET status = 'PROCESSING', failure_code = 'NONE',
      current_run_id = ?, run_count = run_count + 1,
      lease_expires_at = datetime('now', ?), updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status = 'QUEUED' AND next_wake_at <= CURRENT_TIMESTAMP
       AND (source_kind <> 'INTAKE_DOCUMENT' OR NOT EXISTS (
         SELECT 1 FROM intake_document_tombstones t WHERE t.file_id = processing_jobs.file_id
       ))
     RETURNING ${JOB_COLUMNS}`,
  ).bind(runId, leaseModifier, jobId).first<JobDbRow>();
  if (!claimed) {
    const current = await getIntakeProcessingJob(jobId);
    if (!current) throw new IntakeProcessingStorageError("JOB_NOT_FOUND");
    return {
      state: current.status === "PROCESSING" ? "busy" : "not_ready",
      job: current,
    };
  }
  await db.prepare(
    `INSERT INTO processing_runs
      (id, job_id, attempt_number, processor_version, callback_token_hash)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(runId, jobId, Number(claimed.run_count), processorVersion.slice(0, 64), credential.hash).run();
  const job = mapJob(claimed);
  return {
    state: "claimed",
    job,
    runId,
    callbackToken: credential.token,
    ocrPlan: processingOcrPlan(job),
  };
}

type TimingSafeSubtleCrypto = SubtleCrypto & {
  timingSafeEqual?: (left: Uint8Array, right: Uint8Array) => boolean;
};

function timingSafeEqual(left: Uint8Array, right: Uint8Array) {
  const subtle = crypto.subtle as TimingSafeSubtleCrypto;
  if (typeof subtle.timingSafeEqual === "function") return subtle.timingSafeEqual(left, right);
  let mismatch = left.byteLength ^ right.byteLength;
  const length = Math.max(left.byteLength, right.byteLength);
  for (let index = 0; index < length; index += 1) {
    mismatch |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return mismatch === 0;
}

async function authorizeRun(jobId: string, runId: string, token: string): Promise<AuthorizedRun> {
  await ensureIntakeProcessingSchema();
  if (!/^[A-Za-z0-9_-]{40,96}$/.test(token)) {
    throw new IntakeProcessingStorageError("RUN_NOT_AUTHORIZED");
  }
  const row = await portalDb().prepare(
    `SELECT j.id AS job_id, r.id AS run_id, r.callback_token_hash,
      j.source_kind, j.source_object_key, j.source_content_type, j.source_size_bytes, j.preferred_locale,
      CASE WHEN j.source_kind = 'INTAKE_DOCUMENT' AND EXISTS (
        SELECT 1 FROM intake_document_tombstones t WHERE t.file_id = j.file_id
      ) THEN 0 ELSE 1 END AS source_available
     FROM processing_jobs j JOIN processing_runs r ON r.id = j.current_run_id AND r.job_id = j.id
     WHERE j.id = ? AND r.id = ? AND j.status = 'PROCESSING' AND r.status = 'STARTED'
       AND j.lease_expires_at > CURRENT_TIMESTAMP`,
  ).bind(jobId, runId).first<{
    job_id: string; run_id: string; callback_token_hash: string; source_object_key: string;
    source_kind: IntakeProcessingSourceKind; source_content_type: string;
    source_size_bytes: number; preferred_locale: AzylGoLocale;
    source_available: number;
  }>();
  if (!row) throw new IntakeProcessingStorageError("RUN_NOT_ACTIVE");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  const expected = new TextEncoder().encode(row.callback_token_hash);
  const provided = new TextEncoder().encode(bytesToHex(digest));
  if (!timingSafeEqual(expected, provided)) {
    throw new IntakeProcessingStorageError("RUN_NOT_AUTHORIZED");
  }
  return {
    jobId: row.job_id,
    sourceKind: row.source_kind,
    runId: row.run_id,
    tokenHash: row.callback_token_hash,
    objectKey: row.source_object_key,
    contentType: row.source_content_type,
    sizeBytes: Number(row.source_size_bytes),
    preferredLocale: row.preferred_locale,
    sourceAvailable: Boolean(row.source_available),
  };
}

export async function authorizeIntakeProcessingRun(jobId: string, runId: string, token: string) {
  const run = await authorizeRun(jobId, runId, token);
  return {
    jobId: run.jobId,
    runId: run.runId,
    sourceKind: run.sourceKind,
    contentType: run.contentType,
    sizeBytes: run.sizeBytes,
  };
}

export async function getAuthorizedIntakeProcessingSource(jobId: string, runId: string, token: string) {
  const run = await authorizeRun(jobId, runId, token);
  if (!run.sourceAvailable) throw new IntakeProcessingStorageError("SOURCE_NOT_STORED");
  return {
    objectKey: run.objectKey,
    contentType: run.contentType,
    sizeBytes: run.sizeBytes,
    ocrPlan: processingOcrPlan(run),
  };
}

export async function readOwnedIntakeProcessingPageCandidates(
  user: PortalUser,
  sourceKind: IntakeProcessingSourceKind,
  sourceRefId: string,
) {
  await ensureIntakeProcessingSchema();
  if (!user.emailVerified) throw new IntakeProcessingStorageError("RUN_NOT_AUTHORIZED");
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(sourceRefId)) return null;
  const owned = await portalDb().prepare(
    `SELECT j.id FROM processing_jobs j
     JOIN accounts a ON a.id = j.account_id
     WHERE j.source_kind = ? AND j.source_ref_id = ?
       AND a.auth_user_id = ? AND a.email = ? COLLATE NOCASE`,
  ).bind(sourceKind, sourceRefId, user.authUserId, user.email.trim()).first<{ id: string }>();
  if (!owned) return null;
  const job = await getIntakeProcessingJob(owned.id);
  if (!job) return null;
  if (!job.currentRunId) {
    return {
      jobId: job.id,
      sourceKind: job.sourceKind,
      sourceRefId: job.sourceRefId,
      processingStatus: job.status,
      failureCode: job.failureCode,
      pages: [],
    };
  }

  const rows = await portalDb().prepare(
    `SELECT p.page_number, p.status, p.confidence_bps, p.language, p.engine,
      x.encrypted_candidate, x.crypto_context
     FROM document_pages p
     LEFT JOIN machine_extractions x
       ON x.page_id = p.id AND x.candidate_kind = 'MACHINE_TEXT'
     WHERE p.job_id = ? AND p.run_id = ?
     ORDER BY p.page_number`,
  ).bind(job.id, job.currentRunId).all<{
    page_number: number;
    status: string;
    confidence_bps: number | null;
    language: string | null;
    engine: string;
    encrypted_candidate: string | null;
    crypto_context: string | null;
  }>();
  const suggestionsAllowed = job.status === "AUTO_COMPLETE" && job.failureCode === "NONE";
  let keyring: Awaited<ReturnType<typeof loadIntakePiiKeyring>> | null = null;
  const pages = [];
  for (const row of rows.results) {
    const confidenceBps = row.confidence_bps === null ? null : Number(row.confidence_bps);
    const confidenceAllowsSuggestion = confidenceBps === null
      || confidenceBps >= INTAKE_PROCESSING_LOW_CONFIDENCE_BPS;
    let machineCandidate: null | {
      text: string;
      boxes: IntakeProcessingPageCandidate["boxes"];
      checksumSha256: string;
    } = null;
    if (suggestionsAllowed && confidenceAllowsSuggestion && row.encrypted_candidate) {
      const expectedContext = `processing:${job.id}:run:${job.currentRunId}:page:${Number(row.page_number)}:machine`;
      if (row.crypto_context !== expectedContext) {
        throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
      }
      try {
        keyring ??= await loadIntakePiiKeyring();
        const decrypted = await decryptIntakePiiJson<Record<string, unknown>>(
          row.encrypted_candidate,
          expectedContext,
          keyring,
        );
        const validated = parseIntakeProcessingPageCandidate({
          jobId: job.id,
          runId: job.currentRunId,
          pageNumber: Number(row.page_number),
          status: row.status,
          text: decrypted.text,
          confidenceBps,
          language: row.language,
          engine: row.engine,
          checksumSha256: decrypted.checksumSha256,
          boxes: decrypted.boxes,
        });
        machineCandidate = {
          text: validated.text,
          boxes: validated.boxes,
          checksumSha256: validated.checksumSha256,
        };
      } catch (error) {
        if (error instanceof IntakePiiCryptoError) {
          throw new IntakeProcessingStorageError("ENCRYPTION_UNAVAILABLE");
        }
        throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
      }
    }
    pages.push({
      pageNumber: Number(row.page_number),
      status: row.status,
      confidenceBps,
      language: row.language,
      engine: row.engine,
      machineCandidate,
    });
  }
  return {
    jobId: job.id,
    sourceKind: job.sourceKind,
    sourceRefId: job.sourceRefId,
    processingStatus: job.status,
    failureCode: job.failureCode,
    pages,
  };
}

const SAFE_IMPORT_SEGMENT = /^[A-Za-z0-9:_-]{8,160}$/;

/**
 * Internal, content-free readiness inspection used by the dossier isolation
 * stage. The caller must still page through and decrypt every candidate before
 * publishing dossier artifacts.
 */
export async function inspectIntakeProcessingImport(input: {
  db: D1Database;
  sourceRefId: string;
  accountId: string;
}): Promise<IntakeProcessingImportInspection> {
  if (!SAFE_IMPORT_SEGMENT.test(input.sourceRefId) || !SAFE_IMPORT_SEGMENT.test(input.accountId)) {
    return { state: "missing" };
  }
  const row = await input.db.prepare(`SELECT j.id, j.status, j.failure_code,
      j.current_run_id, r.status AS run_status, r.failure_code AS run_failure_code,
      r.processor_version,
      (SELECT COUNT(*) FROM document_pages page
        WHERE page.job_id = j.id AND page.run_id = j.current_run_id) AS page_count,
      (SELECT COUNT(*) FROM document_pages page
        WHERE page.job_id = j.id AND page.run_id = j.current_run_id
          AND page.status IN ('EMPTY','FAILED')) AS incomplete_count,
      (SELECT COUNT(*) FROM machine_extractions extraction
        WHERE extraction.job_id = j.id AND extraction.run_id = j.current_run_id
          AND extraction.candidate_kind = 'MACHINE_TEXT') AS extraction_count,
      (SELECT MIN(page_number) FROM document_pages page
        WHERE page.job_id = j.id AND page.run_id = j.current_run_id) AS first_page,
      (SELECT MAX(page_number) FROM document_pages page
        WHERE page.job_id = j.id AND page.run_id = j.current_run_id) AS last_page
    FROM processing_jobs j
    LEFT JOIN processing_runs r ON r.id = j.current_run_id AND r.job_id = j.id
    WHERE j.source_kind = 'INTAKE_DOCUMENT' AND j.source_ref_id = ? AND j.account_id = ?`
  ).bind(input.sourceRefId, input.accountId).first<{
    id: string;
    status: IntakeProcessingJobStatus;
    failure_code: string;
    current_run_id: string | null;
    run_status: string | null;
    run_failure_code: string | null;
    processor_version: string | null;
    page_count: number;
    incomplete_count: number;
    extraction_count: number;
    first_page: number | null;
    last_page: number | null;
  }>();
  if (!row) return { state: "missing" };
  if (row.status === "QUEUED" || row.status === "PROCESSING") return { state: "pending" };
  if (row.status !== "AUTO_COMPLETE" || row.failure_code !== "NONE") {
    return { state: "rejected", failureCode: row.failure_code || row.status };
  }
  const pageCount = Number(row.page_count);
  const extractionCount = Number(row.extraction_count);
  if (!row.current_run_id
    || row.run_status !== "AUTO_COMPLETE"
    || row.run_failure_code !== "NONE"
    || !row.processor_version
    || pageCount < 1
    || Number(row.incomplete_count) !== 0
    || extractionCount !== pageCount
    || Number(row.first_page) !== 1
    || Number(row.last_page) !== pageCount) {
    return { state: "invalid", failureCode: "PROCESSING_RESULT_INCOMPLETE" };
  }
  return {
    state: "ready",
    jobId: row.id,
    runId: row.current_run_id,
    processorVersion: row.processor_version,
    pageCount,
  };
}

/**
 * Reads a small page window so a large PDF never expands into a Worker-sized
 * in-memory bundle. Machine text remains encrypted at rest and is decrypted
 * only for the immediate dossier re-encryption step.
 */
export async function readIntakeProcessingImportPages(input: {
  db: D1Database;
  metadata: IntakeProcessingImportMetadata;
  afterPageNumber?: number;
  limit?: number;
}): Promise<IntakeProcessingImportPage[]> {
  const afterPageNumber = Math.max(0, Math.trunc(input.afterPageNumber ?? 0));
  const limit = Math.min(25, Math.max(1, Math.trunc(input.limit ?? 10)));
  const rows = await input.db.prepare(`SELECT page.page_number, page.status,
      page.confidence_bps, page.language, page.engine,
      extraction.encrypted_candidate, extraction.crypto_context
    FROM document_pages page
    JOIN processing_jobs job ON job.id = page.job_id
      AND job.current_run_id = page.run_id
      AND job.status = 'AUTO_COMPLETE' AND job.failure_code = 'NONE'
    JOIN processing_runs run ON run.id = page.run_id AND run.job_id = page.job_id
      AND run.status = 'AUTO_COMPLETE' AND run.failure_code = 'NONE'
    JOIN machine_extractions extraction ON extraction.page_id = page.id
      AND extraction.job_id = page.job_id AND extraction.run_id = page.run_id
      AND extraction.candidate_kind = 'MACHINE_TEXT'
    WHERE page.job_id = ? AND page.run_id = ? AND page.page_number > ?
    ORDER BY page.page_number LIMIT ?`
  ).bind(
    input.metadata.jobId,
    input.metadata.runId,
    afterPageNumber,
    limit,
  ).all<{
    page_number: number;
    status: IntakeProcessingPageCandidate["status"];
    confidence_bps: number | null;
    language: IntakeProcessingPageCandidate["language"];
    engine: string;
    encrypted_candidate: string;
    crypto_context: string;
  }>();
  let keyring: Awaited<ReturnType<typeof loadIntakePiiKeyring>> | null = null;
  const pages: IntakeProcessingImportPage[] = [];
  for (const row of rows.results) {
    const pageNumber = Number(row.page_number);
    const expectedContext = `processing:${input.metadata.jobId}:run:${input.metadata.runId}:page:${pageNumber}:machine`;
    if (row.crypto_context !== expectedContext) {
      throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
    }
    try {
      keyring ??= await loadIntakePiiKeyring();
      const decrypted = await decryptIntakePiiJson<Record<string, unknown>>(
        row.encrypted_candidate,
        expectedContext,
        keyring,
      );
      const candidate = parseIntakeProcessingPageCandidate({
        jobId: input.metadata.jobId,
        runId: input.metadata.runId,
        pageNumber,
        status: row.status,
        text: decrypted.text,
        confidenceBps: row.confidence_bps === null ? null : Number(row.confidence_bps),
        language: row.language,
        engine: row.engine,
        checksumSha256: decrypted.checksumSha256,
        boxes: decrypted.boxes,
      });
      if (!candidate.text || candidate.status === "EMPTY" || candidate.status === "FAILED") {
        throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
      }
      pages.push({
        pageNumber: candidate.pageNumber,
        status: candidate.status,
        confidenceBps: candidate.confidenceBps,
        language: candidate.language,
        engine: candidate.engine,
        text: candidate.text,
        boxes: candidate.boxes,
        checksumSha256: candidate.checksumSha256,
      });
    } catch (error) {
      if (error instanceof IntakeProcessingStorageError) throw error;
      if (error instanceof IntakePiiCryptoError) {
        throw new IntakeProcessingStorageError("ENCRYPTION_UNAVAILABLE");
      }
      throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
    }
  }
  return pages;
}

export async function purgeIntakeProcessingSource(
  sourceKind: "TZTC_CAPTURE",
  sourceRefId: string,
  user: PortalUser,
) {
  await ensureIntakeProcessingSchema();
  if (!user.emailVerified) throw new IntakeProcessingStorageError("RUN_NOT_AUTHORIZED");
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(sourceRefId)) return { purged: false } as const;
  const db = portalDb();
  const owned = await db.prepare(
    `SELECT j.id, j.source_object_key
     FROM processing_jobs j
     JOIN accounts a ON a.id = j.account_id
     WHERE j.source_kind = 'TZTC_CAPTURE' AND j.source_kind = ? AND j.source_ref_id = ?
       AND a.auth_user_id = ? AND a.email = ? COLLATE NOCASE`,
  ).bind(sourceKind, sourceRefId, user.authUserId, user.email.trim()).first<{
    id: string; source_object_key: string;
  }>();
  if (!owned) return { purged: false } as const;

  await db.batch([
    db.prepare(
      `UPDATE processing_runs SET status = 'CANCELLED', failure_code = 'SOURCE_WITHDRAWN',
        finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP)
       WHERE job_id = ? AND status = 'STARTED'`,
    ).bind(owned.id),
    db.prepare(
      `UPDATE processing_jobs SET status = 'CANCELLED', failure_code = 'SOURCE_WITHDRAWN',
        completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP), lease_expires_at = NULL,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND source_kind = 'TZTC_CAPTURE'`,
    ).bind(owned.id),
  ]);
  try {
    await portalBucket().delete(owned.source_object_key);
    await db.batch([
      db.prepare("DELETE FROM machine_extractions WHERE job_id = ?").bind(owned.id),
      db.prepare("DELETE FROM document_pages WHERE job_id = ?").bind(owned.id),
      db.prepare("DELETE FROM processing_runs WHERE job_id = ?").bind(owned.id),
      db.prepare("DELETE FROM processing_jobs WHERE id = ? AND source_kind = 'TZTC_CAPTURE'").bind(owned.id),
    ]);
  } catch {
    throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
  }
  return { purged: true } as const;
}

async function markEncryptionUnavailable(jobId: string, runId: string) {
  await portalDb().batch([
    portalDb().prepare(
      `UPDATE processing_runs SET status = 'MANUAL_REQUIRED',
        failure_code = 'ENCRYPTION_KEY_UNAVAILABLE', finished_at = CURRENT_TIMESTAMP
       WHERE id = ? AND job_id = ? AND status = 'STARTED'`,
    ).bind(runId, jobId),
    portalDb().prepare(
      `UPDATE processing_jobs SET status = 'MANUAL_REQUIRED',
        failure_code = 'ENCRYPTION_KEY_UNAVAILABLE', completed_at = CURRENT_TIMESTAMP,
        lease_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND current_run_id = ? AND status = 'PROCESSING'`,
    ).bind(jobId, runId),
  ]);
}

export async function recordIntakeProcessingPageCandidate(
  candidate: IntakeProcessingPageCandidate,
  callbackToken: string,
) {
  await authorizeRun(candidate.jobId, candidate.runId, callbackToken);
  let encryptedCandidate: string | null = null;
  const context = `processing:${candidate.jobId}:run:${candidate.runId}:page:${candidate.pageNumber}:machine`;
  if (candidate.text) {
    try {
      const keyring = await loadIntakePiiKeyring();
      encryptedCandidate = await encryptIntakePiiJson({
        text: candidate.text,
        boxes: candidate.boxes,
        checksumSha256: candidate.checksumSha256,
      }, context, keyring);
    } catch (error) {
      if (error instanceof IntakePiiCryptoError) {
        await markEncryptionUnavailable(candidate.jobId, candidate.runId);
        throw new IntakeProcessingStorageError("ENCRYPTION_UNAVAILABLE");
      }
      throw error;
    }
  }

  const db = portalDb();
  const existing = await db.prepare(
    `SELECT id FROM document_pages WHERE run_id = ? AND page_number = ?`,
  ).bind(candidate.runId, candidate.pageNumber).first<{ id: string }>();
  const proposedPageId = existing?.id ?? crypto.randomUUID();
  await db.prepare(
    `INSERT OR IGNORE INTO document_pages
      (id, job_id, run_id, page_number, status, confidence_bps, language, engine)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    proposedPageId,
    candidate.jobId,
    candidate.runId,
    candidate.pageNumber,
    candidate.status,
    candidate.confidenceBps,
    candidate.language,
    candidate.engine,
  ).run();
  const page = await db.prepare(
    `SELECT id FROM document_pages WHERE run_id = ? AND page_number = ?`,
  ).bind(candidate.runId, candidate.pageNumber).first<{ id: string }>();
  if (!page) throw new IntakeProcessingStorageError("STORAGE_UNAVAILABLE");
  if (encryptedCandidate) {
    await db.prepare(
      `INSERT OR IGNORE INTO machine_extractions
        (id, job_id, run_id, page_id, candidate_kind, encrypted_candidate, crypto_context)
       VALUES (?, ?, ?, ?, 'MACHINE_TEXT', ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      candidate.jobId,
      candidate.runId,
      page.id,
      encryptedCandidate,
      context,
    ).run();
  }
  return { pageId: page.id, storedCandidate: Boolean(encryptedCandidate) };
}

export async function finishIntakeProcessingRun(
  finish: IntakeProcessingFinish,
  callbackToken: string,
) {
  await authorizeRun(finish.jobId, finish.runId, callbackToken);
  const db = portalDb();
  const counts = await db.prepare(
    `SELECT
      (SELECT COUNT(*) FROM document_pages WHERE run_id = ?) AS page_count,
      (SELECT COUNT(*) FROM document_pages WHERE run_id = ? AND status IN ('EMPTY','FAILED')) AS incomplete_count,
      (SELECT COUNT(*) FROM document_pages WHERE run_id = ?
        AND confidence_bps IS NOT NULL AND confidence_bps < ?) AS low_confidence_count,
      (SELECT COUNT(*) FROM machine_extractions WHERE run_id = ?) AS extraction_count`,
  ).bind(
    finish.runId,
    finish.runId,
    finish.runId,
    INTAKE_PROCESSING_LOW_CONFIDENCE_BPS,
    finish.runId,
  ).first<{
    page_count: number; incomplete_count: number; low_confidence_count: number;
    extraction_count: number;
  }>();
  let outcome = finish.outcome;
  let failureCode = finish.failureCode;
  const unattendedOutcome = outcome === "AUTO_COMPLETE" || outcome === "AUTO_PARTIAL";
  if (unattendedOutcome && (!counts || Number(counts.extraction_count) < 1)) {
    outcome = "MANUAL_REQUIRED";
    failureCode = "EMPTY_EXTRACTION";
  } else if (unattendedOutcome && Number(counts?.low_confidence_count ?? 0) > 0) {
    outcome = "MANUAL_REQUIRED";
    failureCode = "LOW_CONFIDENCE";
  } else if (unattendedOutcome && (outcome === "AUTO_PARTIAL" || Number(counts?.incomplete_count ?? 0) > 0)) {
    outcome = "MANUAL_REQUIRED";
    failureCode = "EMPTY_EXTRACTION";
  }
  const malware = failureCode === "MALWARE_DETECTED";
  const purgeModifier = `+${INTAKE_PROCESSING_MALWARE_PURGE_HOURS} hours`;
  await db.batch([
    db.prepare(
      `UPDATE processing_runs SET status = ?, failure_code = ?, finished_at = CURRENT_TIMESTAMP
       WHERE id = ? AND job_id = ? AND status = 'STARTED'`,
    ).bind(outcome, failureCode, finish.runId, finish.jobId),
    db.prepare(
      `UPDATE processing_jobs SET status = ?, failure_code = ?, completed_at = CURRENT_TIMESTAMP,
        lease_expires_at = NULL,
        quarantine_status = CASE WHEN ? THEN 'PENDING_PURGE' ELSE quarantine_status END,
        quarantine_purge_due_at = CASE WHEN ? THEN datetime('now', ?) ELSE quarantine_purge_due_at END,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND current_run_id = ? AND status = 'PROCESSING'`,
    ).bind(
      outcome,
      failureCode,
      malware ? 1 : 0,
      malware ? 1 : 0,
      purgeModifier,
      finish.jobId,
      finish.runId,
    ),
  ]);
  return (await getIntakeProcessingJob(finish.jobId)) ?? null;
}

export async function releaseIntakeProcessingClaim(jobId: string, runId: string) {
  await ensureIntakeProcessingSchema();
  await portalDb().batch([
    portalDb().prepare(
      `UPDATE processing_runs SET status = 'CANCELLED', failure_code = 'PROCESSOR_UNAVAILABLE',
        finished_at = CURRENT_TIMESTAMP WHERE id = ? AND job_id = ? AND status = 'STARTED'`,
    ).bind(runId, jobId),
    portalDb().prepare(
      `UPDATE processing_jobs SET
        status = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'MANUAL_REQUIRED' ELSE 'QUEUED' END,
        failure_code = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'PROCESSOR_UNAVAILABLE' ELSE 'NONE' END,
        completed_at = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN CURRENT_TIMESTAMP ELSE completed_at END,
        current_run_id = NULL, lease_expires_at = NULL,
        wake_status = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'ACKNOWLEDGED' ELSE 'RETRY' END,
        next_wake_at = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS}
          THEN next_wake_at ELSE datetime('now', '+30 seconds') END,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND current_run_id = ? AND status = 'PROCESSING'`,
    ).bind(jobId, runId),
  ]);
}

export async function purgeDueIntakeProcessingMalware(limit = 10) {
  await ensureIntakeProcessingSchema();
  const rows = await portalDb().prepare(
    `SELECT id, source_object_key FROM processing_jobs
     WHERE quarantine_status = 'PENDING_PURGE' AND quarantine_purge_due_at <= CURRENT_TIMESTAMP
     ORDER BY quarantine_purge_due_at LIMIT ?`,
  ).bind(Math.max(1, Math.min(limit, 25))).all<{ id: string; source_object_key: string }>();
  let purged = 0;
  for (const row of rows.results) {
    try {
      await portalBucket().delete(row.source_object_key);
      await portalDb().prepare(
        `UPDATE processing_jobs SET quarantine_status = 'PURGED',
          quarantine_purged_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND quarantine_status = 'PENDING_PURGE'`,
      ).bind(row.id).run();
      purged += 1;
    } catch {
      // The opaque D1 purge marker remains pending for the next internal reconciliation.
    }
  }
  return purged;
}

export async function reconcileStalledIntakeProcessingJobs() {
  await ensureIntakeProcessingSchema();
  const db = portalDb();
  const stale = await db.prepare(
    `SELECT id, current_run_id FROM processing_jobs
     WHERE status = 'PROCESSING' AND lease_expires_at <= CURRENT_TIMESTAMP
     ORDER BY lease_expires_at LIMIT 25`,
  ).all<{ id: string; current_run_id: string | null }>();
  for (const row of stale.results) {
    await db.batch([
      db.prepare(
        `UPDATE processing_runs SET status = 'CANCELLED', failure_code = 'PROCESSOR_UNAVAILABLE',
          finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP)
         WHERE id = ? AND status = 'STARTED'`,
      ).bind(row.current_run_id),
      db.prepare(
        `UPDATE processing_jobs SET
          status = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'MANUAL_REQUIRED' ELSE 'QUEUED' END,
          failure_code = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'PROCESSOR_UNAVAILABLE' ELSE 'NONE' END,
          completed_at = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN CURRENT_TIMESTAMP ELSE completed_at END,
          current_run_id = NULL, lease_expires_at = NULL,
          wake_status = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN 'ACKNOWLEDGED' ELSE 'PENDING' END,
          next_wake_at = CASE WHEN run_count >= ${INTAKE_PROCESSING_MAX_RUNS} THEN next_wake_at ELSE CURRENT_TIMESTAMP END,
          updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'PROCESSING' AND lease_expires_at <= CURRENT_TIMESTAMP`,
      ).bind(row.id),
    ]);
  }
  await db.prepare(
    `UPDATE processing_jobs SET status = 'CANCELLED', failure_code = 'SOURCE_WITHDRAWN',
      completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
     WHERE source_kind = 'INTAKE_DOCUMENT' AND status IN ('QUEUED','PROCESSING')
       AND EXISTS (SELECT 1 FROM intake_document_tombstones t WHERE t.file_id = processing_jobs.file_id)`,
  ).run();
  return stale.results.length;
}

export async function listReadyIntakeProcessingJobIds(limit = 10) {
  await ensureIntakeProcessingSchema();
  const rows = await portalDb().prepare(
    `SELECT id FROM processing_jobs
     WHERE status = 'QUEUED' AND next_wake_at <= CURRENT_TIMESTAMP
     ORDER BY created_at LIMIT ?`,
  ).bind(Math.max(1, Math.min(limit, 25))).all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

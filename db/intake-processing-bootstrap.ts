import { portalDb } from "./portal";
import { ensureIntakeDocumentSchema } from "./intake-documents-bootstrap";

const INTAKE_PROCESSING_SCHEMA_VERSION = 1;

const INTAKE_PROCESSING_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS intake_processing_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS processing_jobs (
    id TEXT PRIMARY KEY,
    source_kind TEXT NOT NULL CHECK (source_kind IN ('INTAKE_DOCUMENT','TZTC_CAPTURE')),
    source_ref_id TEXT NOT NULL,
    file_id TEXT,
    case_id TEXT,
    account_id TEXT NOT NULL,
    source_object_key TEXT NOT NULL UNIQUE,
    source_content_type TEXT NOT NULL,
    source_size_bytes INTEGER NOT NULL CHECK (source_size_bytes BETWEEN 1 AND 128000000),
    preferred_locale TEXT NOT NULL DEFAULT 'en'
      CHECK (preferred_locale IN ('pl','en','uk','ru','be','fr','ar','fa-AF','fa-IR','ps','ur','so','am')),
    status TEXT NOT NULL DEFAULT 'QUEUED'
      CHECK (status IN ('QUEUED','PROCESSING','AUTO_COMPLETE','AUTO_PARTIAL','AUTO_FAILED','MANUAL_REQUIRED','CANCELLED')),
    failure_code TEXT NOT NULL DEFAULT 'NONE'
      CHECK (failure_code IN ('NONE','PASSWORD_PROTECTED','MALWARE_DETECTED','ARCHIVE_REJECTED','ACTIVE_PDF_CONTENT','IMAGE_PIXEL_LIMIT','PDF_PAGE_LIMIT','PAGE_TIMEOUT','JOB_TIMEOUT','SOURCE_WITHDRAWN','SOURCE_UNAVAILABLE','UNSUPPORTED_CONTENT','EMPTY_EXTRACTION','LOW_CONFIDENCE','ENCRYPTION_KEY_UNAVAILABLE','PROCESSOR_UNAVAILABLE','PROCESSOR_ERROR')),
    wake_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (wake_status IN ('PENDING','ACKNOWLEDGED','RETRY')),
    wake_attempts INTEGER NOT NULL DEFAULT 0 CHECK (wake_attempts >= 0),
    next_wake_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    current_run_id TEXT,
    run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
    lease_expires_at TEXT,
    quarantine_status TEXT NOT NULL DEFAULT 'NONE'
      CHECK (quarantine_status IN ('NONE','PENDING_PURGE','PURGED')),
    quarantine_purge_due_at TEXT,
    quarantine_purged_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (file_id) REFERENCES intake_document_files(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    UNIQUE (source_kind, source_ref_id),
    CHECK (
      (source_kind = 'INTAKE_DOCUMENT' AND file_id = source_ref_id AND case_id IS NOT NULL)
      OR (source_kind = 'TZTC_CAPTURE' AND file_id IS NULL)
    )
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS processing_job_file_unique
    ON processing_jobs(file_id) WHERE file_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS processing_job_claim_idx
    ON processing_jobs(status, next_wake_at, created_at)`,
  `CREATE INDEX IF NOT EXISTS processing_job_quarantine_idx
    ON processing_jobs(quarantine_status, quarantine_purge_due_at)`,
  `CREATE INDEX IF NOT EXISTS processing_job_account_idx
    ON processing_jobs(account_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS processing_runs (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
    status TEXT NOT NULL DEFAULT 'STARTED'
      CHECK (status IN ('STARTED','AUTO_COMPLETE','AUTO_PARTIAL','AUTO_FAILED','MANUAL_REQUIRED','CANCELLED')),
    failure_code TEXT NOT NULL DEFAULT 'NONE'
      CHECK (failure_code IN ('NONE','PASSWORD_PROTECTED','MALWARE_DETECTED','ARCHIVE_REJECTED','ACTIVE_PDF_CONTENT','IMAGE_PIXEL_LIMIT','PDF_PAGE_LIMIT','PAGE_TIMEOUT','JOB_TIMEOUT','SOURCE_WITHDRAWN','SOURCE_UNAVAILABLE','UNSUPPORTED_CONTENT','EMPTY_EXTRACTION','LOW_CONFIDENCE','ENCRYPTION_KEY_UNAVAILABLE','PROCESSOR_UNAVAILABLE','PROCESSOR_ERROR')),
    processor_version TEXT NOT NULL,
    callback_token_hash TEXT NOT NULL CHECK (length(callback_token_hash) = 64),
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT,
    FOREIGN KEY (job_id) REFERENCES processing_jobs(id),
    UNIQUE (job_id, attempt_number)
  )`,
  `CREATE INDEX IF NOT EXISTS processing_run_job_idx
    ON processing_runs(job_id, started_at)`,
  `CREATE TABLE IF NOT EXISTS document_pages (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    page_number INTEGER NOT NULL CHECK (page_number BETWEEN 1 AND 2000),
    status TEXT NOT NULL
      CHECK (status IN ('EMBEDDED_TEXT','OCR_PRIMARY','OCR_LANGUAGE_RETRY','EMPTY','FAILED')),
    confidence_bps INTEGER CHECK (confidence_bps IS NULL OR confidence_bps BETWEEN 0 AND 10000),
    language TEXT CHECK (language IS NULL OR language IN ('pol','eng','ukr','rus','bel','fra','ara','fas','pus','urd','som','amh')),
    engine TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES processing_jobs(id),
    FOREIGN KEY (run_id) REFERENCES processing_runs(id),
    UNIQUE (run_id, page_number)
  )`,
  `CREATE INDEX IF NOT EXISTS document_page_job_idx
    ON document_pages(job_id, page_number)`,
  `CREATE TABLE IF NOT EXISTS machine_extractions (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    candidate_kind TEXT NOT NULL DEFAULT 'MACHINE_TEXT' CHECK (candidate_kind = 'MACHINE_TEXT'),
    encrypted_candidate TEXT NOT NULL CHECK (encrypted_candidate LIKE 'ag1.%'),
    crypto_context TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES processing_jobs(id),
    FOREIGN KEY (run_id) REFERENCES processing_runs(id),
    FOREIGN KEY (page_id) REFERENCES document_pages(id),
    UNIQUE (page_id, candidate_kind)
  )`,
  `CREATE INDEX IF NOT EXISTS machine_extraction_job_idx
    ON machine_extractions(job_id, created_at)`,
  `INSERT OR IGNORE INTO intake_processing_schema_migrations(version) VALUES (?)`,
] as const;

let activeDatabase: D1Database | null = null;
let activeBootstrap: Promise<void> | null = null;

export async function ensureIntakeProcessingSchema() {
  await ensureIntakeDocumentSchema();
  const db = portalDb();
  if (activeDatabase === db && activeBootstrap) return activeBootstrap;
  activeDatabase = db;
  const bootstrap = (async () => {
    try {
      const ready = await db.prepare(
        "SELECT version FROM intake_processing_schema_migrations WHERE version = ?",
      ).bind(INTAKE_PROCESSING_SCHEMA_VERSION).first<{ version: number }>();
      if (ready) return;
    } catch {
      // A fresh database falls through to the idempotent bootstrap.
    }
    const statements = INTAKE_PROCESSING_SCHEMA.map((statement, index) => (
      index === INTAKE_PROCESSING_SCHEMA.length - 1
        ? db.prepare(statement).bind(INTAKE_PROCESSING_SCHEMA_VERSION)
        : db.prepare(statement)
    ));
    await db.batch(statements);
  })();
  activeBootstrap = bootstrap.catch((error) => {
    if (activeDatabase === db) {
      activeDatabase = null;
      activeBootstrap = null;
    }
    throw error;
  });
  return activeBootstrap;
}

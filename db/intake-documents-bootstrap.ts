import { portalDb } from "./portal";

const INTAKE_DOCUMENT_SCHEMA_VERSION = 2;

const INTAKE_DOCUMENT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS intake_document_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS intake_document_cases (
    id TEXT PRIMARY KEY,
    intake_id TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting','waiting')),
    latest_submitted_version INTEGER NOT NULL DEFAULT 0 CHECK (latest_submitted_version >= 0),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    first_submitted_at TEXT,
    last_submitted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (intake_id) REFERENCES intake_r1_drafts(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  `CREATE INDEX IF NOT EXISTS intake_document_case_status_idx
    ON intake_document_cases(status, updated_at)`,
  `CREATE TABLE IF NOT EXISTS intake_document_packages (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version >= 1),
    kind TEXT NOT NULL CHECK (kind IN ('initial','supplemental')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted')),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    creation_request_id TEXT NOT NULL,
    submit_request_id TEXT,
    submitted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (case_id) REFERENCES intake_document_cases(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    CHECK ((version = 1 AND kind = 'initial') OR (version > 1 AND kind = 'supplemental')),
    UNIQUE (case_id, version),
    UNIQUE (account_id, creation_request_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS intake_document_package_submit_request_unique
    ON intake_document_packages(account_id, submit_request_id)
    WHERE submit_request_id IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS intake_document_package_one_draft_unique
    ON intake_document_packages(case_id) WHERE status = 'draft'`,
  `CREATE INDEX IF NOT EXISTS intake_document_package_case_idx
    ON intake_document_packages(case_id, status, version)`,
  `CREATE TABLE IF NOT EXISTS intake_document_files (
    id TEXT PRIMARY KEY,
    package_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    declared_content_type TEXT NOT NULL,
    verified_content_type TEXT,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 128000000),
    transport TEXT NOT NULL CHECK (transport IN ('direct_put','direct_multipart','worker_multipart')),
    upload_status TEXT NOT NULL DEFAULT 'initializing'
      CHECK (upload_status IN ('initializing','uploading','stored','failed','cancelled')),
    client_upload_id TEXT NOT NULL,
    r2_upload_id TEXT,
    part_size_bytes INTEGER NOT NULL CHECK (part_size_bytes >= 5242880),
    part_count INTEGER NOT NULL CHECK (part_count >= 1 AND part_count <= 16),
    state_version INTEGER NOT NULL DEFAULT 1 CHECK (state_version >= 1),
    etag TEXT,
    object_version TEXT,
    failure_code TEXT NOT NULL DEFAULT '',
    upload_expires_at TEXT NOT NULL,
    stored_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (package_id) REFERENCES intake_document_packages(id),
    FOREIGN KEY (case_id) REFERENCES intake_document_cases(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    UNIQUE (account_id, client_upload_id)
  )`,
  `CREATE INDEX IF NOT EXISTS intake_document_file_package_idx
    ON intake_document_files(package_id, upload_status, created_at)`,
  `CREATE INDEX IF NOT EXISTS intake_document_file_expiry_idx
    ON intake_document_files(upload_status, upload_expires_at)`,
  `CREATE TABLE IF NOT EXISTS intake_document_upload_parts (
    file_id TEXT NOT NULL,
    part_number INTEGER NOT NULL CHECK (part_number >= 1 AND part_number <= 16),
    etag TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 8388608),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (file_id, part_number),
    FOREIGN KEY (file_id) REFERENCES intake_document_files(id)
  )`,
  `CREATE INDEX IF NOT EXISTS intake_document_part_file_idx
    ON intake_document_upload_parts(file_id, part_number)`,
  `CREATE TABLE IF NOT EXISTS intake_document_tombstones (
    file_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT 'user_deleted'
      CHECK (reason IN (
        'user_deleted','withdrawal_requested','upload_cancelled','integrity_failed','intake_deleted')),
    requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    object_deleted_at TEXT,
    FOREIGN KEY (file_id) REFERENCES intake_document_files(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  `CREATE INDEX IF NOT EXISTS intake_document_tombstone_account_idx
    ON intake_document_tombstones(account_id, requested_at)`,
  `CREATE TABLE IF NOT EXISTS intake_document_deletion_queue (
    id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL UNIQUE,
    object_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','retry','deleted')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error_code TEXT NOT NULL DEFAULT '',
    next_attempt_at TEXT NOT NULL DEFAULT (datetime('now','+16 minutes')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (file_id) REFERENCES intake_document_files(id)
  )`,
  `CREATE INDEX IF NOT EXISTS intake_document_deletion_retry_idx
    ON intake_document_deletion_queue(status, next_attempt_at)`,
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_package_update_guard
    BEFORE UPDATE ON intake_document_packages
    WHEN OLD.status = 'submitted'
    BEGIN
      SELECT RAISE(ABORT, 'submitted package is immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_package_delete_guard
    BEFORE DELETE ON intake_document_packages
    WHEN OLD.status = 'submitted'
    BEGIN
      SELECT RAISE(ABORT, 'submitted package is immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_insert_guard
    BEFORE INSERT ON intake_document_files
    WHEN EXISTS (
      SELECT 1 FROM intake_document_packages p
      WHERE p.id = NEW.package_id AND p.status = 'submitted'
    )
    BEGIN
      SELECT RAISE(ABORT, 'submitted package membership is immutable');
    END`,
  `DROP TRIGGER IF EXISTS intake_document_submitted_file_update_guard`,
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_update_guard
    BEFORE UPDATE ON intake_document_files
    WHEN EXISTS (
      SELECT 1 FROM intake_document_packages p
      WHERE p.id = OLD.package_id AND p.status = 'submitted'
    )
    AND NOT (
      NEW.original_filename LIKE 'ag1.%'
      AND NEW.id IS OLD.id
      AND NEW.package_id IS OLD.package_id
      AND NEW.case_id IS OLD.case_id
      AND NEW.account_id IS OLD.account_id
      AND NEW.object_key IS OLD.object_key
      AND NEW.declared_content_type IS OLD.declared_content_type
      AND NEW.verified_content_type IS OLD.verified_content_type
      AND NEW.size_bytes IS OLD.size_bytes
      AND NEW.transport IS OLD.transport
      AND NEW.upload_status IS OLD.upload_status
      AND NEW.client_upload_id IS OLD.client_upload_id
      AND NEW.r2_upload_id IS OLD.r2_upload_id
      AND NEW.part_size_bytes IS OLD.part_size_bytes
      AND NEW.part_count IS OLD.part_count
      AND NEW.state_version IS OLD.state_version
      AND NEW.etag IS OLD.etag
      AND NEW.object_version IS OLD.object_version
      AND NEW.failure_code IS OLD.failure_code
      AND NEW.upload_expires_at IS OLD.upload_expires_at
      AND NEW.stored_at IS OLD.stored_at
      AND NEW.created_at IS OLD.created_at
      AND NEW.updated_at IS OLD.updated_at
    )
    BEGIN
      SELECT RAISE(ABORT, 'submitted package membership is immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_delete_guard
    BEFORE DELETE ON intake_document_files
    WHEN EXISTS (
      SELECT 1 FROM intake_document_packages p
      WHERE p.id = OLD.package_id AND p.status = 'submitted'
    )
    BEGIN
      SELECT RAISE(ABORT, 'submitted package membership is immutable');
    END`,
  `INSERT OR IGNORE INTO intake_document_schema_migrations(version) VALUES (?)`,
] as const;

let activeDatabase: D1Database | null = null;
let activeBootstrap: Promise<void> | null = null;

export async function ensureIntakeDocumentSchema() {
  const db = portalDb();
  if (activeDatabase === db && activeBootstrap) return activeBootstrap;
  activeDatabase = db;
  const bootstrap = (async () => {
    try {
      const ready = await db.prepare(
        "SELECT version FROM intake_document_schema_migrations WHERE version = ?",
      ).bind(INTAKE_DOCUMENT_SCHEMA_VERSION).first<{ version: number }>();
      if (ready) return;
    } catch {
      // A fresh database falls through to the idempotent bootstrap.
    }
    const statements = INTAKE_DOCUMENT_SCHEMA.map((statement, index) => (
      index === INTAKE_DOCUMENT_SCHEMA.length - 1
        ? db.prepare(statement).bind(INTAKE_DOCUMENT_SCHEMA_VERSION)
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

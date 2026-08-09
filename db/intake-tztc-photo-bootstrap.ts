import { ensureIntakeR1Schema } from "./intake-r1";
import { portalDb } from "./portal";

const INTAKE_TZTC_PHOTO_SCHEMA_VERSION = 1;

const INTAKE_TZTC_PHOTO_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS intake_tztc_photo_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS intake_tztc_captures (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    draft_id TEXT NOT NULL REFERENCES intake_r1_drafts(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (status IN (
      'RESERVED','UPLOADED','PROCESSING','CONFIRMED_PURGE_PENDING','CONFIRMED',
      'CANCEL_PURGE_PENDING','CANCELLED','FAILED'
    )),
    declared_content_type TEXT NOT NULL CHECK (declared_content_type IN (
      'image/jpeg','image/png','image/webp','image/heic','image/heif'
    )),
    declared_size_bytes INTEGER NOT NULL CHECK (declared_size_bytes BETWEEN 1 AND 16777216),
    verified_content_type TEXT CHECK (verified_content_type IS NULL OR verified_content_type IN (
      'image/jpeg','image/png','image/webp','image/heic','image/heif'
    )),
    object_key TEXT NOT NULL UNIQUE,
    object_etag TEXT,
    object_version TEXT,
    r2_upload_id TEXT CHECK (r2_upload_id IS NULL),
    upload_nonce TEXT NOT NULL,
    owner_binding TEXT NOT NULL CHECK (length(owner_binding) = 64),
    client_request_id TEXT NOT NULL,
    last_mutation_id TEXT NOT NULL,
    last_mutation_kind TEXT NOT NULL DEFAULT 'INIT' CHECK (last_mutation_kind IN (
      'INIT','COMPLETE','RETRY','CONFIRM','CANCEL','PURGE'
    )),
    authorization_expires_at TEXT NOT NULL,
    reservation_expires_at TEXT NOT NULL,
    completed_at TEXT,
    confirmed_intake_version INTEGER,
    purge_status TEXT NOT NULL DEFAULT 'NONE' CHECK (purge_status IN ('NONE','PENDING','PURGED')),
    purge_due_at TEXT,
    purge_attempts INTEGER NOT NULL DEFAULT 0 CHECK (purge_attempts >= 0),
    purge_failure_code TEXT,
    purged_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (account_id, client_request_id)
  )`,
  "CREATE INDEX IF NOT EXISTS intake_tztc_capture_account_idx ON intake_tztc_captures(account_id, created_at)",
  "CREATE INDEX IF NOT EXISTS intake_tztc_capture_purge_idx ON intake_tztc_captures(purge_status, purge_due_at)",
] as const;

let activeBootstrap: Promise<void> | null = null;

export async function ensureIntakeTztcPhotoSchema() {
  if (activeBootstrap) return activeBootstrap;
  activeBootstrap = (async () => {
    const db = portalDb();
    await ensureIntakeR1Schema(db);
    const statements = INTAKE_TZTC_PHOTO_SCHEMA.map((statement) => db.prepare(statement));
    statements.push(db.prepare(
      "INSERT OR IGNORE INTO intake_tztc_photo_schema_migrations(version) VALUES (?)",
    ).bind(INTAKE_TZTC_PHOTO_SCHEMA_VERSION));
    await db.batch(statements);
  })();
  try {
    await activeBootstrap;
  } finally {
    activeBootstrap = null;
  }
}

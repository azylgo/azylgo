-- Additive-only V2 expansion from the v1.27 production schema.
-- Production preflight must reject any pre-existing partial V2 schema whose
-- canonical checks or triggers differ; this migration never rebuilds data tables.

CREATE TABLE IF NOT EXISTS intake_r1_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_r1_drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version = 1),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','documents')),
  current_step TEXT NOT NULL DEFAULT 'location' CHECK (current_step IN (
    'location','housing','protection','return_decision','identity_method',
    'identity','citizenship','phone','summary','documents'
  )),
  location TEXT CHECK (location IS NULL OR location IN ('liberty','detention')),
  housing TEXT CHECK (
    housing IS NULL OR housing IN ('open_centre','private_accommodation','no_stable_housing')
  ),
  protection_accepted TEXT CHECK (protection_accepted IS NULL OR protection_accepted IN ('yes','no')),
  return_decision TEXT CHECK (return_decision IS NULL OR return_decision IN ('yes','no','unknown')),
  identity_method TEXT CHECK (identity_method IS NULL OR identity_method IN ('manual','photo','no_tztc')),
  given_names TEXT NOT NULL DEFAULT '',
  family_name TEXT NOT NULL DEFAULT '',
  birth_date TEXT NOT NULL DEFAULT '',
  tztc_number TEXT NOT NULL DEFAULT '',
  tztc_issued_at TEXT NOT NULL DEFAULT '',
  tztc_expires_at TEXT NOT NULL DEFAULT '',
  stateless INTEGER NOT NULL DEFAULT 0 CHECK (stateless IN (0,1)),
  phone_e164 TEXT NOT NULL DEFAULT '',
  legacy_imported INTEGER NOT NULL DEFAULT 0 CHECK (legacy_imported IN (0,1)),
  last_mutation_id TEXT NOT NULL,
  submitted_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_r1_draft_status_idx
  ON intake_r1_drafts(status, updated_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_r1_citizenships (
  draft_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  country_code TEXT NOT NULL CHECK (
    length(country_code) = 2 AND upper(country_code) = country_code
  ),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (draft_id, country_code),
  UNIQUE (draft_id, position),
  FOREIGN KEY (draft_id) REFERENCES intake_r1_drafts(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_r1_citizenship_draft_idx
  ON intake_r1_citizenships(draft_id, position);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_r1_revisions (
  draft_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL UNIQUE,
  change_kind TEXT NOT NULL CHECK (change_kind IN ('initialize','legacy_import','save','submit')),
  status TEXT NOT NULL CHECK (status IN ('draft','documents')),
  current_step TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (draft_id, version),
  FOREIGN KEY (draft_id) REFERENCES intake_r1_drafts(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_r1_revision_account_idx
  ON intake_r1_revisions(account_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_r1_pii_migrations (
  draft_id TEXT PRIMARY KEY,
  envelope_version TEXT NOT NULL,
  key_id TEXT NOT NULL,
  migrated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (draft_id) REFERENCES intake_r1_drafts(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_r1_pii_migration_key_idx
  ON intake_r1_pii_migrations(envelope_version, key_id);
--> statement-breakpoint
INSERT OR IGNORE INTO intake_r1_schema_migrations(version) VALUES (1), (2);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS detention_session_leases (
  auth_session_id TEXT PRIMARY KEY,
  auth_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','expired','released')),
  activated_at_ms INTEGER NOT NULL,
  last_confirmed_activity_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  last_event_sequence INTEGER NOT NULL DEFAULT 0,
  last_event_kind TEXT,
  expired_at_ms INTEGER,
  released_at_ms INTEGER,
  updated_at_ms INTEGER NOT NULL,
  CHECK (expires_at_ms = last_confirmed_activity_at_ms + 30000),
  CHECK (last_event_sequence >= 0),
  CHECK (
    last_event_kind IS NULL
    OR last_event_kind IN ('pointerdown','keydown','touchstart','input')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS detention_session_user_idx
  ON detention_session_leases(auth_user_id, status, updated_at_ms);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS detention_session_expiry_idx
  ON detention_session_leases(status, expires_at_ms);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_cases (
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
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_case_status_idx
  ON intake_document_cases(status, updated_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_packages (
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
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS intake_document_package_submit_request_unique
  ON intake_document_packages(account_id, submit_request_id)
  WHERE submit_request_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS intake_document_package_one_draft_unique
  ON intake_document_packages(case_id) WHERE status = 'draft';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_package_case_idx
  ON intake_document_packages(case_id, status, version);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_files (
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
  upload_status TEXT NOT NULL DEFAULT 'initializing' CHECK (
    upload_status IN ('initializing','uploading','stored','failed','cancelled')
  ),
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
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_file_package_idx
  ON intake_document_files(package_id, upload_status, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_file_expiry_idx
  ON intake_document_files(upload_status, upload_expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_upload_parts (
  file_id TEXT NOT NULL,
  part_number INTEGER NOT NULL CHECK (part_number >= 1 AND part_number <= 16),
  etag TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 8388608),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (file_id, part_number),
  FOREIGN KEY (file_id) REFERENCES intake_document_files(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_part_file_idx
  ON intake_document_upload_parts(file_id, part_number);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_tombstones (
  file_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'user_deleted' CHECK (
    reason IN (
      'user_deleted','withdrawal_requested','upload_cancelled','integrity_failed','intake_deleted'
    )
  ),
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  object_deleted_at TEXT,
  FOREIGN KEY (file_id) REFERENCES intake_document_files(id),
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_tombstone_account_idx
  ON intake_document_tombstones(account_id, requested_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_document_deletion_queue (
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
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_document_deletion_retry_idx
  ON intake_document_deletion_queue(status, next_attempt_at);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS intake_document_submitted_package_update_guard
BEFORE UPDATE ON intake_document_packages
WHEN OLD.status = 'submitted'
BEGIN
  SELECT RAISE(ABORT, 'submitted package is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS intake_document_submitted_package_delete_guard
BEFORE DELETE ON intake_document_packages
WHEN OLD.status = 'submitted'
BEGIN
  SELECT RAISE(ABORT, 'submitted package is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_insert_guard
BEFORE INSERT ON intake_document_files
WHEN EXISTS (
  SELECT 1 FROM intake_document_packages p
  WHERE p.id = NEW.package_id AND p.status = 'submitted'
)
BEGIN
  SELECT RAISE(ABORT, 'submitted package membership is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_update_guard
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
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_delete_guard
BEFORE DELETE ON intake_document_files
WHEN EXISTS (
  SELECT 1 FROM intake_document_packages p
  WHERE p.id = OLD.package_id AND p.status = 'submitted'
)
BEGIN
  SELECT RAISE(ABORT, 'submitted package membership is immutable');
END;
--> statement-breakpoint
INSERT OR IGNORE INTO intake_document_schema_migrations(version) VALUES (2);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_processing_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS processing_jobs (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('INTAKE_DOCUMENT','TZTC_CAPTURE')),
  source_ref_id TEXT NOT NULL,
  file_id TEXT,
  case_id TEXT,
  account_id TEXT NOT NULL,
  source_object_key TEXT NOT NULL UNIQUE,
  source_content_type TEXT NOT NULL,
  source_size_bytes INTEGER NOT NULL CHECK (source_size_bytes BETWEEN 1 AND 128000000),
  preferred_locale TEXT NOT NULL DEFAULT 'en' CHECK (
    preferred_locale IN ('pl','en','uk','ru','be','fr','ar','fa-AF','fa-IR','ps','ur','so','am')
  ),
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (
    status IN (
      'QUEUED','PROCESSING','AUTO_COMPLETE','AUTO_PARTIAL',
      'AUTO_FAILED','MANUAL_REQUIRED','CANCELLED'
    )
  ),
  failure_code TEXT NOT NULL DEFAULT 'NONE' CHECK (
    failure_code IN (
      'NONE','PASSWORD_PROTECTED','MALWARE_DETECTED','ARCHIVE_REJECTED',
      'ACTIVE_PDF_CONTENT','IMAGE_PIXEL_LIMIT','PDF_PAGE_LIMIT','PAGE_TIMEOUT',
      'JOB_TIMEOUT','SOURCE_WITHDRAWN','SOURCE_UNAVAILABLE','UNSUPPORTED_CONTENT',
      'EMPTY_EXTRACTION','LOW_CONFIDENCE','ENCRYPTION_KEY_UNAVAILABLE',
      'PROCESSOR_UNAVAILABLE','PROCESSOR_ERROR'
    )
  ),
  wake_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (wake_status IN ('PENDING','ACKNOWLEDGED','RETRY')),
  wake_attempts INTEGER NOT NULL DEFAULT 0 CHECK (wake_attempts >= 0),
  next_wake_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  current_run_id TEXT,
  run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
  lease_expires_at TEXT,
  quarantine_status TEXT NOT NULL DEFAULT 'NONE' CHECK (
    quarantine_status IN ('NONE','PENDING_PURGE','PURGED')
  ),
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
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS processing_job_file_unique
  ON processing_jobs(file_id) WHERE file_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS processing_job_claim_idx
  ON processing_jobs(status, next_wake_at, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS processing_job_quarantine_idx
  ON processing_jobs(quarantine_status, quarantine_purge_due_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS processing_job_account_idx
  ON processing_jobs(account_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS processing_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  status TEXT NOT NULL DEFAULT 'STARTED' CHECK (
    status IN ('STARTED','AUTO_COMPLETE','AUTO_PARTIAL','AUTO_FAILED','MANUAL_REQUIRED','CANCELLED')
  ),
  failure_code TEXT NOT NULL DEFAULT 'NONE' CHECK (
    failure_code IN (
      'NONE','PASSWORD_PROTECTED','MALWARE_DETECTED','ARCHIVE_REJECTED',
      'ACTIVE_PDF_CONTENT','IMAGE_PIXEL_LIMIT','PDF_PAGE_LIMIT','PAGE_TIMEOUT',
      'JOB_TIMEOUT','SOURCE_WITHDRAWN','SOURCE_UNAVAILABLE','UNSUPPORTED_CONTENT',
      'EMPTY_EXTRACTION','LOW_CONFIDENCE','ENCRYPTION_KEY_UNAVAILABLE',
      'PROCESSOR_UNAVAILABLE','PROCESSOR_ERROR'
    )
  ),
  processor_version TEXT NOT NULL,
  callback_token_hash TEXT NOT NULL CHECK (length(callback_token_hash) = 64),
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES processing_jobs(id),
  UNIQUE (job_id, attempt_number)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS processing_run_job_idx
  ON processing_runs(job_id, started_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS document_pages (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  page_number INTEGER NOT NULL CHECK (page_number BETWEEN 1 AND 2000),
  status TEXT NOT NULL CHECK (
    status IN ('EMBEDDED_TEXT','OCR_PRIMARY','OCR_LANGUAGE_RETRY','EMPTY','FAILED')
  ),
  confidence_bps INTEGER CHECK (
    confidence_bps IS NULL OR confidence_bps BETWEEN 0 AND 10000
  ),
  language TEXT CHECK (
    language IS NULL OR language IN (
      'pol','eng','ukr','rus','bel','fra','ara','fas','pus','urd','som','amh'
    )
  ),
  engine TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (job_id) REFERENCES processing_jobs(id),
  FOREIGN KEY (run_id) REFERENCES processing_runs(id),
  UNIQUE (run_id, page_number)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS document_page_job_idx
  ON document_pages(job_id, page_number);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS machine_extractions (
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
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS machine_extraction_job_idx
  ON machine_extractions(job_id, created_at);
--> statement-breakpoint
INSERT OR IGNORE INTO intake_processing_schema_migrations(version) VALUES (1);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_preferences_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_preferences (
  account_id TEXT PRIMARY KEY,
  locale TEXT NOT NULL CHECK (
    locale IN ('pl','en','uk','ru','be','fr','ar','fa-AF','fa-IR','ps','ur','so','am')
  ),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT OR IGNORE INTO user_preferences_schema_migrations(version) VALUES (1);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_account_deletion_locks (
  auth_user_id TEXT PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('preparing','portal_purged')),
  operation_token TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  purge_not_before TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_account_deletion_lock_due_idx
  ON intake_account_deletion_locks(phase, purge_not_before);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_retention_events (
  id TEXT PRIMARY KEY,
  event_kind TEXT NOT NULL CHECK (
    event_kind IN (
      'account_deleted','unverified_account_deleted','inactive_intake_purged',
      'multipart_aborted','document_purged','malware_purged'
    )
  ),
  occurred_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_retention_event_expiry_idx
  ON intake_retention_events(expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_tztc_photo_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS intake_tztc_captures (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  draft_id TEXT NOT NULL REFERENCES intake_r1_drafts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (
    status IN (
      'RESERVED','UPLOADED','PROCESSING','CONFIRMED_PURGE_PENDING','CONFIRMED',
      'CANCEL_PURGE_PENDING','CANCELLED','FAILED'
    )
  ),
  declared_content_type TEXT NOT NULL CHECK (
    declared_content_type IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')
  ),
  declared_size_bytes INTEGER NOT NULL CHECK (declared_size_bytes BETWEEN 1 AND 16777216),
  verified_content_type TEXT CHECK (
    verified_content_type IS NULL
    OR verified_content_type IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')
  ),
  object_key TEXT NOT NULL UNIQUE,
  object_etag TEXT,
  object_version TEXT,
  r2_upload_id TEXT CHECK (r2_upload_id IS NULL),
  upload_nonce TEXT NOT NULL,
  owner_binding TEXT NOT NULL CHECK (length(owner_binding) = 64),
  client_request_id TEXT NOT NULL,
  last_mutation_id TEXT NOT NULL,
  last_mutation_kind TEXT NOT NULL DEFAULT 'INIT' CHECK (
    last_mutation_kind IN ('INIT','COMPLETE','RETRY','CONFIRM','CANCEL','PURGE')
  ),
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
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_tztc_capture_account_idx
  ON intake_tztc_captures(account_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS intake_tztc_capture_purge_idx
  ON intake_tztc_captures(purge_status, purge_due_at);
--> statement-breakpoint
INSERT OR IGNORE INTO intake_tztc_photo_schema_migrations(version) VALUES (1);

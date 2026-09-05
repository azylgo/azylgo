CREATE TABLE IF NOT EXISTS dossier_document_packages (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  upload_session_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed','approved','superseded')),
  origin TEXT NOT NULL DEFAULT 'automatic'
    CHECK (origin IN ('automatic','manual_fallback','staff_correction')),
  manifest_encrypted TEXT NOT NULL CHECK (manifest_encrypted LIKE 'ag1.%'),
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  source_page_count INTEGER NOT NULL CHECK (source_page_count >= 0),
  accounted_page_count INTEGER NOT NULL CHECK (accounted_page_count >= 0),
  document_count INTEGER NOT NULL DEFAULT 0 CHECK (document_count >= 0),
  excluded_page_count INTEGER NOT NULL DEFAULT 0 CHECK (excluded_page_count >= 0),
  warning_count INTEGER NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
  created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('system','staff')),
  created_by_id TEXT NOT NULL,
  approved_by_staff_id TEXT,
  approved_at TEXT,
  superseded_by_package_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (upload_session_id) REFERENCES dossier_upload_sessions(id),
  FOREIGN KEY (approved_by_staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (superseded_by_package_id) REFERENCES dossier_document_packages(id),
  UNIQUE (upload_session_id, version),
  -- Every source page of the session must be accounted for exactly once.
  CHECK (accounted_page_count = source_page_count),
  CHECK (
    (status = 'approved' AND approved_by_staff_id IS NOT NULL AND approved_at IS NOT NULL)
    OR (status <> 'approved' AND approved_by_staff_id IS NULL AND approved_at IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_package_state_idx
  ON dossier_document_packages(dossier_id, status, created_at, id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_document_package_live_unique
  ON dossier_document_packages(upload_session_id) WHERE status = 'proposed';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_package_documents (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  document_key TEXT NOT NULL
    CHECK (length(document_key) BETWEEN 1 AND 64 AND document_key NOT GLOB '*[^a-z0-9_]*'),
  position INTEGER NOT NULL CHECK (position >= 0),
  classification_key TEXT NOT NULL DEFAULT 'unknown',
  title_pl_encrypted TEXT NOT NULL CHECK (title_pl_encrypted LIKE 'ag1.%'),
  title_applicant_encrypted TEXT
    CHECK (title_applicant_encrypted IS NULL OR title_applicant_encrypted LIKE 'ag1.%'),
  applicant_language_tag TEXT,
  page_count INTEGER NOT NULL CHECK (page_count >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (package_id) REFERENCES dossier_document_packages(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  UNIQUE (package_id, document_key),
  UNIQUE (package_id, position)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_package_pages (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  page_id TEXT NOT NULL,
  page_version_id TEXT NOT NULL,
  disposition TEXT NOT NULL
    CHECK (disposition IN ('included','excluded_duplicate','excluded_blank','excluded_unreadable')),
  document_key TEXT,
  position INTEGER,
  rotation_degrees INTEGER NOT NULL DEFAULT 0
    CHECK (rotation_degrees IN (0, 90, 180, 270)),
  duplicate_of_page_id TEXT,
  reason_key TEXT,
  source_ordinal INTEGER NOT NULL CHECK (source_ordinal >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (package_id) REFERENCES dossier_document_packages(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (page_id) REFERENCES dossier_pages(id),
  FOREIGN KEY (page_version_id) REFERENCES dossier_page_versions(id),
  FOREIGN KEY (duplicate_of_page_id) REFERENCES dossier_pages(id),
  UNIQUE (package_id, page_id),
  -- A page is either placed in exactly one proposed document or proposed for
  -- exclusion with a recorded reason. The original is never deleted.
  CHECK (
    (disposition = 'included' AND document_key IS NOT NULL AND position IS NOT NULL AND position >= 0)
    OR (disposition <> 'included' AND document_key IS NULL AND position IS NULL AND reason_key IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_document_package_slot_unique
  ON dossier_document_package_pages(package_id, document_key, position)
  WHERE document_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_package_page_order_idx
  ON dossier_document_package_pages(package_id, source_ordinal, page_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_package_warnings (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  warning_kind TEXT NOT NULL CHECK (warning_kind IN (
    'low_quality','probable_duplicate','blank_page','missing_page',
    'missing_document','contradiction','unreadable','runtime_unavailable'
  )),
  severity TEXT NOT NULL DEFAULT 'attention'
    CHECK (severity IN ('info','attention','blocking')),
  page_id TEXT,
  document_key TEXT,
  detail_encrypted TEXT NOT NULL CHECK (detail_encrypted LIKE 'ag1.%'),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (package_id) REFERENCES dossier_document_packages(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (page_id) REFERENCES dossier_pages(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_package_warning_idx
  ON dossier_document_package_warnings(package_id, warning_kind, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_package_runs (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  upload_session_id TEXT NOT NULL,
  processing_job_id TEXT NOT NULL,
  package_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','ready','manual_required')),
  failure_code TEXT,
  evaluation_run_id TEXT,
  model_release_id TEXT,
  prompt_release_id TEXT,
  schema_release_id TEXT,
  private_ai_manifest_id TEXT,
  private_ai_manifest_digest TEXT,
  private_ai_deployment_digest TEXT,
  private_ai_result_digest TEXT,
  private_ai_attempt_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (upload_session_id) REFERENCES dossier_upload_sessions(id),
  FOREIGN KEY (processing_job_id) REFERENCES dossier_processing_jobs(id),
  FOREIGN KEY (package_id) REFERENCES dossier_document_packages(id),
  UNIQUE (processing_job_id),
  UNIQUE (private_ai_result_digest),
  CHECK (
    (status = 'pending' AND package_id IS NULL AND completed_at IS NULL)
    OR (status = 'ready' AND package_id IS NOT NULL AND completed_at IS NOT NULL)
    OR (status = 'manual_required' AND failure_code IS NOT NULL AND completed_at IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_package_identity_immutable
BEFORE UPDATE OF dossier_id, upload_session_id, version, manifest_sha256,
  source_page_count, accounted_page_count
ON dossier_document_packages
BEGIN
  SELECT RAISE(ABORT, 'document_package_identity_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_package_approval_final
BEFORE UPDATE ON dossier_document_packages
WHEN OLD.status = 'approved' AND NEW.status <> 'superseded'
BEGIN
  SELECT RAISE(ABORT, 'document_package_approval_final');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_package_page_scope_guard
BEFORE INSERT ON dossier_document_package_pages
WHEN NOT EXISTS (
  SELECT 1
  FROM dossier_document_packages package
  JOIN dossier_pages page ON page.id = NEW.page_id
  JOIN dossier_page_versions version
    ON version.id = NEW.page_version_id AND version.page_id = page.id
  WHERE package.id = NEW.package_id AND package.dossier_id = NEW.dossier_id
    AND page.dossier_id = NEW.dossier_id
)
BEGIN
  SELECT RAISE(ABORT, 'document_package_page_scope_invalid');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_package_page_immutable
BEFORE UPDATE ON dossier_document_package_pages
BEGIN
  SELECT RAISE(ABORT, 'document_package_page_immutable');
END;
--> statement-breakpoint
ALTER TABLE dossier_comments ADD COLUMN source_language_tag TEXT;
--> statement-breakpoint
ALTER TABLE dossier_comments ADD COLUMN client_message_id TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_comment_translations (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  source_language_tag TEXT NOT NULL,
  target_language_tag TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','ready','failed')),
  body_encrypted TEXT CHECK (body_encrypted IS NULL OR body_encrypted LIKE 'ag1.%'),
  translator_release TEXT,
  failure_code TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_owner TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (comment_id) REFERENCES dossier_comments(id),
  UNIQUE (comment_id, target_language_tag),
  CHECK (source_language_tag <> target_language_tag),
  -- The original message is never replaced by a translation.
  CHECK (
    (status = 'ready' AND body_encrypted IS NOT NULL AND translator_release IS NOT NULL
      AND completed_at IS NOT NULL)
    OR (status <> 'ready' AND body_encrypted IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_comment_translation_queue_idx
  ON dossier_comment_translations(status, lease_expires_at, created_at, id);
--> statement-breakpoint
-- SQLite cannot widen an existing CHECK constraint in place. Rebuild the
-- request table once here so an uploaded answer can enter the staff-review
-- state without weakening the original foreign-key and envelope checks.
CREATE TABLE dossier_information_requests_v2 (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  review_item_id TEXT,
  requested_by_staff_id TEXT NOT NULL,
  request_encrypted TEXT NOT NULL CHECK (request_encrypted LIKE 'ag1.%'),
  response_encrypted TEXT CHECK (response_encrypted IS NULL OR response_encrypted LIKE 'ag1.%'),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','answered','answered_pending_review','closed','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  answered_at TEXT,
  request_kind TEXT NOT NULL DEFAULT 'question'
    CHECK (request_kind IN ('question','document','page','readable_copy')),
  package_id TEXT,
  document_key TEXT,
  page_id TEXT,
  response_upload_session_id TEXT,
  review_item_target_kind TEXT,
  due_on TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (review_item_id) REFERENCES dossier_review_items(id),
  FOREIGN KEY (requested_by_staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (package_id) REFERENCES dossier_document_packages(id),
  FOREIGN KEY (page_id) REFERENCES dossier_pages(id),
  FOREIGN KEY (response_upload_session_id) REFERENCES dossier_upload_sessions(id),
  CHECK (due_on IS NULL OR due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
--> statement-breakpoint
INSERT INTO dossier_information_requests_v2 (
  id, dossier_id, review_item_id, requested_by_staff_id, request_encrypted,
  response_encrypted, status, revision, created_at, updated_at, answered_at
)
SELECT id, dossier_id, review_item_id, requested_by_staff_id, request_encrypted,
  response_encrypted, status, revision, created_at, updated_at, answered_at
FROM dossier_information_requests;
--> statement-breakpoint
DROP TABLE dossier_information_requests;
--> statement-breakpoint
ALTER TABLE dossier_information_requests_v2 RENAME TO dossier_information_requests;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_information_request_package_idx
  ON dossier_information_requests(dossier_id, package_id, status, created_at);

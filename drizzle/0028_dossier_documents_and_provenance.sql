CREATE TABLE IF NOT EXISTS dossier_upload_sessions (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  created_by_account_id TEXT NOT NULL,
  client_request_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','completed','aborted','expired')),
  expected_file_count INTEGER NOT NULL DEFAULT 0 CHECK (expected_file_count BETWEEN 0 AND 100),
  expected_total_bytes INTEGER NOT NULL DEFAULT 0 CHECK (expected_total_bytes BETWEEN 0 AND 2000000000),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
  UNIQUE (dossier_id, client_request_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_upload_session_state_idx
  ON dossier_upload_sessions(dossier_id, status, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS source_assets (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  upload_session_id TEXT,
  origin TEXT NOT NULL
    CHECK (origin IN ('dossier_v2','intake_r1','legacy_portal','legacy_v118')),
  storage_key TEXT NOT NULL,
  sha256 TEXT CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')),
  original_filename_encrypted TEXT NOT NULL CHECK (original_filename_encrypted LIKE 'ag1.%'),
  declared_content_type TEXT NOT NULL,
  verified_content_type TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 128000000),
  storage_version TEXT,
  status TEXT NOT NULL DEFAULT 'registered'
    CHECK (status IN ('registered','uploading','stored','verified','quarantined','deletion_pending','deleted')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  last_mutation_id TEXT NOT NULL,
  uploaded_by_account_id TEXT NOT NULL,
  stored_at TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (upload_session_id) REFERENCES dossier_upload_sessions(id),
  FOREIGN KEY (uploaded_by_account_id) REFERENCES accounts(id),
  UNIQUE (storage_key),
  UNIQUE (last_mutation_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS source_asset_dossier_status_idx
  ON source_assets(dossier_id, status, created_at, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS source_asset_hash_idx
  ON source_assets(dossier_id, sha256) WHERE sha256 IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_pages (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  source_asset_id TEXT NOT NULL,
  source_page_number INTEGER NOT NULL CHECK (source_page_number BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','duplicate','removed')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (source_asset_id) REFERENCES source_assets(id),
  UNIQUE (source_asset_id, source_page_number)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_page_asset_idx
  ON dossier_pages(dossier_id, source_asset_id, source_page_number);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_page_versions (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  parent_version_id TEXT,
  render_storage_key TEXT NOT NULL,
  render_sha256 TEXT NOT NULL CHECK (length(render_sha256) = 64 AND render_sha256 NOT GLOB '*[^0-9a-f]*'),
  width_px INTEGER NOT NULL CHECK (width_px >= 1),
  height_px INTEGER NOT NULL CHECK (height_px >= 1),
  transform_manifest_json TEXT NOT NULL DEFAULT '{}',
  quality_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (quality_status IN ('unknown','good','warning','unusable')),
  created_by_account_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (page_id) REFERENCES dossier_pages(id),
  FOREIGN KEY (parent_version_id) REFERENCES dossier_page_versions(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
  UNIQUE (page_id, version),
  UNIQUE (render_storage_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_page_version_idx
  ON dossier_page_versions(page_id, version DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_documents (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  subject_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','confirmed','superseded','removed')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (subject_id) REFERENCES dossier_subjects(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_state_idx
  ON dossier_documents(dossier_id, status, updated_at, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  parent_version_id TEXT,
  title_encrypted TEXT NOT NULL CHECK (title_encrypted LIKE 'ag1.%'),
  classification_key TEXT NOT NULL DEFAULT 'unknown',
  normalized_pdf_key TEXT,
  normalized_pdf_sha256 TEXT CHECK (normalized_pdf_sha256 IS NULL OR length(normalized_pdf_sha256) = 64),
  manifest_json TEXT NOT NULL DEFAULT '{}',
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  confirmation_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (confirmation_status IN ('draft','user_confirmed','reviewer_confirmed','superseded')),
  confirmed_by_account_id TEXT,
  confirmed_at TEXT,
  created_by_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (document_id) REFERENCES dossier_documents(id),
  FOREIGN KEY (parent_version_id) REFERENCES dossier_document_versions(id),
  FOREIGN KEY (confirmed_by_account_id) REFERENCES accounts(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
  UNIQUE (document_id, version),
  UNIQUE (normalized_pdf_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_version_idx
  ON dossier_document_versions(document_id, version DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_version_pages (
  document_version_id TEXT NOT NULL,
  page_version_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (document_version_id, page_version_id),
  FOREIGN KEY (document_version_id) REFERENCES dossier_document_versions(id),
  FOREIGN KEY (page_version_id) REFERENCES dossier_page_versions(id),
  UNIQUE (document_version_id, position)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_duplicate_suggestions (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  left_page_id TEXT NOT NULL,
  right_page_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('exact_sha256','perceptual_hash','ocr_similarity')),
  confidence_bps INTEGER NOT NULL CHECK (confidence_bps BETWEEN 0 AND 10000),
  status TEXT NOT NULL DEFAULT 'suggested'
    CHECK (status IN ('suggested','accepted','rejected','superseded')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (left_page_id) REFERENCES dossier_pages(id),
  FOREIGN KEY (right_page_id) REFERENCES dossier_pages(id),
  CHECK (left_page_id < right_page_id),
  UNIQUE (left_page_id, right_page_id, method)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_artifact_manifests (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  artifact_kind TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  UNIQUE (artifact_kind, artifact_id)
);

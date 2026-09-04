CREATE TABLE IF NOT EXISTS dossier_processing_jobs (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  source_asset_id TEXT NOT NULL,
  stage TEXT NOT NULL
    CHECK (stage IN ('isolation','render','quality','ocr','translation','classification','extraction','normalized_pdf')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','completed','partial','manual_required','failed','cancelled')),
  priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  private_ai_attempt_id TEXT CHECK (private_ai_attempt_id IS NULL OR (
    length(private_ai_attempt_id) BETWEEN 20 AND 120
    AND private_ai_attempt_id NOT GLOB '*[^A-Za-z0-9_-]*'
  )),
  private_ai_attempt_number INTEGER NOT NULL DEFAULT 0
    CHECK (private_ai_attempt_number >= 0),
  lease_owner TEXT,
  lease_expires_at TEXT,
  failure_code TEXT NOT NULL DEFAULT '',
  input_version TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (source_asset_id) REFERENCES source_assets(id),
  UNIQUE (source_asset_id, stage, input_version)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_processing_claim_idx
  ON dossier_processing_jobs(status, priority, lease_expires_at, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_processing_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  processor_release TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started'
    CHECK (status IN ('started','completed','partial','manual_required','failed','cancelled')),
  failure_code TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES dossier_processing_jobs(id),
  UNIQUE (job_id, attempt_number)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_processing_artifacts (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  page_version_id TEXT,
  document_version_id TEXT,
  artifact_kind TEXT NOT NULL
    CHECK (artifact_kind IN ('safe_preview','page_render','quality_report','ocr','translation','classification','extraction','normalized_pdf')),
  storage_key TEXT,
  sha256 TEXT CHECK (sha256 IS NULL OR length(sha256) = 64),
  schema_version TEXT NOT NULL,
  manifest_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready','partial','quarantined','superseded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (run_id) REFERENCES dossier_processing_runs(id),
  FOREIGN KEY (page_version_id) REFERENCES dossier_page_versions(id),
  FOREIGN KEY (document_version_id) REFERENCES dossier_document_versions(id),
  UNIQUE (run_id, artifact_kind, page_version_id, document_version_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_ocr_artifacts (
  id TEXT PRIMARY KEY,
  processing_artifact_id TEXT NOT NULL,
  page_version_id TEXT NOT NULL,
  language_tag TEXT,
  confidence_bps INTEGER CHECK (confidence_bps IS NULL OR confidence_bps BETWEEN 0 AND 10000),
  text_encrypted TEXT NOT NULL CHECK (text_encrypted LIKE 'ag1.%'),
  boxes_encrypted TEXT CHECK (boxes_encrypted IS NULL OR boxes_encrypted LIKE 'ag1.%'),
  engine_release TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (processing_artifact_id) REFERENCES dossier_processing_artifacts(id),
  FOREIGN KEY (page_version_id) REFERENCES dossier_page_versions(id),
  UNIQUE (processing_artifact_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_translation_artifacts (
  id TEXT PRIMARY KEY,
  source_ocr_artifact_id TEXT NOT NULL,
  target_language_tag TEXT NOT NULL,
  translated_text_encrypted TEXT NOT NULL CHECK (translated_text_encrypted LIKE 'ag1.%'),
  confidence_bps INTEGER CHECK (confidence_bps IS NULL OR confidence_bps BETWEEN 0 AND 10000),
  engine_release TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (source_ocr_artifact_id) REFERENCES dossier_ocr_artifacts(id),
  UNIQUE (source_ocr_artifact_id, target_language_tag, engine_release)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_extraction_runs (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  document_version_id TEXT NOT NULL,
  schema_release_id TEXT NOT NULL,
  model_release_id TEXT,
  prompt_release_id TEXT,
  input_manifest_sha256 TEXT NOT NULL CHECK (length(input_manifest_sha256) = 64),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed','partial','manual_required','failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (document_version_id) REFERENCES dossier_document_versions(id),
  UNIQUE (document_version_id, schema_release_id, input_manifest_sha256)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_extraction_candidates (
  id TEXT PRIMARY KEY,
  extraction_run_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  candidate_kind TEXT NOT NULL,
  value_encrypted TEXT NOT NULL CHECK (value_encrypted LIKE 'ag1.%'),
  confidence_bps INTEGER NOT NULL CHECK (confidence_bps BETWEEN 0 AND 10000),
  status TEXT NOT NULL DEFAULT 'machine_candidate'
    CHECK (status IN ('machine_candidate','rejected','superseded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (extraction_run_id) REFERENCES dossier_extraction_runs(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_extraction_candidate_idx
  ON dossier_extraction_candidates(dossier_id, candidate_kind, status, created_at);

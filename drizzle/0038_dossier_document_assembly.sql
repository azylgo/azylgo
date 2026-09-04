CREATE TABLE IF NOT EXISTS dossier_document_assembly_batches (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  upload_session_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','accepted','dismissed')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  accepted_by_account_id TEXT,
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (upload_session_id) REFERENCES dossier_upload_sessions(id),
  FOREIGN KEY (accepted_by_account_id) REFERENCES accounts(id),
  UNIQUE (upload_session_id),
  CHECK (
    (status = 'accepted' AND accepted_by_account_id IS NOT NULL AND accepted_at IS NOT NULL)
    OR (status <> 'accepted' AND accepted_by_account_id IS NULL AND accepted_at IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_assembly_state_idx
  ON dossier_document_assembly_batches(dossier_id, status, created_at, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_document_assembly_pages (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  page_id TEXT NOT NULL,
  source_page_version_id TEXT NOT NULL,
  processing_job_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','ready')),
  suggestion_encrypted TEXT
    CHECK (suggestion_encrypted IS NULL OR suggestion_encrypted LIKE 'ag1.%'),
  confidence_bps INTEGER CHECK (confidence_bps IS NULL OR confidence_bps BETWEEN 0 AND 10000),
  evaluation_run_id TEXT,
  model_release_id TEXT,
  prompt_release_id TEXT,
  schema_release_id TEXT,
  private_ai_manifest_id TEXT,
  private_ai_manifest_digest TEXT
    CHECK (private_ai_manifest_digest IS NULL OR (
      length(private_ai_manifest_digest) = 71
      AND substr(private_ai_manifest_digest, 1, 7) = 'sha256:'
      AND substr(private_ai_manifest_digest, 8) NOT GLOB '*[^0-9a-f]*'
    )),
  private_ai_deployment_digest TEXT
    CHECK (private_ai_deployment_digest IS NULL OR (
      length(private_ai_deployment_digest) = 71
      AND substr(private_ai_deployment_digest, 1, 7) = 'sha256:'
      AND substr(private_ai_deployment_digest, 8) NOT GLOB '*[^0-9a-f]*'
    )),
  private_ai_result_digest TEXT
    CHECK (private_ai_result_digest IS NULL OR (
      length(private_ai_result_digest) = 71
      AND substr(private_ai_result_digest, 1, 7) = 'sha256:'
      AND substr(private_ai_result_digest, 8) NOT GLOB '*[^0-9a-f]*'
    )),
  private_ai_attempt_id TEXT
    CHECK (private_ai_attempt_id IS NULL OR (
      length(private_ai_attempt_id) BETWEEN 20 AND 120
      AND private_ai_attempt_id NOT GLOB '*[^A-Za-z0-9_-]*'
    )),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (batch_id) REFERENCES dossier_document_assembly_batches(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (page_id) REFERENCES dossier_pages(id),
  FOREIGN KEY (source_page_version_id) REFERENCES dossier_page_versions(id),
  FOREIGN KEY (processing_job_id) REFERENCES dossier_processing_jobs(id),
  FOREIGN KEY (evaluation_run_id) REFERENCES ai_evaluation_runs(id),
  FOREIGN KEY (model_release_id) REFERENCES ai_model_releases(id),
  FOREIGN KEY (prompt_release_id) REFERENCES ai_prompt_releases(id),
  FOREIGN KEY (schema_release_id) REFERENCES extraction_schema_releases(id),
  UNIQUE (batch_id, page_id),
  UNIQUE (processing_job_id),
  UNIQUE (private_ai_result_digest),
  CHECK (
    (status = 'pending' AND suggestion_encrypted IS NULL AND completed_at IS NULL)
    OR (
      status = 'ready'
      AND suggestion_encrypted IS NOT NULL
      AND confidence_bps IS NOT NULL
      AND evaluation_run_id IS NOT NULL
      AND model_release_id IS NOT NULL
      AND prompt_release_id IS NOT NULL
      AND schema_release_id IS NOT NULL
      AND private_ai_manifest_id IS NOT NULL
      AND private_ai_manifest_digest IS NOT NULL
      AND private_ai_deployment_digest IS NOT NULL
      AND private_ai_result_digest IS NOT NULL
      AND private_ai_attempt_id IS NOT NULL
      AND completed_at IS NOT NULL
    )
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_document_assembly_page_state_idx
  ON dossier_document_assembly_pages(batch_id, status, created_at, id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_assembly_result_immutable
BEFORE UPDATE ON dossier_document_assembly_pages
WHEN OLD.status = 'ready'
BEGIN
  SELECT RAISE(ABORT, 'document_assembly_result_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_assembly_batch_scope_guard
BEFORE INSERT ON dossier_document_assembly_batches
WHEN NOT EXISTS (
  SELECT 1 FROM dossier_upload_sessions session
  WHERE session.id = NEW.upload_session_id AND session.dossier_id = NEW.dossier_id
)
BEGIN
  SELECT RAISE(ABORT, 'document_assembly_batch_scope_invalid');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_assembly_batch_identity_immutable
BEFORE UPDATE OF dossier_id, upload_session_id ON dossier_document_assembly_batches
BEGIN
  SELECT RAISE(ABORT, 'document_assembly_batch_identity_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_assembly_page_scope_guard
BEFORE INSERT ON dossier_document_assembly_pages
WHEN NOT EXISTS (
  SELECT 1
  FROM dossier_document_assembly_batches batch
  JOIN dossier_pages page ON page.id = NEW.page_id
  JOIN dossier_page_versions version
    ON version.id = NEW.source_page_version_id AND version.page_id = page.id
  JOIN dossier_processing_jobs job ON job.id = NEW.processing_job_id
  WHERE batch.id = NEW.batch_id AND batch.dossier_id = NEW.dossier_id
    AND page.dossier_id = NEW.dossier_id AND job.dossier_id = NEW.dossier_id
    AND job.stage = 'classification'
)
BEGIN
  SELECT RAISE(ABORT, 'document_assembly_page_scope_invalid');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_assembly_page_identity_immutable
BEFORE UPDATE OF batch_id, dossier_id, page_id, source_page_version_id, processing_job_id
ON dossier_document_assembly_pages
BEGIN
  SELECT RAISE(ABORT, 'document_assembly_page_identity_immutable');
END;

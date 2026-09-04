CREATE TABLE IF NOT EXISTS dossier_grounded_draft_jobs (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'grounded_draft' CHECK (stage = 'grounded_draft'),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','completed','manual_required','failed','cancelled')),
  priority INTEGER NOT NULL DEFAULT 80 CHECK (priority BETWEEN 0 AND 1000),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 20),
  private_ai_attempt_id TEXT CHECK (private_ai_attempt_id IS NULL OR (
    length(private_ai_attempt_id) BETWEEN 20 AND 120
    AND private_ai_attempt_id NOT GLOB '*[^A-Za-z0-9_-]*'
  )),
  private_ai_attempt_number INTEGER NOT NULL DEFAULT 0
    CHECK (private_ai_attempt_number BETWEEN 0 AND 20),
  lease_owner TEXT,
  lease_expires_at TEXT,
  failure_code TEXT NOT NULL DEFAULT '',
  requested_version INTEGER NOT NULL DEFAULT 1 CHECK (requested_version >= 1),
  draft_kind TEXT NOT NULL,
  target_language_tag TEXT NOT NULL,
  jurisdiction TEXT NOT NULL,
  evaluation_run_id TEXT NOT NULL,
  model_release_id TEXT NOT NULL,
  prompt_release_id TEXT NOT NULL,
  schema_release_id TEXT NOT NULL,
  input_manifest_sha256 TEXT NOT NULL
    CHECK (length(input_manifest_sha256) = 64 AND input_manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
  requested_by_kind TEXT NOT NULL CHECK (requested_by_kind IN ('account','staff')),
  requested_by_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_idempotency_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  FOREIGN KEY (draft_id) REFERENCES dossier_drafts(id) ON DELETE CASCADE,
  FOREIGN KEY (evaluation_run_id) REFERENCES ai_evaluation_runs(id),
  FOREIGN KEY (model_release_id) REFERENCES ai_model_releases(id),
  FOREIGN KEY (prompt_release_id) REFERENCES ai_prompt_releases(id),
  FOREIGN KEY (schema_release_id) REFERENCES extraction_schema_releases(id),
  UNIQUE (draft_id, requested_version),
  CHECK (
    (status = 'completed' AND completed_at IS NOT NULL)
    OR (status <> 'completed' AND completed_at IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_grounded_draft_claim_idx
  ON dossier_grounded_draft_jobs(status, priority, lease_expires_at, created_at, id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_job_input_immutable
BEFORE UPDATE OF dossier_id, draft_id, stage, requested_version, draft_kind,
  target_language_tag, jurisdiction, evaluation_run_id, model_release_id,
  prompt_release_id, schema_release_id, input_manifest_sha256, requested_by_kind,
  requested_by_id, request_id, request_idempotency_key, created_at
ON dossier_grounded_draft_jobs
BEGIN SELECT RAISE(ABORT, 'grounded_draft_job_input_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_jobs_no_delete
BEFORE DELETE ON dossier_grounded_draft_jobs
WHEN NOT EXISTS (
  SELECT 1 FROM dossier_deletion_requests request
  JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active')
)
BEGIN SELECT RAISE(ABORT, 'grounded_draft_job_immutable'); END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grounded_draft_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  processor_release TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started'
    CHECK (status IN ('started','completed','manual_required','failed','cancelled')),
  failure_code TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES dossier_grounded_draft_jobs(id) ON DELETE CASCADE,
  UNIQUE (job_id, attempt_number)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grounded_draft_observation_sources (
  job_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 999),
  runtime_source_id TEXT NOT NULL,
  source_digest TEXT NOT NULL CHECK (
    length(source_digest) = 71 AND source_digest GLOB 'sha256:[0-9a-f]*'
  ),
  observation_id TEXT NOT NULL,
  observation_revision INTEGER NOT NULL CHECK (observation_revision >= 1),
  confirmed_status TEXT NOT NULL CHECK (confirmed_status IN ('user_confirmed','reviewer_confirmed')),
  confirmed_at TEXT NOT NULL,
  source_anchor_id TEXT NOT NULL,
  PRIMARY KEY (job_id, position),
  FOREIGN KEY (job_id) REFERENCES dossier_grounded_draft_jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (observation_id) REFERENCES dossier_observations(id),
  FOREIGN KEY (source_anchor_id) REFERENCES dossier_source_anchors(id),
  UNIQUE (job_id, runtime_source_id),
  UNIQUE (job_id, observation_id, source_anchor_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grounded_draft_legal_sources (
  job_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 999),
  runtime_source_id TEXT NOT NULL,
  source_digest TEXT NOT NULL CHECK (
    length(source_digest) = 71 AND source_digest GLOB 'sha256:[0-9a-f]*'
  ),
  legal_rule_version_id TEXT NOT NULL,
  rule_key TEXT NOT NULL,
  rule_version INTEGER NOT NULL CHECK (rule_version >= 1),
  source_title TEXT NOT NULL,
  canonical_url TEXT NOT NULL CHECK (canonical_url LIKE 'https://%'),
  checked_at TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_until TEXT,
  PRIMARY KEY (job_id, position),
  FOREIGN KEY (job_id) REFERENCES dossier_grounded_draft_jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (legal_rule_version_id) REFERENCES legal_rule_versions(id),
  UNIQUE (job_id, runtime_source_id),
  UNIQUE (job_id, legal_rule_version_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grounded_draft_outputs (
  draft_version_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  title_encrypted TEXT NOT NULL CHECK (title_encrypted LIKE 'ag1.%'),
  title_sha256 TEXT NOT NULL
    CHECK (length(title_sha256) = 64 AND title_sha256 NOT GLOB '*[^0-9a-f]*'),
  body_schema_version TEXT NOT NULL CHECK (body_schema_version = 'azylgo.grounded-draft.v1'),
  evaluation_run_id TEXT NOT NULL,
  model_release_id TEXT NOT NULL,
  prompt_release_id TEXT NOT NULL,
  schema_release_id TEXT NOT NULL,
  private_ai_manifest_id TEXT NOT NULL,
  private_ai_manifest_digest TEXT NOT NULL CHECK (
    length(private_ai_manifest_digest) = 71
    AND private_ai_manifest_digest GLOB 'sha256:[0-9a-f]*'
  ),
  private_ai_deployment_digest TEXT NOT NULL CHECK (
    length(private_ai_deployment_digest) = 71
    AND private_ai_deployment_digest GLOB 'sha256:[0-9a-f]*'
  ),
  private_ai_result_digest TEXT NOT NULL CHECK (
    length(private_ai_result_digest) = 71
    AND private_ai_result_digest GLOB 'sha256:[0-9a-f]*'
  ),
  private_ai_attempt_id TEXT NOT NULL CHECK (
    length(private_ai_attempt_id) BETWEEN 20 AND 120
    AND private_ai_attempt_id NOT GLOB '*[^A-Za-z0-9_-]*'
  ),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (draft_version_id) REFERENCES dossier_draft_versions(id) ON DELETE CASCADE,
  FOREIGN KEY (job_id) REFERENCES dossier_grounded_draft_jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (evaluation_run_id) REFERENCES ai_evaluation_runs(id),
  FOREIGN KEY (model_release_id) REFERENCES ai_model_releases(id),
  FOREIGN KEY (prompt_release_id) REFERENCES ai_prompt_releases(id),
  FOREIGN KEY (schema_release_id) REFERENCES extraction_schema_releases(id),
  UNIQUE (job_id),
  UNIQUE (private_ai_result_digest)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grounded_draft_citations (
  id TEXT PRIMARY KEY,
  draft_version_id TEXT NOT NULL,
  citation_key TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 999),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('observation','legal_rule')),
  observation_id TEXT,
  source_anchor_id TEXT,
  legal_rule_version_id TEXT,
  source_text_start INTEGER NOT NULL CHECK (source_text_start >= 0),
  source_text_end INTEGER NOT NULL CHECK (source_text_end > source_text_start),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (draft_version_id) REFERENCES dossier_draft_versions(id) ON DELETE CASCADE,
  FOREIGN KEY (observation_id) REFERENCES dossier_observations(id),
  FOREIGN KEY (source_anchor_id) REFERENCES dossier_source_anchors(id),
  FOREIGN KEY (legal_rule_version_id) REFERENCES legal_rule_versions(id),
  UNIQUE (draft_version_id, citation_key),
  UNIQUE (draft_version_id, position),
  CHECK (
    (source_kind = 'observation' AND observation_id IS NOT NULL
      AND source_anchor_id IS NOT NULL AND legal_rule_version_id IS NULL)
    OR
    (source_kind = 'legal_rule' AND observation_id IS NULL
      AND source_anchor_id IS NULL AND legal_rule_version_id IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_sources_immutable
BEFORE UPDATE ON dossier_grounded_draft_observation_sources
BEGIN SELECT RAISE(ABORT, 'grounded_draft_source_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_observation_sources_no_delete
BEFORE DELETE ON dossier_grounded_draft_observation_sources
WHEN NOT EXISTS (
  SELECT 1 FROM dossier_grounded_draft_jobs job
  JOIN dossier_deletion_requests request ON request.dossier_id = job.dossier_id
  JOIN dossiers dossier ON dossier.id = job.dossier_id
  WHERE job.id = OLD.job_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = job.dossier_id AND hold.status = 'active')
)
BEGIN SELECT RAISE(ABORT, 'grounded_draft_source_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_legal_sources_immutable
BEFORE UPDATE ON dossier_grounded_draft_legal_sources
BEGIN SELECT RAISE(ABORT, 'grounded_draft_source_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_legal_sources_no_delete
BEFORE DELETE ON dossier_grounded_draft_legal_sources
WHEN NOT EXISTS (
  SELECT 1 FROM dossier_grounded_draft_jobs job
  JOIN dossier_deletion_requests request ON request.dossier_id = job.dossier_id
  JOIN dossiers dossier ON dossier.id = job.dossier_id
  WHERE job.id = OLD.job_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = job.dossier_id AND hold.status = 'active')
)
BEGIN SELECT RAISE(ABORT, 'grounded_draft_source_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_outputs_immutable
BEFORE UPDATE ON dossier_grounded_draft_outputs
BEGIN SELECT RAISE(ABORT, 'grounded_draft_output_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_outputs_no_delete
BEFORE DELETE ON dossier_grounded_draft_outputs
WHEN NOT EXISTS (
  SELECT 1 FROM dossier_grounded_draft_jobs job
  JOIN dossier_deletion_requests request ON request.dossier_id = job.dossier_id
  JOIN dossiers dossier ON dossier.id = job.dossier_id
  WHERE job.id = OLD.job_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = job.dossier_id AND hold.status = 'active')
)
BEGIN SELECT RAISE(ABORT, 'grounded_draft_output_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_citations_immutable
BEFORE UPDATE ON dossier_grounded_draft_citations
BEGIN SELECT RAISE(ABORT, 'grounded_draft_citation_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grounded_draft_citations_no_delete
BEFORE DELETE ON dossier_grounded_draft_citations
WHEN NOT EXISTS (
  SELECT 1 FROM dossier_draft_versions version
  JOIN dossier_drafts draft ON draft.id = version.draft_id
  JOIN dossier_deletion_requests request ON request.dossier_id = draft.dossier_id
  JOIN dossiers dossier ON dossier.id = draft.dossier_id
  WHERE version.id = OLD.draft_version_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = draft.dossier_id AND hold.status = 'active')
)
BEGIN SELECT RAISE(ABORT, 'grounded_draft_citation_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS legal_rule_version_content_immutable
BEFORE UPDATE OF rule_key, version, jurisdiction, source_id, effective_from,
  effective_until, rule_json, rule_sha256, review_level, created_at ON legal_rule_versions
BEGIN SELECT RAISE(ABORT, 'legal_rule_version_content_immutable'); END;

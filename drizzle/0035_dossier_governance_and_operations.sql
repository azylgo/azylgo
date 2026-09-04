CREATE TABLE IF NOT EXISTS legal_sources (
  id TEXT PRIMARY KEY,
  jurisdiction TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','withdrawn')),
  checked_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (jurisdiction, canonical_url)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS legal_rule_versions (
  id TEXT PRIMARY KEY,
  rule_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  jurisdiction TEXT NOT NULL,
  source_id TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_until TEXT,
  rule_json TEXT NOT NULL,
  rule_sha256 TEXT NOT NULL CHECK (length(rule_sha256) = 64),
  review_level TEXT NOT NULL DEFAULT 'R3' CHECK (review_level IN ('R2','R3')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','active','retired')),
  approved_by_staff_id TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (source_id) REFERENCES legal_sources(id),
  FOREIGN KEY (approved_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (rule_key, version)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS legal_rule_effective_idx
  ON legal_rule_versions(rule_key, jurisdiction, status, effective_from, effective_until);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS localization_releases (
  id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  namespace TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  messages_json TEXT NOT NULL,
  messages_sha256 TEXT NOT NULL CHECK (length(messages_sha256) = 64),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','reviewed','active','retired')),
  created_by_staff_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (locale, namespace, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS localization_reviews (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL,
  reviewer_staff_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved','changes_requested','rejected')),
  reason_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (release_id) REFERENCES localization_releases(id),
  FOREIGN KEY (reviewer_staff_id) REFERENCES staff_identities(id),
  UNIQUE (release_id, reviewer_staff_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ai_model_releases (
  id TEXT PRIMARY KEY,
  provider_key TEXT NOT NULL,
  model_key TEXT NOT NULL,
  release_key TEXT NOT NULL,
  risk_tier TEXT NOT NULL CHECK (risk_tier IN ('low','medium','high','prohibited')),
  status TEXT NOT NULL DEFAULT 'evaluating' CHECK (status IN ('evaluating','approved','active','paused','retired')),
  approved_action_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (approved_action_id) REFERENCES four_eye_actions(id),
  UNIQUE (provider_key, model_key, release_key)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ai_prompt_releases (
  id TEXT PRIMARY KEY,
  prompt_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  template_encrypted TEXT NOT NULL CHECK (template_encrypted LIKE 'ag1.%'),
  template_sha256 TEXT NOT NULL CHECK (length(template_sha256) = 64),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','evaluating','approved','active','retired')),
  approved_action_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (approved_action_id) REFERENCES four_eye_actions(id),
  UNIQUE (prompt_key, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS extraction_schema_releases (
  id TEXT PRIMARY KEY,
  schema_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  schema_json TEXT NOT NULL,
  schema_sha256 TEXT NOT NULL CHECK (length(schema_sha256) = 64),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','evaluating','approved','active','retired')),
  approved_action_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (approved_action_id) REFERENCES four_eye_actions(id),
  UNIQUE (schema_key, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ai_evaluation_runs (
  id TEXT PRIMARY KEY,
  evaluation_kind TEXT NOT NULL,
  model_release_id TEXT,
  prompt_release_id TEXT,
  schema_release_id TEXT,
  dataset_version TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  metrics_sha256 TEXT NOT NULL CHECK (length(metrics_sha256) = 64),
  decision TEXT NOT NULL CHECK (decision IN ('pass','fail','needs_review')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (model_release_id) REFERENCES ai_model_releases(id),
  FOREIGN KEY (prompt_release_id) REFERENCES ai_prompt_releases(id),
  FOREIGN KEY (schema_release_id) REFERENCES extraction_schema_releases(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS operational_incidents (
  id TEXT PRIMARY KEY,
  severity TEXT NOT NULL CHECK (severity IN ('sev1','sev2','sev3','sev4')),
  incident_kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','contained','monitoring','resolved','closed')),
  summary TEXT NOT NULL,
  owner_staff_id TEXT NOT NULL,
  opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT,
  closed_at TEXT,
  FOREIGN KEY (owner_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS operational_incident_actions (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  action_kind TEXT NOT NULL,
  action_summary TEXT NOT NULL,
  actor_staff_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (incident_id) REFERENCES operational_incidents(id),
  FOREIGN KEY (actor_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN evaluation_run_id TEXT;
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN inference_use TEXT NOT NULL DEFAULT 'inference_only'
  CHECK (inference_use = 'inference_only');
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN model_manifest_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN model_manifest_sha256 TEXT
  CHECK (model_manifest_sha256 IS NULL OR length(model_manifest_sha256) = 64);
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN processing_job_id TEXT
  REFERENCES dossier_processing_jobs(id);
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN private_ai_result_digest TEXT
  CHECK (private_ai_result_digest IS NULL OR (
    length(private_ai_result_digest) = 71 AND private_ai_result_digest GLOB 'sha256:[0-9a-f]*'
  ));
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN private_ai_attempt_id TEXT
  CHECK (private_ai_attempt_id IS NULL OR (
    length(private_ai_attempt_id) BETWEEN 20 AND 120
    AND private_ai_attempt_id NOT GLOB '*[^A-Za-z0-9_-]*'
  ));
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN private_ai_manifest_digest TEXT
  CHECK (private_ai_manifest_digest IS NULL OR (
    length(private_ai_manifest_digest) = 71 AND private_ai_manifest_digest GLOB 'sha256:[0-9a-f]*'
  ));
--> statement-breakpoint
ALTER TABLE dossier_extraction_runs ADD COLUMN private_ai_deployment_digest TEXT
  CHECK (private_ai_deployment_digest IS NULL OR (
    length(private_ai_deployment_digest) = 71 AND private_ai_deployment_digest GLOB 'sha256:[0-9a-f]*'
  ));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_extraction_processing_job_unique
  ON dossier_extraction_runs(processing_job_id) WHERE processing_job_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_extraction_unknowns (
  id TEXT PRIMARY KEY,
  extraction_run_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  field_key TEXT NOT NULL,
  reason_code TEXT NOT NULL CHECK (reason_code IN (
    'not-in-source','ambiguous','illegible','conflicting-sources','unsupported-language'
  )),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (extraction_run_id) REFERENCES dossier_extraction_runs(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  UNIQUE (extraction_run_id, field_key)
);

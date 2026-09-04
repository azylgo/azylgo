CREATE TABLE IF NOT EXISTS dossier_observations (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  subject_id TEXT,
  extraction_candidate_id TEXT,
  observation_kind TEXT NOT NULL,
  value_encrypted TEXT NOT NULL CHECK (value_encrypted LIKE 'ag1.%'),
  source_type TEXT NOT NULL
    CHECK (source_type IN ('user','document','ocr','reviewer','legacy','system')),
  confidence_bps INTEGER NOT NULL CHECK (confidence_bps BETWEEN 0 AND 10000),
  verification_status TEXT NOT NULL DEFAULT 'machine_candidate'
    CHECK (verification_status IN ('machine_candidate','user_confirmed','reviewer_confirmed','rejected','conflicted','superseded')),
  supersedes_observation_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by_account_id TEXT,
  confirmed_by_account_id TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (subject_id) REFERENCES dossier_subjects(id),
  FOREIGN KEY (extraction_candidate_id) REFERENCES dossier_extraction_candidates(id),
  FOREIGN KEY (supersedes_observation_id) REFERENCES dossier_observations(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
  FOREIGN KEY (confirmed_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_observation_kind_idx
  ON dossier_observations(dossier_id, observation_kind, verification_status, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_source_anchors (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('candidate','observation','event','deadline','draft_citation')),
  target_id TEXT NOT NULL,
  page_version_id TEXT NOT NULL,
  excerpt_encrypted TEXT NOT NULL CHECK (excerpt_encrypted LIKE 'ag1.%'),
  excerpt_sha256 TEXT NOT NULL CHECK (length(excerpt_sha256) = 64),
  bounding_box_json TEXT NOT NULL DEFAULT '{}',
  start_offset INTEGER,
  end_offset INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (page_version_id) REFERENCES dossier_page_versions(id),
  CHECK (start_offset IS NULL OR (start_offset >= 0 AND end_offset >= start_offset)),
  UNIQUE (target_kind, target_id, page_version_id, excerpt_sha256)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_anchor_target_idx
  ON dossier_source_anchors(dossier_id, target_kind, target_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_conflicts (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  conflict_kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','superseded')),
  resolution_note_encrypted TEXT CHECK (resolution_note_encrypted IS NULL OR resolution_note_encrypted LIKE 'ag1.%'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  resolved_by_account_id TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (resolved_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_conflict_members (
  conflict_id TEXT NOT NULL,
  observation_id TEXT NOT NULL,
  PRIMARY KEY (conflict_id, observation_id),
  FOREIGN KEY (conflict_id) REFERENCES dossier_conflicts(id),
  FOREIGN KEY (observation_id) REFERENCES dossier_observations(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_proceedings (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  proceeding_kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate','active','stayed','closed','rejected','superseded')),
  risk_level TEXT NOT NULL DEFAULT 'normal'
    CHECK (risk_level IN ('normal','urgent','critical')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by_account_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_proceeding_state_idx
  ON dossier_proceedings(dossier_id, status, risk_level, updated_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_proceeding_versions (
  id TEXT PRIMARY KEY,
  proceeding_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  parent_version_id TEXT,
  stage_key TEXT NOT NULL,
  authority_encrypted TEXT CHECK (authority_encrypted IS NULL OR authority_encrypted LIKE 'ag1.%'),
  reference_number_encrypted TEXT CHECK (reference_number_encrypted IS NULL OR reference_number_encrypted LIKE 'ag1.%'),
  basis_observation_ids_json TEXT NOT NULL DEFAULT '[]',
  created_by_account_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (proceeding_id) REFERENCES dossier_proceedings(id),
  FOREIGN KEY (parent_version_id) REFERENCES dossier_proceeding_versions(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
  UNIQUE (proceeding_id, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_timeline_events (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  proceeding_id TEXT,
  event_kind TEXT NOT NULL,
  occurred_on TEXT,
  date_precision TEXT NOT NULL DEFAULT 'unknown'
    CHECK (date_precision IN ('exact','day','month','year','unknown')),
  description_encrypted TEXT NOT NULL CHECK (description_encrypted LIKE 'ag1.%'),
  status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate','user_confirmed','reviewer_confirmed','rejected','superseded')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by_account_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (proceeding_id) REFERENCES dossier_proceedings(id),
  FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_event_sources (
  event_id TEXT NOT NULL,
  observation_id TEXT NOT NULL,
  PRIMARY KEY (event_id, observation_id),
  FOREIGN KEY (event_id) REFERENCES dossier_timeline_events(id),
  FOREIGN KEY (observation_id) REFERENCES dossier_observations(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_delivery_evidence (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  document_version_id TEXT NOT NULL,
  evidence_kind TEXT NOT NULL
    CHECK (evidence_kind IN ('document_date','sent_date','received_date','served_date','read_date')),
  occurred_on TEXT NOT NULL,
  method_key TEXT NOT NULL DEFAULT 'unknown',
  observation_id TEXT,
  status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate','user_confirmed','reviewer_confirmed','rejected','superseded')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (document_version_id) REFERENCES dossier_document_versions(id),
  FOREIGN KEY (observation_id) REFERENCES dossier_observations(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_deadline_candidates (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  proceeding_id TEXT,
  trigger_event_id TEXT,
  rule_version_id TEXT,
  proposed_due_on TEXT,
  literal_deadline_encrypted TEXT CHECK (literal_deadline_encrypted IS NULL OR literal_deadline_encrypted LIKE 'ag1.%'),
  uncertainty_key TEXT NOT NULL DEFAULT 'unknown',
  status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate','needs_review','confirmed','rejected','conflicted','superseded')),
  required_review_level TEXT NOT NULL DEFAULT 'R2'
    CHECK (required_review_level IN ('R2','R3')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (proceeding_id) REFERENCES dossier_proceedings(id),
  FOREIGN KEY (trigger_event_id) REFERENCES dossier_timeline_events(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_deadline_queue_idx
  ON dossier_deadline_candidates(status, required_review_level, proposed_due_on, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_deadline_confirmations (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  confirmed_due_on TEXT NOT NULL,
  rule_version_id TEXT NOT NULL,
  review_decision_id TEXT,
  confirmed_by_staff_id TEXT NOT NULL,
  qualification_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','withdrawn')),
  supersedes_confirmation_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (candidate_id) REFERENCES dossier_deadline_candidates(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (supersedes_confirmation_id) REFERENCES dossier_deadline_confirmations(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_deadline_active_confirmation_unique
  ON dossier_deadline_confirmations(candidate_id) WHERE status = 'active';

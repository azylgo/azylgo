CREATE TABLE IF NOT EXISTS dossiers (
  id TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL,
  intake_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','locked','deletion_pending','deleted')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  last_mutation_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  FOREIGN KEY (owner_account_id) REFERENCES accounts(id),
  FOREIGN KEY (intake_id) REFERENCES intake_r1_drafts(id),
  UNIQUE (owner_account_id),
  UNIQUE (intake_id),
  UNIQUE (last_mutation_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_status_updated_idx
  ON dossiers(status, updated_at, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_subjects (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  subject_kind TEXT NOT NULL
    CHECK (subject_kind IN ('primary','dependent','related')),
  relationship_key TEXT NOT NULL DEFAULT 'self',
  pii_envelope TEXT NOT NULL CHECK (pii_envelope LIKE 'ag1.%'),
  pii_key_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','superseded','removed')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  supersedes_subject_id TEXT,
  confirmed_by_account_id TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (supersedes_subject_id) REFERENCES dossier_subjects(id),
  FOREIGN KEY (confirmed_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_primary_subject_unique
  ON dossier_subjects(dossier_id) WHERE subject_kind = 'primary' AND status = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_subject_status_idx
  ON dossier_subjects(dossier_id, status, subject_kind, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_ownership_history (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  previous_account_id TEXT,
  next_account_id TEXT NOT NULL,
  reason TEXT NOT NULL
    CHECK (reason IN ('intake_created','verified_handover','manual_correction')),
  operation_id TEXT NOT NULL,
  actor_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (previous_account_id) REFERENCES accounts(id),
  FOREIGN KEY (next_account_id) REFERENCES accounts(id),
  FOREIGN KEY (actor_account_id) REFERENCES accounts(id),
  UNIQUE (dossier_id, operation_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_ownership_history_idx
  ON dossier_ownership_history(dossier_id, created_at, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS legacy_entity_links (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  source_system TEXT NOT NULL
    CHECK (source_system IN ('intake_r1','intake_documents','portal','v118','v120','v127')),
  source_kind TEXT NOT NULL,
  source_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  import_state TEXT NOT NULL DEFAULT 'linked'
    CHECK (import_state IN ('linked','hash_pending','needs_reconfirmation','manual_mapping','verified','rejected')),
  source_checksum TEXT,
  migration_run_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  UNIQUE (source_system, source_kind, source_id),
  UNIQUE (target_kind, target_id, source_system, source_kind)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS legacy_entity_dossier_idx
  ON legacy_entity_links(dossier_id, source_system, source_kind, import_state);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_migration_checkpoints (
  id TEXT PRIMARY KEY,
  run_kind TEXT NOT NULL,
  cursor_value TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running','paused','completed','failed')),
  processed_count INTEGER NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
  failure_code TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  UNIQUE (run_kind, id)
);

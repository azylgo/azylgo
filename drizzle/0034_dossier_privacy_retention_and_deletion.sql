CREATE TABLE IF NOT EXISTS dossier_consents (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  consent_kind TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('granted','withdrawn')),
  captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  withdrawn_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_consent_lookup_idx
  ON dossier_consents(dossier_id, consent_kind, captured_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_retention_policies (
  id TEXT PRIMARY KEY,
  policy_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  resource_kind TEXT NOT NULL,
  retention_days INTEGER NOT NULL CHECK (retention_days BETWEEN 0 AND 36500),
  purge_mode TEXT NOT NULL CHECK (purge_mode IN ('delete','anonymize','retain_hash')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
  effective_at TEXT,
  created_by_staff_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (policy_key, version)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_retention_active_unique
  ON dossier_retention_policies(policy_key) WHERE status = 'active';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_legal_holds (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  reason_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
  created_by_staff_id TEXT NOT NULL,
  approved_action_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (created_by_staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (approved_action_id) REFERENCES four_eye_actions(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_legal_hold_active_idx
  ON dossier_legal_holds(dossier_id, status, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_deletion_requests (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  requested_by_account_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','identity_verified','blocked_legal_hold','approved','executing','completed','cancelled','failed')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  verification_method TEXT NOT NULL DEFAULT '',
  failure_code TEXT NOT NULL DEFAULT '',
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at TEXT,
  approved_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (requested_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_active_deletion_request_unique
  ON dossier_deletion_requests(dossier_id)
  WHERE status IN ('requested','identity_verified','blocked_legal_hold','approved','executing');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_deletion_items (
  id TEXT PRIMARY KEY,
  deletion_request_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  storage_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','deleted','anonymized','retained_hold','failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  failure_code TEXT NOT NULL DEFAULT '',
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (deletion_request_id) REFERENCES dossier_deletion_requests(id),
  UNIQUE (deletion_request_id, resource_kind, resource_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_privacy_requests (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  request_kind TEXT NOT NULL CHECK (request_kind IN ('access','portability','rectification','restriction','objection')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','verifying','processing','completed','denied','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  due_at TEXT NOT NULL,
  outcome_export_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (account_id) REFERENCES accounts(id),
  FOREIGN KEY (outcome_export_id) REFERENCES dossier_exports(id)
);


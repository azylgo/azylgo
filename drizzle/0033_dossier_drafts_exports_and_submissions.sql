CREATE TABLE IF NOT EXISTS dossier_drafts (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  proceeding_id TEXT,
  draft_kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','review_requested','approved','superseded','withdrawn')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('account','staff','system')),
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (proceeding_id) REFERENCES dossier_proceedings(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_draft_state_idx
  ON dossier_drafts(dossier_id, status, updated_at, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_draft_versions (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  parent_version_id TEXT,
  language_tag TEXT NOT NULL,
  body_encrypted TEXT NOT NULL CHECK (body_encrypted LIKE 'ag1.%'),
  body_sha256 TEXT NOT NULL CHECK (length(body_sha256) = 64),
  generator_release TEXT NOT NULL DEFAULT 'human',
  source_manifest_sha256 TEXT NOT NULL CHECK (length(source_manifest_sha256) = 64),
  created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('account','staff','system')),
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (draft_id) REFERENCES dossier_drafts(id),
  FOREIGN KEY (parent_version_id) REFERENCES dossier_draft_versions(id),
  UNIQUE (draft_id, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_draft_citations (
  id TEXT PRIMARY KEY,
  draft_version_id TEXT NOT NULL,
  observation_id TEXT NOT NULL,
  source_anchor_id TEXT,
  citation_key TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (draft_version_id) REFERENCES dossier_draft_versions(id),
  FOREIGN KEY (observation_id) REFERENCES dossier_observations(id),
  FOREIGN KEY (source_anchor_id) REFERENCES dossier_source_anchors(id),
  UNIQUE (draft_version_id, position)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_exports (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  export_kind TEXT NOT NULL CHECK (export_kind IN ('case_bundle','document_pdf','draft_pdf','data_portability')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','building','ready','failed','expired','revoked')),
  requested_by_kind TEXT NOT NULL CHECK (requested_by_kind IN ('account','staff')),
  requested_by_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  expires_at TEXT NOT NULL,
  failure_code TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_export_state_idx
  ON dossier_exports(dossier_id, status, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_export_manifests (
  id TEXT PRIMARY KEY,
  export_id TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  source_revision INTEGER NOT NULL CHECK (source_revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (export_id) REFERENCES dossier_exports(id),
  UNIQUE (export_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_export_files (
  id TEXT PRIMARY KEY,
  export_id TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 536870912),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (export_id) REFERENCES dossier_exports(id),
  UNIQUE (storage_key)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_submission_records (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  proceeding_id TEXT,
  export_id TEXT NOT NULL,
  channel_key TEXT NOT NULL,
  authority_encrypted TEXT NOT NULL CHECK (authority_encrypted LIKE 'ag1.%'),
  reference_encrypted TEXT CHECK (reference_encrypted IS NULL OR reference_encrypted LIKE 'ag1.%'),
  submitted_at TEXT NOT NULL,
  submitted_by_kind TEXT NOT NULL CHECK (submitted_by_kind IN ('account','staff')),
  submitted_by_id TEXT NOT NULL,
  evidence_asset_id TEXT,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded','verified','disputed','superseded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (proceeding_id) REFERENCES dossier_proceedings(id),
  FOREIGN KEY (export_id) REFERENCES dossier_exports(id),
  FOREIGN KEY (evidence_asset_id) REFERENCES source_assets(id)
);


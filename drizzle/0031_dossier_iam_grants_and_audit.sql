CREATE TABLE IF NOT EXISTS staff_identities (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  access_subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','suspended','revoked')),
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id) REFERENCES accounts(id),
  UNIQUE (account_id),
  UNIQUE (access_subject)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_capability_assignments (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  granted_by_staff_id TEXT,
  valid_from TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  valid_until TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  FOREIGN KEY (staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (granted_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (staff_id, capability)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_capability_lookup_idx
  ON staff_capability_assignments(capability, status, valid_until, staff_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_professional_organizations (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  registration_ref TEXT NOT NULL DEFAULT '',
  jurisdiction TEXT NOT NULL DEFAULT 'PL',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','suspended','revoked')),
  verified_by_staff_id TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (verified_by_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_professional_organization_memberships (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  membership_kind TEXT NOT NULL DEFAULT 'member'
    CHECK (membership_kind IN ('member','manager')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','suspended','revoked')),
  valid_until TEXT,
  created_by_staff_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  FOREIGN KEY (organization_id) REFERENCES dossier_professional_organizations(id),
  FOREIGN KEY (staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (created_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (organization_id, staff_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_professional_membership_authority_idx
  ON dossier_professional_organization_memberships(staff_id, status, valid_until, organization_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_professional_organization_invitations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  invitee_email_hash TEXT NOT NULL CHECK (length(invitee_email_hash) = 64),
  membership_kind TEXT NOT NULL DEFAULT 'member'
    CHECK (membership_kind IN ('member','manager')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','revoked','expired')),
  invited_by_staff_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_by_staff_id TEXT,
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (organization_id) REFERENCES dossier_professional_organizations(id),
  FOREIGN KEY (invited_by_staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (accepted_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (organization_id, invitee_email_hash, status)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS professional_qualifications (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  organization_id TEXT,
  qualification_kind TEXT NOT NULL,
  review_level TEXT NOT NULL CHECK (review_level IN ('R1','R2','R3')),
  jurisdiction TEXT NOT NULL DEFAULT 'PL',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','suspended','expired','revoked')),
  evidence_ref TEXT NOT NULL DEFAULT '',
  verified_by_staff_id TEXT,
  verified_at TEXT,
  valid_until TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (organization_id) REFERENCES dossier_professional_organizations(id),
  FOREIGN KEY (verified_by_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qualification_staff_level_idx
  ON professional_qualifications(staff_id, review_level, status, valid_until);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grants (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  grantee_kind TEXT NOT NULL CHECK (grantee_kind IN ('account','staff','organization')),
  grantee_id TEXT NOT NULL,
  purpose_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','revoked','expired')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  granted_by_account_id TEXT NOT NULL,
  valid_from TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  valid_until TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (granted_by_account_id) REFERENCES accounts(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_grant_authority_idx
  ON dossier_grants(dossier_id, grantee_kind, grantee_id, status, valid_until);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_grant_scopes (
  grant_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL DEFAULT '*',
  action TEXT NOT NULL,
  PRIMARY KEY (grant_id, resource_kind, resource_id, action),
  FOREIGN KEY (grant_id) REFERENCES dossier_grants(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_queue_assignments (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  queue_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','revoked')),
  valid_until TEXT,
  assigned_by_staff_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (assigned_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (dossier_id, staff_id, queue_key)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_jit_access (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  purpose_key TEXT NOT NULL,
  requested_resource_kind TEXT NOT NULL,
  requested_resource_id TEXT NOT NULL DEFAULT '*',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied','expired','revoked')),
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_by_staff_id TEXT,
  approved_at TEXT,
  valid_until TEXT,
  revoked_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (approved_by_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_jit_authority_idx
  ON dossier_jit_access(dossier_id, staff_id, status, valid_until);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS four_eye_actions (
  id TEXT PRIMARY KEY,
  action_kind TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  requested_by_staff_id TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (length(request_hash) = 64),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','executed','expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  executed_at TEXT,
  FOREIGN KEY (requested_by_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS four_eye_approvals (
  id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL,
  approved_by_staff_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  reason_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (action_id) REFERENCES four_eye_actions(id),
  FOREIGN KEY (approved_by_staff_id) REFERENCES staff_identities(id),
  UNIQUE (action_id, approved_by_staff_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_api_idempotency (
  id TEXT PRIMARY KEY,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('account','staff','service')),
  actor_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (length(request_hash) = 64),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
  response_status INTEGER,
  response_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  UNIQUE (actor_kind, actor_id, operation, idempotency_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_idempotency_expiry_idx
  ON dossier_api_idempotency(status, expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_audit_events (
  id TEXT PRIMARY KEY,
  dossier_id TEXT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('account','staff','service','system')),
  actor_id TEXT NOT NULL,
  capability TEXT NOT NULL DEFAULT '',
  purpose_key TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT,
  target_version INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed','denied','succeeded','failed')),
  request_id TEXT NOT NULL,
  idempotency_key TEXT,
  approval_id TEXT,
  jit_access_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  previous_hash TEXT,
  event_hash TEXT NOT NULL CHECK (length(event_hash) = 64),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  UNIQUE (event_hash)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_audit_timeline_idx
  ON dossier_audit_events(dossier_id, created_at, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_audit_request_idx
  ON dossier_audit_events(request_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_content_access_events (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  audit_event_id TEXT NOT NULL,
  access_kind TEXT NOT NULL CHECK (access_kind IN ('list','read','preview','download','export','search_reveal')),
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  purpose_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (audit_event_id) REFERENCES dossier_audit_events(id),
  UNIQUE (audit_event_id)
);

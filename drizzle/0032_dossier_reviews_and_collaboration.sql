CREATE TABLE IF NOT EXISTS dossier_review_items (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  review_kind TEXT NOT NULL
    CHECK (review_kind IN ('document','observation','deadline','draft','export','privacy','quality')),
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_version INTEGER,
  required_review_level TEXT NOT NULL DEFAULT 'R1'
    CHECK (required_review_level IN ('R1','R2','R3')),
  priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','claimed','decided','cancelled','superseded')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  due_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  UNIQUE (review_kind, target_kind, target_id, target_version)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_review_queue_idx
  ON dossier_review_items(status, required_review_level, priority, due_at, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_review_claims (
  id TEXT PRIMARY KEY,
  review_item_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  lease_token_hash TEXT NOT NULL CHECK (length(lease_token_hash) = 64),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','released','expired','completed')),
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_expires_at TEXT NOT NULL,
  released_at TEXT,
  FOREIGN KEY (review_item_id) REFERENCES dossier_review_items(id),
  FOREIGN KEY (staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_review_active_claim_unique
  ON dossier_review_claims(review_item_id) WHERE status = 'active';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_review_decisions (
  id TEXT PRIMARY KEY,
  review_item_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  claim_id TEXT,
  reviewer_staff_id TEXT NOT NULL,
  qualification_id TEXT NOT NULL,
  decision TEXT NOT NULL
    CHECK (decision IN ('approved','changes_requested','rejected','escalated')),
  reason_key TEXT NOT NULL,
  note_encrypted TEXT CHECK (note_encrypted IS NULL OR note_encrypted LIKE 'ag1.%'),
  target_hash TEXT NOT NULL CHECK (length(target_hash) = 64),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (review_item_id) REFERENCES dossier_review_items(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (claim_id) REFERENCES dossier_review_claims(id),
  FOREIGN KEY (reviewer_staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (qualification_id) REFERENCES professional_qualifications(id),
  UNIQUE (review_item_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_review_corrections (
  id TEXT PRIMARY KEY,
  review_decision_id TEXT NOT NULL,
  dossier_id TEXT NOT NULL,
  correction_kind TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_hash TEXT NOT NULL CHECK (length(before_hash) = 64),
  after_value_encrypted TEXT NOT NULL CHECK (after_value_encrypted LIKE 'ag1.%'),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (review_decision_id) REFERENCES dossier_review_decisions(id),
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_second_reviews (
  id TEXT PRIMARY KEY,
  first_decision_id TEXT NOT NULL,
  second_reviewer_staff_id TEXT NOT NULL,
  qualification_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected','escalated')),
  reason_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (first_decision_id) REFERENCES dossier_review_decisions(id),
  FOREIGN KEY (second_reviewer_staff_id) REFERENCES staff_identities(id),
  FOREIGN KEY (qualification_id) REFERENCES professional_qualifications(id),
  UNIQUE (first_decision_id),
  CHECK (second_reviewer_staff_id <> '')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_tasks (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  task_kind TEXT NOT NULL,
  title_encrypted TEXT NOT NULL CHECK (title_encrypted LIKE 'ag1.%'),
  description_encrypted TEXT CHECK (description_encrypted IS NULL OR description_encrypted LIKE 'ag1.%'),
  assignee_kind TEXT NOT NULL DEFAULT 'account'
    CHECK (assignee_kind IN ('account','staff','queue')),
  assignee_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','in_progress','completed','cancelled','superseded')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low','normal','high','urgent')),
  due_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('account','staff','system')),
  created_by_id TEXT NOT NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_task_worklist_idx
  ON dossier_tasks(dossier_id, status, due_at, priority, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_information_requests (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  review_item_id TEXT,
  requested_by_staff_id TEXT NOT NULL,
  request_encrypted TEXT NOT NULL CHECK (request_encrypted LIKE 'ag1.%'),
  response_encrypted TEXT CHECK (response_encrypted IS NULL OR response_encrypted LIKE 'ag1.%'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  answered_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id),
  FOREIGN KEY (review_item_id) REFERENCES dossier_review_items(id),
  FOREIGN KEY (requested_by_staff_id) REFERENCES staff_identities(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_comments (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  thread_kind TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('account','staff')),
  author_id TEXT NOT NULL,
  body_encrypted TEXT NOT NULL CHECK (body_encrypted LIKE 'ag1.%'),
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','redacted','removed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  redacted_at TEXT,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_notifications (
  id TEXT PRIMARY KEY,
  dossier_id TEXT NOT NULL,
  recipient_kind TEXT NOT NULL CHECK (recipient_kind IN ('account','staff')),
  recipient_id TEXT NOT NULL,
  notification_kind TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  delivery_status TEXT NOT NULL DEFAULT 'in_app'
    CHECK (delivery_status IN ('in_app','queued','sent','failed','suppressed')),
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dossier_id) REFERENCES dossiers(id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_notification_inbox_idx
  ON dossier_notifications(recipient_kind, recipient_id, read_at, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_account_preferences (
  account_id TEXT PRIMARY KEY,
  language_tag TEXT NOT NULL DEFAULT 'pl',
  secondary_language_tag TEXT,
  translation_mode TEXT NOT NULL DEFAULT 'side_by_side'
    CHECK (translation_mode IN ('original','side_by_side','translated')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);

DROP INDEX IF EXISTS detention_session_user_idx;
--> statement-breakpoint
DROP INDEX IF EXISTS detention_session_expiry_idx;
--> statement-breakpoint
ALTER TABLE detention_session_leases RENAME TO detention_session_leases_30s;
--> statement-breakpoint
CREATE TABLE detention_session_leases (
  auth_session_id TEXT PRIMARY KEY,
  auth_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','expired','released')),
  activated_at_ms INTEGER NOT NULL,
  last_confirmed_activity_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  last_event_sequence INTEGER NOT NULL DEFAULT 0,
  last_event_kind TEXT,
  expired_at_ms INTEGER,
  released_at_ms INTEGER,
  updated_at_ms INTEGER NOT NULL,
  CHECK (expires_at_ms = last_confirmed_activity_at_ms + 120000),
  CHECK (last_event_sequence >= 0),
  CHECK (
    last_event_kind IS NULL
    OR last_event_kind IN ('pointerdown','keydown','touchstart','input')
  )
);
--> statement-breakpoint
INSERT INTO detention_session_leases (
  auth_session_id, auth_user_id, status, activated_at_ms,
  last_confirmed_activity_at_ms, expires_at_ms, last_event_sequence,
  last_event_kind, expired_at_ms, released_at_ms, updated_at_ms
)
SELECT
  auth_session_id, auth_user_id, status, activated_at_ms,
  last_confirmed_activity_at_ms, last_confirmed_activity_at_ms + 120000,
  last_event_sequence, last_event_kind, expired_at_ms, released_at_ms, updated_at_ms
FROM detention_session_leases_30s;
--> statement-breakpoint
DROP TABLE detention_session_leases_30s;
--> statement-breakpoint
CREATE INDEX detention_session_user_idx
  ON detention_session_leases(auth_user_id, status, updated_at_ms);
--> statement-breakpoint
CREATE INDEX detention_session_expiry_idx
  ON detention_session_leases(status, expires_at_ms);


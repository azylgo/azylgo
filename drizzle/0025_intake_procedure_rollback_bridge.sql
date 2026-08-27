-- Compatibility marker for Worker-only rollback across the independent
-- procedure axis. A pre-0023 Worker still increments version while writing
-- only protection_accepted; the next v1 Worker can therefore recognize that
-- later legacy write instead of reviving a stale procedure_status.

ALTER TABLE intake_r1_drafts ADD COLUMN procedure_status_version INTEGER
  CHECK (procedure_status_version IS NULL OR procedure_status_version >= 1);
--> statement-breakpoint
UPDATE intake_r1_drafts
SET procedure_status_version = version
WHERE procedure_status_version IS NULL
  AND procedure_status IS NOT NULL
  AND procedure_status IS protection_accepted;
--> statement-breakpoint
INSERT OR IGNORE INTO intake_r1_schema_migrations(version) VALUES (4);

-- Additive-only compatibility bridge. The legacy protection_accepted column
-- keeps its original yes/no CHECK; procedure_status carries the independent
-- current-procedure answer and can also represent unknown.

ALTER TABLE intake_r1_drafts ADD COLUMN procedure_status TEXT
  CHECK (procedure_status IS NULL OR procedure_status IN ('yes','no','unknown'));
--> statement-breakpoint
UPDATE intake_r1_drafts
SET procedure_status = protection_accepted
WHERE procedure_status IS NULL AND protection_accepted IS NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO intake_r1_schema_migrations(version) VALUES (3);

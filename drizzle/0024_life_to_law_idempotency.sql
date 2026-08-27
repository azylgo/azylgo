-- Durable client mutation identity for Life-to-Law creation and updates.
-- Existing rows remain valid; every new mutation records its UUID in the
-- session head and immutable revision written in the same D1 batch.

ALTER TABLE life_to_law_sessions ADD COLUMN last_mutation_id TEXT;
--> statement-breakpoint
ALTER TABLE life_to_law_revisions ADD COLUMN current_question INTEGER;
--> statement-breakpoint
ALTER TABLE life_to_law_revisions ADD COLUMN mutation_id TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS life_to_law_revision_mutation_unique
  ON life_to_law_revisions(account_id, mutation_id)
  WHERE mutation_id IS NOT NULL;

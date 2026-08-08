CREATE TABLE `v127_legal_drafts` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `kind` text NOT NULL,
  `status` text DEFAULT 'draft' NOT NULL,
  `fields_json` text DEFAULT '{}' NOT NULL,
  `rendered_text` text DEFAULT '' NOT NULL,
  `source_ids_json` text DEFAULT '[]' NOT NULL,
  `decision_note` text DEFAULT '' NOT NULL,
  `created_by_account_id` text NOT NULL,
  `reviewed_by_account_id` text,
  `reviewed_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`reviewed_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v127_legal_draft_kind_check` CHECK (`kind` IN ('address_change')),
  CONSTRAINT `v127_legal_draft_status_check`
    CHECK (`status` IN ('draft','pending_review','changes_requested','reviewed'))
);
--> statement-breakpoint
CREATE INDEX `v127_legal_draft_profile_idx`
  ON `v127_legal_drafts` (`profile_id`,`updated_at`);

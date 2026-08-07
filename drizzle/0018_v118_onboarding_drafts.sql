CREATE TABLE `v118_onboarding_drafts` (
  `account_id` text PRIMARY KEY NOT NULL,
  `payload_json` text DEFAULT '{}' NOT NULL,
  `current_step` text DEFAULT 'urgent' NOT NULL,
  `status` text DEFAULT 'draft' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_onboarding_draft_status_check` CHECK (`status` IN ('draft','completed'))
);
--> statement-breakpoint
CREATE INDEX `v118_onboarding_draft_status_idx` ON `v118_onboarding_drafts` (`status`,`updated_at`);

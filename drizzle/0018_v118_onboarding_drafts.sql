CREATE TABLE `v118_account_preferences` (
  `account_id` text PRIMARY KEY NOT NULL,
  `preferred_locale` text DEFAULT 'pl' NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_account_preferred_locale_check`
    CHECK (`preferred_locale` IN ('pl','ru','uk','ar','fa','ps','ur'))
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE `v118_representative_configurations` (
  `account_id` text PRIMARY KEY NOT NULL,
  `profile_kind` text NOT NULL,
  `verification_status` text DEFAULT 'self_declared' NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_representative_profile_kind_check`
    CHECK (`profile_kind` IN ('ordinary_helper','authorized_representative','lawyer')),
  CONSTRAINT `v118_representative_verification_status_check`
    CHECK (`verification_status` IN ('self_declared','verified','suspended'))
);

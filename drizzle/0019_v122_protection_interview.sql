CREATE TABLE `v122_protection_interviews` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `profile_id` text NOT NULL,
  `locale` text DEFAULT 'pl' NOT NULL,
  `status` text DEFAULT 'draft' NOT NULL,
  `current_step` text DEFAULT 'safety_now' NOT NULL,
  `answers_json` text DEFAULT '{}' NOT NULL,
  `summary_json` text DEFAULT '{}' NOT NULL,
  `case_id` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `completed_at` text,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`),
  CONSTRAINT `v122_protection_interview_locale_check` CHECK (`locale` IN ('pl','ru','uk','ar','fa','ps','ur')),
  CONSTRAINT `v122_protection_interview_status_check` CHECK (`status` IN ('draft','completed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v122_protection_interview_account_profile_unique` ON `v122_protection_interviews` (`account_id`,`profile_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `v122_protection_interview_profile_unique` ON `v122_protection_interviews` (`profile_id`);
--> statement-breakpoint
CREATE INDEX `v122_protection_interview_status_idx` ON `v122_protection_interviews` (`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX `v122_protection_interview_case_idx` ON `v122_protection_interviews` (`case_id`,`updated_at`);

ALTER TABLE `case_reminders` ADD `source_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `case_reminder_source_unique` ON `case_reminders` (`case_id`,`source_key`) WHERE "case_reminders"."source_key" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `portal_cases` ADD `deadline_status` text DEFAULT 'unverified' NOT NULL CHECK (`deadline_status` IN ('unverified', 'verified'));--> statement-breakpoint
ALTER TABLE `portal_cases` ADD `deadline_source` text CHECK (`deadline_source` IS NULL OR `deadline_source` IN ('instruction', 'delivery_proof', 'court_order', 'official_letter', 'representative_confirmation', 'other'));--> statement-breakpoint
ALTER TABLE `portal_cases` ADD `deadline_verified_at` text;--> statement-breakpoint
ALTER TABLE `portal_cases` ADD `deadline_verified_by_account_id` text REFERENCES `accounts`(`id`);--> statement-breakpoint
CREATE INDEX `case_verified_deadline_idx` ON `portal_cases` (`deadline_status`,`deadline_date`,`status`);


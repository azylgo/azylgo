ALTER TABLE `person_profiles` ADD `current_location` text DEFAULT 'unknown' NOT NULL CHECK (`current_location` IN ('unknown', 'at_liberty', 'detained'));--> statement-breakpoint
ALTER TABLE `person_profiles` ADD `protection_status` text DEFAULT 'unknown' NOT NULL CHECK (`protection_status` IN ('unknown', 'in_procedure', 'not_in_procedure'));--> statement-breakpoint
ALTER TABLE `person_profiles` ADD `context_updated_at` text;--> statement-breakpoint
CREATE TABLE `profile_context_history` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`current_location` text NOT NULL,
	`protection_status` text NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`changed_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`changed_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "profile_context_location_check" CHECK("profile_context_history"."current_location" IN ('at_liberty', 'detained')),
	CONSTRAINT "profile_context_protection_check" CHECK("profile_context_history"."protection_status" IN ('in_procedure', 'not_in_procedure')),
	CONSTRAINT "profile_context_source_check" CHECK("profile_context_history"."source" IN ('onboarding', 'manual'))
);--> statement-breakpoint
CREATE INDEX `profile_context_history_idx` ON `profile_context_history` (`profile_id`,`created_at`);


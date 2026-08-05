CREATE TABLE `profile_intakes` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`current_location` text NOT NULL,
	`protection_status` text NOT NULL,
	`known_deadline` text,
	`notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`created_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "profile_intake_location_check" CHECK("profile_intakes"."current_location" IN ('at_liberty', 'detained')),
	CONSTRAINT "profile_intake_protection_check" CHECK("profile_intakes"."protection_status" IN ('in_procedure', 'not_in_procedure')),
	CONSTRAINT "profile_intake_status_check" CHECK("profile_intakes"."status" IN ('processing', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `profile_intake_profile_idx` ON `profile_intakes` (`profile_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `profile_problem_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`problem_key` text NOT NULL,
	`case_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_problem_unique` ON `profile_problem_cases` (`profile_id`,`problem_key`);--> statement-breakpoint
CREATE INDEX `profile_problem_case_idx` ON `profile_problem_cases` (`case_id`);--> statement-breakpoint
CREATE TABLE `profile_intake_items` (
	`id` text PRIMARY KEY NOT NULL,
	`intake_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`problem_key` text NOT NULL,
	`case_id` text NOT NULL,
	`priority` text NOT NULL,
	`reused_existing` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`intake_id`) REFERENCES `profile_intakes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "profile_intake_item_priority_check" CHECK("profile_intake_items"."priority" IN ('critical', 'urgent', 'normal', 'low'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_intake_problem_unique` ON `profile_intake_items` (`intake_id`,`problem_key`);--> statement-breakpoint
CREATE INDEX `profile_intake_item_problem_idx` ON `profile_intake_items` (`profile_id`,`problem_key`,`created_at`);


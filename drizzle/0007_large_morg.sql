CREATE TABLE `case_interviews` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`template_key` text NOT NULL,
	`template_version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`current_section` text NOT NULL,
	`answers_json` text DEFAULT '{}' NOT NULL,
	`missing_keys_json` text DEFAULT '[]' NOT NULL,
	`next_step_keys_json` text DEFAULT '[]' NOT NULL,
	`urgent_signals_json` text DEFAULT '[]' NOT NULL,
	`created_by_account_id` text NOT NULL,
	`updated_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_interview_status_check" CHECK("case_interviews"."status" IN ('draft', 'completed')),
	CONSTRAINT "case_interview_template_check" CHECK("case_interviews"."template_key" IN ('negative_decision', 'detention', 'deportation', 'asylum_access', 'health', 'safety', 'housing', 'payments', 'documents', 'correspondence', 'general'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `case_interview_case_unique` ON `case_interviews` (`case_id`);--> statement-breakpoint
CREATE INDEX `case_interview_status_idx` ON `case_interviews` (`status`,`updated_at`);

CREATE TABLE `case_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`due_date` text,
	`created_by_account_id` text NOT NULL,
	`assigned_to_account_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_task_status_check" CHECK("case_tasks"."status" IN ('open', 'done'))
);
--> statement-breakpoint
CREATE INDEX `task_case_status_idx` ON `case_tasks` (`case_id`,`status`);--> statement-breakpoint
CREATE INDEX `task_due_status_idx` ON `case_tasks` (`due_date`,`status`);--> statement-breakpoint
CREATE TABLE `portal_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`case_type` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`deadline_date` text,
	`deadline_basis` text,
	`institution` text,
	`case_number` text,
	`summary` text DEFAULT '' NOT NULL,
	`created_by_account_id` text NOT NULL,
	`assigned_to_account_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`closed_at` text,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "portal_case_status_check" CHECK("portal_cases"."status" IN ('new', 'active', 'waiting_person', 'waiting_authority', 'needs_lawyer', 'completed', 'archived')),
	CONSTRAINT "portal_case_priority_check" CHECK("portal_cases"."priority" IN ('critical', 'urgent', 'normal', 'low'))
);
--> statement-breakpoint
CREATE INDEX `case_profile_status_idx` ON `portal_cases` (`profile_id`,`status`);--> statement-breakpoint
CREATE INDEX `case_deadline_status_idx` ON `portal_cases` (`deadline_date`,`status`);--> statement-breakpoint
CREATE INDEX `case_assignee_idx` ON `portal_cases` (`assigned_to_account_id`,`status`);

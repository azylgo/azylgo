CREATE TABLE `organization_case_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`case_id` text NOT NULL,
	`assigned_to_account_id` text,
	`assigned_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_case_assignment_unique` ON `organization_case_assignments` (`organization_id`,`case_id`);--> statement-breakpoint
CREATE INDEX `organization_case_assignment_queue_idx` ON `organization_case_assignments` (`organization_id`,`assigned_to_account_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `organization_case_assignment_case_idx` ON `organization_case_assignments` (`case_id`,`organization_id`);

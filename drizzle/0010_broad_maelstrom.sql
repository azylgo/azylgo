CREATE TABLE `account_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`case_id` text NOT NULL,
	`source_key` text NOT NULL,
	`kind` text NOT NULL,
	`due_on` text,
	`read_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "account_notification_kind_check" CHECK("account_notifications"."kind" IN ('reminder_due', 'task_due', 'deadline_unverified'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_notification_source_unique` ON `account_notifications` (`account_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `account_notification_inbox_idx` ON `account_notifications` (`account_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `account_notification_case_idx` ON `account_notifications` (`case_id`,`created_at`);

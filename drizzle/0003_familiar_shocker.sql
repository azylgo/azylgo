CREATE TABLE `case_module_results` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`module_type` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`result_json` text NOT NULL,
	`created_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_module_result_type_check" CHECK("case_module_results"."module_type" IN ('payments', 'negative_decision', 'detention', 'complex', 'correspondence'))
);
--> statement-breakpoint
CREATE INDEX `case_module_result_case_idx` ON `case_module_results` (`case_id`,`created_at`);

CREATE TABLE `case_document_analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`case_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`provider` text DEFAULT '' NOT NULL,
	`extracted_object_key` text,
	`detected_type` text DEFAULT '' NOT NULL,
	`detected_title` text DEFAULT '' NOT NULL,
	`authority` text DEFAULT '' NOT NULL,
	`case_number` text DEFAULT '' NOT NULL,
	`document_date` text,
	`deadline_text` text DEFAULT '' NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`text_preview` text DEFAULT '' NOT NULL,
	`missing_page_warnings_json` text DEFAULT '[]' NOT NULL,
	`important_dates_json` text DEFAULT '[]' NOT NULL,
	`warnings_json` text DEFAULT '[]' NOT NULL,
	`failure_reason` text DEFAULT '' NOT NULL,
	`requested_by_account_id` text NOT NULL,
	`analyzed_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `case_documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_document_analysis_status_check" CHECK("case_document_analyses"."status" IN ('pending', 'processing', 'ready', 'needs_review', 'failed', 'unavailable'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `case_document_analysis_document_unique` ON `case_document_analyses` (`document_id`);--> statement-breakpoint
CREATE INDEX `case_document_analysis_case_idx` ON `case_document_analyses` (`case_id`,`status`);

ALTER TABLE `case_documents` ADD COLUMN `digest` text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE `case_documents` ADD COLUMN `object_version` text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE `v118_profile_documents` ADD COLUMN `object_version` text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE `v118_profile_documents` ADD COLUMN `analysis_requested_by_account_id` text REFERENCES `accounts`(`id`);
--> statement-breakpoint
ALTER TABLE `case_document_analyses` ADD COLUMN `extracted_object_version` text;
--> statement-breakpoint
ALTER TABLE `case_document_analyses` ADD COLUMN `extracted_digest` text;
--> statement-breakpoint
ALTER TABLE `v118_profile_documents` ADD COLUMN `extracted_object_version` text;
--> statement-breakpoint
ALTER TABLE `v118_profile_documents` ADD COLUMN `extracted_digest` text;
--> statement-breakpoint
CREATE TABLE `private_ai_analysis_attempts` (
  `id` text PRIMARY KEY NOT NULL,
  `kind` text NOT NULL CHECK (`kind` IN ('case', 'v118')),
  `document_id` text NOT NULL,
  `workflow_token` text NOT NULL,
  `operation` text NOT NULL CHECK (`operation` IN ('ocr-layout', 'extract-facts')),
  `attempt_number` integer NOT NULL CHECK (`attempt_number` >= 1),
  `job_id` text NOT NULL,
  `attempt_id` text NOT NULL UNIQUE,
  `idempotency_key` text NOT NULL UNIQUE,
  `manifest_id` text NOT NULL DEFAULT '',
  `input_digest` text NOT NULL DEFAULT '',
  `source_digest` text NOT NULL DEFAULT '',
  `source_version_id` text NOT NULL DEFAULT '',
  `status` text NOT NULL DEFAULT 'active' CHECK (`status` IN ('active', 'retryable_terminal', 'published', 'failed')),
  `error_code` text NOT NULL DEFAULT '',
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  UNIQUE (`kind`, `document_id`, `workflow_token`, `operation`, `attempt_number`)
);
--> statement-breakpoint
CREATE INDEX `private_ai_attempt_active_idx`
  ON `private_ai_analysis_attempts` (`kind`, `document_id`, `workflow_token`, `operation`, `status`, `attempt_number`);
--> statement-breakpoint
CREATE TABLE `private_ai_analysis_receipts` (
  `id` text PRIMARY KEY NOT NULL,
  `kind` text NOT NULL CHECK (`kind` IN ('case', 'v118')),
  `document_id` text NOT NULL,
  `workflow_token` text NOT NULL,
  `operation` text NOT NULL CHECK (`operation` IN ('ocr-layout', 'extract-facts')),
  `attempt_number` integer NOT NULL CHECK (`attempt_number` >= 1),
  `job_id` text NOT NULL,
  `attempt_id` text NOT NULL,
  `manifest_id` text NOT NULL,
  `input_digest` text NOT NULL,
  `result_digest` text NOT NULL,
  `source_digest` text NOT NULL,
  `source_version_id` text NOT NULL,
  `claims_json` text NOT NULL,
  `unknowns_json` text NOT NULL,
  `extracted_object_key` text,
  `extracted_object_version` text,
  `extracted_digest` text,
  `published_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `ack_started_at` text,
  `ack_attempts` integer DEFAULT 0 NOT NULL,
  `ack_last_error` text DEFAULT '' NOT NULL,
  `ack_terminal_at` text,
  `ack_terminal_code` text DEFAULT '' NOT NULL,
  `acked_at` text,
  UNIQUE (`kind`, `document_id`, `workflow_token`, `operation`),
  UNIQUE (`job_id`)
);
--> statement-breakpoint
CREATE INDEX `private_ai_receipt_document_idx`
  ON `private_ai_analysis_receipts` (`kind`, `document_id`, `published_at`);
--> statement-breakpoint
CREATE INDEX `private_ai_receipt_ack_pending_idx`
  ON `private_ai_analysis_receipts` (`acked_at`, `ack_terminal_at`, `published_at`, `ack_attempts`);
--> statement-breakpoint
CREATE TABLE `private_ai_r2_cleanup_outbox` (
  `id` text PRIMARY KEY NOT NULL,
  `object_key` text NOT NULL,
  `kind` text NOT NULL CHECK (`kind` IN ('case', 'v118')),
  `document_id` text NOT NULL,
  `workflow_token` text NOT NULL,
  `reason` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL CHECK (`status` IN ('pending', 'done')),
  `attempts` integer DEFAULT 0 NOT NULL,
  `last_error` text DEFAULT '' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `completed_at` text,
  UNIQUE (`object_key`)
);
--> statement-breakpoint
CREATE INDEX `private_ai_r2_cleanup_pending_idx`
  ON `private_ai_r2_cleanup_outbox` (`status`, `attempts`, `created_at`);

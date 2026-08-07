CREATE TABLE `v118_profile_onboardings` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `profile_id` text NOT NULL,
  `status` text DEFAULT 'draft' NOT NULL,
  `current_step` text DEFAULT 'birth_date' NOT NULL,
  `birth_date` text NOT NULL,
  `nationality` text NOT NULL,
  `location` text DEFAULT 'unknown' NOT NULL,
  `application_status` text DEFAULT 'unknown' NOT NULL,
  `protection_stage` text DEFAULT 'unknown' NOT NULL,
  `accommodation` text DEFAULT 'unknown' NOT NULL,
  `benefit_status` text DEFAULT 'not_applicable' NOT NULL,
  `household_size` integer,
  `lawyer_status` text DEFAULT 'unknown' NOT NULL,
  `lawyer_details` text DEFAULT '' NOT NULL,
  `urgent_flags_json` text DEFAULT '[]' NOT NULL,
  `id_document_status` text DEFAULT 'unknown' NOT NULL,
  `completed_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  CONSTRAINT `v118_onboarding_status_check` CHECK (`status` IN ('draft', 'completed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_onboarding_account_unique` ON `v118_profile_onboardings` (`account_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_onboarding_profile_unique` ON `v118_profile_onboardings` (`profile_id`);
--> statement-breakpoint
CREATE TABLE `v118_profile_observations` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `observation_key` text NOT NULL,
  `value_json` text NOT NULL,
  `source_type` text NOT NULL,
  `source_id` text,
  `confidence` text NOT NULL,
  `review_level` text NOT NULL,
  `verification_status` text DEFAULT 'unverified' NOT NULL,
  `superseded_at` text,
  `created_by_account_id` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_observation_source_check` CHECK (`source_type` IN ('user', 'document', 'ocr', 'system', 'reviewer')),
  CONSTRAINT `v118_observation_confidence_check` CHECK (`confidence` IN ('unknown', 'low', 'medium', 'high', 'verified')),
  CONSTRAINT `v118_observation_review_check` CHECK (`review_level` IN ('R1', 'R2', 'R3')),
  CONSTRAINT `v118_observation_verification_check` CHECK (`verification_status` IN ('unverified', 'confirmed', 'rejected', 'conflict'))
);
--> statement-breakpoint
CREATE INDEX `v118_observation_profile_key_idx` ON `v118_profile_observations` (`profile_id`,`observation_key`,`superseded_at`,`created_at`);
--> statement-breakpoint
CREATE TABLE `v118_proceeding_candidates` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `candidate_key` text NOT NULL,
  `kind` text NOT NULL,
  `stage` text NOT NULL,
  `confidence` text NOT NULL,
  `review_level` text NOT NULL,
  `status` text DEFAULT 'candidate' NOT NULL,
  `reason_keys_json` text DEFAULT '[]' NOT NULL,
  `source_type` text DEFAULT 'onboarding' NOT NULL,
  `source_id` text,
  `created_by_account_id` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_candidate_confidence_check` CHECK (`confidence` IN ('unknown', 'low', 'medium', 'high', 'verified')),
  CONSTRAINT `v118_candidate_review_check` CHECK (`review_level` IN ('R1', 'R2', 'R3')),
  CONSTRAINT `v118_candidate_status_check` CHECK (`status` IN ('candidate', 'confirmed', 'rejected', 'superseded')),
  CONSTRAINT `v118_candidate_source_check` CHECK (`source_type` IN ('onboarding', 'document', 'reviewer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_candidate_profile_key_unique` ON `v118_proceeding_candidates` (`profile_id`,`candidate_key`);
--> statement-breakpoint
CREATE INDEX `v118_candidate_profile_status_idx` ON `v118_proceeding_candidates` (`profile_id`,`status`,`updated_at`);
--> statement-breakpoint
CREATE TABLE `v118_review_items` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `source_key` text NOT NULL,
  `kind` text NOT NULL,
  `review_level` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL,
  `payload_json` text DEFAULT '{}' NOT NULL,
  `decision_note` text DEFAULT '' NOT NULL,
  `created_by_account_id` text NOT NULL,
  `reviewed_by_account_id` text,
  `reviewed_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`reviewed_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_review_level_check` CHECK (`review_level` IN ('R1', 'R2', 'R3')),
  CONSTRAINT `v118_review_status_check` CHECK (`status` IN ('pending', 'confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_review_profile_source_unique` ON `v118_review_items` (`profile_id`,`source_key`);
--> statement-breakpoint
CREATE INDEX `v118_review_queue_idx` ON `v118_review_items` (`status`,`review_level`,`created_at`);
--> statement-breakpoint
CREATE TABLE `v118_upload_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `account_id` text NOT NULL,
  `status` text DEFAULT 'active' NOT NULL,
  `file_count` integer DEFAULT 0 NOT NULL,
  `total_bytes` integer DEFAULT 0 NOT NULL,
  `expires_at` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_upload_status_check` CHECK (`status` IN ('active', 'completed', 'expired', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX `v118_upload_profile_idx` ON `v118_upload_sessions` (`profile_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `v118_profile_documents` (
  `id` text PRIMARY KEY NOT NULL,
  `session_id` text NOT NULL,
  `profile_id` text NOT NULL,
  `object_key` text NOT NULL,
  `original_filename` text NOT NULL,
  `content_type` text NOT NULL,
  `size_bytes` integer NOT NULL,
  `digest` text NOT NULL,
  `duplicate_of_document_id` text,
  `sequence_index` integer NOT NULL,
  `upload_status` text DEFAULT 'stored' NOT NULL,
  `analysis_status` text DEFAULT 'not_started' NOT NULL,
  `analysis_provider` text DEFAULT '' NOT NULL,
  `detected_type` text DEFAULT '' NOT NULL,
  `detected_title` text DEFAULT '' NOT NULL,
  `authority` text DEFAULT '' NOT NULL,
  `case_number` text DEFAULT '' NOT NULL,
  `document_date` text,
  `deadline_text` text DEFAULT '' NOT NULL,
  `summary` text DEFAULT '' NOT NULL,
  `missing_page_warnings_json` text DEFAULT '[]' NOT NULL,
  `important_dates_json` text DEFAULT '[]' NOT NULL,
  `warnings_json` text DEFAULT '[]' NOT NULL,
  `extracted_object_key` text,
  `failure_reason` text DEFAULT '' NOT NULL,
  `uploaded_by_account_id` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `deleted_at` text,
  FOREIGN KEY (`session_id`) REFERENCES `v118_upload_sessions`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`duplicate_of_document_id`) REFERENCES `v118_profile_documents`(`id`),
  FOREIGN KEY (`uploaded_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_document_upload_status_check` CHECK (`upload_status` IN ('stored', 'failed', 'deleted')),
  CONSTRAINT `v118_document_analysis_status_check` CHECK (`analysis_status` IN ('not_started', 'processing', 'needs_review', 'failed', 'unavailable'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_document_object_unique` ON `v118_profile_documents` (`object_key`);
--> statement-breakpoint
CREATE INDEX `v118_document_profile_idx` ON `v118_profile_documents` (`profile_id`,`deleted_at`,`created_at`);
--> statement-breakpoint
CREATE INDEX `v118_document_digest_idx` ON `v118_profile_documents` (`profile_id`,`digest`,`deleted_at`);
--> statement-breakpoint
CREATE TABLE `v118_audit_events` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `profile_id` text,
  `action` text NOT NULL,
  `object_id` text,
  `metadata_json` text DEFAULT '{}' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`)
);

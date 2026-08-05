CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`display_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_email_unique` ON `accounts` (`email`);--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text,
	`actor_account_id` text NOT NULL,
	`action` text NOT NULL,
	`target_id` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_profile_idx` ON `audit_events` (`profile_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `authorization_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`grant_id` text NOT NULL,
	`object_key` text NOT NULL,
	`original_filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`uploaded_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`grant_id`) REFERENCES `profile_access_grants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `authorization_object_key_unique` ON `authorization_documents` (`object_key`);--> statement-breakpoint
CREATE TABLE `code_lookup_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`success` integer DEFAULT false NOT NULL,
	`attempted_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `code_attempt_idx` ON `code_lookup_attempts` (`account_id`,`attempted_at`);--> statement-breakpoint
CREATE TABLE `person_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`full_name` text NOT NULL,
	`birth_date` text NOT NULL,
	`nationality` text NOT NULL,
	`identifier_kind` text NOT NULL,
	`identifier_value` text NOT NULL,
	`procedure_stage` text DEFAULT 'unknown' NOT NULL,
	`created_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `profile_creator_idx` ON `person_profiles` (`created_by_account_id`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `profile_access_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`representative_id` text NOT NULL,
	`granted_by_account_id` text NOT NULL,
	`status` text DEFAULT 'pending_document' NOT NULL,
	`authorization_document_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`activated_at` text,
	`revoked_at` text,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`representative_id`) REFERENCES `representative_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`granted_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "profile_grant_status_check" CHECK("profile_access_grants"."status" IN ('pending_document', 'active', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_representative_unique` ON `profile_access_grants` (`profile_id`,`representative_id`);--> statement-breakpoint
CREATE INDEX `grant_representative_idx` ON `profile_access_grants` (`representative_id`,`status`);--> statement-breakpoint
CREATE TABLE `profile_email_access` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`invited_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invited_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "profile_email_role_check" CHECK("profile_email_access"."role" IN ('owner', 'helper')),
	CONSTRAINT "profile_email_status_check" CHECK("profile_email_access"."status" IN ('active', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_email_unique` ON `profile_email_access` (`profile_id`,`email`);--> statement-breakpoint
CREATE INDEX `profile_email_idx` ON `profile_email_access` (`email`,`status`);--> statement-breakpoint
CREATE TABLE `representative_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`account_code` text NOT NULL,
	`organization_name` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`code_rotated_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `representative_account_unique` ON `representative_profiles` (`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `representative_code_unique` ON `representative_profiles` (`account_code`);

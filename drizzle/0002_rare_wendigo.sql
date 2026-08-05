CREATE TABLE `case_document_requirements` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`template_key` text,
	`label` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'missing' NOT NULL,
	`document_id` text,
	`created_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`document_id`) REFERENCES `case_documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_requirement_status_check" CHECK("case_document_requirements"."status" IN ('missing', 'requested', 'received', 'verified', 'not_applicable'))
);
--> statement-breakpoint
CREATE INDEX `case_requirement_case_idx` ON `case_document_requirements` (`case_id`,`status`);--> statement-breakpoint
CREATE TABLE `case_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`object_key` text NOT NULL,
	`original_filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`category` text DEFAULT 'other' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`uploaded_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_document_category_check" CHECK("case_documents"."category" IN ('decision', 'letter', 'identity', 'evidence', 'medical', 'other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `case_document_object_key_unique` ON `case_documents` (`object_key`);--> statement-breakpoint
CREATE INDEX `case_document_case_idx` ON `case_documents` (`case_id`,`deleted_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `case_events` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`event_type` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`occurred_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`created_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_event_type_check" CHECK("case_events"."event_type" IN ('note', 'contact', 'document', 'deadline', 'status', 'task', 'reminder', 'system'))
);
--> statement-breakpoint
CREATE INDEX `case_event_case_idx` ON `case_events` (`case_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `case_reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`title` text NOT NULL,
	`remind_on` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by_account_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`case_id`) REFERENCES `portal_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "case_reminder_status_check" CHECK("case_reminders"."status" IN ('active', 'done'))
);
--> statement-breakpoint
CREATE INDEX `case_reminder_due_idx` ON `case_reminders` (`status`,`remind_on`);--> statement-breakpoint
CREATE INDEX `case_reminder_case_idx` ON `case_reminders` (`case_id`,`status`);--> statement-breakpoint
INSERT INTO `case_events` (`id`, `case_id`, `event_type`, `title`, `description`, `occurred_at`, `created_by_account_id`)
SELECT lower(hex(randomblob(16))), c.`id`, 'system', 'system.case_created', '', c.`created_at`, c.`created_by_account_id`
FROM `portal_cases` c
WHERE NOT EXISTS (SELECT 1 FROM `case_events` e WHERE e.`case_id` = c.`id` AND e.`title` = 'system.case_created');--> statement-breakpoint
WITH defaults(`case_type`, `template_key`) AS (
  VALUES
    ('payments', 'tztc'),
    ('payments', 'benefit_decision'),
    ('payments', 'address_confirmation'),
    ('payments', 'authority_correspondence'),
    ('negative_decision', 'full_decision'),
    ('negative_decision', 'instruction'),
    ('negative_decision', 'delivery_proof'),
    ('negative_decision', 'interview_protocol'),
    ('negative_decision', 'new_evidence'),
    ('detention', 'detention_order'),
    ('detention', 'return_decision'),
    ('detention', 'medical_documentation'),
    ('detention', 'authorization'),
    ('complex', 'identity_or_tztc'),
    ('complex', 'latest_letters'),
    ('correspondence', 'full_letter'),
    ('correspondence', 'delivery_proof'),
    ('documents', 'identity_document'),
    ('documents', 'tztc_or_case_number')
)
INSERT INTO `case_document_requirements` (`id`, `case_id`, `template_key`, `label`, `created_by_account_id`)
SELECT lower(hex(randomblob(16))), c.`id`, d.`template_key`, '', c.`created_by_account_id`
FROM `portal_cases` c
JOIN defaults d ON d.`case_type` = c.`case_type`
WHERE NOT EXISTS (
  SELECT 1 FROM `case_document_requirements` q
  WHERE q.`case_id` = c.`id` AND q.`template_key` = d.`template_key`
);


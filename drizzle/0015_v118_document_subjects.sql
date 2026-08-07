CREATE TABLE `v118_document_subjects` (
  `id` text PRIMARY KEY NOT NULL,
  `document_id` text NOT NULL,
  `profile_id` text NOT NULL,
  `subject_type` text DEFAULT 'unknown' NOT NULL,
  `subject_name` text DEFAULT '' NOT NULL,
  `source` text DEFAULT 'user' NOT NULL,
  `created_by_account_id` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`document_id`) REFERENCES `v118_profile_documents`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_document_subject_type_check` CHECK (`subject_type` IN ('unknown', 'profile_owner', 'family_member', 'other_person')),
  CONSTRAINT `v118_document_subject_source_check` CHECK (`source` IN ('user', 'reviewer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_document_subject_unique` ON `v118_document_subjects` (`document_id`);
--> statement-breakpoint
CREATE INDEX `v118_document_subject_profile_idx` ON `v118_document_subjects` (`profile_id`,`subject_type`,`updated_at`);

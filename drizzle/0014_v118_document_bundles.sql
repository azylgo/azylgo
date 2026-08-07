CREATE TABLE `v118_document_bundles` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `title` text NOT NULL,
  `status` text DEFAULT 'active' NOT NULL,
  `created_by_account_id` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `deleted_at` text,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_bundle_status_check` CHECK (`status` IN ('active', 'needs_review', 'confirmed', 'dissolved'))
);
--> statement-breakpoint
CREATE INDEX `v118_bundle_profile_idx` ON `v118_document_bundles` (`profile_id`,`deleted_at`,`updated_at`);
--> statement-breakpoint
CREATE TABLE `v118_document_bundle_items` (
  `id` text PRIMARY KEY NOT NULL,
  `bundle_id` text NOT NULL,
  `document_id` text NOT NULL,
  `position` integer NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`bundle_id`) REFERENCES `v118_document_bundles`(`id`),
  FOREIGN KEY (`document_id`) REFERENCES `v118_profile_documents`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_bundle_document_unique` ON `v118_document_bundle_items` (`document_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_bundle_position_unique` ON `v118_document_bundle_items` (`bundle_id`,`position`);
--> statement-breakpoint
CREATE INDEX `v118_bundle_item_idx` ON `v118_document_bundle_items` (`bundle_id`,`position`);

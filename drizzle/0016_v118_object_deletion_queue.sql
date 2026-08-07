CREATE TABLE `v118_object_deletion_queue` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `profile_id` text NOT NULL,
  `object_key` text NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `last_error` text DEFAULT '' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_object_deletion_key_unique` ON `v118_object_deletion_queue` (`object_key`);
--> statement-breakpoint
CREATE INDEX `v118_object_deletion_account_idx` ON `v118_object_deletion_queue` (`account_id`,`attempts`,`created_at`);

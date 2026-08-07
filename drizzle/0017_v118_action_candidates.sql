CREATE TABLE `v118_action_candidates` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `rule_key` text NOT NULL,
  `rule_version` integer NOT NULL,
  `review_level` text NOT NULL,
  `next_action` text NOT NULL,
  `message_key` text NOT NULL,
  `source_ids_json` text DEFAULT '[]' NOT NULL,
  `input_fingerprint` text NOT NULL,
  `status` text DEFAULT 'candidate' NOT NULL,
  `created_by_account_id` text NOT NULL,
  `confirmed_by_account_id` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`created_by_account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`confirmed_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_action_candidate_review_check` CHECK (`review_level` IN ('R1','R2','R3')),
  CONSTRAINT `v118_action_candidate_status_check` CHECK (`status` IN ('candidate','confirmed','rejected','superseded'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `v118_action_candidate_rule_unique` ON `v118_action_candidates` (`profile_id`,`rule_key`,`rule_version`);
--> statement-breakpoint
CREATE INDEX `v118_action_candidate_profile_idx` ON `v118_action_candidates` (`profile_id`,`status`,`review_level`);

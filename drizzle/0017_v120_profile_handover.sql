CREATE TABLE `profile_handover_invitations` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `email` text COLLATE NOCASE NOT NULL,
  `token_hash` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL,
  `invited_by_account_id` text NOT NULL,
  `claimed_by_account_id` text,
  `expires_at` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `claimed_at` text,
  `cancelled_at` text,
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  FOREIGN KEY (`invited_by_account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`claimed_by_account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `profile_handover_status_check` CHECK (`status` IN ('pending', 'claiming', 'claimed', 'cancelled', 'expired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_handover_token_unique` ON `profile_handover_invitations` (`token_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_handover_active_profile_unique` ON `profile_handover_invitations` (`profile_id`) WHERE `status` IN ('pending', 'claiming');
--> statement-breakpoint
CREATE INDEX `profile_handover_profile_status_idx` ON `profile_handover_invitations` (`profile_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `profile_handover_email_status_idx` ON `profile_handover_invitations` (`email`,`status`,`expires_at`);
--> statement-breakpoint
CREATE INDEX `profile_handover_inviter_idx` ON `profile_handover_invitations` (`invited_by_account_id`,`created_at`);

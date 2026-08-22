CREATE TABLE `cabinet_conversations` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `profile_id` text,
  `locale` text DEFAULT 'pl' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cabinet_conversation_account_unique` ON `cabinet_conversations` (`account_id`);
--> statement-breakpoint
CREATE TABLE `cabinet_messages` (
  `id` text PRIMARY KEY NOT NULL,
  `conversation_id` text NOT NULL,
  `role` text NOT NULL,
  `content` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`conversation_id`) REFERENCES `cabinet_conversations`(`id`),
  CONSTRAINT "cabinet_message_role_check" CHECK (`role` IN ('user', 'assistant'))
);
--> statement-breakpoint
CREATE INDEX `cabinet_message_conversation_idx` ON `cabinet_messages` (`conversation_id`,`created_at`);

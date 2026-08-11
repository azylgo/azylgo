CREATE TABLE IF NOT EXISTS `life_to_law_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `procedure_id` text NOT NULL,
  `status` text NOT NULL,
  `event_text` text NOT NULL,
  `answers_json` text NOT NULL,
  `answer_sources_json` text NOT NULL,
  `current_question` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
  CONSTRAINT `life_to_law_version_check` CHECK (`version` >= 1),
  CONSTRAINT `life_to_law_question_check` CHECK (`current_question` >= 0),
  CONSTRAINT `life_to_law_procedure_check` CHECK (`procedure_id` IN ('IP-SOC-001','IP-DOC-001','IP-EDU-001','IP-EDU-002','IP-WORK-001','IP-PROC-001','IP-PROC-002','IP-PROC-003','IP-DATA-001','IP-DATA-002')),
  CONSTRAINT `life_to_law_status_check` CHECK (`status` IN ('questions','review','ready_to_sign','ready_to_send','sent','waiting','complete'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `life_to_law_account_idx` ON `life_to_law_sessions` (`account_id`,`updated_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `life_to_law_revisions` (
  `session_id` text NOT NULL,
  `version` integer NOT NULL,
  `account_id` text NOT NULL,
  `status` text NOT NULL,
  `answers_json` text NOT NULL,
  `answer_sources_json` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  PRIMARY KEY (`session_id`, `version`),
  FOREIGN KEY (`session_id`) REFERENCES `life_to_law_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);

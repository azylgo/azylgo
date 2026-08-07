CREATE TABLE `v118_account_preferences` (
  `account_id` text PRIMARY KEY NOT NULL,
  `preferred_locale` text DEFAULT 'pl' NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_account_preferred_locale_check` CHECK (`preferred_locale` IN ('pl','ru','uk','ar','fa','ps','ur'))
);
--> statement-breakpoint
CREATE TABLE `v118_representative_configurations` (
  `account_id` text PRIMARY KEY NOT NULL,
  `profile_kind` text NOT NULL,
  `verification_status` text DEFAULT 'self_declared' NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  CONSTRAINT `v118_representative_profile_kind_check` CHECK (`profile_kind` IN ('ordinary_helper','authorized_representative','lawyer')),
  CONSTRAINT `v118_representative_verification_check` CHECK (`verification_status` IN ('self_declared','verified','suspended'))
);
--> statement-breakpoint
CREATE TABLE `v118_onboarding_money_details` (
  `account_id` text PRIMARY KEY NOT NULL,
  `profile_id` text,
  `application_status` text DEFAULT 'not_applicable' NOT NULL,
  `payment_status` text DEFAULT 'not_applicable' NOT NULL,
  `last_payment_date` text DEFAULT '' NOT NULL,
  `address_changed` text DEFAULT 'not_applicable' NOT NULL,
  `address_notified` text DEFAULT 'not_applicable' NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`),
  FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`),
  CONSTRAINT `v118_money_application_status_check` CHECK (`application_status` IN ('not_applicable','unknown','not_applied','applied')),
  CONSTRAINT `v118_money_payment_status_check` CHECK (`payment_status` IN ('not_applicable','unknown','receiving','received_before','never_paid','stopped')),
  CONSTRAINT `v118_money_address_changed_check` CHECK (`address_changed` IN ('not_applicable','unknown','yes','no')),
  CONSTRAINT `v118_money_address_notified_check` CHECK (`address_notified` IN ('not_applicable','unknown','yes','no'))
);
--> statement-breakpoint
CREATE INDEX `v118_onboarding_money_profile_idx` ON `v118_onboarding_money_details` (`profile_id`,`updated_at`);

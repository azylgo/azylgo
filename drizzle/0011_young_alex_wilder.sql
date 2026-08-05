CREATE TABLE `organization_profile_access` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`granted_by_account_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `person_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`granted_by_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "organization_profile_status_check" CHECK("organization_profile_access"."status" IN ('active', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_profile_unique` ON `organization_profile_access` (`organization_id`,`profile_id`);--> statement-breakpoint
CREATE INDEX `organization_profile_org_idx` ON `organization_profile_access` (`organization_id`,`status`);--> statement-breakpoint
CREATE INDEX `organization_profile_profile_idx` ON `organization_profile_access` (`profile_id`,`status`);

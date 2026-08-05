ALTER TABLE `case_tasks` ADD `source_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `case_task_source_unique` ON `case_tasks` (`case_id`,`source_key`) WHERE "case_tasks"."source_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `case_requirement_template_unique` ON `case_document_requirements` (`case_id`,`template_key`) WHERE "case_document_requirements"."template_key" IS NOT NULL;

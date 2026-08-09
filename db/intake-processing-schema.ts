import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { intakeDocumentFiles } from "./intake-documents-schema";
import { accounts } from "./schema";

export const intakeProcessingSchemaMigrations = sqliteTable("intake_processing_schema_migrations", {
  version: integer("version").primaryKey(),
  appliedAt: text("applied_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const intakeProcessingJobs = sqliteTable("processing_jobs", {
  id: text("id").primaryKey(),
  sourceKind: text("source_kind").notNull(),
  sourceRefId: text("source_ref_id").notNull(),
  fileId: text("file_id").references(() => intakeDocumentFiles.id),
  caseId: text("case_id"),
  accountId: text("account_id").notNull().references(() => accounts.id),
  sourceObjectKey: text("source_object_key").notNull(),
  sourceContentType: text("source_content_type").notNull(),
  sourceSizeBytes: integer("source_size_bytes").notNull(),
  preferredLocale: text("preferred_locale").notNull().default("en"),
  status: text("status").notNull().default("QUEUED"),
  failureCode: text("failure_code").notNull().default("NONE"),
  wakeStatus: text("wake_status").notNull().default("PENDING"),
  wakeAttempts: integer("wake_attempts").notNull().default(0),
  nextWakeAt: text("next_wake_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  currentRunId: text("current_run_id"),
  runCount: integer("run_count").notNull().default(0),
  leaseExpiresAt: text("lease_expires_at"),
  quarantineStatus: text("quarantine_status").notNull().default("NONE"),
  quarantinePurgeDueAt: text("quarantine_purge_due_at"),
  quarantinePurgedAt: text("quarantine_purged_at"),
  completedAt: text("completed_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("processing_job_source_unique").on(table.sourceKind, table.sourceRefId),
  uniqueIndex("processing_job_file_unique").on(table.fileId).where(sql`${table.fileId} IS NOT NULL`),
  uniqueIndex("processing_job_object_unique").on(table.sourceObjectKey),
  index("processing_job_claim_idx").on(table.status, table.nextWakeAt, table.createdAt),
  index("processing_job_quarantine_idx").on(table.quarantineStatus, table.quarantinePurgeDueAt),
  index("processing_job_account_idx").on(table.accountId, table.createdAt),
  check("processing_job_source_kind_check", sql`${table.sourceKind} IN ('INTAKE_DOCUMENT','TZTC_CAPTURE')`),
  check("processing_job_source_shape_check", sql`
    (${table.sourceKind} = 'INTAKE_DOCUMENT' AND ${table.fileId} = ${table.sourceRefId} AND ${table.caseId} IS NOT NULL)
    OR (${table.sourceKind} = 'TZTC_CAPTURE' AND ${table.fileId} IS NULL)
  `),
  check("processing_job_source_size_check", sql`${table.sourceSizeBytes} BETWEEN 1 AND 128000000`),
  check("processing_job_locale_check", sql`${table.preferredLocale} IN ('pl','en','uk','ru','be','fr','ar','fa-AF','fa-IR','ps','ur','so','am')`),
  check("processing_job_status_check", sql`${table.status} IN ('QUEUED','PROCESSING','AUTO_COMPLETE','AUTO_PARTIAL','AUTO_FAILED','MANUAL_REQUIRED','CANCELLED')`),
  check("processing_job_failure_check", sql`${table.failureCode} IN ('NONE','PASSWORD_PROTECTED','MALWARE_DETECTED','ARCHIVE_REJECTED','ACTIVE_PDF_CONTENT','IMAGE_PIXEL_LIMIT','PDF_PAGE_LIMIT','PAGE_TIMEOUT','JOB_TIMEOUT','SOURCE_WITHDRAWN','SOURCE_UNAVAILABLE','UNSUPPORTED_CONTENT','EMPTY_EXTRACTION','LOW_CONFIDENCE','ENCRYPTION_KEY_UNAVAILABLE','PROCESSOR_UNAVAILABLE','PROCESSOR_ERROR')`),
  check("processing_job_wake_check", sql`${table.wakeStatus} IN ('PENDING','ACKNOWLEDGED','RETRY')`),
  check("processing_job_wake_attempts_check", sql`${table.wakeAttempts} >= 0`),
  check("processing_job_run_count_check", sql`${table.runCount} >= 0`),
  check("processing_job_quarantine_check", sql`${table.quarantineStatus} IN ('NONE','PENDING_PURGE','PURGED')`),
]);

export const intakeProcessingRuns = sqliteTable("processing_runs", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => intakeProcessingJobs.id),
  attemptNumber: integer("attempt_number").notNull(),
  status: text("status").notNull().default("STARTED"),
  failureCode: text("failure_code").notNull().default("NONE"),
  processorVersion: text("processor_version").notNull(),
  callbackTokenHash: text("callback_token_hash").notNull(),
  startedAt: text("started_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  finishedAt: text("finished_at"),
}, (table) => [
  uniqueIndex("processing_run_attempt_unique").on(table.jobId, table.attemptNumber),
  index("processing_run_job_idx").on(table.jobId, table.startedAt),
  check("processing_run_attempt_check", sql`${table.attemptNumber} >= 1`),
  check("processing_run_status_check", sql`${table.status} IN ('STARTED','AUTO_COMPLETE','AUTO_PARTIAL','AUTO_FAILED','MANUAL_REQUIRED','CANCELLED')`),
  check("processing_run_failure_check", sql`${table.failureCode} IN ('NONE','PASSWORD_PROTECTED','MALWARE_DETECTED','ARCHIVE_REJECTED','ACTIVE_PDF_CONTENT','IMAGE_PIXEL_LIMIT','PDF_PAGE_LIMIT','PAGE_TIMEOUT','JOB_TIMEOUT','SOURCE_WITHDRAWN','SOURCE_UNAVAILABLE','UNSUPPORTED_CONTENT','EMPTY_EXTRACTION','LOW_CONFIDENCE','ENCRYPTION_KEY_UNAVAILABLE','PROCESSOR_UNAVAILABLE','PROCESSOR_ERROR')`),
  check("processing_run_token_hash_check", sql`length(${table.callbackTokenHash}) = 64`),
]);

export const intakeProcessingPages = sqliteTable("document_pages", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => intakeProcessingJobs.id),
  runId: text("run_id").notNull().references(() => intakeProcessingRuns.id),
  pageNumber: integer("page_number").notNull(),
  status: text("status").notNull(),
  confidenceBps: integer("confidence_bps"),
  language: text("language"),
  engine: text("engine").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("document_page_run_number_unique").on(table.runId, table.pageNumber),
  index("document_page_job_idx").on(table.jobId, table.pageNumber),
  check("document_page_number_check", sql`${table.pageNumber} BETWEEN 1 AND 2000`),
  check("document_page_status_check", sql`${table.status} IN ('EMBEDDED_TEXT','OCR_PRIMARY','OCR_LANGUAGE_RETRY','EMPTY','FAILED')`),
  check("document_page_confidence_check", sql`${table.confidenceBps} IS NULL OR ${table.confidenceBps} BETWEEN 0 AND 10000`),
  check("document_page_language_check", sql`${table.language} IS NULL OR ${table.language} IN ('pol','eng','ukr','rus','bel','fra','ara','fas','pus','urd','som','amh')`),
]);

export const intakeMachineExtractions = sqliteTable("machine_extractions", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => intakeProcessingJobs.id),
  runId: text("run_id").notNull().references(() => intakeProcessingRuns.id),
  pageId: text("page_id").notNull().references(() => intakeProcessingPages.id),
  candidateKind: text("candidate_kind").notNull().default("MACHINE_TEXT"),
  encryptedCandidate: text("encrypted_candidate").notNull(),
  cryptoContext: text("crypto_context").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("machine_extraction_page_kind_unique").on(table.pageId, table.candidateKind),
  index("machine_extraction_job_idx").on(table.jobId, table.createdAt),
  check("machine_extraction_kind_check", sql`${table.candidateKind} = 'MACHINE_TEXT'`),
  check("machine_extraction_envelope_check", sql`${table.encryptedCandidate} LIKE 'ag1.%'`),
]);

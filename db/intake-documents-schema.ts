import { sql } from "drizzle-orm";
import {
  check, index, integer, primaryKey, sqliteTable, text, uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { intakeR1Drafts } from "./intake-r1-schema";
import { accounts } from "./schema";

export const intakeDocumentSchemaMigrations = sqliteTable("intake_document_schema_migrations", {
  version: integer("version").primaryKey(),
  appliedAt: text("applied_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const intakeDocumentCases = sqliteTable("intake_document_cases", {
  id: text("id").primaryKey(),
  intakeId: text("intake_id").notNull().references(() => intakeR1Drafts.id),
  accountId: text("account_id").notNull().references(() => accounts.id),
  status: text("status").notNull().default("collecting"),
  latestSubmittedVersion: integer("latest_submitted_version").notNull().default(0),
  revision: integer("revision").notNull().default(0),
  firstSubmittedAt: text("first_submitted_at"),
  lastSubmittedAt: text("last_submitted_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("intake_document_case_intake_unique").on(table.intakeId),
  uniqueIndex("intake_document_case_account_unique").on(table.accountId),
  index("intake_document_case_status_idx").on(table.status, table.updatedAt),
  check("intake_document_case_status_check", sql`${table.status} IN ('collecting','waiting')`),
  check("intake_document_case_version_check", sql`${table.latestSubmittedVersion} >= 0`),
  check("intake_document_case_revision_check", sql`${table.revision} >= 0`),
]);

export const intakeDocumentPackages = sqliteTable("intake_document_packages", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => intakeDocumentCases.id),
  accountId: text("account_id").notNull().references(() => accounts.id),
  version: integer("version").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  creationRequestId: text("creation_request_id").notNull(),
  submitRequestId: text("submit_request_id"),
  submittedAt: text("submitted_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("intake_document_package_version_unique").on(table.caseId, table.version),
  uniqueIndex("intake_document_package_create_request_unique").on(table.accountId, table.creationRequestId),
  uniqueIndex("intake_document_package_submit_request_unique")
    .on(table.accountId, table.submitRequestId)
    .where(sql`${table.submitRequestId} IS NOT NULL`),
  uniqueIndex("intake_document_package_one_draft_unique")
    .on(table.caseId)
    .where(sql`${table.status} = 'draft'`),
  index("intake_document_package_case_idx").on(table.caseId, table.status, table.version),
  check("intake_document_package_status_check", sql`${table.status} IN ('draft','submitted')`),
  check("intake_document_package_kind_check", sql`${table.kind} IN ('initial','supplemental')`),
  check("intake_document_package_version_check", sql`${table.version} >= 1`),
  check("intake_document_package_revision_check", sql`${table.revision} >= 1`),
  check(
    "intake_document_package_kind_version_check",
    sql`(${table.version} = 1 AND ${table.kind} = 'initial') OR (${table.version} > 1 AND ${table.kind} = 'supplemental')`,
  ),
]);

export const intakeDocumentFiles = sqliteTable("intake_document_files", {
  id: text("id").primaryKey(),
  packageId: text("package_id").notNull().references(() => intakeDocumentPackages.id),
  caseId: text("case_id").notNull().references(() => intakeDocumentCases.id),
  accountId: text("account_id").notNull().references(() => accounts.id),
  objectKey: text("object_key").notNull(),
  originalFilename: text("original_filename").notNull(),
  declaredContentType: text("declared_content_type").notNull(),
  verifiedContentType: text("verified_content_type"),
  sizeBytes: integer("size_bytes").notNull(),
  transport: text("transport").notNull(),
  uploadStatus: text("upload_status").notNull().default("initializing"),
  clientUploadId: text("client_upload_id").notNull(),
  r2UploadId: text("r2_upload_id"),
  partSizeBytes: integer("part_size_bytes").notNull(),
  partCount: integer("part_count").notNull(),
  stateVersion: integer("state_version").notNull().default(1),
  etag: text("etag"),
  objectVersion: text("object_version"),
  failureCode: text("failure_code").notNull().default(""),
  uploadExpiresAt: text("upload_expires_at").notNull(),
  storedAt: text("stored_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("intake_document_file_object_unique").on(table.objectKey),
  uniqueIndex("intake_document_file_client_upload_unique").on(table.accountId, table.clientUploadId),
  index("intake_document_file_package_idx").on(table.packageId, table.uploadStatus, table.createdAt),
  index("intake_document_file_expiry_idx").on(table.uploadStatus, table.uploadExpiresAt),
  check("intake_document_file_status_check", sql`${table.uploadStatus} IN ('initializing','uploading','stored','failed','cancelled')`),
  check("intake_document_file_transport_check", sql`${table.transport} IN ('direct_put','direct_multipart','worker_multipart')`),
  check("intake_document_file_size_check", sql`${table.sizeBytes} >= 1 AND ${table.sizeBytes} <= 128000000`),
  check("intake_document_file_part_size_check", sql`${table.partSizeBytes} >= 5242880`),
  check("intake_document_file_part_count_check", sql`${table.partCount} >= 1 AND ${table.partCount} <= 16`),
  check("intake_document_file_state_version_check", sql`${table.stateVersion} >= 1`),
]);

export const intakeDocumentUploadParts = sqliteTable("intake_document_upload_parts", {
  fileId: text("file_id").notNull().references(() => intakeDocumentFiles.id),
  partNumber: integer("part_number").notNull(),
  etag: text("etag").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  primaryKey({ columns: [table.fileId, table.partNumber] }),
  index("intake_document_part_file_idx").on(table.fileId, table.partNumber),
  check("intake_document_part_number_check", sql`${table.partNumber} >= 1 AND ${table.partNumber} <= 16`),
  check("intake_document_part_size_check", sql`${table.sizeBytes} >= 1 AND ${table.sizeBytes} <= 8388608`),
]);

export const intakeDocumentTombstones = sqliteTable("intake_document_tombstones", {
  fileId: text("file_id").primaryKey().references(() => intakeDocumentFiles.id),
  accountId: text("account_id").notNull().references(() => accounts.id),
  reason: text("reason").notNull().default("user_deleted"),
  requestedAt: text("requested_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  objectDeletedAt: text("object_deleted_at"),
}, (table) => [
  index("intake_document_tombstone_account_idx").on(table.accountId, table.requestedAt),
  check("intake_document_tombstone_reason_check", sql`${table.reason} IN ('user_deleted','withdrawal_requested','upload_cancelled','integrity_failed','intake_deleted')`),
]);

export const intakeDocumentDeletionQueue = sqliteTable("intake_document_deletion_queue", {
  id: text("id").primaryKey(),
  fileId: text("file_id").notNull().references(() => intakeDocumentFiles.id),
  objectKey: text("object_key").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastErrorCode: text("last_error_code").notNull().default(""),
  nextAttemptAt: text("next_attempt_at").notNull().default(sql`(datetime('now','+16 minutes'))`),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("intake_document_deletion_file_unique").on(table.fileId),
  index("intake_document_deletion_retry_idx").on(table.status, table.nextAttemptAt),
  check("intake_document_deletion_status_check", sql`${table.status} IN ('pending','retry','deleted')`),
  check("intake_document_deletion_attempts_check", sql`${table.attempts} >= 0`),
]);

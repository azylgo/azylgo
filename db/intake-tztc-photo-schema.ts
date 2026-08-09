import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { intakeR1Drafts } from "./intake-r1-schema";
import { accounts } from "./schema";

export const intakeTztcPhotoSchemaMigrations = sqliteTable("intake_tztc_photo_schema_migrations", {
  version: integer("version").primaryKey(),
  appliedAt: text("applied_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const intakeTztcCaptures = sqliteTable("intake_tztc_captures", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  draftId: text("draft_id").notNull().references(() => intakeR1Drafts.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("RESERVED"),
  declaredContentType: text("declared_content_type").notNull(),
  declaredSizeBytes: integer("declared_size_bytes").notNull(),
  verifiedContentType: text("verified_content_type"),
  objectKey: text("object_key").notNull(),
  objectEtag: text("object_etag"),
  objectVersion: text("object_version"),
  r2UploadId: text("r2_upload_id"),
  uploadNonce: text("upload_nonce").notNull(),
  ownerBinding: text("owner_binding").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  lastMutationId: text("last_mutation_id").notNull(),
  lastMutationKind: text("last_mutation_kind").notNull().default("INIT"),
  authorizationExpiresAt: text("authorization_expires_at").notNull(),
  reservationExpiresAt: text("reservation_expires_at").notNull(),
  completedAt: text("completed_at"),
  confirmedIntakeVersion: integer("confirmed_intake_version"),
  purgeStatus: text("purge_status").notNull().default("NONE"),
  purgeDueAt: text("purge_due_at"),
  purgeAttempts: integer("purge_attempts").notNull().default(0),
  purgeFailureCode: text("purge_failure_code"),
  purgedAt: text("purged_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("intake_tztc_capture_object_unique").on(table.objectKey),
  uniqueIndex("intake_tztc_capture_request_unique").on(table.accountId, table.clientRequestId),
  index("intake_tztc_capture_account_idx").on(table.accountId, table.createdAt),
  index("intake_tztc_capture_purge_idx").on(table.purgeStatus, table.purgeDueAt),
  check("intake_tztc_capture_version_check", sql`${table.version} >= 1`),
  check("intake_tztc_capture_status_check", sql`${table.status} IN (
    'RESERVED','UPLOADED','PROCESSING','CONFIRMED_PURGE_PENDING','CONFIRMED',
    'CANCEL_PURGE_PENDING','CANCELLED','FAILED'
  )`),
  check("intake_tztc_capture_type_check", sql`${table.declaredContentType} IN (
    'image/jpeg','image/png','image/webp','image/heic','image/heif'
  )`),
  check("intake_tztc_capture_verified_type_check", sql`${table.verifiedContentType} IS NULL OR ${table.verifiedContentType} IN (
    'image/jpeg','image/png','image/webp','image/heic','image/heif'
  )`),
  check("intake_tztc_capture_size_check", sql`${table.declaredSizeBytes} BETWEEN 1 AND 16777216`),
  check("intake_tztc_capture_single_put_check", sql`${table.r2UploadId} IS NULL`),
  check("intake_tztc_capture_owner_binding_check", sql`length(${table.ownerBinding}) = 64`),
  check("intake_tztc_capture_mutation_check", sql`${table.lastMutationKind} IN ('INIT','COMPLETE','RETRY','CONFIRM','CANCEL','PURGE')`),
  check("intake_tztc_capture_purge_check", sql`${table.purgeStatus} IN ('NONE','PENDING','PURGED')`),
  check("intake_tztc_capture_purge_attempts_check", sql`${table.purgeAttempts} >= 0`),
]);

import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const intakeAccountDeletionLocks = sqliteTable("intake_account_deletion_locks", {
  authUserId: text("auth_user_id").primaryKey(),
  phase: text("phase").notNull(),
  operationToken: text("operation_token").notNull(),
  requestedAt: text("requested_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  purgeNotBefore: text("purge_not_before"),
}, (table) => [
  index("intake_account_deletion_lock_due_idx").on(table.phase, table.purgeNotBefore),
  check(
    "intake_account_deletion_lock_phase_check",
    sql`${table.phase} IN ('preparing','portal_purged')`,
  ),
]);

export const intakeRetentionEvents = sqliteTable("intake_retention_events", {
  id: text("id").primaryKey(),
  eventKind: text("event_kind").notNull(),
  occurredAt: text("occurred_at").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  index("intake_retention_event_expiry_idx").on(table.expiresAt),
  check(
    "intake_retention_event_kind_check",
    sql`${table.eventKind} IN ('account_deleted','unverified_account_deleted','inactive_intake_purged','multipart_aborted','document_purged','malware_purged')`,
  ),
]);

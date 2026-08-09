import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const detentionSessionLeases = sqliteTable("detention_session_leases", {
  authSessionId: text("auth_session_id").primaryKey(),
  authUserId: text("auth_user_id").notNull(),
  status: text("status").notNull(),
  activatedAtMs: integer("activated_at_ms").notNull(),
  lastConfirmedActivityAtMs: integer("last_confirmed_activity_at_ms").notNull(),
  expiresAtMs: integer("expires_at_ms").notNull(),
  lastEventSequence: integer("last_event_sequence").notNull().default(0),
  lastEventKind: text("last_event_kind"),
  expiredAtMs: integer("expired_at_ms"),
  releasedAtMs: integer("released_at_ms"),
  updatedAtMs: integer("updated_at_ms").notNull(),
}, (table) => [
  index("detention_session_user_idx").on(table.authUserId, table.status, table.updatedAtMs),
  index("detention_session_expiry_idx").on(table.status, table.expiresAtMs),
  check("detention_session_status_check", sql`${table.status} IN ('active','expired','released')`),
  check(
    "detention_session_expiry_check",
    sql`${table.expiresAtMs} = ${table.lastConfirmedActivityAtMs} + 120000`,
  ),
  check("detention_session_sequence_check", sql`${table.lastEventSequence} >= 0`),
  check(
    "detention_session_event_kind_check",
    sql`${table.lastEventKind} IS NULL OR ${table.lastEventKind} IN ('pointerdown','keydown','touchstart','input')`,
  ),
]);

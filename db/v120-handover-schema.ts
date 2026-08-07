import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";

export const profileHandoverInvitations = sqliteTable("profile_handover_invitations", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull(),
  status: text("status").notNull().default("pending"),
  invitedByAccountId: text("invited_by_account_id").notNull().references(() => accounts.id),
  claimedByAccountId: text("claimed_by_account_id").references(() => accounts.id),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  claimedAt: text("claimed_at"),
  cancelledAt: text("cancelled_at"),
}, (table) => [
  uniqueIndex("profile_handover_token_unique").on(table.tokenHash),
  uniqueIndex("profile_handover_active_profile_unique")
    .on(table.profileId)
    .where(sql`${table.status} IN ('pending', 'claiming')`),
  index("profile_handover_profile_status_idx").on(table.profileId, table.status, table.createdAt),
  index("profile_handover_email_status_idx").on(table.email, table.status, table.expiresAt),
  index("profile_handover_inviter_idx").on(table.invitedByAccountId, table.createdAt),
  check(
    "profile_handover_status_check",
    sql`${table.status} IN ('pending', 'claiming', 'claimed', 'cancelled', 'expired')`,
  ),
]);

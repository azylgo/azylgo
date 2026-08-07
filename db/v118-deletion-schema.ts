import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";

export const v118ObjectDeletionQueue = sqliteTable("v118_object_deletion_queue", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  objectKey: text("object_key").notNull(),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("v118_object_deletion_key_unique").on(table.objectKey),
  index("v118_object_deletion_account_idx").on(table.accountId, table.attempts, table.createdAt),
]);

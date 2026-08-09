import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { accounts } from "./schema";

export const userPreferencesSchemaMigrations = sqliteTable("user_preferences_schema_migrations", {
  version: integer("version").primaryKey(),
  appliedAt: text("applied_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const userPreferences = sqliteTable("user_preferences", {
  accountId: text("account_id").primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  locale: text("locale").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  check(
    "user_preferences_locale_check",
    sql`${table.locale} IN ('pl','en','uk','ru','be','fr','ar','fa-AF','fa-IR','ps','ur','so','am')`,
  ),
]);

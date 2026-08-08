import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { accounts } from "./schema";

export const v118AccountPreferences = sqliteTable("v118_account_preferences", {
  accountId: text("account_id").primaryKey().references(() => accounts.id),
  preferredLocale: text("preferred_locale").notNull().default("pl"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  check(
    "v118_account_preferred_locale_check",
    sql`${table.preferredLocale} IN ('pl','ru','uk','ar','fa','ps','ur')`,
  ),
]);

export const v118OnboardingDrafts = sqliteTable("v118_onboarding_drafts", {
  accountId: text("account_id").primaryKey().references(() => accounts.id),
  payloadJson: text("payload_json").notNull().default("{}"),
  currentStep: text("current_step").notNull().default("urgent"),
  status: text("status").notNull().default("draft"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("v118_onboarding_draft_status_idx").on(table.status, table.updatedAt),
  check("v118_onboarding_draft_status_check", sql`${table.status} IN ('draft','completed')`),
]);

export const v118RepresentativeConfigurations = sqliteTable("v118_representative_configurations", {
  accountId: text("account_id").primaryKey().references(() => accounts.id),
  profileKind: text("profile_kind").notNull(),
  verificationStatus: text("verification_status").notNull().default("self_declared"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  check(
    "v118_representative_profile_kind_check",
    sql`${table.profileKind} IN ('ordinary_helper','authorized_representative','lawyer')`,
  ),
  check(
    "v118_representative_verification_status_check",
    sql`${table.verificationStatus} IN ('self_declared','verified','suspended')`,
  ),
]);

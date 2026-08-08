import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles, portalCases } from "./schema";

export const v122ProtectionInterviews = sqliteTable("v122_protection_interviews", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  locale: text("locale").notNull().default("pl"),
  status: text("status").notNull().default("draft"),
  currentStep: text("current_step").notNull().default("safety_now"),
  answersJson: text("answers_json").notNull().default("{}"),
  summaryJson: text("summary_json").notNull().default("{}"),
  caseId: text("case_id").references(() => portalCases.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text("completed_at"),
}, (table) => [
  uniqueIndex("v122_protection_interview_account_profile_unique").on(table.accountId, table.profileId),
  uniqueIndex("v122_protection_interview_profile_unique").on(table.profileId),
  index("v122_protection_interview_status_idx").on(table.status, table.updatedAt),
  index("v122_protection_interview_case_idx").on(table.caseId, table.updatedAt),
  check("v122_protection_interview_locale_check", sql`${table.locale} IN ('pl','ru','uk','ar','fa','ps','ur')`),
  check("v122_protection_interview_status_check", sql`${table.status} IN ('draft','completed')`),
]);

import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";

export const v118AccountPreferences = sqliteTable("v118_account_preferences", {
  accountId: text("account_id").primaryKey().references(() => accounts.id),
  preferredLocale: text("preferred_locale").notNull().default("pl"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  check("v118_account_preferred_locale_check", sql`${table.preferredLocale} IN ('pl','ru','uk','ar','fa','ps','ur')`),
]);

export const v118RepresentativeConfigurations = sqliteTable("v118_representative_configurations", {
  accountId: text("account_id").primaryKey().references(() => accounts.id),
  profileKind: text("profile_kind").notNull(),
  verificationStatus: text("verification_status").notNull().default("self_declared"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  check("v118_representative_profile_kind_check", sql`${table.profileKind} IN ('ordinary_helper','authorized_representative','lawyer')`),
  check("v118_representative_verification_check", sql`${table.verificationStatus} IN ('self_declared','verified','suspended')`),
]);

export const v118OnboardingMoneyDetails = sqliteTable("v118_onboarding_money_details", {
  accountId: text("account_id").primaryKey().references(() => accounts.id),
  profileId: text("profile_id").references(() => personProfiles.id),
  applicationStatus: text("application_status").notNull().default("not_applicable"),
  paymentStatus: text("payment_status").notNull().default("not_applicable"),
  lastPaymentDate: text("last_payment_date").notNull().default(""),
  addressChanged: text("address_changed").notNull().default("not_applicable"),
  addressNotified: text("address_notified").notNull().default("not_applicable"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("v118_onboarding_money_profile_idx").on(table.profileId, table.updatedAt),
  check("v118_money_application_status_check", sql`${table.applicationStatus} IN ('not_applicable','unknown','not_applied','applied')`),
  check("v118_money_payment_status_check", sql`${table.paymentStatus} IN ('not_applicable','unknown','receiving','received_before','never_paid','stopped')`),
  check("v118_money_address_changed_check", sql`${table.addressChanged} IN ('not_applicable','unknown','yes','no')`),
  check("v118_money_address_notified_check", sql`${table.addressNotified} IN ('not_applicable','unknown','yes','no')`),
]);

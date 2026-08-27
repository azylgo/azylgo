import { sql } from "drizzle-orm";
import {
  check, index, integer, primaryKey, sqliteTable, text, uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { accounts } from "./schema";

export const intakeR1SchemaMigrations = sqliteTable("intake_r1_schema_migrations", {
  version: integer("version").primaryKey(),
  appliedAt: text("applied_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const intakeR1Drafts = sqliteTable("intake_r1_drafts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  schemaVersion: integer("schema_version").notNull().default(1),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("draft"),
  currentStep: text("current_step").notNull().default("location"),
  location: text("location"),
  housing: text("housing"),
  protectionAccepted: text("protection_accepted"),
  procedureStatus: text("procedure_status"),
  procedureStatusVersion: integer("procedure_status_version"),
  returnDecision: text("return_decision"),
  identityMethod: text("identity_method"),
  givenNames: text("given_names").notNull().default(""),
  familyName: text("family_name").notNull().default(""),
  birthDate: text("birth_date").notNull().default(""),
  tztcNumber: text("tztc_number").notNull().default(""),
  tztcIssuedAt: text("tztc_issued_at").notNull().default(""),
  tztcExpiresAt: text("tztc_expires_at").notNull().default(""),
  stateless: integer("stateless", { mode: "boolean" }).notNull().default(false),
  phoneE164: text("phone_e164").notNull().default(""),
  legacyImported: integer("legacy_imported", { mode: "boolean" }).notNull().default(false),
  lastMutationId: text("last_mutation_id").notNull(),
  submittedAt: text("submitted_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("intake_r1_draft_account_unique").on(table.accountId),
  index("intake_r1_draft_status_idx").on(table.status, table.updatedAt),
  check("intake_r1_schema_version_check", sql`${table.schemaVersion} = 1`),
  check("intake_r1_version_check", sql`${table.version} >= 1`),
  check("intake_r1_status_check", sql`${table.status} IN ('draft','documents')`),
  check("intake_r1_step_check", sql`${table.currentStep} IN ('location','housing','protection','return_decision','identity_method','identity','citizenship','phone','summary','documents')`),
  check("intake_r1_location_check", sql`${table.location} IS NULL OR ${table.location} IN ('liberty','detention')`),
  check("intake_r1_housing_check", sql`${table.housing} IS NULL OR ${table.housing} IN ('open_centre','private_accommodation','no_stable_housing')`),
  check("intake_r1_protection_check", sql`${table.protectionAccepted} IS NULL OR ${table.protectionAccepted} IN ('yes','no')`),
  check("intake_r1_procedure_status_check", sql`${table.procedureStatus} IS NULL OR ${table.procedureStatus} IN ('yes','no','unknown')`),
  check("intake_r1_procedure_status_version_check", sql`${table.procedureStatusVersion} IS NULL OR ${table.procedureStatusVersion} >= 1`),
  check("intake_r1_return_decision_check", sql`${table.returnDecision} IS NULL OR ${table.returnDecision} IN ('yes','no','unknown')`),
  check("intake_r1_identity_method_check", sql`${table.identityMethod} IS NULL OR ${table.identityMethod} IN ('manual','photo','no_tztc')`),
  check("intake_r1_stateless_check", sql`${table.stateless} IN (0,1)`),
  check("intake_r1_legacy_imported_check", sql`${table.legacyImported} IN (0,1)`),
]);

export const intakeR1Citizenships = sqliteTable("intake_r1_citizenships", {
  draftId: text("draft_id").notNull().references(() => intakeR1Drafts.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  countryCode: text("country_code").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  primaryKey({ columns: [table.draftId, table.countryCode] }),
  uniqueIndex("intake_r1_citizenship_position_unique").on(table.draftId, table.position),
  index("intake_r1_citizenship_draft_idx").on(table.draftId, table.position),
  check("intake_r1_citizenship_position_check", sql`${table.position} >= 0`),
  check("intake_r1_citizenship_code_check", sql`length(${table.countryCode}) = 2 AND upper(${table.countryCode}) = ${table.countryCode}`),
]);

export const intakeR1Revisions = sqliteTable("intake_r1_revisions", {
  draftId: text("draft_id").notNull().references(() => intakeR1Drafts.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  mutationId: text("mutation_id").notNull(),
  changeKind: text("change_kind").notNull(),
  status: text("status").notNull(),
  currentStep: text("current_step").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  primaryKey({ columns: [table.draftId, table.version] }),
  uniqueIndex("intake_r1_revision_mutation_unique").on(table.mutationId),
  index("intake_r1_revision_account_idx").on(table.accountId, table.createdAt),
  check("intake_r1_revision_change_check", sql`${table.changeKind} IN ('initialize','legacy_import','save','submit')`),
  check("intake_r1_revision_status_check", sql`${table.status} IN ('draft','documents')`),
]);

export const intakeR1PiiMigrations = sqliteTable("intake_r1_pii_migrations", {
  draftId: text("draft_id").primaryKey().references(() => intakeR1Drafts.id, { onDelete: "cascade" }),
  envelopeVersion: text("envelope_version").notNull(),
  keyId: text("key_id").notNull(),
  migratedAt: text("migrated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("intake_r1_pii_migration_key_idx").on(table.envelopeVersion, table.keyId),
]);

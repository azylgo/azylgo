import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("accounts_email_unique").on(table.email)]);

export const representativeProfiles = sqliteTable("representative_profiles", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  accountCode: text("account_code").notNull(),
  organizationName: text("organization_name"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  codeRotatedAt: text("code_rotated_at"),
}, (table) => [
  uniqueIndex("representative_account_unique").on(table.accountId),
  uniqueIndex("representative_code_unique").on(table.accountCode),
]);

export const personProfiles = sqliteTable("person_profiles", {
  id: text("id").primaryKey(),
  fullName: text("full_name").notNull(),
  birthDate: text("birth_date").notNull(),
  nationality: text("nationality").notNull(),
  identifierKind: text("identifier_kind").notNull(),
  identifierValue: text("identifier_value").notNull(),
  procedureStage: text("procedure_stage").notNull().default("unknown"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  deletedAt: text("deleted_at"),
}, (table) => [index("profile_creator_idx").on(table.createdByAccountId, table.deletedAt)]);

export const profileEmailAccess = sqliteTable("profile_email_access", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  email: text("email").notNull(),
  role: text("role").notNull(),
  status: text("status").notNull().default("active"),
  invitedByAccountId: text("invited_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("profile_email_unique").on(table.profileId, table.email),
  index("profile_email_idx").on(table.email, table.status),
  check("profile_email_role_check", sql`${table.role} IN ('owner', 'helper')`),
  check("profile_email_status_check", sql`${table.status} IN ('active', 'revoked')`),
]);

export const profileAccessGrants = sqliteTable("profile_access_grants", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  representativeId: text("representative_id").notNull().references(() => representativeProfiles.id),
  grantedByAccountId: text("granted_by_account_id").notNull().references(() => accounts.id),
  status: text("status").notNull().default("pending_document"),
  authorizationDocumentId: text("authorization_document_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  activatedAt: text("activated_at"),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("profile_representative_unique").on(table.profileId, table.representativeId),
  index("grant_representative_idx").on(table.representativeId, table.status),
  check("profile_grant_status_check", sql`${table.status} IN ('pending_document', 'active', 'revoked')`),
]);

export const authorizationDocuments = sqliteTable("authorization_documents", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  grantId: text("grant_id").notNull().references(() => profileAccessGrants.id),
  objectKey: text("object_key").notNull(),
  originalFilename: text("original_filename").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  uploadedByAccountId: text("uploaded_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("authorization_object_key_unique").on(table.objectKey)]);

export const auditEvents = sqliteTable("audit_events", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").references(() => personProfiles.id),
  actorAccountId: text("actor_account_id").notNull().references(() => accounts.id),
  action: text("action").notNull(),
  targetId: text("target_id"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("audit_profile_idx").on(table.profileId, table.createdAt)]);

export const codeLookupAttempts = sqliteTable("code_lookup_attempts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  success: integer("success", { mode: "boolean" }).notNull().default(false),
  attemptedAt: text("attempted_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("code_attempt_idx").on(table.accountId, table.attemptedAt)]);

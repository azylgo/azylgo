import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";
import { v118ProfileDocuments } from "./v118-schema";

export const v118DocumentSubjects = sqliteTable("v118_document_subjects", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => v118ProfileDocuments.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  subjectType: text("subject_type").notNull().default("unknown"),
  subjectName: text("subject_name").notNull().default(""),
  source: text("source").notNull().default("user"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("v118_document_subject_unique").on(table.documentId),
  index("v118_document_subject_profile_idx").on(table.profileId, table.subjectType, table.updatedAt),
  check("v118_document_subject_type_check", sql`${table.subjectType} IN ('unknown', 'profile_owner', 'family_member', 'other_person')`),
  check("v118_document_subject_source_check", sql`${table.source} IN ('user', 'reviewer')`),
]);

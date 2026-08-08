import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";

export const v127LegalDrafts = sqliteTable("v127_legal_drafts", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("draft"),
  fieldsJson: text("fields_json").notNull().default("{}"),
  renderedText: text("rendered_text").notNull().default(""),
  sourceIdsJson: text("source_ids_json").notNull().default("[]"),
  decisionNote: text("decision_note").notNull().default(""),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  reviewedByAccountId: text("reviewed_by_account_id").references(() => accounts.id),
  reviewedAt: text("reviewed_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("v127_legal_draft_profile_idx").on(table.profileId, table.updatedAt),
  check("v127_legal_draft_kind_check", sql`${table.kind} IN ('address_change')`),
  check(
    "v127_legal_draft_status_check",
    sql`${table.status} IN ('draft','pending_review','changes_requested','reviewed')`,
  ),
]);

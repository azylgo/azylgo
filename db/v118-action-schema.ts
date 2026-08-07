import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";

export const v118ActionCandidates = sqliteTable("v118_action_candidates", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  ruleKey: text("rule_key").notNull(),
  ruleVersion: integer("rule_version").notNull(),
  reviewLevel: text("review_level").notNull(),
  nextAction: text("next_action").notNull(),
  messageKey: text("message_key").notNull(),
  sourceIdsJson: text("source_ids_json").notNull().default("[]"),
  inputFingerprint: text("input_fingerprint").notNull(),
  status: text("status").notNull().default("candidate"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  confirmedByAccountId: text("confirmed_by_account_id").references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("v118_action_candidate_rule_unique").on(table.profileId, table.ruleKey, table.ruleVersion),
  index("v118_action_candidate_profile_idx").on(table.profileId, table.status, table.reviewLevel),
  check("v118_action_candidate_review_check", sql`${table.reviewLevel} IN ('R1','R2','R3')`),
  check("v118_action_candidate_status_check", sql`${table.status} IN ('candidate','confirmed','rejected','superseded')`),
]);

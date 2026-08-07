import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accounts, personProfiles } from "./schema";
import { v118ProfileDocuments } from "./v118-schema";

export const v118DocumentBundles = sqliteTable("v118_document_bundles", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  title: text("title").notNull(),
  status: text("status").notNull().default("active"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  deletedAt: text("deleted_at"),
}, (table) => [
  index("v118_bundle_profile_idx").on(table.profileId, table.deletedAt, table.updatedAt),
  check("v118_bundle_status_check", sql`${table.status} IN ('active', 'needs_review', 'confirmed', 'dissolved')`),
]);

export const v118DocumentBundleItems = sqliteTable("v118_document_bundle_items", {
  id: text("id").primaryKey(),
  bundleId: text("bundle_id").notNull().references(() => v118DocumentBundles.id),
  documentId: text("document_id").notNull().references(() => v118ProfileDocuments.id),
  position: integer("position").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("v118_bundle_document_unique").on(table.documentId),
  uniqueIndex("v118_bundle_position_unique").on(table.bundleId, table.position),
  index("v118_bundle_item_idx").on(table.bundleId, table.position),
]);

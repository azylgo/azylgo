import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

export type V118BundleItem = {
  itemId: string;
  documentId: string;
  position: number;
  filename: string;
  contentType: string;
  sizeBytes: number;
  analysisStatus: string;
  detectedTitle: string;
};

export type V118DocumentBundle = {
  id: string;
  profileId: string;
  title: string;
  status: "active" | "needs_review" | "confirmed" | "dissolved";
  createdAt: string;
  updatedAt: string;
  items: V118BundleItem[];
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureBundleSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_document_bundles (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','needs_review','confirmed','dissolved')),
      created_by_account_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TEXT,
      FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
      FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_document_bundle_items (
      id TEXT PRIMARY KEY,
      bundle_id TEXT NOT NULL,
      document_id TEXT NOT NULL UNIQUE,
      position INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (bundle_id, position),
      FOREIGN KEY (bundle_id) REFERENCES v118_document_bundles(id),
      FOREIGN KEY (document_id) REFERENCES v118_profile_documents(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_document_subjects (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL UNIQUE,
      profile_id TEXT NOT NULL,
      subject_type TEXT NOT NULL DEFAULT 'unknown' CHECK (subject_type IN ('unknown','profile_owner','family_member','other_person')),
      subject_name TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','reviewer')),
      created_by_account_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (document_id) REFERENCES v118_profile_documents(id),
      FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
      FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_bundle_profile_idx ON v118_document_bundles(profile_id, deleted_at, updated_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_bundle_item_idx ON v118_document_bundle_items(bundle_id, position)"),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_document_subject_profile_idx ON v118_document_subjects(profile_id, subject_type, updated_at)"),
  ]);
}

async function context(user: PortalUser, profileId: string) {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = database();
  await ensureBundleSchema(db);
  return { db, dashboard };
}

async function audit(db: D1Database, accountId: string, profileId: string, action: string, objectId: string, metadata: unknown = {}) {
  await db.prepare(
    "INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), accountId, profileId, action, objectId, JSON.stringify(metadata).slice(0, 4000)).run();
}

async function accessibleBundle(user: PortalUser, bundleId: string) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureBundleSchema(db);
  const row = await db.prepare(
    "SELECT id, profile_id, title, status FROM v118_document_bundles WHERE id = ? AND deleted_at IS NULL",
  ).bind(bundleId).first<{ id: string; profile_id: string; title: string; status: V118DocumentBundle["status"] }>();
  if (!row || !dashboard.profiles.some((profile) => profile.id === row.profile_id)) {
    throw new PortalActionError("Nie znaleziono tego dokumentu.", 404);
  }
  return { db, dashboard, row };
}

export async function listV118DocumentBundles(user: PortalUser, profileId: string): Promise<V118DocumentBundle[]> {
  const { db } = await context(user, profileId);
  const bundles = await db.prepare(
    `SELECT id, profile_id, title, status, created_at, updated_at
     FROM v118_document_bundles
     WHERE profile_id = ? AND deleted_at IS NULL AND status != 'dissolved'
     ORDER BY updated_at DESC`,
  ).bind(profileId).all<{
    id: string; profile_id: string; title: string; status: V118DocumentBundle["status"];
    created_at: string; updated_at: string;
  }>();
  if (!bundles.results.length) return [];
  const ids = bundles.results.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const items = await db.prepare(
    `SELECT i.id item_id, i.bundle_id, i.document_id, i.position,
      d.original_filename, d.content_type, d.size_bytes, d.analysis_status, d.detected_title
     FROM v118_document_bundle_items i
     JOIN v118_profile_documents d ON d.id = i.document_id
     WHERE i.bundle_id IN (${placeholders}) AND d.deleted_at IS NULL
     ORDER BY i.bundle_id, i.position`,
  ).bind(...ids).all<{
    item_id: string; bundle_id: string; document_id: string; position: number;
    original_filename: string; content_type: string; size_bytes: number;
    analysis_status: string; detected_title: string;
  }>();
  const grouped = new Map<string, V118BundleItem[]>();
  for (const item of items.results) {
    const list = grouped.get(item.bundle_id) ?? [];
    list.push({
      itemId: item.item_id,
      documentId: item.document_id,
      position: Number(item.position),
      filename: item.original_filename,
      contentType: item.content_type,
      sizeBytes: Number(item.size_bytes),
      analysisStatus: item.analysis_status,
      detectedTitle: item.detected_title,
    });
    grouped.set(item.bundle_id, list);
  }
  return bundles.results.map((bundle) => ({
    id: bundle.id,
    profileId: bundle.profile_id,
    title: bundle.title,
    status: bundle.status,
    createdAt: bundle.created_at,
    updatedAt: bundle.updated_at,
    items: grouped.get(bundle.id) ?? [],
  }));
}

export async function createV118DocumentBundle(user: PortalUser, profileId: string, rawIds: string[], rawTitle: string) {
  const { db, dashboard } = await context(user, profileId);
  const ids = [...new Set(rawIds)];
  if (ids.length < 2 || ids.length > 100 || ids.some((id) => !/^[a-zA-Z0-9-]{8,64}$/.test(id))) {
    throw new PortalActionError("Wybierz od 2 do 100 stron jednego dokumentu.", 400);
  }
  const placeholders = ids.map(() => "?").join(",");
  const rows = await db.prepare(
    `SELECT d.id, d.profile_id, i.bundle_id,
      COALESCE(s.subject_type, 'unknown') AS subject_type,
      COALESCE(s.subject_name, '') AS subject_name
     FROM v118_profile_documents d
     LEFT JOIN v118_document_bundle_items i ON i.document_id = d.id
     LEFT JOIN v118_document_subjects s ON s.document_id = d.id
     WHERE d.id IN (${placeholders}) AND d.deleted_at IS NULL`,
  ).bind(...ids).all<{
    id: string; profile_id: string; bundle_id: string | null;
    subject_type: string; subject_name: string;
  }>();
  if (rows.results.length !== ids.length || rows.results.some((row) => row.profile_id !== profileId)) {
    throw new PortalActionError("Nie wszystkie pliki należą do tego profilu.", 403);
  }
  if (rows.results.some((row) => row.bundle_id)) throw new PortalActionError("Jeden z plików jest już częścią dokumentu.", 409);
  if (rows.results.some((row) => row.subject_type === "unknown")) {
    throw new PortalActionError("Najpierw wskaż, kogo dotyczy każda wybrana strona.", 409);
  }
  if (rows.results.some((row) => ["family_member", "other_person"].includes(row.subject_type) && !row.subject_name.trim())) {
    throw new PortalActionError("Dopisz, którego członka rodziny albo której osoby dotyczy każda strona.", 409);
  }
  const subjectKeys = new Set(rows.results.map((row) =>
    `${row.subject_type}:${row.subject_name.trim().toLocaleLowerCase("pl")}`));
  if (subjectKeys.size !== 1) {
    throw new PortalActionError("Nie można połączyć w jeden dokument stron dotyczących różnych osób.", 409);
  }

  const bundleId = crypto.randomUUID();
  const title = rawTitle.trim().replace(/\s+/g, " ").slice(0, 180) || `Dokument z ${ids.length} stron`;
  const statements: D1PreparedStatement[] = [db.prepare(
    "INSERT INTO v118_document_bundles (id, profile_id, title, status, created_by_account_id) VALUES (?, ?, ?, 'needs_review', ?)",
  ).bind(bundleId, profileId, title, dashboard.account.id)];
  ids.forEach((documentId, index) => statements.push(db.prepare(
    "INSERT INTO v118_document_bundle_items (id, bundle_id, document_id, position) VALUES (?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), bundleId, documentId, index + 1)));
  statements.push(db.prepare(
    `INSERT INTO v118_review_items
      (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
     VALUES (?, ?, ?, 'document_bundle', 'R1', 'pending', ?, ?)
     ON CONFLICT(profile_id, source_key) DO UPDATE SET status = 'pending', payload_json = excluded.payload_json,
       decision_note = '', reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    crypto.randomUUID(), profileId, `bundle.${bundleId}`,
    JSON.stringify({ bundleId, title, documentIds: ids, subjectType: rows.results[0]?.subject_type }),
    dashboard.account.id,
  ));
  await db.batch(statements);
  await audit(db, dashboard.account.id, profileId, "v118.bundle_created", bundleId, { documentCount: ids.length });
  return listV118DocumentBundles(user, profileId);
}

export async function reorderV118DocumentBundle(user: PortalUser, bundleId: string, rawIds: string[]) {
  const { db, dashboard, row } = await accessibleBundle(user, bundleId);
  const current = await db.prepare(
    "SELECT document_id FROM v118_document_bundle_items WHERE bundle_id = ? ORDER BY position",
  ).bind(bundleId).all<{ document_id: string }>();
  const ids = [...new Set(rawIds)];
  const expected = current.results.map((item) => item.document_id).sort();
  if (ids.length !== expected.length || ids.slice().sort().some((id, index) => id !== expected[index])) {
    throw new PortalActionError("Kolejność nie zawiera dokładnie tych samych stron.", 400);
  }
  const statements: D1PreparedStatement[] = [];
  ids.forEach((id, index) => statements.push(db.prepare(
    "UPDATE v118_document_bundle_items SET position = ? WHERE bundle_id = ? AND document_id = ?",
  ).bind(index + 1001, bundleId, id)));
  ids.forEach((id, index) => statements.push(db.prepare(
    "UPDATE v118_document_bundle_items SET position = ? WHERE bundle_id = ? AND document_id = ?",
  ).bind(index + 1, bundleId, id)));
  statements.push(
    db.prepare(
      "UPDATE v118_document_bundles SET status = 'needs_review', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).bind(bundleId),
    db.prepare(
      `UPDATE v118_review_items SET status = 'pending', payload_json = ?, decision_note = '',
       reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_key = ? AND kind = 'document_bundle'`,
    ).bind(JSON.stringify({ bundleId, title: row.title, documentIds: ids }), row.profile_id, `bundle.${bundleId}`),
  );
  await db.batch(statements);
  await audit(db, dashboard.account.id, row.profile_id, "v118.bundle_reordered", bundleId, { documentIds: ids });
  return listV118DocumentBundles(user, row.profile_id);
}

export async function dissolveV118DocumentBundle(user: PortalUser, bundleId: string) {
  const { db, dashboard, row } = await accessibleBundle(user, bundleId);
  await db.batch([
    db.prepare("DELETE FROM v118_document_bundle_items WHERE bundle_id = ?").bind(bundleId),
    db.prepare("UPDATE v118_document_bundles SET status = 'dissolved', deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(bundleId),
    db.prepare("UPDATE v118_review_items SET status = 'rejected', decision_note = 'Pakiet rozwiązano.', updated_at = CURRENT_TIMESTAMP WHERE profile_id = ? AND source_key = ? AND status = 'pending'").bind(row.profile_id, `bundle.${bundleId}`),
  ]);
  await audit(db, dashboard.account.id, row.profile_id, "v118.bundle_dissolved", bundleId);
  return listV118DocumentBundles(user, row.profile_id);
}

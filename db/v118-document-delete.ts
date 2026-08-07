import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, portalBucket, PortalActionError } from "./portal";
import { listV118DocumentBundles } from "./v118-bundles";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type DeletionRow = {
  id: string;
  profile_id: string;
  object_key: string;
  extracted_object_key: string | null;
  size_bytes: number;
  session_id: string;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureDeletionQueue(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_object_deletion_queue (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      object_key TEXT NOT NULL UNIQUE,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (profile_id) REFERENCES person_profiles(id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_object_deletion_account_idx ON v118_object_deletion_queue(account_id, attempts, created_at)"),
  ]);
}

export async function deleteV118ProfileDocumentSafely(user: PortalUser, documentId: string) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  await ensureDeletionQueue(db);
  const row = await db.prepare(
    `SELECT id, profile_id, object_key, extracted_object_key, size_bytes, session_id
     FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL`,
  ).bind(documentId).first<DeletionRow>();
  if (!row || !dashboard.profiles.some((profile) => profile.id === row.profile_id)) {
    throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  }

  // Ensures bundle tables exist before the invalidation batch.
  await listV118DocumentBundles(user, row.profile_id);
  const objectKeys = [row.object_key, row.extracted_object_key]
    .filter((value): value is string => Boolean(value));
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `UPDATE v118_profile_documents SET upload_status = 'deleted', deleted_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL`,
    ).bind(row.id),
    db.prepare(
      `UPDATE v118_upload_sessions SET file_count = MAX(file_count - 1, 0),
       total_bytes = MAX(total_bytes - ?, 0), updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).bind(row.size_bytes, row.session_id),
    db.prepare(
      `UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_id = ? AND superseded_at IS NULL`,
    ).bind(row.profile_id, row.id),
    db.prepare(
      `UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_id = ? AND status != 'superseded'`,
    ).bind(row.profile_id, row.id),
    db.prepare(
      `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Dokument usunięto.',
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_key = ? AND status = 'pending'`,
    ).bind(row.profile_id, `document.${row.id}`),
    db.prepare(
      `UPDATE v118_document_bundles SET status = 'dissolved', deleted_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND deleted_at IS NULL AND id IN (
         SELECT bundle_id FROM v118_document_bundle_items WHERE document_id = ?
       )`,
    ).bind(row.profile_id, row.id),
    db.prepare(
      `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Pakiet rozwiązano po usunięciu strony.',
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'document_bundle' AND status = 'pending'
         AND source_key IN (
           SELECT 'bundle.' || bundle_id FROM v118_document_bundle_items WHERE document_id = ?
         )`,
    ).bind(row.profile_id, row.id),
    db.prepare(
      `DELETE FROM v118_document_bundle_items WHERE bundle_id IN (
         SELECT id FROM v118_document_bundles
         WHERE profile_id = ? AND status = 'dissolved' AND deleted_at IS NOT NULL
       )`,
    ).bind(row.profile_id),
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v118.document_deleted', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, row.profile_id, row.id,
      JSON.stringify({ invalidatedProceedings: true, dissolvedBundles: true }),
    ),
  ];
  for (const objectKey of objectKeys) {
    statements.push(db.prepare(
      `INSERT INTO v118_object_deletion_queue
        (id, account_id, profile_id, object_key)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(object_key) DO UPDATE SET account_id = excluded.account_id,
         profile_id = excluded.profile_id, updated_at = CURRENT_TIMESTAMP`,
    ).bind(crypto.randomUUID(), dashboard.account.id, row.profile_id, objectKey));
  }
  await db.batch(statements);
  return objectKeys;
}

export async function retryV118ObjectDeletionQueue(user: PortalUser, limit = 50) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureDeletionQueue(db);
  const rows = await db.prepare(
    `SELECT id, object_key FROM v118_object_deletion_queue
     WHERE account_id = ? ORDER BY attempts, created_at LIMIT ?`,
  ).bind(dashboard.account.id, Math.max(1, Math.min(limit, 100))).all<{
    id: string;
    object_key: string;
  }>();
  let deleted = 0;
  let pending = 0;
  for (const row of rows.results) {
    try {
      await portalBucket().delete(row.object_key);
      await db.prepare("DELETE FROM v118_object_deletion_queue WHERE id = ?").bind(row.id).run();
      deleted += 1;
    } catch (error) {
      await db.prepare(
        `UPDATE v118_object_deletion_queue SET attempts = attempts + 1,
         last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind(error instanceof Error ? error.message.slice(0, 300) : "R2 deletion failed", row.id).run();
      pending += 1;
    }
  }
  return { deleted, pending };
}

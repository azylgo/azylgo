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

type V118ObjectDeletionBindings = {
  db: D1Database;
  bucket: R2Bucket;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function ensureV118ObjectDeletionQueue(db: D1Database) {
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

export async function commitV118ProfileDocumentDeletion(
  db: D1Database,
  row: DeletionRow,
  accountId: string,
  options: { expiredSessionId?: string } = {},
) {
  const deletionMarker = `private-ai-delete:${crypto.randomUUID()}`;
  const expirationGuard = options.expiredSessionId
    ? `AND session_id = ? AND EXISTS (SELECT 1 FROM v118_upload_sessions
        WHERE id = ? AND account_id = ? AND expires_at <= CURRENT_TIMESTAMP
          AND status IN ('active', 'expired'))`
    : "";
  const guard = `EXISTS (SELECT 1 FROM v118_profile_documents
    WHERE id = ? AND analysis_provider = ? AND deleted_at IS NOT NULL)`;
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `UPDATE v118_profile_documents SET upload_status = 'deleted', deleted_at = CURRENT_TIMESTAMP,
       analysis_status = 'unavailable', analysis_provider = ?, failure_reason = 'DOCUMENT_DELETED',
       updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND profile_id = ? AND object_key = ? AND deleted_at IS NULL ${expirationGuard}`,
    ).bind(
      deletionMarker, row.id, row.profile_id, row.object_key,
      ...(options.expiredSessionId ? [options.expiredSessionId, options.expiredSessionId, accountId] : []),
    ),
    db.prepare(
      `UPDATE v118_upload_sessions SET file_count = MAX(file_count - 1, 0),
       total_bytes = MAX(total_bytes - ?, 0), updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND ${guard}`,
    ).bind(row.size_bytes, row.session_id, row.id, deletionMarker),
    db.prepare(
      `UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_id = ? AND superseded_at IS NULL AND ${guard}`,
    ).bind(row.profile_id, row.id, row.id, deletionMarker),
    db.prepare(
      `UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_id = ? AND status != 'superseded' AND ${guard}`,
    ).bind(row.profile_id, row.id, row.id, deletionMarker),
    db.prepare(
      `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Dokument usunięto.',
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_key = ? AND status = 'pending' AND ${guard}`,
    ).bind(row.profile_id, `document.${row.id}`, row.id, deletionMarker),
    db.prepare(
      `UPDATE v118_document_bundles SET status = 'dissolved', deleted_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND deleted_at IS NULL AND id IN (
         SELECT bundle_id FROM v118_document_bundle_items WHERE document_id = ?
       ) AND ${guard}`,
    ).bind(row.profile_id, row.id, row.id, deletionMarker),
    db.prepare(
      `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Pakiet rozwiązano po usunięciu strony.',
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'document_bundle' AND status = 'pending'
         AND source_key IN (
           SELECT 'bundle.' || bundle_id FROM v118_document_bundle_items WHERE document_id = ?
         ) AND ${guard}`,
    ).bind(row.profile_id, row.id, row.id, deletionMarker),
    db.prepare(
      `DELETE FROM v118_document_bundle_items WHERE bundle_id IN (
         SELECT id FROM v118_document_bundles
         WHERE profile_id = ? AND status = 'dissolved' AND deleted_at IS NOT NULL
       ) AND ${guard}`,
    ).bind(row.profile_id, row.id, deletionMarker),
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       SELECT ?, ?, ?, 'v118.document_deleted', ?, ? WHERE ${guard}`,
    ).bind(
      crypto.randomUUID(), accountId, row.profile_id, row.id,
      JSON.stringify({ invalidatedProceedings: true, dissolvedBundles: true }),
      row.id, deletionMarker,
    ),
    db.prepare(
      `INSERT INTO v118_object_deletion_queue (id, account_id, profile_id, object_key)
       SELECT 'v118-delete:' || candidate.object_key, ?, ?, candidate.object_key
       FROM (
         SELECT object_key FROM v118_profile_documents WHERE id = ? AND analysis_provider = ?
         UNION
         SELECT extracted_object_key FROM v118_profile_documents
           WHERE id = ? AND analysis_provider = ? AND extracted_object_key IS NOT NULL
         UNION
         SELECT extracted_object_key FROM private_ai_analysis_receipts
           WHERE kind = 'v118' AND document_id = ? AND extracted_object_key IS NOT NULL
             AND ${guard}
         UNION
         SELECT object_key FROM private_ai_r2_cleanup_outbox
           WHERE kind = 'v118' AND document_id = ?
             AND NOT (reason = 'staging-ocr' AND status = 'pending') AND ${guard}
       ) AS candidate
       WHERE candidate.object_key IS NOT NULL AND candidate.object_key != ''
       ON CONFLICT(object_key) DO UPDATE SET account_id = excluded.account_id,
         profile_id = excluded.profile_id, updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      accountId, row.profile_id,
      row.id, deletionMarker,
      row.id, deletionMarker,
      row.id, row.id, deletionMarker,
      row.id, row.id, deletionMarker,
    ),
    db.prepare(
      `DELETE FROM private_ai_analysis_receipts WHERE kind = 'v118' AND document_id = ? AND ${guard}`,
    ).bind(row.id, row.id, deletionMarker),
    db.prepare(
      `DELETE FROM private_ai_r2_cleanup_outbox WHERE kind = 'v118' AND document_id = ?
       AND NOT (reason = 'staging-ocr' AND status = 'pending') AND ${guard}`,
    ).bind(row.id, row.id, deletionMarker),
  ];
  const results = await db.batch(statements);
  if (results[0]?.meta.changes !== 1) {
    throw new PortalActionError("Dokument został już usunięty lub zmieniony.", 409);
  }
  return { deletionMarker };
}

export async function deleteV118ProfileDocumentSafely(user: PortalUser, documentId: string) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  await ensureV118ObjectDeletionQueue(db);
  const row = await db.prepare(
    `SELECT id, profile_id, object_key, extracted_object_key, size_bytes, session_id
     FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL`,
  ).bind(documentId).first<DeletionRow>();
  if (!row || !dashboard.profiles.some((profile) => profile.id === row.profile_id)) {
    throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  }

  // Ensures bundle tables exist before the invalidation batch.
  await listV118DocumentBundles(user, row.profile_id);
  await commitV118ProfileDocumentDeletion(db, row, dashboard.account.id);
  return [row.object_key, row.extracted_object_key].filter((value): value is string => Boolean(value));
}

export async function drainV118ObjectDeletionQueue(
  bindings: V118ObjectDeletionBindings,
  options: { accountId?: string; limit?: number } = {},
) {
  await ensureV118ObjectDeletionQueue(bindings.db);
  const limit = Math.max(1, Math.min(options.limit ?? 50, 100));
  const statement = options.accountId
    ? bindings.db.prepare(
      `SELECT id, object_key FROM v118_object_deletion_queue
       WHERE account_id = ? ORDER BY attempts, created_at LIMIT ?`,
    ).bind(options.accountId, limit)
    : bindings.db.prepare(
      `SELECT id, object_key FROM v118_object_deletion_queue
       ORDER BY attempts, created_at LIMIT ?`,
    ).bind(limit);
  const rows = await statement.all<{
    id: string;
    object_key: string;
  }>();
  let deleted = 0;
  let pending = 0;
  for (const row of rows.results) {
    try {
      await bindings.bucket.delete(row.object_key);
      await bindings.db.prepare(
        "DELETE FROM v118_object_deletion_queue WHERE id = ? AND object_key = ?",
      ).bind(row.id, row.object_key).run();
      deleted += 1;
    } catch {
      await bindings.db.prepare(
        `UPDATE v118_object_deletion_queue SET attempts = attempts + 1,
         last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind("R2 deletion failed", row.id).run();
      pending += 1;
    }
  }
  return { deleted, pending };
}

export async function retryV118ObjectDeletionQueue(user: PortalUser, limit = 50) {
  const dashboard = await getDashboard(user);
  const db = database();
  return drainV118ObjectDeletionQueue(
    { db, bucket: portalBucket() },
    { accountId: dashboard.account.id, limit },
  );
}

import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, portalBucket, PortalActionError } from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ExpiredDocumentRow = {
  id: string;
  session_id: string;
  profile_id: string;
  object_key: string;
  extracted_object_key: string | null;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export type V118CleanupResult = {
  expiredSessions: number;
  deletedDocuments: number;
  pendingRetryDocuments: number;
};

export async function cleanupExpiredV118Uploads(user: PortalUser): Promise<V118CleanupResult> {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);

  const sessions = await db.prepare(
    `SELECT id FROM v118_upload_sessions
     WHERE account_id = ? AND expires_at <= CURRENT_TIMESTAMP AND status IN ('active', 'expired')
     ORDER BY expires_at LIMIT 50`,
  ).bind(dashboard.account.id).all<{ id: string }>();
  if (sessions.results.length === 0) {
    return { expiredSessions: 0, deletedDocuments: 0, pendingRetryDocuments: 0 };
  }

  const sessionIds = sessions.results.map((row) => row.id);
  const placeholders = sessionIds.map(() => "?").join(", ");
  const documents = await db.prepare(
    `SELECT id, session_id, profile_id, object_key, extracted_object_key
     FROM v118_profile_documents
     WHERE session_id IN (${placeholders}) AND deleted_at IS NULL
     ORDER BY created_at LIMIT 500`,
  ).bind(...sessionIds).all<ExpiredDocumentRow>();

  const deletedDocuments: ExpiredDocumentRow[] = [];
  let pendingRetryDocuments = 0;
  for (const document of documents.results) {
    try {
      const keys = [document.object_key, document.extracted_object_key].filter((value): value is string => Boolean(value));
      if (keys.length) await portalBucket().delete(keys);
      deletedDocuments.push(document);
    } catch {
      pendingRetryDocuments += 1;
    }
  }

  const statements: D1PreparedStatement[] = [
    ...sessionIds.map((sessionId) => db.prepare(
      "UPDATE v118_upload_sessions SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).bind(sessionId)),
  ];
  for (const document of deletedDocuments) {
    statements.push(
      db.prepare(
        `UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND source_id = ? AND superseded_at IS NULL`,
      ).bind(document.profile_id, document.id),
      db.prepare(
        `UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND source_id = ? AND status != 'superseded'`,
      ).bind(document.profile_id, document.id),
      db.prepare(
        `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Dokument usunięto po wygaśnięciu sesji.',
         updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND source_key = ? AND status = 'pending'`,
      ).bind(document.profile_id, `document.${document.id}`),
      db.prepare(
        `UPDATE v118_document_bundles SET status = 'dissolved', deleted_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND deleted_at IS NULL AND id IN (
           SELECT bundle_id FROM v118_document_bundle_items WHERE document_id = ?
         )`,
      ).bind(document.profile_id, document.id),
      db.prepare(
        `UPDATE v118_review_items SET status = 'rejected',
         decision_note = 'Pakiet rozwiązano po wygaśnięciu jednej ze stron.', updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND kind = 'document_bundle' AND status = 'pending'
           AND source_key IN (
             SELECT 'bundle.' || bundle_id FROM v118_document_bundle_items WHERE document_id = ?
           )`,
      ).bind(document.profile_id, document.id),
      db.prepare(
        `DELETE FROM v118_document_bundle_items WHERE bundle_id IN (
           SELECT id FROM v118_document_bundles
           WHERE profile_id = ? AND status = 'dissolved' AND deleted_at IS NOT NULL
         )`,
      ).bind(document.profile_id),
      db.prepare(
        `UPDATE v118_profile_documents SET upload_status = 'deleted', deleted_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind(document.id),
    );
  }
  statements.push(db.prepare(
    `INSERT INTO v118_audit_events (id, account_id, action, metadata_json)
     VALUES (?, ?, 'v118.expired_upload_cleanup', ?)`,
  ).bind(crypto.randomUUID(), dashboard.account.id, JSON.stringify({
    sessionCount: sessionIds.length,
    deletedDocuments: deletedDocuments.length,
    pendingRetryDocuments,
    invalidatedDerivedState: true,
  })));
  await db.batch(statements);

  return {
    expiredSessions: sessionIds.length,
    deletedDocuments: deletedDocuments.length,
    pendingRetryDocuments,
  };
}

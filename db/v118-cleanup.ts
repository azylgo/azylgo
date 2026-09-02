import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import {
  commitV118ProfileDocumentDeletion,
  ensureV118ObjectDeletionQueue,
} from "./v118-document-delete";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ExpiredDocumentRow = {
  id: string;
  session_id: string;
  profile_id: string;
  object_key: string;
  extracted_object_key: string | null;
  size_bytes: number;
};

type ExpiredSessionRow = {
  id: string;
  account_id: string;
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

export async function reconcileExpiredV118Uploads(
  db: D1Database,
  options: { accountId?: string; sessionLimit?: number; documentLimit?: number } = {},
): Promise<V118CleanupResult> {
  await ensureV118Schema(db);
  await ensureV118ObjectDeletionQueue(db);

  const sessionLimit = Math.max(1, Math.min(options.sessionLimit ?? 50, 50));
  const documentLimit = Math.max(1, Math.min(options.documentLimit ?? 500, 500));
  const sessionStatement = options.accountId
    ? db.prepare(
      `SELECT id, account_id FROM v118_upload_sessions
       WHERE account_id = ? AND expires_at <= CURRENT_TIMESTAMP AND status IN ('active', 'expired')
       ORDER BY expires_at LIMIT ?`,
    ).bind(options.accountId, sessionLimit)
    : db.prepare(
      `SELECT id, account_id FROM v118_upload_sessions
       WHERE expires_at <= CURRENT_TIMESTAMP AND status IN ('active', 'expired')
       ORDER BY expires_at LIMIT ?`,
    ).bind(sessionLimit);
  const sessions = await sessionStatement.all<ExpiredSessionRow>();
  if (sessions.results.length === 0) {
    return { expiredSessions: 0, deletedDocuments: 0, pendingRetryDocuments: 0 };
  }

  const sessionIds = sessions.results.map((row) => row.id);
  const placeholders = sessionIds.map(() => "?").join(", ");
  const documents = await db.prepare(
    `SELECT id, session_id, profile_id, object_key, extracted_object_key, size_bytes
     FROM v118_profile_documents
     WHERE session_id IN (${placeholders}) AND deleted_at IS NULL
     ORDER BY created_at LIMIT ?`,
  ).bind(...sessionIds, documentLimit).all<ExpiredDocumentRow>();

  const accountBySession = new Map(sessions.results.map((session) => [session.id, session.account_id]));
  let deletedDocuments = 0;
  let pendingRetryDocuments = 0;
  for (const document of documents.results) {
    const accountId = accountBySession.get(document.session_id);
    if (!accountId) {
      pendingRetryDocuments += 1;
      continue;
    }
    try {
      await commitV118ProfileDocumentDeletion(db, document, accountId, {
        expiredSessionId: document.session_id,
      });
      deletedDocuments += 1;
    } catch {
      pendingRetryDocuments += 1;
    }
  }

  const expirationResults = await db.batch(sessions.results.map((session) => db.prepare(
    `UPDATE v118_upload_sessions SET status = 'expired', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND account_id = ? AND expires_at <= CURRENT_TIMESTAMP
       AND status IN ('active', 'expired')
       AND NOT EXISTS (
         SELECT 1 FROM v118_profile_documents
         WHERE session_id = ? AND deleted_at IS NULL
       )`,
  ).bind(session.id, session.account_id, session.id)));
  const expiredSessions = expirationResults.reduce(
    (total, result) => total + Number(result.meta.changes === 1),
    0,
  );

  const accounts = [...new Set(sessions.results.map((session) => session.account_id))];
  if (accounts.length > 0) {
    await db.batch(accounts.map((accountId) => db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, action, metadata_json)
       VALUES (?, ?, 'v118.expired_upload_cleanup', ?)`,
    ).bind(crypto.randomUUID(), accountId, JSON.stringify({
      sessionCount: sessions.results.filter((session) => session.account_id === accountId).length,
      deletedDocuments,
      pendingRetryDocuments,
      invalidatedDerivedState: true,
    }))));
  }

  return {
    expiredSessions,
    deletedDocuments,
    pendingRetryDocuments,
  };
}

export async function cleanupExpiredV118Uploads(user: PortalUser): Promise<V118CleanupResult> {
  const dashboard = await getDashboard(user);
  return reconcileExpiredV118Uploads(database(), { accountId: dashboard.account.id });
}

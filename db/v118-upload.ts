import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

const MAX_SESSION_FILES = 100;
const MAX_SESSION_BYTES = 500 * 1024 * 1024;

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function registerV118ProfileDocumentAtomically(
  user: PortalUser,
  input: {
    id: string;
    profileId: string;
    sessionId: string;
    objectKey: string;
    originalFilename: string;
    contentType: string;
    sizeBytes: number;
    digest: string;
    objectVersion: string;
  },
) {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === input.profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = database();
  await ensureV118Schema(db);
  const results = await db.batch([
    db.prepare(
      `INSERT INTO v118_profile_documents
        (id, session_id, profile_id, object_key, original_filename, content_type, size_bytes,
         digest, object_version, duplicate_of_document_id, sequence_index, uploaded_by_account_id)
       SELECT ?, session.id, session.profile_id, ?, ?, ?, ?, ?, ?,
         (SELECT existing.id FROM v118_profile_documents existing
          WHERE existing.profile_id = session.profile_id AND existing.digest = ?
            AND existing.deleted_at IS NULL ORDER BY existing.created_at LIMIT 1),
         session.file_count + 1, ?
       FROM v118_upload_sessions session
       WHERE session.id = ? AND session.profile_id = ? AND session.account_id = ?
         AND session.status = 'active' AND session.expires_at > CURRENT_TIMESTAMP
         AND session.file_count < ? AND session.total_bytes + ? <= ?`,
    ).bind(
      input.id, input.objectKey, input.originalFilename, input.contentType, input.sizeBytes,
      input.digest, input.objectVersion, input.digest, dashboard.account.id, input.sessionId, input.profileId,
      dashboard.account.id, MAX_SESSION_FILES, input.sizeBytes, MAX_SESSION_BYTES,
    ),
    db.prepare(
      `UPDATE v118_upload_sessions SET file_count = file_count + 1,
       total_bytes = total_bytes + ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND account_id = ?
         AND EXISTS (SELECT 1 FROM v118_profile_documents WHERE id = ? AND session_id = ?)`,
    ).bind(input.sizeBytes, input.sessionId, dashboard.account.id, input.id, input.sessionId),
  ]);
  if (!results[0]?.meta.changes) {
    throw new PortalActionError("Sesja wygasła albo osiągnęła limit 100 plików lub 500 MB.", 413);
  }
  const row = await db.prepare(
    "SELECT duplicate_of_document_id, sequence_index FROM v118_profile_documents WHERE id = ?",
  ).bind(input.id).first<{ duplicate_of_document_id: string | null; sequence_index: number }>();
  if (!row) throw new PortalActionError("Nie udało się zarejestrować dokumentu.", 503);
  await db.prepare(
    `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
     VALUES (?, ?, ?, 'v118.document_uploaded', ?, ?)`,
  ).bind(
    crypto.randomUUID(), dashboard.account.id, input.profileId, input.id,
    JSON.stringify({ sizeBytes: input.sizeBytes, duplicate: Boolean(row.duplicate_of_document_id) }),
  ).run();
  return {
    id: input.id,
    duplicateOfDocumentId: row.duplicate_of_document_id,
    sequenceIndex: Number(row.sequence_index),
  };
}

export async function v118ProfileDocumentRegistrationState(
  user: PortalUser,
  input: { id: string; profileId: string; sessionId: string; objectKey: string },
): Promise<"registered" | "absent" | "conflict"> {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === input.profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = database();
  await ensureV118Schema(db);
  const rows = await db.prepare(
    `SELECT id, profile_id, session_id, object_key FROM v118_profile_documents
     WHERE (id = ? OR object_key = ?) AND deleted_at IS NULL LIMIT 2`,
  ).bind(input.id, input.objectKey).all<{
    id: string;
    profile_id: string;
    session_id: string;
    object_key: string;
  }>();
  if (rows.results.length === 0) return "absent";
  if (
    rows.results.length === 1
    && rows.results[0].id === input.id
    && rows.results[0].profile_id === input.profileId
    && rows.results[0].session_id === input.sessionId
    && rows.results[0].object_key === input.objectKey
  ) return "registered";
  return "conflict";
}

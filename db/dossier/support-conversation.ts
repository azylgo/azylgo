import { encryptDossierText, decryptDossierText, encryptDossierJson, decryptDossierJson, opaqueId } from "@/lib/server/crypto/dossier-envelope";
import { requireCapability } from "@/lib/server/authorization/principal";
import { assertDossierMutable } from "@/lib/server/authorization/dossier-authority";
import { requireString } from "@/lib/server/http/private-api";
import type { SupportConversation, SupportRequest, SupportTicket } from "@/shared/contracts/support";
import { appendAudit, recordContentAccess } from "./audit";
import {
  STAFF_LANGUAGE_TAG,
  dossierLanguages,
  queueCommentTranslation,
  readCommentTranslations,
} from "./message-translation";
import { DossierError } from "./errors";
import { runIdempotent } from "./idempotency";
import type { ApplicantPrincipal, DossierRow, StaffPrincipal } from "./types";

const THREAD = "applicant_support";
const TASK = "support_conversation";
type Context = { db: D1Database; dossier: DossierRow; principal: ApplicantPrincipal | StaffPrincipal; requestId: string };
type Command = Context & { key: string; body: Record<string, unknown> };
const target = (dossierId: string, kind: string, id: string) => ({ dossierId, kind, id, version: 1 });
const ticketId = (dossierId: string) => `support_${dossierId}`;
const missing = () => new DossierError("NOT_FOUND", "The conversation was not found.", 404);

export async function supportStaffContext(db: D1Database, principal: StaffPrincipal, dossierId: string, requestId: string, claim = false): Promise<Context> {
  requireCapability(principal, "operations.manage");
  const dossier = await db.prepare(`SELECT d.* FROM dossiers d JOIN dossier_tasks t ON t.dossier_id = d.id
    WHERE d.id = ? AND d.status = 'active' AND t.id = ? AND t.task_kind = ?
    AND ((t.assignee_kind = 'staff' AND t.assignee_id = ?) OR
      (? = 1 AND (t.assignee_kind = 'queue' OR NOT EXISTS (
        SELECT 1 FROM staff_identities s WHERE s.id = t.assignee_id AND s.status = 'active'))))`)
    .bind(dossierId, ticketId(dossierId), TASK, principal.id, claim ? 1 : 0).first<DossierRow>();
  if (!dossier) throw missing();
  // This permits only the explicitly requested support conversation, not general case-file access.
  return { db, principal, dossier, requestId };
}

export async function supportQueue(db: D1Database, principal: StaffPrincipal, requestId: string): Promise<SupportTicket[]> {
  requireCapability(principal, "operations.manage");
  const rows = await db.prepare(`SELECT t.dossier_id, t.status, t.updated_at, t.assignee_kind, t.assignee_id
    FROM dossier_tasks t JOIN dossiers d ON d.id = t.dossier_id
    WHERE t.task_kind = ? AND d.status = 'active' AND t.status IN ('open','in_progress')
      AND (t.assignee_kind = 'queue' OR t.assignee_id = ? OR NOT EXISTS (
        SELECT 1 FROM staff_identities s WHERE s.id = t.assignee_id AND s.status = 'active'))
    ORDER BY t.updated_at, t.id LIMIT 100`).bind(TASK, principal.id)
    .all<{ dossier_id: string; status: string; updated_at: string; assignee_kind: string; assignee_id: string }>();
  await appendAudit({ db, principal, requestId, capability: "operations.manage", purposeKey: "applicant_support",
    action: "support.queue.list", targetKind: "support_conversation", outcome: "allowed", metadata: { result_count: rows.results.length } });
  return rows.results.map(row => ({ dossierId: row.dossier_id, status: row.status, updatedAt: row.updated_at,
    assignedToMe: row.assignee_kind === "staff" && row.assignee_id === principal.id }));
}

export async function readSupport(context: Context, before: string | null = null): Promise<SupportConversation> {
  if (before !== null && !/^[1-9][0-9]{0,14}$/.test(before)) throw new DossierError("BAD_REQUEST", "Invalid message cursor.");
  const { db, dossier, principal, requestId } = context;
  if (principal.kind === "account" && dossier.owner_account_id !== principal.id) throw missing();
  await recordContentAccess({ db, dossierId: dossier.id, principal, requestId, resourceKind: "support_conversation",
    resourceId: dossier.id, accessKind: "read", purposeKey: "applicant_support",
    ...(principal.kind === "staff" ? { capability: "operations.manage" } : {}) });
  const rows = await db.prepare(`SELECT rowid AS sequence, id, author_kind, body_encrypted,
      source_language_tag, created_at FROM dossier_comments
    WHERE dossier_id = ? AND thread_kind = ? AND thread_id = ? AND status = 'visible'
      AND (? IS NULL OR rowid < ?) ORDER BY rowid DESC LIMIT 51`)
    .bind(dossier.id, THREAD, dossier.id, before, before)
    .all<{ sequence: number; id: string; author_kind: "account" | "staff"; body_encrypted: string; source_language_tag: string | null; created_at: string }>();
  const page = rows.results.slice(0, 50);
  // Staff always read Polish; the applicant always reads the cabinet language.
  // The original is returned in every case and is never replaced.
  const languages = await dossierLanguages(db, dossier.id);
  const readerLanguageTag = principal.kind === "staff"
    ? languages.staffLanguageTag
    : languages.applicantLanguageTag;
  const translations = await readCommentTranslations({
    db,
    dossierId: dossier.id,
    commentIds: page.map(row => row.id),
    targetLanguageTag: readerLanguageTag,
  });
  const requests = await db.prepare(`SELECT id, request_encrypted, response_encrypted,
      request_kind, status, package_id, document_key, page_id,
      response_upload_session_id, due_on, created_at, answered_at
    FROM dossier_information_requests
    WHERE dossier_id = ? AND id LIKE 'supportreq_%'
      AND status IN ('open','answered_pending_review')
    ORDER BY created_at LIMIT 30`)
    .bind(dossier.id).all<{
      id: string; request_encrypted: string; response_encrypted: string | null;
      request_kind: SupportRequest["requestKind"]; status: SupportRequest["status"];
      package_id: string | null; document_key: string | null; page_id: string | null;
      response_upload_session_id: string | null; due_on: string | null;
      created_at: string; answered_at: string | null;
    }>();
  const decodedRequests = await Promise.all(requests.results.map(async row => ({
    row,
    payload: await decryptDossierJson<Pick<SupportRequest, "kind" | "text"> & {
      requestKind?: SupportRequest["requestKind"];
      commentId?: string;
    }>(row.request_encrypted, target(dossier.id, "support_request", row.id)),
  })));
  const requestTranslations = await readCommentTranslations({
    db,
    dossierId: dossier.id,
    commentIds: decodedRequests
      .map(({ payload }) => payload.commentId ?? "")
      .filter((value) => /^[A-Za-z0-9:_-]{8,180}$/.test(value)),
    targetLanguageTag: readerLanguageTag,
  });
  const state = await db.prepare(`SELECT
    (SELECT status FROM dossier_tasks WHERE id = ? AND dossier_id = ?) AS status,
    (SELECT COUNT(*) FROM dossier_notifications WHERE dossier_id = ? AND recipient_kind = 'account'
      AND recipient_id = ? AND notification_kind = 'support_reply' AND read_at IS NULL) AS unread`)
    .bind(ticketId(dossier.id), dossier.id, dossier.id, dossier.owner_account_id).first<{ status: string | null; unread: number }>();
  return {
    messages: await Promise.all(page.reverse().map(async row => {
      const translation = translations.get(row.id);
      const sourceLanguageTag = row.source_language_tag
        ?? (row.author_kind === "staff" ? STAFF_LANGUAGE_TAG : languages.applicantLanguageTag);
      return {
        id: row.id,
        author: row.author_kind,
        createdAt: row.created_at,
        body: await decryptDossierText(row.body_encrypted, target(dossier.id, "support_message", row.id)),
        sourceLanguageTag,
        readerLanguageTag,
        translation: sourceLanguageTag === readerLanguageTag || !translation
          ? null
          : { status: translation.status, body: translation.body, languageTag: translation.targetLanguageTag },
      };
    })),
    readerLanguageTag,
    requests: await Promise.all(decodedRequests.map(async ({ row, payload }) => {
      const requestTranslation = payload.commentId
        ? requestTranslations.get(payload.commentId)
        : null;
      return {
        id: row.id,
        kind: payload.kind,
        requestKind: payload.requestKind ?? row.request_kind,
        text: principal.kind === "account"
          && requestTranslation?.status === "ready"
          && requestTranslation.body
          ? requestTranslation.body
          : payload.text,
        status: row.status,
        packageId: row.package_id,
        documentKey: row.document_key,
        pageId: row.page_id,
        responseUploadSessionId: row.response_upload_session_id,
        responseText: row.response_encrypted
          ? await decryptDossierText(row.response_encrypted, target(dossier.id, "support_response", row.id))
          : null,
        dueOn: row.due_on,
        createdAt: row.created_at,
        answeredAt: row.answered_at,
      };
    })),
    nextCursor: rows.results.length > 50 ? String(page[0].sequence) : null,
    waitingForOperator: state?.status === "open" || state?.status === "in_progress",
    unreadReplies: Number(state?.unread ?? 0),
  };
}

export async function supportCommand(context: Command) {
  const { db, dossier, principal, body, key, requestId } = context;
  assertDossierMutable(dossier);
  if (principal.kind === "account" && dossier.owner_account_id !== principal.id) throw missing();
  const action = requireString(body, "action", 32);
  if (principal.kind === "staff") requireCapability(principal, "operations.manage");
  const allowed = principal.kind === "account" ? ["message", "mark_read"] : ["claim", "reply", "request_document", "request_answer", "close_request"];
  if (!allowed.includes(action)) throw new DossierError("BAD_REQUEST", "Unknown conversation action.");
  const result = await runIdempotent({ db, principal, key, operation: `support.${action}`,
    request: { dossierId: dossier.id, ...body }, execute: async () => {
      if (action === "mark_read") {
        await db.prepare(`UPDATE dossier_notifications SET read_at = CURRENT_TIMESTAMP WHERE dossier_id = ?
          AND recipient_kind = 'account' AND recipient_id = ? AND notification_kind = 'support_reply' AND read_at IS NULL`)
          .bind(dossier.id, principal.id).run();
      } else if (action === "claim") {
        const claimed = await db.prepare(`UPDATE dossier_tasks SET assignee_kind = 'staff', assignee_id = ?,
          status = 'in_progress', revision = revision + 1, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND dossier_id = ? AND task_kind = ? AND (assignee_kind = 'queue' OR assignee_id = ?
            OR NOT EXISTS (SELECT 1 FROM staff_identities s WHERE s.id = dossier_tasks.assignee_id AND s.status = 'active'))
          AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND status = 'active')`)
          .bind(principal.id, ticketId(dossier.id), dossier.id, TASK, principal.id, dossier.id).run();
        if (!claimed.meta.changes) throw new DossierError("CONFLICT", "Another operator has this conversation.", 409);
      } else if (action === "close_request") {
        const id = requireString(body, "requestId", 160);
        await db.prepare(`UPDATE dossier_information_requests SET status = 'closed', revision = revision + 1,
          updated_at = CURRENT_TIMESTAMP WHERE id = ? AND dossier_id = ? AND id LIKE 'supportreq_%'
          AND status IN ('open','answered','answered_pending_review')`).bind(id, dossier.id).run();
      } else {
        const text = requireString(body, "message", 4000).trim();
        if (!text) throw new DossierError("BAD_REQUEST", "A message is required.");
        if (principal.kind === "account" && body.answerRequestId) {
          const id = requireString(body, "answerRequestId", 160);
          const requested = await db.prepare(`SELECT id FROM dossier_information_requests WHERE id = ? AND dossier_id = ?
            AND id LIKE 'supportreq_%' AND status = 'open'`).bind(id, dossier.id).first();
          if (!requested) throw missing();
        }
        const messageId = opaqueId("supportmsg");
        // Staff write Polish, the applicant writes the cabinet language. The
        // source language is recorded so the asynchronous translation never has
        // to guess and never overwrites the stored original.
        const conversationLanguages = await dossierLanguages(db, dossier.id);
        const sourceLanguageTag = principal.kind === "staff"
          ? conversationLanguages.staffLanguageTag
          : conversationLanguages.applicantLanguageTag;
        const encrypted = await encryptDossierText(text, target(dossier.id, "support_message", messageId));
        const title = await encryptDossierText(TASK, target(dossier.id, "task-title", ticketId(dossier.id)));
        const statements = [
          db.prepare(`INSERT INTO dossier_comments (id, dossier_id, thread_kind, thread_id, author_kind, author_id, body_encrypted, source_language_tag)
            SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND status = 'active')`)
            .bind(messageId, dossier.id, THREAD, dossier.id, principal.kind, principal.id, encrypted, sourceLanguageTag, dossier.id),
          db.prepare(`INSERT INTO dossier_tasks (id, dossier_id, task_kind, title_encrypted, assignee_kind, assignee_id, status, created_by_kind, created_by_id)
            SELECT ?, ?, ?, ?, 'queue', 'applicant_support', 'open', ?, ?
            WHERE EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)
            ON CONFLICT(id) DO UPDATE SET status = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP, completed_at = NULL`)
            .bind(ticketId(dossier.id), dossier.id, TASK, title, principal.kind, principal.id, messageId, principal.kind === "account" ? "open" : "completed"),
        ];
        if (principal.kind === "staff") {
          statements.push(db.prepare(`INSERT INTO dossier_notifications
            (id, dossier_id, recipient_kind, recipient_id, notification_kind, resource_kind, resource_id)
            SELECT ?, ?, 'account', ?, 'support_reply', 'support_conversation', ?
            WHERE EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)`)
            .bind(opaqueId("notice"), dossier.id, dossier.owner_account_id, dossier.id, messageId));
          if (action === "request_document" || action === "request_answer") {
            const id = opaqueId("supportreq");
            const requestEncrypted = await encryptDossierJson({
              kind: action === "request_document" ? "document" : "question",
              requestKind: action === "request_document" ? "document" : "question",
              text,
              commentId: messageId,
            }, target(dossier.id, "support_request", id));
            const requestKind = action === "request_document" ? "document" : "question";
            statements.push(db.prepare(`INSERT INTO dossier_information_requests
                (id, dossier_id, requested_by_staff_id, request_encrypted, request_kind)
              SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)`)
              .bind(id, dossier.id, principal.id, requestEncrypted, requestKind, messageId));
          }
        } else if (body.answerRequestId) {
          const id = requireString(body, "answerRequestId", 160);
          const responseEncrypted = await encryptDossierText(text, target(dossier.id, "support_response", id));
          statements.push(db.prepare(`UPDATE dossier_information_requests SET response_encrypted = ?, status = 'answered_pending_review',
            answered_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, revision = revision + 1
            WHERE id = ? AND dossier_id = ? AND id LIKE 'supportreq_%' AND status = 'open'
            AND EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)`)
            .bind(responseEncrypted, id, dossier.id, messageId));
        }
        const saved = await db.batch(statements);
        if (!saved[0]?.meta.changes) throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
        // A translation failure must never lose the message: the original is
        // already committed and the translation job is recovered by the
        // scheduled processing sweep if it cannot start now.
        await queueCommentTranslation({
          db,
          dossierId: dossier.id,
          commentId: messageId,
          sourceLanguageTag,
        }).catch(() => []);
      }
      await appendAudit({ db, principal, requestId, dossierId: dossier.id, purposeKey: "applicant_support",
        ...(principal.kind === "staff" ? { capability: "operations.manage" } : {}), action: `support.${action}`,
        targetKind: "support_conversation", targetId: dossier.id, outcome: "succeeded", idempotencyKey: key });
      // Never write message plaintext into the idempotency response store.
      return { status: 200, data: { saved: true } };
    } });
  return result;
}

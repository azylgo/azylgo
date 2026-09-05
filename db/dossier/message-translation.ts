import {
  canonicalJson,
  decryptDossierText,
  dossierKeyring,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import type {
  PrivateAiGroundedResult,
  PrivateAiInputBundle,
} from "@/lib/server/http/private-ai-service";

export const STAFF_LANGUAGE_TAG = "pl";
export const TRANSLATION_MAX_ATTEMPTS = 5;
const TRANSLATION_LEASE_SECONDS = 180;
const MAX_MESSAGE_BYTES = 8_000;
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export type CommentTranslationRow = {
  id: string;
  dossier_id: string;
  comment_id: string;
  source_language_tag: string;
  target_language_tag: string;
  status: string;
  attempt_count: number;
};

export type CommentTranslationView = {
  targetLanguageTag: string;
  status: "pending" | "ready" | "failed";
  body: string | null;
};

export function normalizedLanguageTag(value: unknown, fallback: string) {
  return typeof value === "string" && LANGUAGE_TAG.test(value) ? value : fallback;
}

/**
 * Resolves the applicant-facing language of a dossier. Staff always write and
 * read Polish; the applicant always reads the cabinet language. When both are
 * the same no translation is created and the original is simply shown.
 */
export async function dossierLanguages(db: D1Database, dossierId: string) {
  const row = await db.prepare(`SELECT preference.language_tag AS language_tag
    FROM dossiers dossier
    LEFT JOIN dossier_account_preferences preference
      ON preference.account_id = dossier.owner_account_id
    WHERE dossier.id = ?`
  ).bind(dossierId).first<{ language_tag: string | null }>();
  return {
    staffLanguageTag: STAFF_LANGUAGE_TAG,
    applicantLanguageTag: normalizedLanguageTag(row?.language_tag, STAFF_LANGUAGE_TAG),
  };
}

/**
 * Stores the translation intent next to the already-persisted original. A
 * missing or failing translation can never remove or replace the message.
 */
export async function queueCommentTranslation(input: {
  db: D1Database;
  dossierId: string;
  commentId: string;
  sourceLanguageTag: string;
}): Promise<string[]> {
  const languages = await dossierLanguages(input.db, input.dossierId);
  const source = normalizedLanguageTag(input.sourceLanguageTag, STAFF_LANGUAGE_TAG);
  const target = source === languages.staffLanguageTag
    ? languages.applicantLanguageTag
    : languages.staffLanguageTag;
  if (!target || target === source) return [];
  const id = `msgtr_${(await sha256Hex(`${input.commentId}:${target}`)).slice(0, 40)}`;
  const result = await input.db.prepare(`INSERT OR IGNORE INTO dossier_comment_translations
      (id, dossier_id, comment_id, source_language_tag, target_language_tag)
    SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM dossier_comments WHERE id = ? AND dossier_id = ?)`
  ).bind(id, input.dossierId, input.commentId, source, target, input.commentId, input.dossierId).run();
  return Number(result.meta.changes ?? 0) ? [id] : [];
}

export async function commentTranslationExists(db: D1Database, jobId: string) {
  if (!/^[A-Za-z0-9_-]{8,180}$/.test(jobId)) return false;
  const row = await db.prepare("SELECT 1 AS present FROM dossier_comment_translations WHERE id = ?")
    .bind(jobId).first<{ present: number }>();
  return Boolean(row?.present);
}

export async function claimCommentTranslation(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
}): Promise<
  | { state: "missing" }
  | { state: "terminal" }
  | { state: "busy"; retryAfterSeconds: number }
  | { state: "claimed"; translation: CommentTranslationRow }
> {
  const claimed = await input.db.prepare(`UPDATE dossier_comment_translations
    SET lease_owner = ?, attempt_count = attempt_count + 1,
        lease_expires_at = datetime(CURRENT_TIMESTAMP, ?), updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending'
      AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)`
  ).bind(input.workerId, `+${TRANSLATION_LEASE_SECONDS} seconds`, input.jobId).run();
  const row = await input.db.prepare(`SELECT id, dossier_id, comment_id, source_language_tag,
      target_language_tag, status, attempt_count
    FROM dossier_comment_translations WHERE id = ?`
  ).bind(input.jobId).first<CommentTranslationRow>();
  if (!row) return { state: "missing" };
  if (row.status !== "pending") return { state: "terminal" };
  if (!Number(claimed.meta.changes ?? 0)) return { state: "busy", retryAfterSeconds: 60 };
  return { state: "claimed", translation: row };
}

export type PreparedCommentTranslation = {
  bundle: PrivateAiInputBundle;
  translation: CommentTranslationRow;
  sourceKey: string;
  sourceText: string;
};

export async function prepareCommentTranslation(input: {
  db: D1Database;
  translation: CommentTranslationRow;
  maximumCiphertextBytes: number;
}): Promise<PreparedCommentTranslation> {
  const comment = await input.db.prepare(`SELECT body_encrypted FROM dossier_comments
    WHERE id = ? AND dossier_id = ? AND status = 'visible'`
  ).bind(input.translation.comment_id, input.translation.dossier_id)
    .first<{ body_encrypted: string }>();
  if (!comment) throw new Error("MESSAGE_TRANSLATION_SOURCE_UNAVAILABLE");
  const keyring = await dossierKeyring();
  const text = await decryptDossierText(comment.body_encrypted, {
    dossierId: input.translation.dossier_id,
    kind: "support_message",
    id: input.translation.comment_id,
    version: 1,
  }, keyring);
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes < 1 || bytes > Math.min(MAX_MESSAGE_BYTES, input.maximumCiphertextBytes)) {
    throw new Error("MESSAGE_TRANSLATION_SOURCE_UNAVAILABLE");
  }
  const documentVersionId = `message_${input.translation.comment_id}`;
  const sourceDigest = `sha256:${await sha256Hex(text)}`;
  return {
    bundle: {
      schemaVersion: "azylgo.private-ai.input.v1",
      sources: [{
        documentVersionId,
        page: 1,
        sourceDigest,
        mediaType: "text/plain; charset=utf-8",
        language: input.translation.source_language_tag,
        direction: /^(?:ar|fa|ps|ur)(?:-|$)/i.test(input.translation.source_language_tag)
          ? "rtl"
          : "ltr",
        text,
      }],
      task: {
        instructionsKey: "support_conversation.message_translation.v1",
        jurisdiction: "PL",
        query: canonicalJson({
          task: {
            purpose: "Translate one support message between a caseworker and an applicant.",
            privacy: "Use only the supplied message. Never contact an external service and never add advice.",
            sourceLanguage: input.translation.source_language_tag,
            targetLanguage: input.translation.target_language_tag,
            rules: [
              "Keep names, dates, case numbers, addresses and quoted text exactly as written.",
              "Do not correct, summarise, shorten or extend the message.",
              "Do not add a greeting, signature or legal advice.",
            ],
            claims: {
              "message.translation": "The complete translated message text.",
            },
          },
        }),
      },
    },
    translation: input.translation,
    sourceKey: `${documentVersionId} 1 ${sourceDigest}`,
    sourceText: text,
  };
}

export function translatedTextFromResult(
  prepared: PreparedCommentTranslation,
  result: PrivateAiGroundedResult,
) {
  const claim = result.claims.find((candidate) => candidate.claimId === "message.translation");
  if (!claim || typeof claim.value !== "string") {
    throw new Error("MESSAGE_TRANSLATION_RESULT_INVALID");
  }
  const grounded = claim.sourceAnchors.some((anchor) => (
    `${anchor.documentVersionId} ${anchor.page} ${anchor.sourceDigest}` === prepared.sourceKey
  ));
  if (!grounded) throw new Error("MESSAGE_TRANSLATION_UNGROUNDED");
  const text = claim.value.normalize("NFKC").replace(/\r\n?/g, "\n").trim();
  if (!text || new TextEncoder().encode(text).byteLength > MAX_MESSAGE_BYTES * 4) {
    throw new Error("MESSAGE_TRANSLATION_RESULT_INVALID");
  }
  return text;
}

export async function publishCommentTranslation(input: {
  db: D1Database;
  prepared: PreparedCommentTranslation;
  workerId: string;
  text: string;
  translatorRelease: string;
}) {
  const encrypted = await encryptDossierText(input.text, {
    dossierId: input.prepared.translation.dossier_id,
    kind: "support_message_translation",
    id: input.prepared.translation.id,
    version: 1,
  });
  const result = await input.db.prepare(`UPDATE dossier_comment_translations
    SET status = 'ready', body_encrypted = ?, translator_release = ?, failure_code = NULL,
        lease_owner = NULL, lease_expires_at = NULL,
        completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending' AND lease_owner = ?`
  ).bind(
    encrypted,
    input.translatorRelease.slice(0, 160),
    input.prepared.translation.id,
    input.workerId,
  ).run();
  if (!Number(result.meta.changes ?? 0)) {
    const current = await input.db.prepare("SELECT status FROM dossier_comment_translations WHERE id = ?")
      .bind(input.prepared.translation.id).first<{ status: string }>();
    if (current?.status !== "ready") throw new Error("MESSAGE_TRANSLATION_PERSISTENCE_CONFLICT");
  }
  return { state: "published" as const };
}

export async function releaseCommentTranslation(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  failureCode: string;
  retryable: boolean;
}) {
  const terminal = !input.retryable;
  const row = await input.db.prepare(`SELECT attempt_count FROM dossier_comment_translations
    WHERE id = ?`).bind(input.jobId).first<{ attempt_count: number }>();
  const exhausted = terminal || Number(row?.attempt_count ?? 0) >= TRANSLATION_MAX_ATTEMPTS;
  await input.db.prepare(`UPDATE dossier_comment_translations
    SET status = CASE WHEN ? = 1 THEN 'failed' ELSE 'pending' END,
        failure_code = ?, lease_owner = NULL, lease_expires_at = NULL,
        completed_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending' AND lease_owner = ?`
  ).bind(
    exhausted ? 1 : 0,
    input.failureCode.slice(0, 80),
    exhausted ? 1 : 0,
    input.jobId,
    input.workerId,
  ).run();
  return { state: exhausted ? "failed" : "retry" } as const;
}

export async function listRecoverableCommentTranslations(input: {
  db: D1Database;
  limit: number;
}) {
  const rows = await input.db.prepare(`SELECT id FROM dossier_comment_translations
    WHERE status = 'pending'
      AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
      AND attempt_count < ?
    ORDER BY created_at, id LIMIT ?`
  ).bind(TRANSLATION_MAX_ATTEMPTS, Math.max(1, Math.min(200, input.limit)))
    .all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

/**
 * Reads the stored translations for a page of messages. The original text is
 * always returned by the caller; this only adds the reader-language version.
 */
export async function readCommentTranslations(input: {
  db: D1Database;
  dossierId: string;
  commentIds: readonly string[];
  targetLanguageTag: string;
}): Promise<Map<string, CommentTranslationView>> {
  const view = new Map<string, CommentTranslationView>();
  const ids = [...new Set(commentIdsWithin(input.commentIds))];
  if (!ids.length) return view;
  const placeholders = ids.map(() => "?").join(",");
  const rows = await input.db.prepare(`SELECT id, comment_id, target_language_tag, status,
      body_encrypted FROM dossier_comment_translations
    WHERE dossier_id = ? AND target_language_tag = ? AND comment_id IN (${placeholders})`
  ).bind(input.dossierId, input.targetLanguageTag, ...ids).all<{
    id: string;
    comment_id: string;
    target_language_tag: string;
    status: string;
    body_encrypted: string | null;
  }>();
  const keyring = await dossierKeyring();
  for (const row of rows.results) {
    let body: string | null = null;
    if (row.status === "ready" && row.body_encrypted) {
      body = await decryptDossierText(row.body_encrypted, {
        dossierId: input.dossierId,
        kind: "support_message_translation",
        id: row.id,
        version: 1,
      }, keyring).catch(() => null);
    }
    view.set(row.comment_id, {
      targetLanguageTag: row.target_language_tag,
      status: row.status === "ready" && body ? "ready" : row.status === "failed" ? "failed" : "pending",
      body,
    });
  }
  return view;
}

function commentIdsWithin(values: readonly string[]) {
  return values.filter((value) => /^[A-Za-z0-9_-]{8,180}$/.test(value)).slice(0, 100);
}

export function translationJobId(commentId: string, targetLanguageTag: string) {
  return sha256Hex(`${commentId}:${targetLanguageTag}`).then((digest) => `msgtr_${digest.slice(0, 40)}`);
}

export function translationPreviewId() {
  return opaqueId("msgpreview");
}

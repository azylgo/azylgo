import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import {
  decideV118Review,
  ensureV118Schema,
  listV118ReviewQueue,
  type V118ReviewItem,
  type V118ReviewLevel,
} from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ReviewRow = {
  profile_id: string;
  source_key: string;
  kind: string;
  review_level: V118ReviewLevel;
  status: string;
  payload_json: string;
};

type ReviewCapabilities = {
  R1: boolean;
  R2: boolean;
  R3: boolean;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

function parsePayload(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function documentIdFromReview(review: ReviewRow, payload: Record<string, unknown>) {
  if (isId(payload.documentId)) return payload.documentId;
  const match = /^document\.([a-zA-Z0-9-]{8,64})(?:\.analysis)?$/.exec(review.source_key);
  return match?.[1] ?? null;
}

async function reviewCapabilities(db: D1Database, accountId: string): Promise<ReviewCapabilities> {
  const rows = await db.prepare(
    "SELECT role, source FROM account_roles WHERE account_id = ?",
  ).bind(accountId).all<{ role: string; source: string }>();
  const has = (role: string) => rows.results.some((row) => row.role === role);
  const verified = (role: string) => rows.results.some((row) => row.role === role && row.source !== "self");
  const admin = has("system_admin");
  return {
    R1: admin || rows.results.some((row) => ["helper", "volunteer", "lawyer", "organization_staff"].includes(row.role)),
    R2: admin || verified("lawyer") || verified("organization_staff"),
    R3: admin || verified("lawyer"),
  };
}

function canReview(capabilities: ReviewCapabilities, level: V118ReviewLevel) {
  return capabilities[level];
}

async function requireProfileOwnerDocument(db: D1Database, profileId: string, documentId: string) {
  const table = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'v118_document_subjects'",
  ).first<{ name: string }>();
  if (!table) {
    throw new PortalActionError("Najpierw wskaż, kogo dotyczy dokument.", 409);
  }
  const subject = await db.prepare(
    "SELECT subject_type FROM v118_document_subjects WHERE profile_id = ? AND document_id = ?",
  ).bind(profileId, documentId).first<{ subject_type: string }>();
  if (subject?.subject_type !== "profile_owner") {
    throw new PortalActionError("Wynik można potwierdzić dopiero po wskazaniu, że dokument dotyczy właściciela profilu.", 409);
  }
}

async function requireSingleBundleSubject(db: D1Database, profileId: string, bundleId: string) {
  const rows = await db.prepare(
    `SELECT COALESCE(s.subject_type, 'unknown') AS subject_type,
      COALESCE(s.subject_name, '') AS subject_name
     FROM v118_document_bundle_items i
     JOIN v118_profile_documents d ON d.id = i.document_id AND d.deleted_at IS NULL
     LEFT JOIN v118_document_subjects s ON s.document_id = d.id
     WHERE i.bundle_id = ? AND d.profile_id = ?
     ORDER BY i.position`,
  ).bind(bundleId, profileId).all<{ subject_type: string; subject_name: string }>();
  if (rows.results.length < 2) throw new PortalActionError("Pakiet nie zawiera wystarczającej liczby stron.", 409);
  const keys = new Set<string>();
  for (const row of rows.results) {
    if (row.subject_type === "unknown") {
      throw new PortalActionError("Przed potwierdzeniem wskaż, kogo dotyczy każda strona dokumentu.", 409);
    }
    if ((row.subject_type === "family_member" || row.subject_type === "other_person") && !row.subject_name.trim()) {
      throw new PortalActionError("Dopisz, którego członka rodziny albo której osoby dotyczy dokument.", 409);
    }
    keys.add(`${row.subject_type}:${row.subject_name.trim().toLocaleLowerCase("pl")}`);
  }
  if (keys.size !== 1) {
    throw new PortalActionError("Nie można potwierdzić pakietu łączącego dokumenty różnych osób.", 409);
  }
}

export async function listV118ReviewQueueWithPolicy(user: PortalUser): Promise<V118ReviewItem[]> {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  const capabilities = await reviewCapabilities(db, dashboard.account.id);
  const items = await listV118ReviewQueue(user);
  return items.filter((item) => canReview(capabilities, item.reviewLevel));
}

export async function decideV118ReviewWithEffects(
  user: PortalUser,
  reviewId: string,
  decision: "confirmed" | "rejected",
  note: string,
) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  const review = await db.prepare(
    `SELECT profile_id, source_key, kind, review_level, status, payload_json
     FROM v118_review_items WHERE id = ?`,
  ).bind(reviewId).first<ReviewRow>();
  if (!review || review.status !== "pending") {
    throw new PortalActionError("Ta pozycja nie oczekuje już na sprawdzenie.", 409);
  }
  const capabilities = await reviewCapabilities(db, dashboard.account.id);
  if (!canReview(capabilities, review.review_level)) {
    throw new PortalActionError("Ta rola nie została zweryfikowana dla tego poziomu sprawdzenia.", 403);
  }
  const normalizedNote = note.trim().slice(0, 1000);
  if (decision === "rejected" && normalizedNote.length < 3) {
    throw new PortalActionError("Przy odrzuceniu krótko wyjaśnij, co należy poprawić.", 400);
  }

  const payload = parsePayload(review.payload_json);
  const documentId = documentIdFromReview(review, payload);
  if (decision === "confirmed" && documentId) {
    await requireProfileOwnerDocument(db, review.profile_id, documentId);
  }
  if (decision === "confirmed" && review.kind === "document_bundle" && isId(payload.bundleId)) {
    await requireSingleBundleSubject(db, review.profile_id, payload.bundleId);
  }

  await decideV118Review(user, reviewId, decision, normalizedNote);

  const statements: D1PreparedStatement[] = [];
  if (review.kind === "supplemental_reconstruction") {
    statements.push(
      db.prepare(
        `UPDATE v118_proceeding_candidates SET status = ?,
          confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END,
          updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND status = 'candidate'
           AND candidate_key IN (
             'detention:reported_details',
             'return_or_transfer:reported_decision',
             'protection_intent_not_registered:details_reported'
           )`,
      ).bind(decision, decision, review.profile_id),
      db.prepare(
        `UPDATE v118_profile_observations SET verification_status = ?,
          confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END
         WHERE profile_id = ? AND source_type = 'user' AND superseded_at IS NULL
           AND (
             observation_key LIKE 'detention.%'
             OR observation_key LIKE 'return.%'
             OR observation_key LIKE 'protection.intent_%'
             OR observation_key = 'supplemental.additional_details'
           )`,
      ).bind(decision, decision, review.profile_id),
    );
  } else if (review.kind === "document_bundle" && isId(payload.bundleId)) {
    statements.push(db.prepare(
      `UPDATE v118_document_bundles SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`,
    ).bind(decision === "confirmed" ? "confirmed" : "needs_review", payload.bundleId, review.profile_id));
  }

  if (statements.length) await db.batch(statements);
}

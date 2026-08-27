import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import {
  ensureV118Schema,
  type V118ReviewItem,
} from "./v118";
import type { V118ReviewLevel } from "../lib/v118-case-reconstruction";
import { ensureV127Schema } from "./v127-legal-workspace";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ReviewRow = {
  id: string;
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

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function parsePayload(value: string) {
  try {
    return record(JSON.parse(value));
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

function confirmedCandidateStatement(
  db: D1Database,
  review: ReviewRow,
  accountId: string,
  candidate: {
    key: string;
    kind: string;
    stage: string;
    reasonKeys: string[];
  },
) {
  return db.prepare(
    `INSERT INTO v118_proceeding_candidates
      (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
       reason_keys_json, source_type, source_id, created_by_account_id)
     SELECT ?, ?, ?, ?, ?, 'verified', 'R3', 'confirmed', ?, 'reviewer', ?, ?
     FROM v118_review_items gate
     WHERE gate.id = ? AND gate.status = 'pending'
     ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
       kind = excluded.kind, stage = excluded.stage, confidence = 'verified', review_level = 'R3',
       status = 'confirmed', reason_keys_json = excluded.reason_keys_json,
       source_type = 'reviewer', source_id = excluded.source_id,
       created_by_account_id = excluded.created_by_account_id, updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    crypto.randomUUID(),
    review.profile_id,
    candidate.key,
    candidate.kind,
    candidate.stage,
    JSON.stringify(candidate.reasonKeys),
    review.id,
    accountId,
    review.id,
  );
}

export async function listV118ReviewQueueWithPolicy(user: PortalUser): Promise<V118ReviewItem[]> {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  await ensureV127Schema(db);
  const isAdmin = dashboard.account.roles.includes("system_admin");
  if (dashboard.account.mode !== "helper" && !isAdmin) {
    throw new PortalActionError("Kolejka sprawdzenia jest dostępna dla osób pomagających.", 403);
  }
  const capabilities = await reviewCapabilities(db, dashboard.account.id);
  const profileIds = dashboard.profiles.map((profile) => profile.id);
  if (!isAdmin && profileIds.length === 0) return [];
  const placeholders = profileIds.map(() => "?").join(", ");
  const query = isAdmin
    ? `SELECT r.id, r.profile_id, p.full_name, r.source_key, r.kind, r.review_level, r.status,
         r.payload_json, r.decision_note, r.created_at, r.reviewed_at
       FROM v118_review_items r JOIN person_profiles p ON p.id = r.profile_id
       WHERE r.status = 'pending'
       ORDER BY CASE r.review_level WHEN 'R3' THEN 0 WHEN 'R2' THEN 1 ELSE 2 END, r.created_at`
    : `SELECT r.id, r.profile_id, p.full_name, r.source_key, r.kind, r.review_level, r.status,
         r.payload_json, r.decision_note, r.created_at, r.reviewed_at
       FROM v118_review_items r JOIN person_profiles p ON p.id = r.profile_id
       WHERE r.status = 'pending' AND r.profile_id IN (${placeholders})
       ORDER BY CASE r.review_level WHEN 'R3' THEN 0 WHEN 'R2' THEN 1 ELSE 2 END, r.created_at`;
  const rows = await db.prepare(query).bind(...(isAdmin ? [] : profileIds)).all<{
    id: string; profile_id: string; full_name: string; source_key: string; kind: string;
    review_level: V118ReviewLevel; status: V118ReviewItem["status"]; payload_json: string;
    decision_note: string; created_at: string; reviewed_at: string | null;
  }>();
  return rows.results
    .filter((row) => canReview(capabilities, row.review_level))
    .map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      profileName: row.full_name,
      sourceKey: row.source_key,
      kind: row.kind,
      reviewLevel: row.review_level,
      status: row.status,
      payload: parsePayload(row.payload_json),
      decisionNote: row.decision_note,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
    }));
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
  await ensureV127Schema(db);
  const review = await db.prepare(
    `SELECT id, profile_id, source_key, kind, review_level, status, payload_json
     FROM v118_review_items WHERE id = ?`,
  ).bind(reviewId).first<ReviewRow>();
  if (!review || review.status !== "pending") {
    throw new PortalActionError("Ta pozycja nie oczekuje już na sprawdzenie.", 409);
  }
  const isAdmin = dashboard.account.roles.includes("system_admin");
  if (!isAdmin && !dashboard.profiles.some((profile) => profile.id === review.profile_id)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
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
  if (review.kind === "legal_letter_draft") {
    if (!isId(payload.draftId)) {
      throw new PortalActionError("Projekt pisma ma nieprawidłowe powiązanie.", 409);
    }
    const draft = await db.prepare(
      "SELECT status FROM v127_legal_drafts WHERE id = ? AND profile_id = ?",
    ).bind(payload.draftId, review.profile_id).first<{ status: string }>();
    if (!draft || draft.status !== "pending_review") {
      throw new PortalActionError("Projekt pisma nie oczekuje już na sprawdzenie.", 409);
    }
  }
  if (decision === "confirmed" && documentId) {
    await requireProfileOwnerDocument(db, review.profile_id, documentId);
  }
  if (decision === "confirmed" && review.kind === "document_bundle" && isId(payload.bundleId)) {
    await requireSingleBundleSubject(db, review.profile_id, payload.bundleId);
  }

  const statements: D1PreparedStatement[] = [];
  if (documentId) {
    statements.push(
      db.prepare(
        `UPDATE v118_profile_observations SET verification_status = ?,
          confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END
         WHERE profile_id = ? AND source_type = 'ocr' AND source_id = ? AND superseded_at IS NULL
           AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
      ).bind(decision, decision, review.profile_id, documentId, review.id),
      db.prepare(
        `UPDATE v118_proceeding_candidates SET status = ?,
          confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END,
          updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND source_type = 'document' AND source_id = ? AND status = 'candidate'
           AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
      ).bind(decision, decision, review.profile_id, documentId, review.id),
    );
  } else if (review.kind === "onboarding_classification") {
    statements.push(db.prepare(
      `UPDATE v118_proceeding_candidates SET status = ?,
        confidence = CASE WHEN ? = 'confirmed' THEN 'high' ELSE confidence END,
        updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'onboarding' AND status = 'candidate'
         AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
    ).bind(decision, decision, review.profile_id, review.id));
  } else if (review.kind === "supplemental_reconstruction") {
    const supplementalInput = record(payload.input);
    const supplementalContext = record(payload.context);
    statements.push(db.prepare(
      `UPDATE v118_profile_observations SET verification_status = ?,
        confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END
       WHERE profile_id = ? AND source_type = 'user' AND superseded_at IS NULL
         AND (
           observation_key LIKE 'detention.%'
           OR observation_key LIKE 'return.%'
           OR observation_key LIKE 'protection.intent_%'
           OR observation_key = 'supplemental.additional_details'
         )
         AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
    ).bind(decision, decision, review.profile_id, review.id));

    if (decision === "confirmed" && supplementalContext.detention === true) {
      statements.push(confirmedCandidateStatement(db, review, dashboard.account.id, {
        key: "detention:reported_details",
        kind: "detention",
        stage: "reported_details",
        reasonKeys: ["detention.latest_order_known", "detention.latest_order_date_reported"],
      }));
    }
    if (decision === "confirmed" && supplementalInput.returnDecisionReported === "yes") {
      statements.push(confirmedCandidateStatement(db, review, dashboard.account.id, {
        key: "return_or_transfer:reported_decision",
        kind: "return_or_transfer",
        stage: "reported_decision",
        reasonKeys: ["return.decision_reported", "return.appeal_reported"],
      }));
    }
    if (decision === "confirmed" && supplementalContext.intentNotAccepted === true) {
      statements.push(confirmedCandidateStatement(db, review, dashboard.account.id, {
        key: "protection_intent_not_registered:details_reported",
        kind: "protection_intent_not_registered",
        stage: "details_reported",
        reasonKeys: [
          "protection.intent_date_reported",
          "protection.intent_form_reported",
          "protection.intent_recipient_reported",
          "protection.intent_evidence_reported",
        ],
      }));
    }
  } else if (review.kind === "document_bundle" && isId(payload.bundleId)) {
    statements.push(db.prepare(
      `UPDATE v118_document_bundles SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND profile_id = ? AND deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
    ).bind(decision === "confirmed" ? "confirmed" : "needs_review", payload.bundleId, review.profile_id, review.id));
  } else if (review.kind === "legal_letter_draft" && isId(payload.draftId)) {
    statements.push(db.prepare(
      `UPDATE v127_legal_drafts SET status = ?, decision_note = ?, reviewed_by_account_id = ?,
       reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND profile_id = ?
         AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
    ).bind(
      decision === "confirmed" ? "reviewed" : "changes_requested",
      normalizedNote,
      dashboard.account.id,
      payload.draftId,
      review.profile_id,
      review.id,
    ));
  }

  statements.push(
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       SELECT ?, ?, ?, ?, ?, ? FROM v118_review_items gate
       WHERE gate.id = ? AND gate.status = 'pending'`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, review.profile_id,
      `v118.review_${decision}`, review.id,
      JSON.stringify({ level: review.review_level, kind: review.kind }), review.id,
    ),
    db.prepare(
      `UPDATE v118_review_items SET status = ?, decision_note = ?, reviewed_by_account_id = ?,
       reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending'`,
    ).bind(decision, normalizedNote, dashboard.account.id, review.id),
  );

  const results = await db.batch(statements);
  if (!results[results.length - 1]?.meta.changes) {
    throw new PortalActionError("Ta pozycja została już sprawdzona przez inną osobę.", 409);
  }
}

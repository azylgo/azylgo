import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

export const V118_DOCUMENT_SUBJECT_TYPES = ["unknown", "profile_owner", "family_member", "other_person"] as const;
export type V118DocumentSubjectType = (typeof V118_DOCUMENT_SUBJECT_TYPES)[number];

export type V118DocumentSubject = {
  documentId: string;
  profileId: string;
  subjectType: V118DocumentSubjectType;
  subjectName: string;
  source: "user" | "reviewer";
  updatedAt: string;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureSubjectSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.batch([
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
    db.prepare("CREATE INDEX IF NOT EXISTS v118_document_subject_profile_idx ON v118_document_subjects(profile_id, subject_type, updated_at)"),
  ]);
}

async function context(user: PortalUser, documentId: string) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureSubjectSchema(db);
  const document = await db.prepare(
    "SELECT id, profile_id FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL",
  ).bind(documentId).first<{ id: string; profile_id: string }>();
  if (!document || !dashboard.profiles.some((profile) => profile.id === document.profile_id)) {
    throw new PortalActionError("Nie znaleziono tego dokumentu.", 404);
  }
  return { db, dashboard, document };
}

export function isV118DocumentSubjectType(value: unknown): value is V118DocumentSubjectType {
  return typeof value === "string" && (V118_DOCUMENT_SUBJECT_TYPES as readonly string[]).includes(value);
}

export async function listV118DocumentSubjects(user: PortalUser, profileId: string): Promise<V118DocumentSubject[]> {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === profileId)) throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  const db = database();
  await ensureSubjectSchema(db);
  const rows = await db.prepare(
    `SELECT s.document_id, s.profile_id, s.subject_type, s.subject_name, s.source, s.updated_at
     FROM v118_document_subjects s
     JOIN v118_profile_documents d ON d.id = s.document_id
     WHERE s.profile_id = ? AND d.deleted_at IS NULL
     ORDER BY s.updated_at DESC`,
  ).bind(profileId).all<{
    document_id: string; profile_id: string; subject_type: V118DocumentSubjectType;
    subject_name: string; source: "user" | "reviewer"; updated_at: string;
  }>();
  return rows.results.map((row) => ({
    documentId: row.document_id,
    profileId: row.profile_id,
    subjectType: row.subject_type,
    subjectName: row.subject_name,
    source: row.source,
    updatedAt: row.updated_at,
  }));
}

export async function getV118DocumentSubject(user: PortalUser, documentId: string): Promise<V118DocumentSubject> {
  const { db, document } = await context(user, documentId);
  const row = await db.prepare(
    `SELECT document_id, profile_id, subject_type, subject_name, source, updated_at
     FROM v118_document_subjects WHERE document_id = ?`,
  ).bind(documentId).first<{
    document_id: string; profile_id: string; subject_type: V118DocumentSubjectType;
    subject_name: string; source: "user" | "reviewer"; updated_at: string;
  }>();
  return row ? {
    documentId: row.document_id,
    profileId: row.profile_id,
    subjectType: row.subject_type,
    subjectName: row.subject_name,
    source: row.source,
    updatedAt: row.updated_at,
  } : {
    documentId: document.id,
    profileId: document.profile_id,
    subjectType: "unknown",
    subjectName: "",
    source: "user",
    updatedAt: "",
  };
}

async function applySubjectBoundary(
  db: D1Database,
  profileId: string,
  documentId: string,
  subjectType: V118DocumentSubjectType,
) {
  const owner = subjectType === "profile_owner";
  await db.batch([
    db.prepare(
      `UPDATE v118_proceeding_candidates SET
         status = CASE
           WHEN ? = 1 AND status IN ('rejected', 'confirmed') THEN 'candidate'
           WHEN ? = 0 AND status IN ('candidate', 'confirmed') THEN 'rejected'
           ELSE status
         END,
         confidence = CASE WHEN confidence = 'verified' THEN 'medium' ELSE confidence END,
         updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'document' AND source_id = ? AND status != 'superseded'`,
    ).bind(owner ? 1 : 0, owner ? 1 : 0, profileId, documentId),
    db.prepare(
      `UPDATE v118_profile_observations SET
         verification_status = CASE WHEN ? = 1 THEN 'unverified' ELSE 'conflict' END,
         confidence = CASE WHEN confidence = 'verified' THEN 'medium' ELSE confidence END
       WHERE profile_id = ? AND source_type = 'ocr' AND source_id = ? AND superseded_at IS NULL`,
    ).bind(owner ? 1 : 0, profileId, documentId),
    db.prepare(
      `UPDATE v118_review_items SET status = 'pending', decision_note = '', reviewed_by_account_id = NULL,
         reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_key = ? AND kind = 'document_analysis'`,
    ).bind(profileId, `document.${documentId}`),
    db.prepare(
      `UPDATE v118_document_bundles SET status = 'needs_review', updated_at = CURRENT_TIMESTAMP
       WHERE id IN (SELECT bundle_id FROM v118_document_bundle_items WHERE document_id = ?)
         AND profile_id = ? AND deleted_at IS NULL AND status != 'dissolved'`,
    ).bind(documentId, profileId),
    db.prepare(
      `UPDATE v118_review_items SET status = 'pending', decision_note = '', reviewed_by_account_id = NULL,
         reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'document_bundle'
         AND source_key IN (
           SELECT 'bundle.' || bundle_id FROM v118_document_bundle_items WHERE document_id = ?
         )`,
    ).bind(profileId, documentId),
  ]);
}

export async function suppressV118DocumentCandidatesForNonOwner(
  user: PortalUser,
  documentId: string,
  subjectType: V118DocumentSubjectType,
) {
  const { db, document } = await context(user, documentId);
  await applySubjectBoundary(db, document.profile_id, documentId, subjectType);
}

export async function setV118DocumentSubject(
  user: PortalUser,
  documentId: string,
  subjectType: V118DocumentSubjectType,
  rawName: string,
) {
  if (!isV118DocumentSubjectType(subjectType)) throw new PortalActionError("Nieprawidłowa osoba dokumentu.", 400);
  const { db, dashboard, document } = await context(user, documentId);
  const needsName = subjectType === "family_member" || subjectType === "other_person";
  const subjectName = needsName
    ? rawName.trim().replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").slice(0, 140)
    : "";
  if (needsName && subjectName.length < 2) {
    throw new PortalActionError("Wpisz imię albo krótki opis osoby, której dotyczy dokument.", 400);
  }
  const existingSubject = await db.prepare(
    "SELECT subject_type, subject_name FROM v118_document_subjects WHERE document_id = ?",
  ).bind(documentId).first<{ subject_type: V118DocumentSubjectType; subject_name: string }>();
  if (existingSubject?.subject_type === subjectType && existingSubject.subject_name === subjectName) {
    return listV118DocumentSubjects(user, document.profile_id);
  }

  const observationKey = `document.${documentId}.subject`;
  const previous = await db.prepare(
    `SELECT id FROM v118_profile_observations
     WHERE profile_id = ? AND observation_key = ? AND source_type = 'user' AND superseded_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(document.profile_id, observationKey).first<{ id: string }>();
  const statements: D1PreparedStatement[] = [];
  if (previous) {
    statements.push(db.prepare(
      "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).bind(previous.id));
  }
  statements.push(
    db.prepare(
      `INSERT INTO v118_document_subjects
        (id, document_id, profile_id, subject_type, subject_name, source, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, 'user', ?)
       ON CONFLICT(document_id) DO UPDATE SET
         subject_type = excluded.subject_type, subject_name = excluded.subject_name,
         source = 'user', created_by_account_id = excluded.created_by_account_id,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(crypto.randomUUID(), documentId, document.profile_id, subjectType, subjectName, dashboard.account.id),
    db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, source_id, confidence, review_level, created_by_account_id)
       VALUES (?, ?, ?, ?, 'user', ?, 'medium', 'R1', ?)`,
    ).bind(
      crypto.randomUUID(), document.profile_id, observationKey,
      JSON.stringify({ subjectType, subjectName }), documentId, dashboard.account.id,
    ),
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v118.document_subject_updated', ?, ?)`,
    ).bind(crypto.randomUUID(), dashboard.account.id, document.profile_id, documentId, JSON.stringify({ subjectType })),
  );
  await db.batch(statements);
  await applySubjectBoundary(db, document.profile_id, documentId, subjectType);
  return listV118DocumentSubjects(user, document.profile_id);
}

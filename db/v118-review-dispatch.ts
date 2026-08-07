import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema, type V118ReviewLevel } from "./v118";
import { decideV118ReviewWithEffects } from "./v118-review-effects";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type LegalActionReviewRow = {
  id: string;
  profile_id: string;
  kind: string;
  review_level: V118ReviewLevel;
  status: string;
  payload_json: string;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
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

function integer(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

async function canReviewLevel(db: D1Database, accountId: string, level: V118ReviewLevel) {
  const rows = await db.prepare(
    "SELECT role, source FROM account_roles WHERE account_id = ?",
  ).bind(accountId).all<{ role: string; source: string }>();
  const has = (role: string) => rows.results.some((row) => row.role === role);
  const verified = (role: string) => rows.results.some((row) => row.role === role && row.source !== "self");
  if (has("system_admin")) return true;
  if (level === "R1") return rows.results.some((row) => ["helper", "volunteer", "lawyer", "organization_staff"].includes(row.role));
  if (level === "R2") return verified("lawyer") || verified("organization_staff");
  return verified("lawyer");
}

export async function decideV118ReviewWithAllEffects(
  user: PortalUser,
  reviewId: string,
  decision: "confirmed" | "rejected",
  note: string,
) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  const review = await db.prepare(
    `SELECT id, profile_id, kind, review_level, status, payload_json
     FROM v118_review_items WHERE id = ?`,
  ).bind(reviewId).first<LegalActionReviewRow>();
  if (!review || review.kind !== "legal_action_candidate") {
    return decideV118ReviewWithEffects(user, reviewId, decision, note);
  }
  if (review.status !== "pending") throw new PortalActionError("Ta pozycja nie oczekuje już na sprawdzenie.", 409);
  const isAdmin = dashboard.account.roles.includes("system_admin");
  if (!isAdmin && !dashboard.profiles.some((profile) => profile.id === review.profile_id)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  if (!(await canReviewLevel(db, dashboard.account.id, review.review_level))) {
    throw new PortalActionError("Ta rola nie została zweryfikowana dla tego poziomu sprawdzenia.", 403);
  }
  const normalizedNote = note.trim().slice(0, 1000);
  if (decision === "rejected" && normalizedNote.length < 3) {
    throw new PortalActionError("Przy odrzuceniu krótko wyjaśnij, co należy poprawić.", 400);
  }
  const payload = parsePayload(review.payload_json);
  const ruleKey = typeof payload.ruleKey === "string" ? payload.ruleKey.slice(0, 160) : "";
  const ruleVersion = integer(payload.ruleVersion);
  const inputFingerprint = typeof payload.inputFingerprint === "string" ? payload.inputFingerprint.slice(0, 4000) : "";
  if (!ruleKey || ruleVersion === null || !inputFingerprint) {
    throw new PortalActionError("Brakuje wersji albo danych reguły do sprawdzenia.", 409);
  }

  const results = await db.batch([
    db.prepare(
      `UPDATE v118_action_candidates SET status = ?,
       confirmed_by_account_id = CASE WHEN ? = 'confirmed' THEN ? ELSE NULL END,
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND rule_key = ? AND rule_version = ? AND input_fingerprint = ?
         AND status = 'candidate'
         AND EXISTS (SELECT 1 FROM v118_review_items gate WHERE gate.id = ? AND gate.status = 'pending')`,
    ).bind(
      decision, decision, dashboard.account.id, review.profile_id,
      ruleKey, ruleVersion, inputFingerprint, review.id,
    ),
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       SELECT ?, ?, ?, ?, ?, ? FROM v118_review_items gate
       WHERE gate.id = ? AND gate.status = 'pending'`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, review.profile_id,
      `v118.legal_action_${decision}`, review.id,
      JSON.stringify({ ruleKey, ruleVersion, level: review.review_level }), review.id,
    ),
    db.prepare(
      `UPDATE v118_review_items SET status = ?, decision_note = ?, reviewed_by_account_id = ?,
       reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending'
         AND EXISTS (
           SELECT 1 FROM v118_action_candidates candidate
           WHERE candidate.profile_id = ? AND candidate.rule_key = ? AND candidate.rule_version = ?
             AND candidate.input_fingerprint = ? AND candidate.status = ?
         )`,
    ).bind(
      decision, normalizedNote, dashboard.account.id, review.id,
      review.profile_id, ruleKey, ruleVersion, inputFingerprint, decision,
    ),
  ]);
  if (!results[0]?.meta.changes) {
    throw new PortalActionError("Reguła zmieniła się albo została już sprawdzona. Odśwież kolejkę.", 409);
  }
  if (!results[2]?.meta.changes) {
    throw new PortalActionError("Nie udało się spójnie zakończyć sprawdzenia reguły.", 409);
  }
}

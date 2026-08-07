import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  normalizeV118Supplemental,
  observationsFromSupplemental,
  supplementalFlowApplies,
  validateV118Supplemental,
  type V118SupplementalInput,
} from "../lib/v118-supplemental";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema, getV118WorkspaceState } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function audit(db: D1Database, accountId: string, profileId: string, action: string, metadata: unknown) {
  await db.prepare(
    `INSERT INTO v118_audit_events (id, account_id, profile_id, action, metadata_json)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), accountId, profileId, action, JSON.stringify(metadata).slice(0, 4000)).run();
}

export async function saveV118Supplemental(user: PortalUser, rawInput: V118SupplementalInput) {
  const [dashboard, state] = await Promise.all([getDashboard(user), getV118WorkspaceState(user)]);
  if (dashboard.account.mode !== "self") throw new PortalActionError("Ta część dotyczy osoby prowadzącej własną sprawę.", 403);
  if (!state.profileId || state.profileId !== rawInput.profileId) throw new PortalActionError("Nieprawidłowy profil.", 403);
  if (!supplementalFlowApplies(state.onboarding)) throw new PortalActionError("Dodatkowe pytania nie dotyczą obecnej sytuacji.", 409);

  const input = normalizeV118Supplemental(rawInput, state.onboarding);
  const errors = validateV118Supplemental(input, state.onboarding);
  if (errors.length) throw new PortalActionError(`Sprawdź pola: ${errors.join(", ")}.`, 400);

  const db = database();
  await ensureV118Schema(db);
  const statements: D1PreparedStatement[] = [];
  for (const observation of observationsFromSupplemental(input, state.onboarding)) {
    const previous = await db.prepare(
      `SELECT id, value_json FROM v118_profile_observations
       WHERE profile_id = ? AND observation_key = ? AND source_type = 'user' AND superseded_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    ).bind(input.profileId, observation.key).first<{ id: string; value_json: string }>();
    const valueJson = JSON.stringify(observation.value);
    if (previous?.value_json === valueJson) continue;
    if (previous) statements.push(db.prepare(
      "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).bind(previous.id));
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, confidence, review_level, created_by_account_id)
       VALUES (?, ?, ?, ?, 'user', ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(), input.profileId, observation.key, valueJson,
      observation.value === null || observation.value === "unknown" ? "unknown" : "medium",
      observation.reviewLevel, dashboard.account.id,
    ));
  }

  if (state.onboarding?.location === "detained") {
    statements.push(db.prepare(
      `INSERT INTO v118_proceeding_candidates
        (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
         reason_keys_json, source_type, created_by_account_id)
       VALUES (?, ?, 'detention:reported_details', 'detention', 'reported_details', 'medium', 'R3', 'candidate', ?, 'onboarding', ?)
       ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
         stage = excluded.stage, review_level = 'R3', reason_keys_json = excluded.reason_keys_json,
         status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), input.profileId,
      JSON.stringify(["detention.latest_order_known", "detention.latest_order_date_reported", "return.decision_reported"]),
      dashboard.account.id,
    ));
    if (input.returnDecisionReported === "yes") {
      statements.push(db.prepare(
        `INSERT INTO v118_proceeding_candidates
          (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
           reason_keys_json, source_type, created_by_account_id)
         VALUES (?, ?, 'return_or_transfer:reported_decision', 'return_or_transfer', 'reported_decision', 'low', 'R3', 'candidate', ?, 'onboarding', ?)
         ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
           status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
           reason_keys_json = excluded.reason_keys_json, updated_at = CURRENT_TIMESTAMP`,
      ).bind(
        crypto.randomUUID(), input.profileId,
        JSON.stringify(["return.decision_reported", "return.appeal_reported"]),
        dashboard.account.id,
      ));
    }
  }

  if (state.onboarding?.applicationStatus === "intent_not_accepted") {
    statements.push(db.prepare(
      `INSERT INTO v118_proceeding_candidates
        (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
         reason_keys_json, source_type, created_by_account_id)
       VALUES (?, ?, 'protection_intent_not_registered:details_reported', 'protection_intent_not_registered',
         'details_reported', 'low', 'R3', 'candidate', ?, 'onboarding', ?)
       ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
         status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
         reason_keys_json = excluded.reason_keys_json, updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), input.profileId,
      JSON.stringify(["protection.intent_date_reported", "protection.intent_form_reported", "protection.intent_recipient_reported", "protection.intent_evidence_reported"]),
      dashboard.account.id,
    ));
  }

  statements.push(db.prepare(
    `INSERT INTO v118_review_items
      (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
     VALUES (?, ?, 'supplemental.high_risk', 'supplemental_reconstruction', 'R3', 'pending', ?, ?)
     ON CONFLICT(profile_id, source_key) DO UPDATE SET
       review_level = 'R3', status = 'pending', payload_json = excluded.payload_json,
       decision_note = '', reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP`,
  ).bind(crypto.randomUUID(), input.profileId, JSON.stringify(input), dashboard.account.id));

  if (statements.length) await db.batch(statements);
  await audit(db, dashboard.account.id, input.profileId, "v118.supplemental_saved", {
    detention: state.onboarding?.location === "detained",
    intentNotAccepted: state.onboarding?.applicationStatus === "intent_not_accepted",
  });
  return getV118WorkspaceState(user);
}

import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  normalizeConditionalAnswers,
  type V118OnboardingInput,
} from "../lib/v118-case-reconstruction";
import { evaluateV118LegalRules } from "../lib/v118-legal-rules";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

export type V118ActionCandidate = {
  id: string;
  profileId: string;
  ruleKey: string;
  ruleVersion: number;
  reviewLevel: "R1" | "R2" | "R3";
  nextAction: string;
  messageKey: string;
  sourceIds: string[];
  status: "candidate" | "confirmed" | "rejected" | "superseded";
  updatedAt: string;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureActionSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_action_candidates (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      rule_key TEXT NOT NULL,
      rule_version INTEGER NOT NULL,
      review_level TEXT NOT NULL CHECK (review_level IN ('R1','R2','R3')),
      next_action TEXT NOT NULL,
      message_key TEXT NOT NULL,
      source_ids_json TEXT NOT NULL DEFAULT '[]',
      input_fingerprint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','confirmed','rejected','superseded')),
      created_by_account_id TEXT NOT NULL,
      confirmed_by_account_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (profile_id, rule_key, rule_version),
      FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
      FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
      FOREIGN KEY (confirmed_by_account_id) REFERENCES accounts(id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_action_candidate_profile_idx ON v118_action_candidates(profile_id, status, review_level)"),
  ]);
}

function fingerprint(inputValue: V118OnboardingInput) {
  const input = normalizeConditionalAnswers(inputValue);
  return JSON.stringify({
    location: input.location,
    applicationStatus: input.applicationStatus,
    protectionStage: input.protectionStage,
    accommodation: input.accommodation,
    benefitStatus: input.benefitStatus,
    householdSize: input.householdSize,
    lawyerStatus: input.lawyerStatus,
    urgentFlags: [...input.urgentFlags].sort(),
    idDocumentStatus: input.idDocumentStatus,
  });
}

function parseSources(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export async function listV118ActionCandidates(user: PortalUser, profileId: string): Promise<V118ActionCandidate[]> {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = database();
  await ensureActionSchema(db);
  const rows = await db.prepare(
    `SELECT id, profile_id, rule_key, rule_version, review_level, next_action, message_key,
      source_ids_json, status, updated_at
     FROM v118_action_candidates
     WHERE profile_id = ? AND status != 'superseded'
     ORDER BY CASE review_level WHEN 'R3' THEN 0 WHEN 'R2' THEN 1 ELSE 2 END, updated_at DESC`,
  ).bind(profileId).all<{
    id: string; profile_id: string; rule_key: string; rule_version: number;
    review_level: V118ActionCandidate["reviewLevel"]; next_action: string; message_key: string;
    source_ids_json: string; status: V118ActionCandidate["status"]; updated_at: string;
  }>();
  return rows.results.map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    ruleKey: row.rule_key,
    ruleVersion: Number(row.rule_version),
    reviewLevel: row.review_level,
    nextAction: row.next_action,
    messageKey: row.message_key,
    sourceIds: parseSources(row.source_ids_json),
    status: row.status,
    updatedAt: row.updated_at,
  }));
}

export async function syncV118ActionCandidates(
  user: PortalUser,
  profileId: string,
  inputValue: V118OnboardingInput,
) {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = database();
  await ensureActionSchema(db);
  const input = normalizeConditionalAnswers(inputValue);
  const inputFingerprint = fingerprint(input);
  const matches = evaluateV118LegalRules(input, new Date().toISOString().slice(0, 10));
  const activeSourceKeys = matches.map((match) => `legal_rule.${match.rule.key}.v${match.rule.version}`);
  const activeRuleIds = matches.map((match) => `${match.rule.key}\u0000${match.rule.version}`);
  const statements: D1PreparedStatement[] = [];

  for (const match of matches) {
    const sourceKey = `legal_rule.${match.rule.key}.v${match.rule.version}`;
    const payload = JSON.stringify({
      ruleKey: match.rule.key,
      ruleVersion: match.rule.version,
      nextAction: match.action.nextAction,
      messageKey: match.action.messageKey,
      sourceIds: match.rule.sourceIds,
      inputFingerprint,
    });
    statements.push(db.prepare(
      `INSERT INTO v118_action_candidates
        (id, profile_id, rule_key, rule_version, review_level, next_action, message_key,
         source_ids_json, input_fingerprint, status, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?)
       ON CONFLICT(profile_id, rule_key, rule_version) DO UPDATE SET
         review_level = excluded.review_level,
         next_action = excluded.next_action,
         message_key = excluded.message_key,
         source_ids_json = excluded.source_ids_json,
         status = CASE
           WHEN v118_action_candidates.input_fingerprint = excluded.input_fingerprint
             AND v118_action_candidates.status IN ('confirmed','rejected')
             THEN v118_action_candidates.status
           ELSE 'candidate'
         END,
         confirmed_by_account_id = CASE
           WHEN v118_action_candidates.input_fingerprint = excluded.input_fingerprint
             THEN v118_action_candidates.confirmed_by_account_id
           ELSE NULL
         END,
         input_fingerprint = excluded.input_fingerprint,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), profileId, match.rule.key, match.rule.version,
      match.rule.reviewLevel, match.action.nextAction, match.action.messageKey,
      JSON.stringify(match.rule.sourceIds), inputFingerprint, dashboard.account.id,
    ));

    if (match.rule.reviewLevel !== "R1") {
      statements.push(db.prepare(
        `INSERT INTO v118_review_items
          (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
         VALUES (?, ?, ?, 'legal_action_candidate', ?, 'pending', ?, ?)
         ON CONFLICT(profile_id, source_key) DO UPDATE SET
           review_level = excluded.review_level,
           status = CASE
             WHEN v118_review_items.payload_json = excluded.payload_json
               AND v118_review_items.status IN ('confirmed','rejected')
               THEN v118_review_items.status
             ELSE 'pending'
           END,
           payload_json = excluded.payload_json,
           decision_note = CASE
             WHEN v118_review_items.payload_json = excluded.payload_json THEN v118_review_items.decision_note
             ELSE ''
           END,
           reviewed_by_account_id = CASE
             WHEN v118_review_items.payload_json = excluded.payload_json THEN v118_review_items.reviewed_by_account_id
             ELSE NULL
           END,
           reviewed_at = CASE
             WHEN v118_review_items.payload_json = excluded.payload_json THEN v118_review_items.reviewed_at
             ELSE NULL
           END,
           updated_at = CURRENT_TIMESTAMP`,
      ).bind(
        crypto.randomUUID(), profileId, sourceKey, match.rule.reviewLevel,
        payload, dashboard.account.id,
      ));
    }
  }

  if (activeRuleIds.length) {
    const placeholders = activeRuleIds.map(() => "?").join(", ");
    statements.push(db.prepare(
      `UPDATE v118_action_candidates SET status = 'superseded', confirmed_by_account_id = NULL,
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND (rule_key || char(0) || rule_version) NOT IN (${placeholders})
         AND status != 'superseded'`,
    ).bind(profileId, ...activeRuleIds));
  } else {
    statements.push(db.prepare(
      `UPDATE v118_action_candidates SET status = 'superseded', confirmed_by_account_id = NULL,
       updated_at = CURRENT_TIMESTAMP WHERE profile_id = ? AND status != 'superseded'`,
    ).bind(profileId));
  }

  if (activeSourceKeys.length) {
    const placeholders = activeSourceKeys.map(() => "?").join(", ");
    statements.push(db.prepare(
      `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Reguła nie dotyczy już aktualnych odpowiedzi.',
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'legal_action_candidate' AND status = 'pending'
         AND source_key NOT IN (${placeholders})`,
    ).bind(profileId, ...activeSourceKeys));
  } else {
    statements.push(db.prepare(
      `UPDATE v118_review_items SET status = 'rejected', decision_note = 'Reguła nie dotyczy już aktualnych odpowiedzi.',
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'legal_action_candidate' AND status = 'pending'`,
    ).bind(profileId));
  }

  statements.push(db.prepare(
    `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
     VALUES (?, ?, ?, 'v118.action_candidates_synced', ?, ?)`,
  ).bind(
    crypto.randomUUID(), dashboard.account.id, profileId, profileId,
    JSON.stringify({ matchedRuleKeys: matches.map((match) => match.rule.key) }),
  ));
  await db.batch(statements);
  return listV118ActionCandidates(user, profileId);
}

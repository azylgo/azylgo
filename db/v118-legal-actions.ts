import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import type { V118OnboardingInput } from "../lib/v118-case-reconstruction";
import { evaluateV118LegalRules } from "../lib/v118-legal-rules";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

function fingerprint(input: V118OnboardingInput) {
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

export async function syncV118LegalActionCandidates(
  user: PortalUser,
  profileId: string,
  input: V118OnboardingInput,
) {
  const dashboard = await getDashboard(user);
  if (!dashboard.profiles.some((profile) => profile.id === profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = database();
  await ensureV118Schema(db);
  const inputFingerprint = fingerprint(input);
  const candidates = evaluateV118LegalRules(input, new Date().toISOString().slice(0, 10));
  const activeSourceKeys = candidates.map(
    (candidate) => `legal_rule.${candidate.ruleKey}.v${candidate.ruleVersion}`,
  );
  const statements: D1PreparedStatement[] = [];

  for (const candidate of candidates) {
    const sourceKey = `legal_rule.${candidate.ruleKey}.v${candidate.ruleVersion}`;
    const payload = JSON.stringify({
      ruleKey: candidate.ruleKey,
      ruleVersion: candidate.ruleVersion,
      reviewLevel: candidate.reviewLevel,
      nextAction: candidate.nextAction,
      messageKey: candidate.messageKey,
      sourceIds: candidate.sourceIds,
      inputFingerprint,
    });
    statements.push(db.prepare(
      `INSERT INTO v118_review_items
        (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
       VALUES (?, ?, ?, 'legal_action_candidate', ?, 'pending', ?, ?)
       ON CONFLICT(profile_id, source_key) DO UPDATE SET
         review_level = excluded.review_level,
         status = CASE
           WHEN v118_review_items.payload_json = excluded.payload_json
             AND v118_review_items.status IN ('confirmed', 'rejected')
             THEN v118_review_items.status
           ELSE 'pending'
         END,
         payload_json = excluded.payload_json,
         decision_note = CASE
           WHEN v118_review_items.payload_json = excluded.payload_json
             THEN v118_review_items.decision_note
           ELSE ''
         END,
         reviewed_by_account_id = CASE
           WHEN v118_review_items.payload_json = excluded.payload_json
             THEN v118_review_items.reviewed_by_account_id
           ELSE NULL
         END,
         reviewed_at = CASE
           WHEN v118_review_items.payload_json = excluded.payload_json
             THEN v118_review_items.reviewed_at
           ELSE NULL
         END,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(),
      profileId,
      sourceKey,
      candidate.reviewLevel,
      payload,
      dashboard.account.id,
    ));
  }

  if (activeSourceKeys.length) {
    const placeholders = activeSourceKeys.map(() => "?").join(", ");
    statements.push(db.prepare(
      `UPDATE v118_review_items
       SET status = 'rejected',
         decision_note = 'Reguła nie dotyczy już aktualnych odpowiedzi.',
         reviewed_by_account_id = NULL,
         reviewed_at = NULL,
         updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'legal_action_candidate' AND status = 'pending'
         AND source_key NOT IN (${placeholders})`,
    ).bind(profileId, ...activeSourceKeys));
  } else {
    statements.push(db.prepare(
      `UPDATE v118_review_items
       SET status = 'rejected',
         decision_note = 'Reguła nie dotyczy już aktualnych odpowiedzi.',
         reviewed_by_account_id = NULL,
         reviewed_at = NULL,
         updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND kind = 'legal_action_candidate' AND status = 'pending'`,
    ).bind(profileId));
  }

  statements.push(db.prepare(
    `INSERT INTO v118_audit_events
      (id, account_id, profile_id, action, object_id, metadata_json)
     VALUES (?, ?, ?, 'v118.legal_action_candidates_synced', ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    dashboard.account.id,
    profileId,
    profileId,
    JSON.stringify({
      candidateKeys: candidates.map((candidate) => candidate.ruleKey),
      inputFingerprint,
    }),
  ));

  await db.batch(statements);
}

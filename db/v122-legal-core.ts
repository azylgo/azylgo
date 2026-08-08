import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  buildV122LegalMap,
  defaultV122LegalCoreAnswers,
  normalizeV122LegalCoreAnswers,
  type V122LegalCoreAnswers,
  type V122LegalCoreState,
} from "../lib/v122-legal-core";
import { getDashboard, PortalActionError, type PortalDashboard } from "./portal";
import {
  ensureV118Schema,
  getV118WorkspaceState,
  type V118WorkspaceState,
} from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ObservationRow = {
  id: string;
  observation_key: string;
  value_json: string;
  source_type: "user" | "system";
  created_at: string;
};

const KEYS = {
  returnDecisionStatus: "return.decision_status",
  returnDecisionFinality: "return.decision_finality",
  detentionLastOrderDate: "detention.last_order_date",
  detentionOrderFinality: "detention.last_order_finality",
  completed: "legal_core.completed",
} as const;

const ALL_KEYS = Object.values(KEYS);

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

function parseValue(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

async function legalContext(user: PortalUser) {
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode !== "self") {
    throw new PortalActionError("Mapa prawna jest dostępna w profilu osoby prowadzącej własną sprawę.", 403);
  }
  const workspace = await getV118WorkspaceState(user, dashboard);
  if (!workspace.onboardingCompleted || !workspace.onboarding || !workspace.profileId) {
    throw new PortalActionError("Najpierw zakończ podstawowy onboarding.", 409);
  }
  if (!dashboard.profiles.some((profile) => profile.id === workspace.profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  return { dashboard, workspace };
}

async function readRows(db: D1Database, profileId: string) {
  const placeholders = ALL_KEYS.map(() => "?").join(", ");
  return db.prepare(
    `SELECT id, observation_key, value_json, source_type, created_at
     FROM v118_profile_observations
     WHERE profile_id = ? AND superseded_at IS NULL
       AND observation_key IN (${placeholders})
     ORDER BY created_at`,
  ).bind(profileId, ...ALL_KEYS).all<ObservationRow>();
}

function stateFromRows(
  workspace: V118WorkspaceState,
  rows: ObservationRow[],
): V122LegalCoreState {
  if (!workspace.onboarding) throw new PortalActionError("Brak danych onboardingu.", 409);
  const values = new Map(rows.map((row) => [row.observation_key, parseValue(row.value_json)]));
  const defaults = defaultV122LegalCoreAnswers();
  const answers = normalizeV122LegalCoreAnswers({
    returnDecisionStatus: typeof values.get(KEYS.returnDecisionStatus) === "string"
      ? values.get(KEYS.returnDecisionStatus) as V122LegalCoreAnswers["returnDecisionStatus"]
      : defaults.returnDecisionStatus,
    returnDecisionFinality: typeof values.get(KEYS.returnDecisionFinality) === "string"
      ? values.get(KEYS.returnDecisionFinality) as V122LegalCoreAnswers["returnDecisionFinality"]
      : defaults.returnDecisionFinality,
    detentionLastOrderDate: typeof values.get(KEYS.detentionLastOrderDate) === "string"
      ? values.get(KEYS.detentionLastOrderDate) as string
      : defaults.detentionLastOrderDate,
    detentionOrderFinality: typeof values.get(KEYS.detentionOrderFinality) === "string"
      ? values.get(KEYS.detentionOrderFinality) as V122LegalCoreAnswers["detentionOrderFinality"]
      : defaults.detentionOrderFinality,
  }, workspace.onboarding);
  const completed = values.get(KEYS.completed) === true;
  const updatedAt = rows.at(-1)?.created_at ?? "";
  return {
    answers,
    completed,
    updatedAt,
    map: buildV122LegalMap({
      onboarding: workspace.onboarding,
      answers,
      completed,
      documentCount: workspace.documents.length,
    }),
  };
}

export async function getV122LegalCoreState(
  user: PortalUser,
  prepared?: { dashboard: PortalDashboard; workspace: V118WorkspaceState },
): Promise<V122LegalCoreState> {
  const { dashboard, workspace } = prepared ?? await legalContext(user);
  if (dashboard.account.mode !== "self" || !workspace.onboarding || !workspace.profileId) {
    throw new PortalActionError("Mapa prawna nie jest dostępna w tym profilu.", 403);
  }
  const db = database();
  await ensureV118Schema(db);
  const rows = await readRows(db, workspace.profileId);
  return stateFromRows(workspace, rows.results);
}

function desiredFacts(answers: V122LegalCoreAnswers, completed: boolean) {
  return [
    { key: KEYS.returnDecisionStatus, value: answers.returnDecisionStatus, source: "user" as const, review: "R3" as const },
    { key: KEYS.returnDecisionFinality, value: answers.returnDecisionFinality, source: "user" as const, review: "R3" as const },
    { key: KEYS.detentionLastOrderDate, value: answers.detentionLastOrderDate, source: "user" as const, review: "R3" as const },
    { key: KEYS.detentionOrderFinality, value: answers.detentionOrderFinality, source: "user" as const, review: "R3" as const },
    { key: KEYS.completed, value: completed, source: "system" as const, review: "R2" as const },
  ];
}

async function replaceFacts(
  db: D1Database,
  accountId: string,
  profileId: string,
  currentRows: ObservationRow[],
  answers: V122LegalCoreAnswers,
  completed: boolean,
) {
  const current = new Map(currentRows.map((row) => [row.observation_key, row]));
  const statements: D1PreparedStatement[] = [];
  for (const fact of desiredFacts(answers, completed)) {
    const existing = current.get(fact.key);
    const valueJson = JSON.stringify(fact.value);
    if (existing?.value_json === valueJson && existing.source_type === fact.source) continue;
    if (existing) {
      statements.push(db.prepare(
        "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ? AND superseded_at IS NULL",
      ).bind(existing.id));
    }
    const confidence = fact.value === "unknown" || fact.value === "" ? "unknown" : "medium";
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, confidence,
         review_level, verification_status, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', ?)`,
    ).bind(
      crypto.randomUUID(), profileId, fact.key, valueJson, fact.source,
      confidence, fact.review, accountId,
    ));
  }
  if (statements.length) await db.batch(statements);
}

async function syncReturnCandidate(
  db: D1Database,
  accountId: string,
  profileId: string,
  answers: V122LegalCoreAnswers,
) {
  if (answers.returnDecisionStatus !== "issued") {
    await db.prepare(
      `UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND candidate_key = 'return_or_transfer:return_decision_reported'
         AND source_id = 'v122-legal-core' AND status != 'superseded'`,
    ).bind(profileId).run();
    return;
  }
  await db.prepare(
    `INSERT INTO v118_proceeding_candidates
      (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
       reason_keys_json, source_type, source_id, created_by_account_id)
     VALUES (?, ?, 'return_or_transfer:return_decision_reported', 'return_or_transfer', ?,
       'medium', 'R3', 'candidate', ?, 'onboarding', 'v122-legal-core', ?)
     ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
       stage = excluded.stage,
       confidence = excluded.confidence,
       review_level = excluded.review_level,
       status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
       reason_keys_json = excluded.reason_keys_json,
       source_id = excluded.source_id,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    crypto.randomUUID(), profileId, answers.returnDecisionFinality,
    JSON.stringify([KEYS.returnDecisionStatus, KEYS.returnDecisionFinality]), accountId,
  ).run();
}

export async function saveV122LegalCoreState(
  user: PortalUser,
  rawAnswers: V122LegalCoreAnswers,
  complete: boolean,
): Promise<V122LegalCoreState> {
  const { dashboard, workspace } = await legalContext(user);
  if (!workspace.onboarding || !workspace.profileId) {
    throw new PortalActionError("Brak profilu sprawy.", 409);
  }
  const answers = normalizeV122LegalCoreAnswers(rawAnswers, workspace.onboarding);
  const db = database();
  await ensureV118Schema(db);
  const current = await readRows(db, workspace.profileId);
  const wasCompleted = current.results.some((row) =>
    row.observation_key === KEYS.completed && parseValue(row.value_json) === true);
  const completed = complete || wasCompleted;
  await replaceFacts(
    db, dashboard.account.id, workspace.profileId, current.results, answers, completed,
  );
  await syncReturnCandidate(db, dashboard.account.id, workspace.profileId, answers);

  const map = buildV122LegalMap({
    onboarding: workspace.onboarding,
    answers,
    completed,
    documentCount: workspace.documents.length,
  });
  await db.batch([
    db.prepare(
      `INSERT INTO v118_review_items
        (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
       VALUES (?, ?, 'v122.legal_core_map', 'legal_core_map', ?, 'pending', ?, ?)
       ON CONFLICT(profile_id, source_key) DO UPDATE SET
         review_level = excluded.review_level,
         status = 'pending',
         payload_json = excluded.payload_json,
         decision_note = '',
         reviewed_by_account_id = NULL,
         reviewed_at = NULL,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), workspace.profileId, map.reviewLevel,
      JSON.stringify({ answers, map }), dashboard.account.id,
    ),
    db.prepare(
      `INSERT INTO v118_audit_events
        (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, workspace.profileId,
      complete ? 'v122.legal_core_completed' : 'v122.legal_core_saved',
      workspace.profileId,
      JSON.stringify({
        completed: String(completed),
        reviewLevel: map.reviewLevel,
        tracks: map.tracks.map((track) => `${track.key}:${track.status}`),
      }),
    ),
  ]);

  const rows = await readRows(db, workspace.profileId);
  return stateFromRows(workspace, rows.results);
}

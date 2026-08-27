import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { AZYLGO_RELEASE } from "../lib/release";
import {
  buildV127LegalTasks,
  normalizeV127AddressDraftFields,
  renderV127AddressDraft,
  validateV127AddressDraftFields,
  type V127AddressDraftFields,
  type V127LegalDraft,
  type V127LegalWorkspaceState,
} from "../lib/v127-legal-workspace";
import type { V122LegalCoreState } from "../lib/v122-legal-core";
import { getDashboard, PortalActionError, type PortalDashboard } from "./portal";
import { ensureV118Schema, getV118WorkspaceState, type V118WorkspaceState } from "./v118";
import { assertR1LegacyRouteAccess } from "./v118";
import { getV122LegalCoreState } from "./v122-legal-core";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type DraftRow = {
  id: string;
  profile_id: string;
  kind: "address_change";
  status: V127LegalDraft["status"];
  fields_json: string;
  rendered_text: string;
  source_ids_json: string;
  decision_note: string;
  reviewed_at: string | null;
  updated_at: string;
};

const V127_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS v127_legal_drafts (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('address_change')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'changes_requested', 'reviewed')),
    fields_json TEXT NOT NULL DEFAULT '{}',
    rendered_text TEXT NOT NULL DEFAULT '',
    source_ids_json TEXT NOT NULL DEFAULT '[]',
    decision_note TEXT NOT NULL DEFAULT '',
    created_by_account_id TEXT NOT NULL,
    reviewed_by_account_id TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (reviewed_by_account_id) REFERENCES accounts(id)
  )`,
  "CREATE INDEX IF NOT EXISTS v127_legal_draft_profile_idx ON v127_legal_drafts(profile_id, updated_at)",
];

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function ensureV127Schema(db = database()) {
  await db.batch(V127_SCHEMA.map((statement) => db.prepare(statement)));
}

function parseRecord(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseStrings(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string").slice(0, 12)
      : [];
  } catch {
    return [];
  }
}

function mapDraft(row: DraftRow): V127LegalDraft {
  return {
    id: row.id,
    profileId: row.profile_id,
    kind: row.kind,
    status: row.status,
    fields: normalizeV127AddressDraftFields(parseRecord(row.fields_json)),
    renderedText: row.rendered_text,
    sourceIds: parseStrings(row.source_ids_json),
    decisionNote: row.decision_note,
    reviewedAt: row.reviewed_at,
    updatedAt: row.updated_at,
  };
}

async function draftsForProfile(db: D1Database, profileId: string) {
  const rows = await db.prepare(
    `SELECT id, profile_id, kind, status, fields_json, rendered_text, source_ids_json,
      decision_note, reviewed_at, updated_at
     FROM v127_legal_drafts WHERE profile_id = ? ORDER BY updated_at DESC LIMIT 20`,
  ).bind(profileId).all<DraftRow>();
  return rows.results.map(mapDraft);
}

async function selfContext(user: PortalUser) {
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode !== "self") {
    throw new PortalActionError("Pracownia pism jest dostępna w profilu własnej sprawy.", 403);
  }
  const workspace = await getV118WorkspaceState(user, dashboard);
  if (!workspace.onboardingCompleted || !workspace.profileId) {
    throw new PortalActionError("Najpierw zakończ podstawowy onboarding.", 409);
  }
  if (!dashboard.profiles.some((profile) => profile.id === workspace.profileId)) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  return { dashboard, workspace };
}

export async function getV127LegalWorkspaceState(
  user: PortalUser,
  prepared?: {
    dashboard: PortalDashboard;
    workspace: V118WorkspaceState;
    legalCore: V122LegalCoreState;
  },
): Promise<V127LegalWorkspaceState> {
  const context = prepared ?? await (async () => {
    const { dashboard, workspace } = await selfContext(user);
    const legalCore = await getV122LegalCoreState(user, { dashboard, workspace });
    return { dashboard, workspace, legalCore };
  })();
  if (!context.workspace.profileId) throw new PortalActionError("Brak profilu sprawy.", 409);
  const db = database();
  await ensureV127Schema(db);
  const drafts = await draftsForProfile(db, context.workspace.profileId);
  const taskState = buildV127LegalTasks(context.workspace, context.legalCore, drafts);
  return { release: AZYLGO_RELEASE, drafts, ...taskState };
}

function validId(value: string) {
  return /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

export async function saveV127AddressDraft(
  user: PortalUser,
  rawFields: unknown,
  requestedDraftId = "",
) {
  const { dashboard, workspace } = await selfContext(user);
  if (!workspace.profileId) throw new PortalActionError("Brak profilu sprawy.", 409);
  const fields = normalizeV127AddressDraftFields(rawFields);
  const missing = validateV127AddressDraftFields(fields);
  if (missing.length) throw new PortalActionError(`Uzupełnij: ${missing.join(", ")}.`, 400);
  const db = database();
  await ensureV118Schema(db);
  await ensureV127Schema(db);
  if (requestedDraftId && !validId(requestedDraftId)) {
    throw new PortalActionError("Nieprawidłowy projekt.", 400);
  }
  const draftId = requestedDraftId || crypto.randomUUID();
  const existing = await db.prepare(
    "SELECT profile_id, status FROM v127_legal_drafts WHERE id = ?",
  ).bind(draftId).first<{ profile_id: string; status: V127LegalDraft["status"] }>();
  if (existing && existing.profile_id !== workspace.profileId) {
    throw new PortalActionError("Nie masz dostępu do tego projektu.", 403);
  }
  if (requestedDraftId && !existing) {
    throw new PortalActionError("Nie znaleziono projektu.", 404);
  }
  if (existing?.status === "pending_review") {
    throw new PortalActionError("Projekt czeka na sprawdzenie. Nie można go teraz zmienić.", 409);
  }
  const renderedText = renderV127AddressDraft(fields);
  const sourceIds = ["administrativeCode", "udscDeliveries"];
  await db.batch([
    db.prepare(
      `INSERT INTO v127_legal_drafts
        (id, profile_id, kind, status, fields_json, rendered_text, source_ids_json, created_by_account_id)
       VALUES (?, ?, 'address_change', 'draft', ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = 'draft', fields_json = excluded.fields_json, rendered_text = excluded.rendered_text,
         source_ids_json = excluded.source_ids_json, decision_note = '', reviewed_by_account_id = NULL,
         reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE v127_legal_drafts.profile_id = excluded.profile_id`,
    ).bind(
      draftId,
      workspace.profileId,
      JSON.stringify(fields),
      renderedText,
      JSON.stringify(sourceIds),
      dashboard.account.id,
    ),
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v127.legal_draft_saved', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, workspace.profileId, draftId,
      JSON.stringify({ kind: "address_change", sourceIds }),
    ),
  ]);
  return getV127LegalWorkspaceState(user);
}

export async function submitV127DraftForReview(user: PortalUser, draftId: string) {
  if (!validId(draftId)) throw new PortalActionError("Nieprawidłowy projekt.", 400);
  const { dashboard, workspace } = await selfContext(user);
  if (!workspace.profileId) throw new PortalActionError("Brak profilu sprawy.", 409);
  const db = database();
  await ensureV118Schema(db);
  await ensureV127Schema(db);
  const row = await db.prepare(
    `SELECT id, profile_id, kind, status, fields_json, rendered_text, source_ids_json,
      decision_note, reviewed_at, updated_at
     FROM v127_legal_drafts WHERE id = ? AND profile_id = ?`,
  ).bind(draftId, workspace.profileId).first<DraftRow>();
  if (!row) throw new PortalActionError("Nie znaleziono projektu.", 404);
  if (row.status === "pending_review") {
    throw new PortalActionError("Projekt już czeka na sprawdzenie.", 409);
  }
  if (row.status === "reviewed") {
    throw new PortalActionError("Sprawdzone pismo trzeba najpierw otworzyć do poprawy.", 409);
  }
  const draft = mapDraft(row);
  const missing = validateV127AddressDraftFields(draft.fields);
  if (missing.length) throw new PortalActionError(`Uzupełnij: ${missing.join(", ")}.`, 400);
  const sourceKey = `v127.legal_draft.${draftId}`;
  await db.batch([
    db.prepare(
      `INSERT INTO v118_review_items
        (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
       VALUES (?, ?, ?, 'legal_letter_draft', 'R2', 'pending', ?, ?)
       ON CONFLICT(profile_id, source_key) DO UPDATE SET
         review_level = 'R2', status = 'pending', payload_json = excluded.payload_json,
         decision_note = '', reviewed_by_account_id = NULL, reviewed_at = NULL,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), workspace.profileId, sourceKey,
      JSON.stringify({
        draftId,
        kind: draft.kind,
        title: "Zawiadomienie o zmianie adresu do korespondencji",
        fields: draft.fields,
        renderedText: draft.renderedText,
        sourceIds: draft.sourceIds,
        deliveryState: "not_sent",
      }),
      dashboard.account.id,
    ),
    db.prepare(
      `UPDATE v127_legal_drafts SET status = 'pending_review', decision_note = '',
       reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND profile_id = ?`,
    ).bind(draftId, workspace.profileId),
    db.prepare(
      `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v127.legal_draft_review_requested', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, workspace.profileId, draftId,
      JSON.stringify({ kind: draft.kind, reviewLevel: "R2" }),
    ),
  ]);
  return getV127LegalWorkspaceState(user);
}

export async function getV127LegalDraft(user: PortalUser, draftId: string) {
  if (!validId(draftId)) throw new PortalActionError("Nieprawidłowy projekt.", 400);
  const dashboard = await getDashboard(user);
  await assertR1LegacyRouteAccess(user);
  const db = database();
  await ensureV127Schema(db);
  const row = await db.prepare(
    `SELECT id, profile_id, kind, status, fields_json, rendered_text, source_ids_json,
      decision_note, reviewed_at, updated_at
     FROM v127_legal_drafts WHERE id = ?`,
  ).bind(draftId).first<DraftRow>();
  if (!row || !dashboard.profiles.some((profile) => profile.id === row.profile_id)) {
    throw new PortalActionError("Nie znaleziono projektu.", 404);
  }
  return mapDraft(row);
}

export function v127DraftFieldsForTests(value: unknown): V127AddressDraftFields {
  return normalizeV127AddressDraftFields(value);
}

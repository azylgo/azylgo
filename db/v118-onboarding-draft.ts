import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import type { V118OnboardingInput } from "../lib/v118-case-reconstruction";
import {
  V118_PROFILE_IDENTIFIER_KINDS,
  normalizeV118OnboardingDraft,
  onboardingDraftFromBase,
  validateCompletedV118OnboardingDraft,
  type V118OnboardingDraftInput,
} from "../lib/v118-onboarding-draft";
import { getDashboard, PortalActionError } from "./portal";
import {
  ensureV118RegistrationSchema,
  readV118PreferredLocaleForAccount,
} from "./v118-representative-onboarding";
import { ensureV118Schema, getV118WorkspaceState } from "./v118";
import { saveV118OnboardingWithHistory } from "./v118-onboarding";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type DraftRow = {
  payload_json: string;
  current_step: string;
  status: "draft" | "completed";
  updated_at: string;
};

type ObservationRow = {
  observation_key: string;
  value_json: string;
};

const DETAIL_KEYS = [
  "benefit.application_status",
  "benefit.payment_status",
  "benefit.last_payment_date",
  "benefit.address_changed",
  "benefit.authority_notified",
] as const;

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureDraftSchema(db: D1Database) {
  await ensureV118Schema(db);
  await ensureV118RegistrationSchema(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_onboarding_drafts (
      account_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL DEFAULT '{}',
      current_step TEXT NOT NULL DEFAULT 'urgent',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_onboarding_draft_status_idx ON v118_onboarding_drafts(status, updated_at)"),
  ]);
}

function defaultBaseInput(): V118OnboardingInput {
  return {
    birthDate: "",
    nationality: "",
    location: "unknown",
    applicationStatus: "unknown",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: "unknown",
    currentStep: "location",
  };
}

function baseInputFromState(value: Awaited<ReturnType<typeof getV118WorkspaceState>>["onboarding"]): V118OnboardingInput {
  if (!value) return defaultBaseInput();
  const {
    id: _id,
    profileId: _profileId,
    status: _status,
    completedAt: _completedAt,
    updatedAt: _updatedAt,
    ...input
  } = value;
  return input;
}

function safeParseDraft(value: string, fallback: V118OnboardingDraftInput) {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    return normalizeV118OnboardingDraft({ ...fallback, ...parsed } as V118OnboardingDraftInput);
  } catch {
    return fallback;
  }
}

function parseObservation(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

async function enrichWithBenefitObservations(
  db: D1Database,
  profileId: string | null,
  input: V118OnboardingDraftInput,
) {
  if (!profileId) return input;
  const placeholders = DETAIL_KEYS.map(() => "?").join(", ");
  const rows = await db.prepare(
    `SELECT observation_key, value_json
     FROM v118_profile_observations
     WHERE profile_id = ? AND superseded_at IS NULL
       AND observation_key IN (${placeholders})
     ORDER BY created_at`,
  ).bind(profileId, ...DETAIL_KEYS).all<ObservationRow>();
  const values = new Map(rows.results.map((row) => [row.observation_key, parseObservation(row.value_json)]));
  return normalizeV118OnboardingDraft({
    ...input,
    benefitApplicationStatus:
      typeof values.get("benefit.application_status") === "string"
        ? values.get("benefit.application_status") as V118OnboardingDraftInput["benefitApplicationStatus"]
        : input.benefitApplicationStatus,
    benefitPaymentStatus:
      typeof values.get("benefit.payment_status") === "string"
        ? values.get("benefit.payment_status") as V118OnboardingDraftInput["benefitPaymentStatus"]
        : input.benefitPaymentStatus,
    benefitLastPaymentDate:
      typeof values.get("benefit.last_payment_date") === "string"
        ? values.get("benefit.last_payment_date") as string
        : input.benefitLastPaymentDate,
    benefitAddressChanged:
      typeof values.get("benefit.address_changed") === "string"
        ? values.get("benefit.address_changed") as V118OnboardingDraftInput["benefitAddressChanged"]
        : input.benefitAddressChanged,
    benefitAuthorityNotified:
      typeof values.get("benefit.authority_notified") === "string"
        ? values.get("benefit.authority_notified") as V118OnboardingDraftInput["benefitAuthorityNotified"]
        : input.benefitAuthorityNotified,
  });
}

export type V118OnboardingDraftState = {
  input: V118OnboardingDraftInput;
  status: "draft" | "completed";
  updatedAt: string;
};

export async function getV118OnboardingDraft(user: PortalUser): Promise<V118OnboardingDraftState> {
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode !== "self") {
    throw new PortalActionError("Ten onboarding dotyczy osoby prowadzącej własną sprawę.", 403);
  }
  const db = database();
  await ensureDraftSchema(db);
  const workspace = await getV118WorkspaceState(user, dashboard);
  const locale = await readV118PreferredLocaleForAccount(db, dashboard.account.id);
  const fallback = onboardingDraftFromBase(baseInputFromState(workspace.onboarding), locale);
  fallback.profileFullName = workspace.profileName || dashboard.account.displayName;
  const profile = dashboard.profiles.find((item) => item.id === workspace.profileId) ?? dashboard.profiles[0];
  if (profile) {
    fallback.identifierKind = V118_PROFILE_IDENTIFIER_KINDS.includes(
      profile.identifierKind as V118OnboardingDraftInput["identifierKind"],
    ) ? profile.identifierKind as V118OnboardingDraftInput["identifierKind"] : "OTHER";
    fallback.identifierValue = profile.identifierValue;
  }
  const row = await db.prepare(
    `SELECT payload_json, current_step, status, updated_at
     FROM v118_onboarding_drafts WHERE account_id = ?`,
  ).bind(dashboard.account.id).first<DraftRow>();
  const fromDraft = row
    ? safeParseDraft(row.payload_json, { ...fallback, currentStep: row.current_step || fallback.currentStep })
    : fallback;
  const input = await enrichWithBenefitObservations(db, workspace.profileId, fromDraft);
  return {
    input,
    status: row?.status ?? (workspace.onboardingCompleted ? "completed" : "draft"),
    updatedAt: row?.updated_at ?? workspace.onboarding?.updatedAt ?? "",
  };
}

async function upsertDraft(
  db: D1Database,
  accountId: string,
  input: V118OnboardingDraftInput,
  status: "draft" | "completed",
) {
  await db.batch([
    db.prepare(
      `INSERT INTO v118_onboarding_drafts
        (account_id, payload_json, current_step, status)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         current_step = excluded.current_step,
         status = excluded.status,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(accountId, JSON.stringify(input), input.currentStep, status),
    db.prepare(
      `INSERT INTO v118_account_preferences (account_id, preferred_locale)
       VALUES (?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         preferred_locale = excluded.preferred_locale,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(accountId, input.locale),
  ]);
}

async function benefitObservationStatements(
  db: D1Database,
  profileId: string,
  accountId: string,
  input: V118OnboardingDraftInput,
) {
  const desired = new Map<string, unknown>();
  if (input.benefitApplicationStatus !== "not_applicable") {
    desired.set("benefit.application_status", input.benefitApplicationStatus);
  }
  if (input.benefitApplicationStatus === "submitted") {
    desired.set("benefit.payment_status", input.benefitPaymentStatus);
  }
  if (input.benefitPaymentStatus === "stopped") {
    if (input.benefitLastPaymentDate) desired.set("benefit.last_payment_date", input.benefitLastPaymentDate);
    desired.set("benefit.address_changed", input.benefitAddressChanged);
    if (input.benefitAddressChanged === "yes") {
      desired.set("benefit.authority_notified", input.benefitAuthorityNotified);
    }
  }

  const placeholders = DETAIL_KEYS.map(() => "?").join(", ");
  const current = await db.prepare(
    `SELECT id, observation_key, value_json
     FROM v118_profile_observations
     WHERE profile_id = ? AND superseded_at IS NULL
       AND observation_key IN (${placeholders})
     ORDER BY created_at`,
  ).bind(profileId, ...DETAIL_KEYS).all<{ id: string; observation_key: string; value_json: string }>();
  const latest = new Map(current.results.map((row) => [row.observation_key, row]));
  const statements: D1PreparedStatement[] = [];

  for (const key of DETAIL_KEYS) {
    const existing = latest.get(key);
    if (!desired.has(key)) {
      if (existing) {
        statements.push(db.prepare(
          "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ? AND superseded_at IS NULL",
        ).bind(existing.id));
      }
      continue;
    }
    const valueJson = JSON.stringify(desired.get(key));
    if (existing?.value_json === valueJson) continue;
    if (existing) {
      statements.push(db.prepare(
        "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ? AND superseded_at IS NULL",
      ).bind(existing.id));
    }
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, confidence,
         review_level, verification_status, created_by_account_id)
       VALUES (?, ?, ?, ?, 'user', ?, 'R1', 'unverified', ?)`,
    ).bind(
      crypto.randomUUID(),
      profileId,
      key,
      valueJson,
      desired.get(key) === "unknown" ? "unknown" : "medium",
      accountId,
    ));
  }
  return statements;
}

export async function saveV118OnboardingDraft(
  user: PortalUser,
  rawInput: V118OnboardingDraftInput,
  complete: boolean,
) {
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode !== "self") {
    throw new PortalActionError("Ten onboarding dotyczy osoby prowadzącej własną sprawę.", 403);
  }
  const db = database();
  await ensureDraftSchema(db);
  const input = normalizeV118OnboardingDraft(rawInput);

  await upsertDraft(db, dashboard.account.id, input, "draft");
  if (!complete) {
    return {
      draft: { input, status: "draft" as const, updatedAt: new Date().toISOString() },
      state: await getV118WorkspaceState(user, dashboard),
    };
  }

  const errors = validateCompletedV118OnboardingDraft(input);
  if (errors.length) {
    throw new PortalActionError(`Uzupełnij wymagane pola: ${errors.join(", ")}.`, 400);
  }

  const {
    profileFullName: _profileFullName,
    identifierKind: _identifierKind,
    identifierValue: _identifierValue,
    locale: _locale,
    benefitApplicationStatus: _benefitApplicationStatus,
    benefitPaymentStatus: _benefitPaymentStatus,
    benefitLastPaymentDate: _benefitLastPaymentDate,
    benefitAddressChanged: _benefitAddressChanged,
    benefitAuthorityNotified: _benefitAuthorityNotified,
    ...baseInput
  } = input;
  const state = await saveV118OnboardingWithHistory(user, baseInput, true);
  if (!state.profileId) {
    throw new PortalActionError("Nie udało się utworzyć profilu osoby.", 503);
  }
  await db.prepare(
    `UPDATE person_profiles SET full_name = ?, identifier_kind = ?, identifier_value = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL`,
  ).bind(
    input.profileFullName,
    input.identifierKind,
    input.identifierValue,
    state.profileId,
    dashboard.account.id,
  ).run();
  const statements = await benefitObservationStatements(
    db,
    state.profileId,
    dashboard.account.id,
    input,
  );
  statements.push(
    db.prepare(
      `UPDATE v118_onboarding_drafts SET status = 'completed', payload_json = ?,
       current_step = ?, updated_at = CURRENT_TIMESTAMP WHERE account_id = ?`,
    ).bind(JSON.stringify(input), input.currentStep, dashboard.account.id),
    db.prepare(
      `INSERT INTO v118_audit_events
        (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v118.onboarding_draft_completed', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, state.profileId, state.profileId,
      JSON.stringify({
        benefitBranch: input.benefitApplicationStatus,
        paymentBranch: input.benefitPaymentStatus,
        locale: input.locale,
      }),
    ),
  );
  await db.batch(statements);
  return {
    draft: { input, status: "completed" as const, updatedAt: new Date().toISOString() },
    state,
  };
}


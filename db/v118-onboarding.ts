import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  normalizeConditionalAnswers,
  type V118OnboardingInput,
} from "../lib/v118-case-reconstruction";
import { getDashboard, PortalActionError } from "./portal";
import { syncV118LegalActionCandidates } from "./v118-legal-actions";
import {
  ensureV118Schema,
  saveV118Onboarding,
  type V118WorkspaceState,
} from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ConcreteLocation = "at_liberty" | "detained";
type ConcreteProtection = "in_procedure" | "not_in_procedure";

type PreviousClassificationInput = {
  location: string;
  application_status: string;
  protection_stage: string;
  urgent_flags_json: string;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

function isConcreteLocation(value: string): value is ConcreteLocation {
  return value === "at_liberty" || value === "detained";
}

function isConcreteProtection(value: string): value is ConcreteProtection {
  return value === "in_procedure" || value === "not_in_procedure";
}

function sortedFlags(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").sort()
    : [];
}

function classificationFingerprintFromInput(inputValue: V118OnboardingInput) {
  const input = normalizeConditionalAnswers(inputValue);
  return JSON.stringify({
    location: input.location,
    applicationStatus: input.applicationStatus,
    protectionStage: input.protectionStage,
    urgentFlags: [...input.urgentFlags].sort(),
  });
}

function classificationFingerprintFromRow(row: PreviousClassificationInput | null) {
  if (!row) return null;
  let flags: unknown = [];
  try {
    flags = JSON.parse(row.urgent_flags_json);
  } catch {
    flags = [];
  }
  return JSON.stringify({
    location: row.location,
    applicationStatus: row.application_status,
    protectionStage: row.protection_stage,
    urgentFlags: sortedFlags(flags),
  });
}

async function recordCurrentContext(user: PortalUser, state: V118WorkspaceState) {
  if (!state.profileId) return;
  const dashboard = await getDashboard(user);
  const profile = dashboard.profiles.find((item) => item.id === state.profileId);
  if (!profile
    || !isConcreteLocation(profile.currentLocation)
    || !isConcreteProtection(profile.protectionStatus)) return;

  const db = database();
  const latest = await db.prepare(
    `SELECT current_location, protection_status
     FROM profile_context_history
     WHERE profile_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).bind(profile.id).first<{
    current_location: ConcreteLocation;
    protection_status: ConcreteProtection;
  }>();
  if (latest?.current_location === profile.currentLocation
    && latest.protection_status === profile.protectionStatus) return;

  await db.batch([
    db.prepare(
      `INSERT INTO profile_context_history
        (id, profile_id, current_location, protection_status, source, changed_by_account_id)
       VALUES (?, ?, ?, ?, 'onboarding', ?)`,
    ).bind(
      crypto.randomUUID(), profile.id, profile.currentLocation,
      profile.protectionStatus, dashboard.account.id,
    ),
    db.prepare(
      `INSERT INTO v118_audit_events
        (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v118.context_history_recorded', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, profile.id, profile.id,
      JSON.stringify({
        currentLocation: profile.currentLocation,
        protectionStatus: profile.protectionStatus,
        source: "onboarding",
      }),
    ),
  ]);
}

async function reopenChangedClassification(
  user: PortalUser,
  state: V118WorkspaceState,
  previousFingerprint: string | null,
  nextFingerprint: string,
) {
  if (!state.profileId || !previousFingerprint || previousFingerprint === nextFingerprint) return;
  const dashboard = await getDashboard(user);
  const db = database();
  await db.batch([
    db.prepare(
      `UPDATE v118_proceeding_candidates SET
       status = 'candidate',
       confidence = CASE WHEN confidence IN ('verified', 'high') THEN 'medium' ELSE confidence END,
       updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'onboarding'
         AND status IN ('confirmed', 'rejected')`,
    ).bind(state.profileId),
    db.prepare(
      `INSERT INTO v118_audit_events
        (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v118.onboarding_classification_reopened', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, state.profileId,
      state.onboarding?.id ?? state.profileId,
      JSON.stringify({ reason: "relevant_onboarding_answers_changed" }),
    ),
  ]);
}

export async function saveV118OnboardingWithHistory(
  user: PortalUser,
  inputValue: V118OnboardingInput,
  complete: boolean,
) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  const previous = await db.prepare(
    `SELECT location, application_status, protection_stage, urgent_flags_json
     FROM v118_profile_onboardings WHERE account_id = ? LIMIT 1`,
  ).bind(dashboard.account.id).first<PreviousClassificationInput>();
  const previousFingerprint = classificationFingerprintFromRow(previous ?? null);
  const nextFingerprint = classificationFingerprintFromInput(inputValue);
  const normalizedInput = normalizeConditionalAnswers(inputValue);

  const state = await saveV118Onboarding(user, normalizedInput, complete);
  await reopenChangedClassification(user, state, previousFingerprint, nextFingerprint);
  if (complete && state.profileId) {
    await syncV118LegalActionCandidates(user, state.profileId, normalizedInput);
  }
  await recordCurrentContext(user, state);
  return state;
}

import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  normalizeConditionalAnswers,
  type V118BenefitApplicationStatus,
  type V118BenefitPaymentStatus,
  type V118OnboardingInput,
  type V118YesNoUnknown,
} from "../lib/v118-case-reconstruction";
import { getDashboard, PortalActionError } from "./portal";
import { ensureV118OnboardingContractSchema } from "./v118-account-configuration";
import { syncV118LegalActionCandidates } from "./v118-legal-actions";
import {
  ensureV118Schema,
  getV118WorkspaceState,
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

type MoneyDetailsRow = {
  application_status: V118BenefitApplicationStatus;
  payment_status: V118BenefitPaymentStatus;
  last_payment_date: string;
  address_changed: V118YesNoUnknown;
  address_notified: V118YesNoUnknown;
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

async function saveMoneyDetails(
  accountId: string,
  profileId: string | null,
  input: V118OnboardingInput,
) {
  const db = database();
  await ensureV118OnboardingContractSchema(db);
  await db.prepare(
    `INSERT INTO v118_onboarding_money_details
      (account_id, profile_id, application_status, payment_status, last_payment_date,
       address_changed, address_notified)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       profile_id = excluded.profile_id,
       application_status = excluded.application_status,
       payment_status = excluded.payment_status,
       last_payment_date = excluded.last_payment_date,
       address_changed = excluded.address_changed,
       address_notified = excluded.address_notified,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    accountId,
    profileId,
    input.benefitApplicationStatus ?? "not_applicable",
    input.benefitPaymentStatus ?? "not_applicable",
    input.benefitLastPaymentDate ?? "",
    input.benefitAddressChanged ?? "not_applicable",
    input.benefitAddressNotified ?? "not_applicable",
  ).run();
}

export async function getV118WorkspaceStateWithContract(
  user: PortalUser,
  providedState?: V118WorkspaceState,
): Promise<V118WorkspaceState> {
  const dashboard = await getDashboard(user);
  const state = providedState ?? await getV118WorkspaceState(user, dashboard);
  if (!state.onboarding) return state;
  const db = database();
  await ensureV118OnboardingContractSchema(db);
  const details = await db.prepare(
    `SELECT application_status, payment_status, last_payment_date, address_changed, address_notified
     FROM v118_onboarding_money_details WHERE account_id = ?`,
  ).bind(dashboard.account.id).first<MoneyDetailsRow>();
  const normalized = normalizeConditionalAnswers({
    ...state.onboarding,
    benefitApplicationStatus: details?.application_status,
    benefitPaymentStatus: details?.payment_status,
    benefitLastPaymentDate: details?.last_payment_date,
    benefitAddressChanged: details?.address_changed,
    benefitAddressNotified: details?.address_notified,
  });
  return {
    ...state,
    onboarding: {
      ...state.onboarding,
      ...normalized,
    },
  };
}

export async function saveV118OnboardingWithHistory(
  user: PortalUser,
  inputValue: V118OnboardingInput,
  complete: boolean,
) {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118Schema(db);
  await ensureV118OnboardingContractSchema(db);
  const previous = await db.prepare(
    `SELECT location, application_status, protection_stage, urgent_flags_json
     FROM v118_profile_onboardings WHERE account_id = ? LIMIT 1`,
  ).bind(dashboard.account.id).first<PreviousClassificationInput>();
  const previousFingerprint = classificationFingerprintFromRow(previous ?? null);
  const nextFingerprint = classificationFingerprintFromInput(inputValue);
  const normalizedInput = normalizeConditionalAnswers(inputValue);

  const state = await saveV118Onboarding(user, normalizedInput, complete);
  await saveMoneyDetails(dashboard.account.id, state.profileId, normalizedInput);
  await reopenChangedClassification(user, state, previousFingerprint, nextFingerprint);
  if (complete && state.profileId) {
    await syncV118LegalActionCandidates(user, state.profileId, normalizedInput);
  }
  await recordCurrentContext(user, state);
  return getV118WorkspaceStateWithContract(user, state);
}

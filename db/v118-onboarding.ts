import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  coarseContextFromOnboarding,
  normalizeConditionalAnswers,
  observationsFromOnboarding,
  proceedingCandidatesFromOnboarding,
  requiredReviewLevel,
  validateV118Onboarding,
  type V118BenefitApplicationStatus,
  type V118BenefitPaymentStatus,
  type V118OnboardingInput,
  type V118YesNoUnknown,
} from "../lib/v118-case-reconstruction";
import {
  getDashboard,
  PortalActionError,
  type PortalDashboard,
  type PortalProfile,
} from "./portal";
import { ensureV118OnboardingContractSchema } from "./v118-account-configuration";
import { syncV118LegalActionCandidates } from "./v118-legal-actions";
import {
  ensureV118Schema,
  getV118WorkspaceState,
  type V118WorkspaceState,
} from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ConcreteLocation = "at_liberty" | "detained";
type ConcreteProtection = "in_procedure" | "not_in_procedure";

type PreviousClassificationInput = {
  id: string;
  profile_id: string;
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

function selfProfilePriority(profile: PortalProfile) {
  if (profile.accessRole === "owner") return 0;
  if (profile.accessRole === "creator") return 1;
  return 2;
}

function dashboardWithSelfProfileFirst(dashboard: PortalDashboard): PortalDashboard {
  if (dashboard.account.mode !== "self") return dashboard;
  const profiles = [...dashboard.profiles].sort((left, right) => selfProfilePriority(left) - selfProfilePriority(right));
  return { ...dashboard, profiles };
}

function preferredSelfProfile(dashboard: PortalDashboard) {
  return dashboard.profiles.find((profile) => profile.accessRole === "owner")
    ?? dashboard.profiles.find((profile) => profile.accessRole === "creator")
    ?? null;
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
  const dashboard = dashboardWithSelfProfileFirst(await getDashboard(user));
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

async function ensureOwnedPersonProfile(
  db: D1Database,
  dashboard: PortalDashboard,
  input: V118OnboardingInput,
) {
  if (dashboard.account.mode !== "self") {
    throw new PortalActionError("Ten onboarding dotyczy osoby prowadzącej własną sprawę.", 403);
  }
  const existing = preferredSelfProfile(dashboard);
  const coarse = coarseContextFromOnboarding(input);
  if (existing) {
    await db.prepare(
      `UPDATE person_profiles SET birth_date = ?, nationality = ?, current_location = ?, protection_status = ?,
       context_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND deleted_at IS NULL`,
    ).bind(
      input.birthDate,
      input.nationality,
      coarse.currentLocation,
      coarse.protectionStatus,
      existing.id,
    ).run();
    return existing.id;
  }

  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO person_profiles
      (id, full_name, birth_date, nationality, identifier_kind, identifier_value, procedure_stage,
       current_location, protection_status, context_updated_at, created_by_account_id)
     VALUES (?, ?, ?, ?, 'NONE', '', 'unknown', ?, ?, CURRENT_TIMESTAMP, ?)`,
  ).bind(
    id,
    dashboard.account.displayName,
    input.birthDate,
    input.nationality,
    coarse.currentLocation,
    coarse.protectionStatus,
    dashboard.account.id,
  ).run();
  return id;
}

async function replaceUserObservations(
  db: D1Database,
  accountId: string,
  profileId: string,
  input: V118OnboardingInput,
) {
  const current = await db.prepare(
    `SELECT id, observation_key, value_json, confidence, review_level
     FROM v118_profile_observations
     WHERE profile_id = ? AND source_type = 'user' AND superseded_at IS NULL`,
  ).bind(profileId).all<{
    id: string;
    observation_key: string;
    value_json: string;
    confidence: string;
    review_level: string;
  }>();
  const currentByKey = new Map(current.results.map((row) => [row.observation_key, row]));
  const statements: D1PreparedStatement[] = [];
  for (const observation of observationsFromOnboarding(input)) {
    const valueJson = JSON.stringify(observation.value);
    const previous = currentByKey.get(observation.key);
    if (previous
      && previous.value_json === valueJson
      && previous.confidence === observation.confidence
      && previous.review_level === observation.reviewLevel) continue;
    if (previous) {
      statements.push(db.prepare(
        "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).bind(previous.id));
    }
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, confidence, review_level, created_by_account_id)
       VALUES (?, ?, ?, ?, 'user', ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      profileId,
      observation.key,
      valueJson,
      observation.confidence,
      observation.reviewLevel,
      accountId,
    ));
  }
  if (statements.length) await db.batch(statements);
}

async function replaceOnboardingCandidates(
  db: D1Database,
  accountId: string,
  profileId: string,
  input: V118OnboardingInput,
) {
  const candidates = proceedingCandidatesFromOnboarding(input);
  const keys = new Set(candidates.map((candidate) => candidate.candidateKey));
  const existing = await db.prepare(
    `SELECT id, candidate_key FROM v118_proceeding_candidates
     WHERE profile_id = ? AND source_type = 'onboarding' AND status != 'superseded'`,
  ).bind(profileId).all<{ id: string; candidate_key: string }>();
  const statements: D1PreparedStatement[] = [];
  for (const row of existing.results) {
    if (!keys.has(row.candidate_key)) {
      statements.push(db.prepare(
        "UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).bind(row.id));
    }
  }
  for (const candidate of candidates) {
    statements.push(db.prepare(
      `INSERT INTO v118_proceeding_candidates
        (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
         reason_keys_json, source_type, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'candidate', ?, 'onboarding', ?)
       ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
         kind = excluded.kind, stage = excluded.stage, confidence = excluded.confidence,
         review_level = excluded.review_level,
         status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
         reason_keys_json = excluded.reason_keys_json, updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(),
      profileId,
      candidate.candidateKey,
      candidate.kind,
      candidate.stage,
      candidate.confidence,
      candidate.reviewLevel,
      JSON.stringify(candidate.reasonKeys),
      accountId,
    ));
  }
  if (statements.length) await db.batch(statements);
}

async function saveOnboardingRecord(
  db: D1Database,
  dashboard: PortalDashboard,
  profileId: string,
  input: V118OnboardingInput,
  complete: boolean,
  existing: PreviousClassificationInput | null,
) {
  const onboardingId = existing?.id ?? crypto.randomUUID();
  await db.prepare(
    `INSERT INTO v118_profile_onboardings
      (id, account_id, profile_id, status, current_step, birth_date, nationality, location,
       application_status, protection_stage, accommodation, benefit_status, household_size,
       lawyer_status, lawyer_details, urgent_flags_json, id_document_status, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE NULL END)
     ON CONFLICT(account_id) DO UPDATE SET
       profile_id = excluded.profile_id,
       status = excluded.status,
       current_step = excluded.current_step,
       birth_date = excluded.birth_date,
       nationality = excluded.nationality,
       location = excluded.location,
       application_status = excluded.application_status,
       protection_stage = excluded.protection_stage,
       accommodation = excluded.accommodation,
       benefit_status = excluded.benefit_status,
       household_size = excluded.household_size,
       lawyer_status = excluded.lawyer_status,
       lawyer_details = excluded.lawyer_details,
       urgent_flags_json = excluded.urgent_flags_json,
       id_document_status = excluded.id_document_status,
       completed_at = CASE
         WHEN excluded.status = 'completed'
           THEN COALESCE(v118_profile_onboardings.completed_at, CURRENT_TIMESTAMP)
         ELSE v118_profile_onboardings.completed_at
       END,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    onboardingId,
    dashboard.account.id,
    profileId,
    complete ? "completed" : "draft",
    input.currentStep,
    input.birthDate,
    input.nationality,
    input.location,
    input.applicationStatus,
    input.protectionStage,
    input.accommodation,
    input.benefitStatus,
    input.householdSize,
    input.lawyerStatus,
    input.lawyerDetails,
    JSON.stringify(input.urgentFlags),
    input.idDocumentStatus,
    complete ? "completed" : "draft",
  ).run();
  return onboardingId;
}

async function enqueueOnboardingReview(
  db: D1Database,
  accountId: string,
  profileId: string,
  onboardingId: string,
  input: V118OnboardingInput,
) {
  const level = requiredReviewLevel(input);
  await db.prepare(
    `INSERT INTO v118_review_items
      (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
     VALUES (?, ?, 'onboarding.classification', 'onboarding_classification', ?, 'pending', ?, ?)
     ON CONFLICT(profile_id, source_key) DO UPDATE SET
       review_level = excluded.review_level,
       status = 'pending',
       payload_json = excluded.payload_json,
       decision_note = '',
       reviewed_by_account_id = NULL,
       reviewed_at = NULL,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    crypto.randomUUID(),
    profileId,
    level,
    JSON.stringify({ onboardingId, input }),
    accountId,
  ).run();
}

export async function getV118WorkspaceStateWithContract(
  user: PortalUser,
  providedState?: V118WorkspaceState,
): Promise<V118WorkspaceState> {
  const dashboard = dashboardWithSelfProfileFirst(await getDashboard(user));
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
  const dashboard = dashboardWithSelfProfileFirst(await getDashboard(user));
  const db = database();
  await ensureV118Schema(db);
  await ensureV118OnboardingContractSchema(db);
  const input = normalizeConditionalAnswers(inputValue);
  const errors = validateV118Onboarding(input, complete);
  if (errors.length) {
    throw new PortalActionError(`Sprawdź pola: ${errors.join(", ")}.`, 400);
  }

  const previous = await db.prepare(
    `SELECT id, profile_id, location, application_status, protection_stage, urgent_flags_json
     FROM v118_profile_onboardings WHERE account_id = ? LIMIT 1`,
  ).bind(dashboard.account.id).first<PreviousClassificationInput>();
  const previousFingerprint = classificationFingerprintFromRow(previous ?? null);
  const nextFingerprint = classificationFingerprintFromInput(input);
  const profileId = await ensureOwnedPersonProfile(db, dashboard, input);
  const onboardingId = await saveOnboardingRecord(
    db,
    dashboard,
    profileId,
    input,
    complete,
    previous ?? null,
  );
  await replaceUserObservations(db, dashboard.account.id, profileId, input);
  await replaceOnboardingCandidates(db, dashboard.account.id, profileId, input);
  await saveMoneyDetails(dashboard.account.id, profileId, input);
  if (complete) await enqueueOnboardingReview(db, dashboard.account.id, profileId, onboardingId, input);
  await db.prepare(
    `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    dashboard.account.id,
    profileId,
    complete ? "v118.onboarding_completed" : "v118.onboarding_saved",
    onboardingId,
    JSON.stringify({ step: input.currentStep }),
  ).run();

  const state = await getV118WorkspaceStateWithContract(user);
  await reopenChangedClassification(user, state, previousFingerprint, nextFingerprint);
  if (complete) await syncV118LegalActionCandidates(user, profileId, input);
  await recordCurrentContext(user, state);
  return getV118WorkspaceStateWithContract(user);
}

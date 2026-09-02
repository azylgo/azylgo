import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import type { DocumentAnalysis } from "../lib/document-analysis";
import {
  createPrivateAiWorkflowToken,
  privateAiProviderPhase,
  sanitizePrivateAiFailure,
} from "../lib/private-ai-document-analysis";
import {
  coarseContextFromOnboarding,
  nextActionFromOnboarding,
  normalizeConditionalAnswers,
  observationsFromOnboarding,
  proceedingCandidatesFromOnboarding,
  requiredReviewLevel,
  validateV118Onboarding,
  type V118Confidence,
  type V118NextActionKey,
  type V118OnboardingInput,
  type V118ReviewLevel,
} from "../lib/v118-case-reconstruction";
import {
  activePrivateAiAnalysisAdmission,
  getDashboard,
  PortalActionError,
  type PortalDashboard,
  type PrivateAiAnalysisAdmission,
} from "./portal";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

export type V118OnboardingRecord = V118OnboardingInput & {
  id: string;
  profileId: string;
  status: "draft" | "completed";
  completedAt: string | null;
  updatedAt: string;
};

export type V118Observation = {
  id: string;
  key: string;
  value: unknown;
  sourceType: "user" | "document" | "ocr" | "system" | "reviewer";
  sourceId: string | null;
  confidence: V118Confidence;
  reviewLevel: V118ReviewLevel;
  verificationStatus: "unverified" | "confirmed" | "rejected" | "conflict";
  createdAt: string;
};

export type V118ProceedingCandidate = {
  id: string;
  candidateKey: string;
  kind: string;
  stage: string;
  confidence: V118Confidence;
  reviewLevel: V118ReviewLevel;
  status: "candidate" | "confirmed" | "rejected" | "superseded";
  reasonKeys: string[];
  updatedAt: string;
};

export type V118ProfileDocument = {
  id: string;
  sessionId: string;
  profileId: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
  digest: string;
  duplicateOfDocumentId: string | null;
  sequenceIndex: number;
  uploadStatus: "stored" | "failed" | "deleted";
  analysisStatus: "not_started" | "processing" | "needs_review" | "failed" | "unavailable";
  detectedType: string;
  detectedTitle: string;
  authority: string;
  caseNumber: string;
  documentDate: string | null;
  summary: string;
  missingPageWarnings: string[];
  warnings: string[];
  failureCode: string | null;
  failureReason: string;
  createdAt: string;
};

export type V118ReviewItem = {
  id: string;
  profileId: string;
  profileName: string;
  sourceKey: string;
  kind: string;
  reviewLevel: V118ReviewLevel;
  status: "pending" | "confirmed" | "rejected";
  payload: unknown;
  decisionNote: string;
  createdAt: string;
  reviewedAt: string | null;
};

export type V118WorkspaceState = {
  accountMode: "self" | "helper";
  profileId: string | null;
  profileName: string;
  onboarding: V118OnboardingRecord | null;
  onboardingCompleted: boolean;
  observations: V118Observation[];
  proceedings: V118ProceedingCandidate[];
  documents: V118ProfileDocument[];
  pendingReviewCount: number;
  nextAction: V118NextActionKey;
  uploadSession: {
    id: string;
    status: string;
    fileCount: number;
    totalBytes: number;
    expiresAt: string;
  } | null;
};

export type V118UploadTarget = {
  sessionId: string;
  profileId: string;
  accountId: string;
  fileCount: number;
  totalBytes: number;
  expiresAt: string;
};

function database() {
  const value = (env as RuntimeEnv).DB;
  if (!value) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return value;
}

const V118_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS v118_profile_onboardings (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL UNIQUE,
    profile_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
    current_step TEXT NOT NULL DEFAULT 'birth_date',
    birth_date TEXT NOT NULL,
    nationality TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT 'unknown',
    application_status TEXT NOT NULL DEFAULT 'unknown',
    protection_stage TEXT NOT NULL DEFAULT 'unknown',
    accommodation TEXT NOT NULL DEFAULT 'unknown',
    benefit_status TEXT NOT NULL DEFAULT 'not_applicable',
    household_size INTEGER,
    lawyer_status TEXT NOT NULL DEFAULT 'unknown',
    lawyer_details TEXT NOT NULL DEFAULT '',
    urgent_flags_json TEXT NOT NULL DEFAULT '[]',
    id_document_status TEXT NOT NULL DEFAULT 'unknown',
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id)
  )`,
  `CREATE TABLE IF NOT EXISTS v118_profile_observations (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    observation_key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('user', 'document', 'ocr', 'system', 'reviewer')),
    source_id TEXT,
    confidence TEXT NOT NULL CHECK (confidence IN ('unknown', 'low', 'medium', 'high', 'verified')),
    review_level TEXT NOT NULL CHECK (review_level IN ('R1', 'R2', 'R3')),
    verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'confirmed', 'rejected', 'conflict')),
    superseded_at TEXT,
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS v118_proceeding_candidates (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    candidate_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    stage TEXT NOT NULL,
    confidence TEXT NOT NULL CHECK (confidence IN ('unknown', 'low', 'medium', 'high', 'verified')),
    review_level TEXT NOT NULL CHECK (review_level IN ('R1', 'R2', 'R3')),
    status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'confirmed', 'rejected', 'superseded')),
    reason_keys_json TEXT NOT NULL DEFAULT '[]',
    source_type TEXT NOT NULL DEFAULT 'onboarding' CHECK (source_type IN ('onboarding', 'document', 'reviewer')),
    source_id TEXT,
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (profile_id, candidate_key),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS v118_review_items (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    source_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    review_level TEXT NOT NULL CHECK (review_level IN ('R1', 'R2', 'R3')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
    payload_json TEXT NOT NULL DEFAULT '{}',
    decision_note TEXT NOT NULL DEFAULT '',
    created_by_account_id TEXT NOT NULL,
    reviewed_by_account_id TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (profile_id, source_key),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (reviewed_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS v118_upload_sessions (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired', 'cancelled')),
    file_count INTEGER NOT NULL DEFAULT 0,
    total_bytes INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS v118_profile_documents (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    digest TEXT NOT NULL,
    object_version TEXT NOT NULL DEFAULT '',
    duplicate_of_document_id TEXT,
    sequence_index INTEGER NOT NULL,
    upload_status TEXT NOT NULL DEFAULT 'stored' CHECK (upload_status IN ('stored', 'failed', 'deleted')),
    analysis_status TEXT NOT NULL DEFAULT 'not_started' CHECK (analysis_status IN ('not_started', 'processing', 'needs_review', 'failed', 'unavailable')),
    analysis_provider TEXT NOT NULL DEFAULT '',
    analysis_requested_by_account_id TEXT,
    detected_type TEXT NOT NULL DEFAULT '',
    detected_title TEXT NOT NULL DEFAULT '',
    authority TEXT NOT NULL DEFAULT '',
    case_number TEXT NOT NULL DEFAULT '',
    document_date TEXT,
    deadline_text TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    missing_page_warnings_json TEXT NOT NULL DEFAULT '[]',
    important_dates_json TEXT NOT NULL DEFAULT '[]',
    warnings_json TEXT NOT NULL DEFAULT '[]',
    extracted_object_key TEXT,
    extracted_object_version TEXT,
    extracted_digest TEXT,
    failure_reason TEXT NOT NULL DEFAULT '',
    uploaded_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TEXT,
    FOREIGN KEY (session_id) REFERENCES v118_upload_sessions(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (duplicate_of_document_id) REFERENCES v118_profile_documents(id),
    FOREIGN KEY (analysis_requested_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (uploaded_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS v118_audit_events (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    profile_id TEXT,
    action TEXT NOT NULL,
    object_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id)
  )`,
  "CREATE INDEX IF NOT EXISTS v118_observation_profile_key_idx ON v118_profile_observations(profile_id, observation_key, superseded_at, created_at)",
  "CREATE INDEX IF NOT EXISTS v118_candidate_profile_status_idx ON v118_proceeding_candidates(profile_id, status, updated_at)",
  "CREATE INDEX IF NOT EXISTS v118_review_queue_idx ON v118_review_items(status, review_level, created_at)",
  "CREATE INDEX IF NOT EXISTS v118_upload_profile_idx ON v118_upload_sessions(profile_id, status, created_at)",
  "CREATE INDEX IF NOT EXISTS v118_document_profile_idx ON v118_profile_documents(profile_id, deleted_at, created_at)",
  "CREATE INDEX IF NOT EXISTS v118_document_digest_idx ON v118_profile_documents(profile_id, digest, deleted_at)",
];

export async function ensureV118Schema(db = database()) {
  for (let index = 0; index < V118_SCHEMA.length; index += 20) {
    await db.batch(V118_SCHEMA.slice(index, index + 20).map((statement) => db.prepare(statement)));
  }
}

function parseJson(value: string | null, fallback: unknown = null) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function stringArray(value: string | null) {
  const parsed = parseJson(value, []);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 100) : [];
}

function defaultInputFromDashboard(dashboard: PortalDashboard): V118OnboardingInput {
  const profile = dashboard.profiles[0];
  return {
    birthDate: profile?.birthDate ?? "",
    nationality: profile?.nationality ?? "",
    location: profile?.currentLocation === "detained" ? "detained" : profile?.currentLocation === "at_liberty" ? "at_liberty" : "unknown",
    applicationStatus: profile?.protectionStatus === "in_procedure" ? "accepted" : "unknown",
    protectionStage: "unknown",
    accommodation: "unknown",
    benefitStatus: "not_applicable",
    householdSize: null,
    lawyerStatus: "unknown",
    lawyerDetails: "",
    urgentFlags: [],
    idDocumentStatus: profile?.identifierKind && profile.identifierKind !== "NONE" ? "have_current" : "unknown",
    currentStep: "birth_date",
  };
}

async function onboardingRow(db: D1Database, accountId: string) {
  return db.prepare(
    `SELECT id, profile_id, status, current_step, birth_date, nationality, location, application_status,
      protection_stage, accommodation, benefit_status, household_size, lawyer_status, lawyer_details,
      urgent_flags_json, id_document_status, completed_at, updated_at
     FROM v118_profile_onboardings WHERE account_id = ? LIMIT 1`,
  ).bind(accountId).first<{
    id: string; profile_id: string; status: "draft" | "completed"; current_step: string; birth_date: string; nationality: string;
    location: V118OnboardingInput["location"]; application_status: V118OnboardingInput["applicationStatus"];
    protection_stage: V118OnboardingInput["protectionStage"]; accommodation: V118OnboardingInput["accommodation"];
    benefit_status: V118OnboardingInput["benefitStatus"]; household_size: number | null;
    lawyer_status: V118OnboardingInput["lawyerStatus"]; lawyer_details: string; urgent_flags_json: string;
    id_document_status: V118OnboardingInput["idDocumentStatus"]; completed_at: string | null; updated_at: string;
  }>();
}

function mapOnboarding(row: NonNullable<Awaited<ReturnType<typeof onboardingRow>>>): V118OnboardingRecord {
  return {
    id: row.id,
    profileId: row.profile_id,
    status: row.status,
    currentStep: row.current_step,
    birthDate: row.birth_date,
    nationality: row.nationality,
    location: row.location,
    applicationStatus: row.application_status,
    protectionStage: row.protection_stage,
    accommodation: row.accommodation,
    benefitStatus: row.benefit_status,
    householdSize: row.household_size,
    lawyerStatus: row.lawyer_status,
    lawyerDetails: row.lawyer_details,
    urgentFlags: stringArray(row.urgent_flags_json) as V118OnboardingInput["urgentFlags"],
    idDocumentStatus: row.id_document_status,
    completedAt: row.completed_at,
    updatedAt: row.updated_at,
  };
}

async function observationsForProfile(db: D1Database, profileId: string): Promise<V118Observation[]> {
  const rows = await db.prepare(
    `SELECT id, observation_key, value_json, source_type, source_id, confidence, review_level,
      verification_status, created_at
     FROM v118_profile_observations
     WHERE profile_id = ? AND superseded_at IS NULL
     ORDER BY observation_key, created_at DESC`,
  ).bind(profileId).all<{
    id: string; observation_key: string; value_json: string; source_type: V118Observation["sourceType"]; source_id: string | null;
    confidence: V118Confidence; review_level: V118ReviewLevel; verification_status: V118Observation["verificationStatus"]; created_at: string;
  }>();
  return rows.results.map((row) => ({
    id: row.id,
    key: row.observation_key,
    value: parseJson(row.value_json),
    sourceType: row.source_type,
    sourceId: row.source_id,
    confidence: row.confidence,
    reviewLevel: row.review_level,
    verificationStatus: row.verification_status,
    createdAt: row.created_at,
  }));
}

async function proceedingsForProfile(db: D1Database, profileId: string): Promise<V118ProceedingCandidate[]> {
  const rows = await db.prepare(
    `SELECT id, candidate_key, kind, stage, confidence, review_level, status, reason_keys_json, updated_at
     FROM v118_proceeding_candidates
     WHERE profile_id = ? AND status != 'superseded'
     ORDER BY CASE review_level WHEN 'R3' THEN 0 WHEN 'R2' THEN 1 ELSE 2 END, updated_at DESC`,
  ).bind(profileId).all<{
    id: string; candidate_key: string; kind: string; stage: string; confidence: V118Confidence;
    review_level: V118ReviewLevel; status: V118ProceedingCandidate["status"]; reason_keys_json: string; updated_at: string;
  }>();
  return rows.results.map((row) => ({
    id: row.id,
    candidateKey: row.candidate_key,
    kind: row.kind,
    stage: row.stage,
    confidence: row.confidence,
    reviewLevel: row.review_level,
    status: row.status,
    reasonKeys: stringArray(row.reason_keys_json),
    updatedAt: row.updated_at,
  }));
}

async function documentsForProfile(db: D1Database, profileId: string): Promise<V118ProfileDocument[]> {
  const rows = await db.prepare(
    `SELECT id, session_id, profile_id, original_filename, content_type, size_bytes, digest,
      duplicate_of_document_id, sequence_index, upload_status, analysis_status, detected_type,
      detected_title, authority, case_number, document_date, summary,
       missing_page_warnings_json, warnings_json, failure_reason, created_at
     FROM v118_profile_documents
     WHERE profile_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC, sequence_index DESC`,
  ).bind(profileId).all<{
    id: string; session_id: string; profile_id: string; original_filename: string; content_type: string; size_bytes: number;
    digest: string; duplicate_of_document_id: string | null; sequence_index: number;
    upload_status: V118ProfileDocument["uploadStatus"]; analysis_status: V118ProfileDocument["analysisStatus"];
    detected_type: string; detected_title: string; authority: string; case_number: string; document_date: string | null;
    summary: string; missing_page_warnings_json: string; warnings_json: string; failure_reason: string; created_at: string;
  }>();
  return rows.results.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    profileId: row.profile_id,
    originalFilename: row.original_filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    digest: row.digest,
    duplicateOfDocumentId: row.duplicate_of_document_id,
    sequenceIndex: Number(row.sequence_index),
    uploadStatus: row.upload_status,
    analysisStatus: row.analysis_status,
    detectedType: row.detected_type,
    detectedTitle: row.detected_title,
    authority: row.authority,
    caseNumber: row.case_number,
    documentDate: row.document_date,
    summary: row.summary,
    missingPageWarnings: stringArray(row.missing_page_warnings_json),
    warnings: stringArray(row.warnings_json),
    failureCode: sanitizePrivateAiFailure(row.failure_reason).code,
    failureReason: sanitizePrivateAiFailure(row.failure_reason).reason,
    createdAt: row.created_at,
  }));
}

async function activeUploadSession(db: D1Database, accountId: string, profileId: string) {
  const row = await db.prepare(
    `SELECT id, status, file_count, total_bytes, expires_at
     FROM v118_upload_sessions
     WHERE account_id = ? AND profile_id = ? AND status = 'active' AND expires_at > CURRENT_TIMESTAMP
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(accountId, profileId).first<{ id: string; status: string; file_count: number; total_bytes: number; expires_at: string }>();
  return row ? {
    id: row.id,
    status: row.status,
    fileCount: Number(row.file_count),
    totalBytes: Number(row.total_bytes),
    expiresAt: row.expires_at,
  } : null;
}

function accessibleProfile(dashboard: PortalDashboard, profileId: string) {
  return dashboard.profiles.find((profile) => profile.id === profileId) ?? null;
}

function assertLegacyV118Account(dashboard: PortalDashboard) {
  if (dashboard.account.mode === "self") {
    throw new PortalActionError("This legacy route is unavailable during Intake R1.", 403);
  }
}

export async function assertR1LegacyRouteAccess(user: PortalUser) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  return dashboard;
}

async function audit(db: D1Database, accountId: string, profileId: string | null, action: string, objectId: string | null, metadata: unknown = {}) {
  await db.prepare(
    `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), accountId, profileId, action, objectId, JSON.stringify(metadata).slice(0, 4000)).run();
}

export async function getV118WorkspaceState(user: PortalUser, providedDashboard?: PortalDashboard): Promise<V118WorkspaceState> {
  const dashboard = providedDashboard ?? await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const profile = dashboard.profiles[0] ?? null;
  const row = await onboardingRow(db, dashboard.account.id);
  const onboarding = row ? mapOnboarding(row) : null;
  const profileId = onboarding?.profileId ?? profile?.id ?? null;
  if (!profileId) {
    return {
      accountMode: dashboard.account.mode,
      profileId: null,
      profileName: dashboard.account.displayName,
      onboarding: null,
      onboardingCompleted: false,
      observations: [],
      proceedings: [],
      documents: [],
      pendingReviewCount: 0,
      nextAction: "upload_all_documents",
      uploadSession: null,
    };
  }
  const [observations, proceedings, documents, pending, uploadSession] = await Promise.all([
    observationsForProfile(db, profileId),
    proceedingsForProfile(db, profileId),
    documentsForProfile(db, profileId),
    db.prepare("SELECT COUNT(*) AS count FROM v118_review_items WHERE profile_id = ? AND status = 'pending'")
      .bind(profileId).first<{ count: number }>(),
    activeUploadSession(db, dashboard.account.id, profileId),
  ]);
  const input = onboarding ?? ({
    ...defaultInputFromDashboard(dashboard),
    id: "",
    profileId,
    status: "draft",
    completedAt: null,
    updatedAt: "",
  } satisfies V118OnboardingRecord);
  const pendingReviewCount = Number(pending?.count ?? 0);
  return {
    accountMode: dashboard.account.mode,
    profileId,
    profileName: profile?.fullName ?? dashboard.account.displayName,
    onboarding,
    onboardingCompleted: onboarding?.status === "completed",
    observations,
    proceedings,
    documents,
    pendingReviewCount,
    nextAction: nextActionFromOnboarding(input, documents.length, pendingReviewCount),
    uploadSession,
  };
}

async function ensureSelfProfile(db: D1Database, dashboard: PortalDashboard, input: V118OnboardingInput) {
  if (dashboard.account.mode !== "self") throw new PortalActionError("Ten onboarding dotyczy osoby prowadzącej własną sprawę.", 403);
  const existing = dashboard.profiles[0];
  const coarse = coarseContextFromOnboarding(input);
  if (existing) {
    await db.prepare(
      `UPDATE person_profiles SET birth_date = ?, nationality = ?, current_location = ?, protection_status = ?,
       context_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL`,
    ).bind(input.birthDate, input.nationality, coarse.currentLocation, coarse.protectionStatus, existing.id, dashboard.account.id).run();
    return existing.id;
  }
  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO person_profiles
      (id, full_name, birth_date, nationality, identifier_kind, identifier_value, procedure_stage,
       current_location, protection_status, context_updated_at, created_by_account_id)
     VALUES (?, ?, ?, ?, 'NONE', '', 'unknown', ?, ?, CURRENT_TIMESTAMP, ?)`,
  ).bind(id, dashboard.account.displayName, input.birthDate, input.nationality, coarse.currentLocation, coarse.protectionStatus, dashboard.account.id).run();
  return id;
}

async function replaceUserObservations(db: D1Database, accountId: string, profileId: string, input: V118OnboardingInput) {
  const current = await db.prepare(
    `SELECT id, observation_key, value_json, confidence, review_level
     FROM v118_profile_observations
     WHERE profile_id = ? AND source_type = 'user' AND superseded_at IS NULL`,
  ).bind(profileId).all<{ id: string; observation_key: string; value_json: string; confidence: string; review_level: string }>();
  const currentByKey = new Map(current.results.map((row) => [row.observation_key, row]));
  const statements: D1PreparedStatement[] = [];
  for (const observation of observationsFromOnboarding(input)) {
    const valueJson = JSON.stringify(observation.value);
    const previous = currentByKey.get(observation.key);
    if (previous && previous.value_json === valueJson && previous.confidence === observation.confidence && previous.review_level === observation.reviewLevel) continue;
    if (previous) statements.push(db.prepare("UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ?").bind(previous.id));
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
       (id, profile_id, observation_key, value_json, source_type, confidence, review_level, created_by_account_id)
       VALUES (?, ?, ?, ?, 'user', ?, ?, ?)`,
    ).bind(crypto.randomUUID(), profileId, observation.key, valueJson, observation.confidence, observation.reviewLevel, accountId));
  }
  if (statements.length) await db.batch(statements);
}

async function replaceOnboardingCandidates(db: D1Database, accountId: string, profileId: string, input: V118OnboardingInput) {
  const candidates = proceedingCandidatesFromOnboarding(input);
  const keys = new Set(candidates.map((candidate) => candidate.candidateKey));
  const existing = await db.prepare(
    "SELECT id, candidate_key FROM v118_proceeding_candidates WHERE profile_id = ? AND source_type = 'onboarding' AND status != 'superseded'",
  ).bind(profileId).all<{ id: string; candidate_key: string }>();
  const statements: D1PreparedStatement[] = [];
  for (const row of existing.results) {
    if (!keys.has(row.candidate_key)) statements.push(db.prepare("UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(row.id));
  }
  for (const candidate of candidates) {
    statements.push(db.prepare(
      `INSERT INTO v118_proceeding_candidates
        (id, profile_id, candidate_key, kind, stage, confidence, review_level, status, reason_keys_json, source_type, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'candidate', ?, 'onboarding', ?)
       ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
         kind = excluded.kind, stage = excluded.stage, confidence = excluded.confidence,
         review_level = excluded.review_level,
         status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
         reason_keys_json = excluded.reason_keys_json, updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), profileId, candidate.candidateKey, candidate.kind, candidate.stage,
      candidate.confidence, candidate.reviewLevel, JSON.stringify(candidate.reasonKeys), accountId,
    ));
  }
  if (statements.length) await db.batch(statements);
}

export async function saveV118Onboarding(user: PortalUser, rawInput: V118OnboardingInput, complete: boolean) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const input = normalizeConditionalAnswers(rawInput);
  const errors = validateV118Onboarding(input, complete);
  if (errors.length) throw new PortalActionError(`Sprawdź pola: ${errors.join(", ")}.`, 400);
  const profileId = await ensureSelfProfile(db, dashboard, input);
  const existing = await onboardingRow(db, dashboard.account.id);
  const onboardingId = existing?.id ?? crypto.randomUUID();
  await db.prepare(
    `INSERT INTO v118_profile_onboardings
      (id, account_id, profile_id, status, current_step, birth_date, nationality, location, application_status,
       protection_stage, accommodation, benefit_status, household_size, lawyer_status, lawyer_details,
       urgent_flags_json, id_document_status, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE NULL END)
     ON CONFLICT(account_id) DO UPDATE SET
       profile_id = excluded.profile_id, status = excluded.status, current_step = excluded.current_step,
       birth_date = excluded.birth_date, nationality = excluded.nationality, location = excluded.location,
       application_status = excluded.application_status, protection_stage = excluded.protection_stage,
       accommodation = excluded.accommodation, benefit_status = excluded.benefit_status,
       household_size = excluded.household_size, lawyer_status = excluded.lawyer_status,
       lawyer_details = excluded.lawyer_details, urgent_flags_json = excluded.urgent_flags_json,
       id_document_status = excluded.id_document_status,
       completed_at = CASE WHEN excluded.status = 'completed' THEN COALESCE(v118_profile_onboardings.completed_at, CURRENT_TIMESTAMP) ELSE v118_profile_onboardings.completed_at END,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    onboardingId, dashboard.account.id, profileId, complete ? "completed" : "draft", input.currentStep,
    input.birthDate, input.nationality, input.location, input.applicationStatus, input.protectionStage,
    input.accommodation, input.benefitStatus, input.householdSize, input.lawyerStatus, input.lawyerDetails,
    JSON.stringify(input.urgentFlags), input.idDocumentStatus, complete ? "completed" : "draft",
  ).run();
  await replaceUserObservations(db, dashboard.account.id, profileId, input);
  await replaceOnboardingCandidates(db, dashboard.account.id, profileId, input);
  if (complete) {
    const level = requiredReviewLevel(input);
    await db.prepare(
      `INSERT INTO v118_review_items
        (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
       VALUES (?, ?, 'onboarding.classification', 'onboarding_classification', ?, 'pending', ?, ?)
       ON CONFLICT(profile_id, source_key) DO UPDATE SET
         review_level = excluded.review_level, status = 'pending', payload_json = excluded.payload_json,
         decision_note = '', reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP`,
    ).bind(crypto.randomUUID(), profileId, level, JSON.stringify({ onboardingId, input }), dashboard.account.id).run();
  }
  await audit(db, dashboard.account.id, profileId, complete ? "v118.onboarding_completed" : "v118.onboarding_saved", onboardingId, { step: input.currentStep });
  return getV118WorkspaceState(user);
}

export async function startV118UploadSession(user: PortalUser, profileId: string) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const profile = accessibleProfile(dashboard, profileId);
  if (!profile) throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  const db = database();
  await ensureV118Schema(db);
  const active = await activeUploadSession(db, dashboard.account.id, profileId);
  if (active) return active;
  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO v118_upload_sessions (id, profile_id, account_id, expires_at)
     VALUES (?, ?, ?, datetime('now', '+7 days'))`,
  ).bind(id, profileId, dashboard.account.id).run();
  await audit(db, dashboard.account.id, profileId, "v118.upload_session_started", id);
  return activeUploadSession(db, dashboard.account.id, profileId);
}

export async function getV118UploadTarget(user: PortalUser, profileId: string, sessionId: string): Promise<V118UploadTarget> {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  if (!accessibleProfile(dashboard, profileId)) throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  const db = database();
  await ensureV118Schema(db);
  const row = await db.prepare(
    `SELECT id, profile_id, account_id, file_count, total_bytes, expires_at
     FROM v118_upload_sessions
     WHERE id = ? AND profile_id = ? AND account_id = ? AND status = 'active' AND expires_at > CURRENT_TIMESTAMP`,
  ).bind(sessionId, profileId, dashboard.account.id).first<{
    id: string; profile_id: string; account_id: string; file_count: number; total_bytes: number; expires_at: string;
  }>();
  if (!row) throw new PortalActionError("Sesja dodawania dokumentów wygasła. Rozpocznij nową.", 409);
  return {
    sessionId: row.id,
    profileId: row.profile_id,
    accountId: row.account_id,
    fileCount: Number(row.file_count),
    totalBytes: Number(row.total_bytes),
    expiresAt: row.expires_at,
  };
}

export async function registerV118ProfileDocument(
  user: PortalUser,
  input: {
    profileId: string;
    sessionId: string;
    objectKey: string;
    originalFilename: string;
    contentType: string;
    sizeBytes: number;
    digest: string;
  },
) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const target = await getV118UploadTarget(user, input.profileId, input.sessionId);
  if (target.fileCount >= 100 || target.totalBytes + input.sizeBytes > 500 * 1024 * 1024) {
    throw new PortalActionError("Ta sesja osiągnęła limit 100 plików lub 500 MB.", 413);
  }
  const duplicate = await db.prepare(
    `SELECT id FROM v118_profile_documents
     WHERE profile_id = ? AND digest = ? AND deleted_at IS NULL
     ORDER BY created_at LIMIT 1`,
  ).bind(input.profileId, input.digest).first<{ id: string }>();
  const id = crypto.randomUUID();
  const sequenceIndex = target.fileCount + 1;
  await db.batch([
    db.prepare(
      `INSERT INTO v118_profile_documents
        (id, session_id, profile_id, object_key, original_filename, content_type, size_bytes,
         digest, duplicate_of_document_id, sequence_index, uploaded_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, input.sessionId, input.profileId, input.objectKey, input.originalFilename, input.contentType,
      input.sizeBytes, input.digest, duplicate?.id ?? null, sequenceIndex, dashboard.account.id,
    ),
    db.prepare(
      `UPDATE v118_upload_sessions SET file_count = file_count + 1,
       total_bytes = total_bytes + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).bind(input.sizeBytes, input.sessionId),
  ]);
  await audit(db, dashboard.account.id, input.profileId, "v118.document_uploaded", id, {
    sizeBytes: input.sizeBytes,
    duplicate: Boolean(duplicate),
  });
  return { id, duplicateOfDocumentId: duplicate?.id ?? null, sequenceIndex };
}

export async function getV118DocumentForAnalysis(user: PortalUser, documentId: string) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const row = await db.prepare(
    `SELECT id, profile_id, object_key, original_filename, content_type, size_bytes
     FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL`,
  ).bind(documentId).first<{
    id: string; profile_id: string; object_key: string; original_filename: string; content_type: string; size_bytes: number;
  }>();
  if (!row || !accessibleProfile(dashboard, row.profile_id)) throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  return {
    id: row.id,
    profileId: row.profile_id,
    objectKey: row.object_key,
    originalFilename: row.original_filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    accountId: dashboard.account.id,
  };
}

type V118AnalysisAdmissionRow = {
  analysis_status: string;
  analysis_provider: string;
  analysis_requested_by_account_id: string | null;
};

const V118_ANALYSIS_RESTARTABLE_STATUSES = new Set(["not_started", "needs_review", "failed", "unavailable"]);

async function currentV118AnalysisAdmission(db: D1Database, documentId: string) {
  return db.prepare(
    `SELECT analysis_status, analysis_provider, analysis_requested_by_account_id
     FROM v118_profile_documents
     WHERE id = ? AND deleted_at IS NULL`,
  ).bind(documentId).first<V118AnalysisAdmissionRow>();
}

export async function claimV118DocumentAnalysisAttempt(
  db: D1Database,
  documentId: string,
  requestedByAccountId: string,
): Promise<PrivateAiAnalysisAdmission> {
  const current = await currentV118AnalysisAdmission(db, documentId);
  if (!current) throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  const active = activePrivateAiAnalysisAdmission({
    status: current.analysis_status,
    provider: current.analysis_provider,
    requestedByAccountId: current.analysis_requested_by_account_id,
  });
  if (active) return active;
  if (!V118_ANALYSIS_RESTARTABLE_STATUSES.has(current.analysis_status)) {
    throw new PortalActionError("Nie można teraz rozpocząć analizy dokumentu.", 409);
  }

  const token = createPrivateAiWorkflowToken();
  const provider = privateAiProviderPhase(token, "pending");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await db.prepare(
      `UPDATE v118_profile_documents SET
         analysis_status = 'processing', analysis_provider = ?, analysis_requested_by_account_id = ?,
         failure_reason = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND deleted_at IS NULL
         AND analysis_status IN ('not_started', 'needs_review', 'failed', 'unavailable')`,
    ).bind(provider, requestedByAccountId, documentId).run();
    if (Number(result.meta.changes ?? 0) === 1) {
      return { state: "started", token, provider, requestedByAccountId };
    }

    const winner = await currentV118AnalysisAdmission(db, documentId);
    if (!winner) throw new PortalActionError("Nie znaleziono dokumentu.", 404);
    const existing = activePrivateAiAnalysisAdmission({
      status: winner.analysis_status,
      provider: winner.analysis_provider,
      requestedByAccountId: winner.analysis_requested_by_account_id,
    });
    if (existing) return existing;
    if (!V118_ANALYSIS_RESTARTABLE_STATUSES.has(winner.analysis_status)) break;
  }
  throw new PortalActionError("Nie można teraz rozpocząć analizy dokumentu.", 409);
}

export async function startV118DocumentAnalysis(user: PortalUser, documentId: string) {
  const document = await getV118DocumentForAnalysis(user, documentId);
  const db = database();
  const admission = await claimV118DocumentAnalysisAttempt(db, document.id, document.accountId);
  if (admission.state === "started") {
    await audit(db, document.accountId, document.profileId, "v118.document_analysis_started", document.id);
  }
  return { document, admission };
}

function reviewLevelForDocument(type: string): V118ReviewLevel {
  if (["negative_decision", "detention_order", "return_decision"].includes(type)) return "R3";
  if (["positive_decision", "summons", "interview_protocol", "letter"].includes(type)) return "R2";
  return "R1";
}

function documentCandidate(type: string) {
  if (type === "negative_decision") return { candidateKey: "international_protection:negative_decision", kind: "international_protection", stage: "negative_decision", reviewLevel: "R3" as const };
  if (type === "positive_decision") return { candidateKey: "international_protection:positive_decision", kind: "international_protection", stage: "positive_decision", reviewLevel: "R2" as const };
  if (type === "interview_protocol") return { candidateKey: "international_protection:after_interview", kind: "international_protection", stage: "after_interview", reviewLevel: "R2" as const };
  if (type === "summons") return { candidateKey: "international_protection:summons_found", kind: "international_protection", stage: "summons_found", reviewLevel: "R2" as const };
  if (type === "detention_order") return { candidateKey: "detention:order_found", kind: "detention", stage: "order_found", reviewLevel: "R3" as const };
  if (type === "return_decision") return { candidateKey: "return_or_transfer:decision_found", kind: "return_or_transfer", stage: "decision_found", reviewLevel: "R3" as const };
  return null;
}

export async function completeV118DocumentAnalysis(
  user: PortalUser,
  documentId: string,
  extractedObjectKey: string,
  analysis: DocumentAnalysis,
  provider: string,
) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const document = await getV118DocumentForAnalysis(user, documentId);
  const db = database();
  const reviewLevel = reviewLevelForDocument(analysis.documentType);
  await db.prepare(
    `UPDATE v118_profile_documents SET analysis_status = 'needs_review', analysis_provider = ?,
      detected_type = ?, detected_title = ?, authority = ?, case_number = ?, document_date = ?,
      deadline_text = ?, summary = ?, missing_page_warnings_json = ?, important_dates_json = ?,
      warnings_json = ?, extracted_object_key = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).bind(
    provider, analysis.documentType, analysis.documentTitle, analysis.authority, analysis.caseNumber,
    analysis.documentDate, analysis.deadlineText, analysis.summary, JSON.stringify(analysis.missingPageWarnings),
    JSON.stringify(analysis.importantDates), JSON.stringify(analysis.warnings), extractedObjectKey, documentId,
  ).run();

  const extracted: Array<[string, unknown, V118Confidence]> = [
    ["document.type", analysis.documentType, analysis.documentType === "unknown" ? "low" : "medium"],
    ["document.title", analysis.documentTitle, "medium"],
    ["document.authority", analysis.authority || null, analysis.authority ? "medium" : "unknown"],
    ["document.case_number", analysis.caseNumber || null, analysis.caseNumber ? "medium" : "unknown"],
    ["document.date", analysis.documentDate, analysis.documentDate ? "medium" : "unknown"],
    ["document.deadline_text", analysis.deadlineText || null, analysis.deadlineText ? "low" : "unknown"],
  ];
  const statements: D1PreparedStatement[] = [];
  for (const [key, value, confidence] of extracted) {
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, source_id, confidence, review_level, created_by_account_id)
       VALUES (?, ?, ?, ?, 'ocr', ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), document.profileId, key, JSON.stringify(value), documentId, confidence, reviewLevel, dashboard.account.id));
  }
  const candidate = documentCandidate(analysis.documentType);
  if (candidate) {
    statements.push(db.prepare(
      `INSERT INTO v118_proceeding_candidates
        (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
         reason_keys_json, source_type, source_id, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, 'medium', ?, 'candidate', ?, 'document', ?, ?)
       ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
         stage = excluded.stage, confidence = excluded.confidence, review_level = excluded.review_level,
         status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
         source_type = 'document', source_id = excluded.source_id, updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), document.profileId, candidate.candidateKey, candidate.kind, candidate.stage,
      candidate.reviewLevel, JSON.stringify(["document.type"]), documentId, dashboard.account.id,
    ));
  }
  statements.push(db.prepare(
    `INSERT INTO v118_review_items
      (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
     VALUES (?, ?, ?, 'document_analysis', ?, 'pending', ?, ?)
     ON CONFLICT(profile_id, source_key) DO UPDATE SET
       review_level = excluded.review_level, status = 'pending', payload_json = excluded.payload_json,
       decision_note = '', reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    crypto.randomUUID(), document.profileId, `document.${documentId}`, reviewLevel,
    JSON.stringify({ documentId, analysis, candidateKey: candidate?.candidateKey ?? null }), dashboard.account.id,
  ));
  await db.batch(statements);
  await audit(db, dashboard.account.id, document.profileId, "v118.document_analysis_completed", documentId, {
    detectedType: analysis.documentType,
    reviewLevel,
  });
}

export async function failV118DocumentAnalysis(
  user: PortalUser,
  documentId: string,
  unavailable: boolean,
  reason: string,
  expectedProvider?: string,
) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const row = await db.prepare("SELECT profile_id FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL")
    .bind(documentId).first<{ profile_id: string }>();
  if (!row || !accessibleProfile(dashboard, row.profile_id)) throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  const statement = expectedProvider
    ? db.prepare(
        `UPDATE v118_profile_documents SET analysis_status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL`,
      ).bind(unavailable ? "unavailable" : "failed", reason.slice(0, 500), documentId, expectedProvider)
    : db.prepare(
        "UPDATE v118_profile_documents SET analysis_status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).bind(unavailable ? "unavailable" : "failed", reason.slice(0, 500), documentId);
  await statement.run();
  await audit(db, dashboard.account.id, row.profile_id, unavailable ? "v118.document_analysis_unavailable" : "v118.document_analysis_failed", documentId);
}

export async function deleteV118ProfileDocument(user: PortalUser, documentId: string) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const row = await db.prepare(
    "SELECT profile_id, object_key, size_bytes, session_id FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL",
  ).bind(documentId).first<{ profile_id: string; object_key: string; size_bytes: number; session_id: string }>();
  if (!row || !accessibleProfile(dashboard, row.profile_id)) throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  await db.batch([
    db.prepare("UPDATE v118_profile_documents SET upload_status = 'deleted', deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(documentId),
    db.prepare("UPDATE v118_upload_sessions SET file_count = MAX(file_count - 1, 0), total_bytes = MAX(total_bytes - ?, 0), updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(row.size_bytes, row.session_id),
  ]);
  await audit(db, dashboard.account.id, row.profile_id, "v118.document_deleted", documentId);
  return row.object_key;
}

function canReviewLevel(roles: string[], level: V118ReviewLevel) {
  if (roles.includes("system_admin")) return true;
  if (roles.includes("lawyer")) return true;
  return level === "R1" && roles.some((role) => ["helper", "volunteer", "organization_staff"].includes(role));
}

export async function listV118ReviewQueue(user: PortalUser): Promise<V118ReviewItem[]> {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  if (dashboard.account.mode !== "helper" && !dashboard.account.roles.includes("system_admin")) {
    throw new PortalActionError("Kolejka sprawdzenia jest dostępna dla osób pomagających.", 403);
  }
  const db = database();
  await ensureV118Schema(db);
  const profileIds = dashboard.profiles.map((profile) => profile.id);
  const isAdmin = dashboard.account.roles.includes("system_admin");
  if (!isAdmin && profileIds.length === 0) return [];
  const placeholders = profileIds.map(() => "?").join(", ");
  const query = isAdmin
    ? `SELECT r.id, r.profile_id, p.full_name, r.source_key, r.kind, r.review_level, r.status,
         r.payload_json, r.decision_note, r.created_at, r.reviewed_at
       FROM v118_review_items r JOIN person_profiles p ON p.id = r.profile_id
       WHERE r.status = 'pending' ORDER BY CASE r.review_level WHEN 'R3' THEN 0 WHEN 'R2' THEN 1 ELSE 2 END, r.created_at`
    : `SELECT r.id, r.profile_id, p.full_name, r.source_key, r.kind, r.review_level, r.status,
         r.payload_json, r.decision_note, r.created_at, r.reviewed_at
       FROM v118_review_items r JOIN person_profiles p ON p.id = r.profile_id
       WHERE r.status = 'pending' AND r.profile_id IN (${placeholders})
       ORDER BY CASE r.review_level WHEN 'R3' THEN 0 WHEN 'R2' THEN 1 ELSE 2 END, r.created_at`;
  const rows = await db.prepare(query).bind(...(isAdmin ? [] : profileIds)).all<{
    id: string; profile_id: string; full_name: string; source_key: string; kind: string; review_level: V118ReviewLevel;
    status: V118ReviewItem["status"]; payload_json: string; decision_note: string; created_at: string; reviewed_at: string | null;
  }>();
  return rows.results.filter((row) => canReviewLevel(dashboard.account.roles, row.review_level)).map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    profileName: row.full_name,
    sourceKey: row.source_key,
    kind: row.kind,
    reviewLevel: row.review_level,
    status: row.status,
    payload: parseJson(row.payload_json, {}),
    decisionNote: row.decision_note,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  }));
}

export async function decideV118Review(user: PortalUser, reviewId: string, decision: "confirmed" | "rejected", note: string) {
  const dashboard = await getDashboard(user);
  assertLegacyV118Account(dashboard);
  const db = database();
  await ensureV118Schema(db);
  const review = await db.prepare(
    "SELECT id, profile_id, source_key, kind, review_level, status, payload_json FROM v118_review_items WHERE id = ?",
  ).bind(reviewId).first<{
    id: string; profile_id: string; source_key: string; kind: string; review_level: V118ReviewLevel; status: string; payload_json: string;
  }>();
  if (!review || review.status !== "pending") throw new PortalActionError("Ta pozycja nie oczekuje już na sprawdzenie.", 409);
  const isAdmin = dashboard.account.roles.includes("system_admin");
  if (!isAdmin && !accessibleProfile(dashboard, review.profile_id)) throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  if (!canReviewLevel(dashboard.account.roles, review.review_level)) throw new PortalActionError("Nie masz uprawnień do tego poziomu sprawdzenia.", 403);
  const payload = parseJson(review.payload_json, {}) as Record<string, unknown>;
  const statements: D1PreparedStatement[] = [db.prepare(
    `UPDATE v118_review_items SET status = ?, decision_note = ?, reviewed_by_account_id = ?,
     reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).bind(decision, note.trim().slice(0, 1000), dashboard.account.id, review.id)];
  if (typeof payload.documentId === "string") {
    statements.push(db.prepare(
      `UPDATE v118_profile_observations SET verification_status = ?, confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END
       WHERE profile_id = ? AND source_id = ? AND superseded_at IS NULL`,
    ).bind(decision, decision, review.profile_id, payload.documentId));
    if (typeof payload.candidateKey === "string" && payload.candidateKey) {
      statements.push(db.prepare(
        `UPDATE v118_proceeding_candidates SET status = ?, confidence = CASE WHEN ? = 'confirmed' THEN 'verified' ELSE confidence END,
         updated_at = CURRENT_TIMESTAMP WHERE profile_id = ? AND candidate_key = ?`,
      ).bind(decision, decision, review.profile_id, payload.candidateKey));
    }
  } else if (review.kind === "onboarding_classification") {
    statements.push(db.prepare(
      `UPDATE v118_proceeding_candidates SET status = ?, confidence = CASE WHEN ? = 'confirmed' THEN 'high' ELSE confidence END,
       updated_at = CURRENT_TIMESTAMP WHERE profile_id = ? AND source_type = 'onboarding' AND status = 'candidate'`,
    ).bind(decision, decision, review.profile_id));
  }
  await db.batch(statements);
  await audit(db, dashboard.account.id, review.profile_id, `v118.review_${decision}`, review.id, { level: review.review_level });
}

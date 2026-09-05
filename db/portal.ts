import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  ACCOUNT_DELETION_LOCKED_CODE,
  accountDeletionLocked,
  ensureAccountDeletionLockSchema,
} from "../lib/account-deletion-lock";
import type { DocumentAnalysis, DocumentImportantDate } from "../lib/document-analysis";
import {
  createPrivateAiWorkflowToken,
  privateAiProviderPhase,
  sanitizePrivateAiFailure,
} from "../lib/private-ai-document-analysis";
import { interviewPlanPl } from "../app/content/interview-plan-pl";
import {
  interviewDefinition,
  interviewTemplateForCase,
  isInterviewQuestionVisible,
  missingInterviewAnswers,
  pruneHiddenInterviewAnswers,
  urgentInterviewSignals,
  type InterviewAnswers,
  type InterviewTemplateKey,
} from "../lib/interview-catalog";
import { interviewWorkPlan, type InterviewWorkPlan } from "../lib/interview-plan";
import {
  deadlineDays as verifiedDeadlineDays,
  deadlineReminderPlan,
  isDeadlineSource,
  keepHigherPriority,
  priorityForVerifiedDeadline,
  type DeadlineSource,
  type DeadlineStatus,
} from "../lib/deadline-control";
import {
  availableTriageProblems,
  isTriageProblemKey,
  triageRecipe,
  type TriageContext,
  type TriageProblemKey,
  type TriagePriority,
} from "../lib/triage-catalog";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database; BUCKET?: R2Bucket };

export class PortalActionError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "PortalActionError";
    this.status = status;
  }
}

export type PrivateAiAnalysisAdmission = {
  state: "started" | "existing";
  token: string;
  provider: string;
  requestedByAccountId: string;
};

const ACTIVE_PRIVATE_AI_PROVIDER = /^private-ai:(pending|ocr|publishing):(pai_[0-9a-f]{32})$/;

export function activePrivateAiAnalysisAdmission(row: {
  status: string;
  provider: string;
  requestedByAccountId: string | null;
}): PrivateAiAnalysisAdmission | null {
  if (row.status !== "processing") return null;
  const match = ACTIVE_PRIVATE_AI_PROVIDER.exec(row.provider);
  if (!match || !row.requestedByAccountId) {
    throw new PortalActionError("Analiza dokumentu jest już w toku.", 409);
  }
  return {
    state: "existing",
    token: match[2],
    provider: row.provider,
    requestedByAccountId: row.requestedByAccountId,
  };
}

export type PortalAccount = {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  roles: AccountRole[];
  mode: AccountMode;
};

export type AccountRole = "applicant" | "helper" | "volunteer" | "lawyer" | "organization_staff" | "system_admin";
export type AccountMode = "self" | "helper";
export type CurrentLocation = "unknown" | "at_liberty" | "detained";
export type ProtectionStatus = "unknown" | "in_procedure" | "not_in_procedure";
export type OrganizationKind = "foundation" | "ngo" | "law_office" | "volunteer_group" | "other";
export type OrganizationRole = "owner" | "admin" | "case_worker";

export type PortalProfile = {
  id: string;
  fullName: string;
  birthDate: string;
  nationality: string;
  identifierKind: string;
  identifierValue: string;
  procedureStage: string;
  currentLocation: CurrentLocation;
  protectionStatus: ProtectionStatus;
  contextUpdatedAt: string | null;
  createdAt: string;
  accessRole: "creator" | "owner" | "helper" | "representative" | "organization";
  emailAccess: Array<{ id: string; email: string; role: string; status: string }>;
  representativeAccess: Array<{ id: string; displayName: string; status: string; codeSuffix: string }>;
  cases: PortalCaseSummary[];
  latestIntake: PortalIntakeSummary | null;
};

export type PortalIntakeSummary = {
  id: string;
  knownDeadline: string | null;
  notes: string;
  createdAt: string;
  items: Array<{
    problemKey: TriageProblemKey;
    caseId: string;
    priority: TriagePriority;
    reusedExisting: boolean;
  }>;
};

export type PortalCaseSummary = {
  id: string;
  profileId: string;
  caseType: string;
  title: string;
  status: string;
  priority: string;
  deadlineDate: string | null;
  deadlineBasis: string | null;
  deadlineStatus: DeadlineStatus;
  deadlineSource: DeadlineSource | null;
  deadlineVerifiedAt: string | null;
  deadlineVerifiedByName: string | null;
  institution: string | null;
  caseNumber: string | null;
  summary: string;
  assignedToName: string | null;
  openTaskCount: number;
  taskCount: number;
  dueTaskCount: number;
  nextTaskDate: string | null;
  dueReminderCount: number;
  nextReminderDate: string | null;
  missingDocumentCount: number;
  requirementCount: number;
  satisfiedRequirementCount: number;
  updatedAt: string;
};

export type PortalCaseDetail = PortalCaseSummary & {
  problemKey: TriageProblemKey | null;
  profile: Pick<PortalProfile, "id" | "fullName" | "birthDate" | "nationality" | "identifierKind" | "identifierValue" | "procedureStage" | "currentLocation" | "protectionStatus" | "accessRole">;
  tasks: Array<{ id: string; sourceKey: string | null; title: string; status: "open" | "done"; dueDate: string | null; assignedToName: string | null; createdAt: string }>;
  documents: Array<{
    id: string;
    originalFilename: string;
    contentType: string;
    sizeBytes: number;
    category: string;
    note: string;
    uploadedByName: string;
    createdAt: string;
    analysis: PortalDocumentAnalysis | null;
  }>;
  requirements: Array<{ id: string; templateKey: string | null; label: string; status: "missing" | "requested" | "received" | "verified" | "not_applicable"; documentId: string | null; updatedAt: string }>;
  reminders: Array<{ id: string; sourceKey: string | null; title: string; remindOn: string; status: "active" | "done"; createdAt: string }>;
  moduleResults: Array<{ id: string; moduleType: string; title: string; summary: string; createdByName: string; createdAt: string }>;
  interview: PortalCaseInterview | null;
  events: Array<{ id: string; eventType: string; title: string; description: string; occurredAt: string; actorName: string }>;
  teamAssignments: PortalTeamCaseAssignment[];
};

export type PortalCaseInterview = {
  id: string;
  templateKey: InterviewTemplateKey;
  templateVersion: number;
  status: "draft" | "completed";
  currentSection: string;
  answers: InterviewAnswers;
  missingKeys: string[];
  nextStepKeys: string[];
  urgentSignals: string[];
  workPlan: InterviewWorkPlan | null;
  updatedAt: string;
  completedAt: string | null;
};

export type PortalDocumentAnalysis = {
  status: "pending" | "processing" | "ready" | "needs_review" | "failed" | "unavailable";
  provider: string;
  extractedTextAvailable: boolean;
  detectedType: string;
  detectedTitle: string;
  authority: string;
  caseNumber: string;
  documentDate: string | null;
  deadlineText: string;
  summary: string;
  textPreview: string;
  missingPageWarnings: string[];
  importantDates: DocumentImportantDate[];
  warnings: string[];
  failureCode: string | null;
  failureReason: string;
  analyzedAt: string | null;
};

export type CaseDocumentRecord = {
  id: string;
  caseId: string;
  profileId: string;
  objectKey: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
};

export type PortalWorkItem = PortalCaseSummary & {
  profileName: string;
  daysLeft: number | null;
  taskDaysLeft: number | null;
};

export type PortalNotificationKind = "reminder_due" | "task_due" | "deadline_unverified";

function isPortalNotificationKind(value: string): value is PortalNotificationKind {
  return value === "reminder_due" || value === "task_due" || value === "deadline_unverified";
}

export type PortalNotification = {
  id: string;
  kind: PortalNotificationKind;
  profileId: string;
  profileName: string;
  caseId: string;
  caseTitle: string;
  dueOn: string | null;
  readAt: string | null;
  createdAt: string;
};

export type PortalDailyQueue = {
  generatedOn: string;
  today: PortalWorkItem[];
  nextSevenDays: PortalWorkItem[];
  needsVerification: PortalWorkItem[];
  later: PortalWorkItem[];
};

export type PendingGrant = {
  id: string;
  profileId: string;
  profileName: string;
  representativeName: string;
  codeSuffix: string;
  status: string;
};

export type PortalOrganizationMember = {
  membershipId: string;
  accountId: string;
  displayName: string;
  role: OrganizationRole;
  codeSuffix: string;
  isCurrentAccount: boolean;
  canRemove: boolean;
};

export type PortalOrganizationProfile = {
  accessId: string;
  profileId: string;
  fullName: string;
  caseCount: number;
  grantedByCurrentAccount: boolean;
  canRemove: boolean;
};

export type PortalOrganizationCase = {
  id: string;
  profileId: string;
  profileName: string;
  title: string;
  status: string;
  priority: string;
  deadlineDate: string | null;
  deadlineStatus: DeadlineStatus;
  assignedToAccountId: string | null;
  assignedToName: string | null;
  isMine: boolean;
  openTaskCount: number;
  updatedAt: string;
};

export type PortalTeamCaseAssignment = {
  organizationId: string;
  organizationName: string;
  role: OrganizationRole;
  currentAccountId: string;
  assignedToAccountId: string | null;
  assignedToName: string | null;
  isMine: boolean;
  canManage: boolean;
  canTake: boolean;
  members: Array<{ accountId: string; displayName: string; role: OrganizationRole }>;
};

export type PortalOrganization = {
  id: string;
  name: string;
  kind: OrganizationKind;
  role: OrganizationRole;
  canManageMembers: boolean;
  canAddAdmin: boolean;
  members: PortalOrganizationMember[];
  profiles: PortalOrganizationProfile[];
  caseQueue: {
    mine: PortalOrganizationCase[];
    unassigned: PortalOrganizationCase[];
    all: PortalOrganizationCase[];
  };
};

export type PortalDashboard = {
  account: PortalAccount;
  representative: { id: string; accountCode: string } | null;
  canCreateProfiles: boolean;
  profiles: PortalProfile[];
  pendingGrants: PendingGrant[];
  organizations: PortalOrganization[];
  workQueue: PortalWorkItem[];
  dailyQueue: PortalDailyQueue;
  notifications: PortalNotification[];
  unreadNotificationCount: number;
};

type AccountRow = {
  id: string;
  auth_user_id: string | null;
  email: string;
  display_name: string;
};

type ExistingPortalAccountRow = {
  id: string | null;
  email: string | null;
  display_name: string | null;
  role: AccountRole | null;
  deletion_locked: number;
};

type RepresentativeRow = {
  id: string;
  account_id: string;
  account_code: string;
  display_name?: string;
};

type ProfileRow = {
  id: string;
  full_name: string;
  birth_date: string;
  nationality: string;
  identifier_kind: string;
  identifier_value: string;
  procedure_stage: string;
  current_location: CurrentLocation;
  protection_status: ProtectionStatus;
  context_updated_at: string | null;
  created_at: string;
  access_role?: PortalProfile["accessRole"];
};

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    auth_user_id TEXT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS account_roles (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('applicant', 'helper', 'volunteer', 'lawyer', 'organization_staff', 'system_admin')),
    source TEXT NOT NULL DEFAULT 'self' CHECK (source IN ('self', 'organization', 'admin')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (account_id, role),
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'foundation' CHECK (kind IN ('foundation', 'ngo', 'law_office', 'volunteer_group', 'other')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS organization_memberships (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'lawyer', 'volunteer', 'case_worker', 'viewer')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at TEXT,
    UNIQUE (organization_id, account_id),
    FOREIGN KEY (organization_id) REFERENCES organizations(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS representative_profiles (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL UNIQUE,
    account_code TEXT NOT NULL UNIQUE,
    organization_name TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    code_rotated_at TEXT,
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS person_profiles (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    birth_date TEXT NOT NULL,
    nationality TEXT NOT NULL,
    identifier_kind TEXT NOT NULL,
    identifier_value TEXT NOT NULL,
    procedure_stage TEXT NOT NULL DEFAULT 'unknown',
    current_location TEXT NOT NULL DEFAULT 'unknown' CHECK (current_location IN ('unknown', 'at_liberty', 'detained')),
    protection_status TEXT NOT NULL DEFAULT 'unknown' CHECK (protection_status IN ('unknown', 'in_procedure', 'not_in_procedure')),
    context_updated_at TEXT,
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TEXT,
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS organization_profile_access (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    granted_by_account_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at TEXT,
    UNIQUE (organization_id, profile_id),
    FOREIGN KEY (organization_id) REFERENCES organizations(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (granted_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS profile_context_history (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    current_location TEXT NOT NULL CHECK (current_location IN ('at_liberty', 'detained')),
    protection_status TEXT NOT NULL CHECK (protection_status IN ('in_procedure', 'not_in_procedure')),
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('onboarding', 'manual')),
    changed_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (changed_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS profile_intakes (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    current_location TEXT NOT NULL CHECK (current_location IN ('at_liberty', 'detained')),
    protection_status TEXT NOT NULL CHECK (protection_status IN ('in_procedure', 'not_in_procedure')),
    known_deadline TEXT,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed', 'failed')),
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS portal_cases (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    case_type TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'active', 'waiting_person', 'waiting_authority', 'needs_lawyer', 'completed', 'archived')),
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('critical', 'urgent', 'normal', 'low')),
    deadline_date TEXT,
    deadline_basis TEXT,
    deadline_status TEXT NOT NULL DEFAULT 'unverified' CHECK (deadline_status IN ('unverified', 'verified')),
    deadline_source TEXT CHECK (deadline_source IS NULL OR deadline_source IN ('instruction', 'delivery_proof', 'court_order', 'official_letter', 'representative_confirmation', 'other')),
    deadline_verified_at TEXT,
    deadline_verified_by_account_id TEXT,
    institution TEXT,
    case_number TEXT,
    summary TEXT NOT NULL DEFAULT '',
    created_by_account_id TEXT NOT NULL,
    assigned_to_account_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at TEXT,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (assigned_to_account_id) REFERENCES accounts(id),
    FOREIGN KEY (deadline_verified_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS organization_case_assignments (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    assigned_to_account_id TEXT,
    assigned_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (organization_id, case_id),
    FOREIGN KEY (organization_id) REFERENCES organizations(id),
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (assigned_to_account_id) REFERENCES accounts(id),
    FOREIGN KEY (assigned_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS profile_intake_items (
    id TEXT PRIMARY KEY,
    intake_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    problem_key TEXT NOT NULL,
    case_id TEXT NOT NULL,
    priority TEXT NOT NULL CHECK (priority IN ('critical', 'urgent', 'normal', 'low')),
    reused_existing INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (intake_id, problem_key),
    FOREIGN KEY (intake_id) REFERENCES profile_intakes(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (case_id) REFERENCES portal_cases(id)
  )`,
  `CREATE TABLE IF NOT EXISTS profile_problem_cases (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    problem_key TEXT NOT NULL,
    case_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (profile_id, problem_key),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (case_id) REFERENCES portal_cases(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_tasks (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    source_key TEXT,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
    due_date TEXT,
    created_by_account_id TEXT NOT NULL,
    assigned_to_account_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (assigned_to_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_documents (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    digest TEXT NOT NULL DEFAULT '',
    object_version TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('decision', 'letter', 'identity', 'evidence', 'medical', 'other')),
    note TEXT NOT NULL DEFAULT '',
    uploaded_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TEXT,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (uploaded_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_document_analyses (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL UNIQUE,
    case_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'ready', 'needs_review', 'failed', 'unavailable')),
    provider TEXT NOT NULL DEFAULT '',
    extracted_object_key TEXT,
    extracted_object_version TEXT,
    extracted_digest TEXT,
    detected_type TEXT NOT NULL DEFAULT '',
    detected_title TEXT NOT NULL DEFAULT '',
    authority TEXT NOT NULL DEFAULT '',
    case_number TEXT NOT NULL DEFAULT '',
    document_date TEXT,
    deadline_text TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    text_preview TEXT NOT NULL DEFAULT '',
    missing_page_warnings_json TEXT NOT NULL DEFAULT '[]',
    important_dates_json TEXT NOT NULL DEFAULT '[]',
    warnings_json TEXT NOT NULL DEFAULT '[]',
    failure_reason TEXT NOT NULL DEFAULT '',
    requested_by_account_id TEXT NOT NULL,
    analyzed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (document_id) REFERENCES case_documents(id),
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (requested_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS private_ai_analysis_attempts (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('case', 'v118')),
    document_id TEXT NOT NULL,
    workflow_token TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('ocr-layout', 'extract-facts')),
    attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
    job_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL UNIQUE,
    idempotency_key TEXT NOT NULL UNIQUE,
    manifest_id TEXT NOT NULL DEFAULT '',
    input_digest TEXT NOT NULL DEFAULT '',
    source_digest TEXT NOT NULL DEFAULT '',
    source_version_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retryable_terminal', 'published', 'failed')),
    error_code TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (kind, document_id, workflow_token, operation, attempt_number)
  )`,
  `CREATE TABLE IF NOT EXISTS private_ai_analysis_receipts (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('case', 'v118')),
    document_id TEXT NOT NULL,
    workflow_token TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('ocr-layout', 'extract-facts')),
    attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
    job_id TEXT NOT NULL UNIQUE,
    attempt_id TEXT NOT NULL,
    manifest_id TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    result_digest TEXT NOT NULL,
    source_digest TEXT NOT NULL,
    source_version_id TEXT NOT NULL,
    claims_json TEXT NOT NULL,
    unknowns_json TEXT NOT NULL,
    extracted_object_key TEXT,
    extracted_object_version TEXT,
    extracted_digest TEXT,
    published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ack_started_at TEXT,
    ack_attempts INTEGER NOT NULL DEFAULT 0,
    ack_last_error TEXT NOT NULL DEFAULT '',
    ack_terminal_at TEXT,
    ack_terminal_code TEXT NOT NULL DEFAULT '',
    acked_at TEXT,
    UNIQUE (kind, document_id, workflow_token, operation)
  )`,
  `CREATE TABLE IF NOT EXISTS private_ai_r2_cleanup_outbox (
    id TEXT PRIMARY KEY,
    object_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('case', 'v118')),
    document_id TEXT NOT NULL,
    workflow_token TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS case_document_requirements (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    template_key TEXT,
    label TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'missing' CHECK (status IN ('missing', 'requested', 'received', 'verified', 'not_applicable')),
    document_id TEXT,
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (document_id) REFERENCES case_documents(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_reminders (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    source_key TEXT,
    title TEXT NOT NULL,
    remind_on TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done')),
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS account_notifications (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    source_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('reminder_due', 'task_due', 'deadline_unverified')),
    due_on TEXT,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (case_id) REFERENCES portal_cases(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_events (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('note', 'contact', 'document', 'deadline', 'status', 'task', 'reminder', 'system')),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_module_results (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    module_type TEXT NOT NULL CHECK (module_type IN ('payments', 'negative_decision', 'detention', 'complex', 'correspondence')),
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS case_interviews (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL UNIQUE,
    template_key TEXT NOT NULL CHECK (template_key IN ('negative_decision', 'detention', 'deportation', 'asylum_access', 'health', 'safety', 'housing', 'payments', 'documents', 'correspondence', 'general')),
    template_version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
    current_section TEXT NOT NULL,
    answers_json TEXT NOT NULL DEFAULT '{}',
    missing_keys_json TEXT NOT NULL DEFAULT '[]',
    next_step_keys_json TEXT NOT NULL DEFAULT '[]',
    urgent_signals_json TEXT NOT NULL DEFAULT '[]',
    created_by_account_id TEXT NOT NULL,
    updated_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT,
    FOREIGN KEY (case_id) REFERENCES portal_cases(id),
    FOREIGN KEY (created_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (updated_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS profile_email_access (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'helper')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    invited_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at TEXT,
    UNIQUE (profile_id, email),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (invited_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS profile_access_grants (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    representative_id TEXT NOT NULL,
    granted_by_account_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_document' CHECK (status IN ('pending_document', 'active', 'revoked')),
    authorization_document_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    activated_at TEXT,
    revoked_at TEXT,
    UNIQUE (profile_id, representative_id),
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (representative_id) REFERENCES representative_profiles(id),
    FOREIGN KEY (granted_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS authorization_documents (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    grant_id TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    uploaded_by_account_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (grant_id) REFERENCES profile_access_grants(id),
    FOREIGN KEY (uploaded_by_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    profile_id TEXT,
    actor_account_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (actor_account_id) REFERENCES accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS code_lookup_attempts (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    success INTEGER NOT NULL DEFAULT 0,
    attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  "CREATE INDEX IF NOT EXISTS profile_creator_idx ON person_profiles(created_by_account_id, deleted_at)",
  "CREATE INDEX IF NOT EXISTS profile_context_history_idx ON profile_context_history(profile_id, created_at)",
  "CREATE INDEX IF NOT EXISTS profile_intake_profile_idx ON profile_intakes(profile_id, created_at)",
  "CREATE INDEX IF NOT EXISTS profile_intake_item_problem_idx ON profile_intake_items(profile_id, problem_key, created_at)",
  "CREATE INDEX IF NOT EXISTS profile_problem_case_idx ON profile_problem_cases(case_id)",
  "CREATE INDEX IF NOT EXISTS account_role_lookup_idx ON account_roles(role, account_id)",
  "CREATE INDEX IF NOT EXISTS organization_member_account_idx ON organization_memberships(account_id, status)",
  "CREATE INDEX IF NOT EXISTS organization_profile_org_idx ON organization_profile_access(organization_id, status)",
  "CREATE INDEX IF NOT EXISTS organization_profile_profile_idx ON organization_profile_access(profile_id, status)",
  "CREATE INDEX IF NOT EXISTS case_profile_status_idx ON portal_cases(profile_id, status)",
  "CREATE INDEX IF NOT EXISTS case_deadline_status_idx ON portal_cases(deadline_date, status)",
  "CREATE INDEX IF NOT EXISTS case_assignee_idx ON portal_cases(assigned_to_account_id, status)",
  "CREATE INDEX IF NOT EXISTS organization_case_assignment_queue_idx ON organization_case_assignments(organization_id, assigned_to_account_id, updated_at)",
  "CREATE INDEX IF NOT EXISTS organization_case_assignment_case_idx ON organization_case_assignments(case_id, organization_id)",
  "CREATE INDEX IF NOT EXISTS task_case_status_idx ON case_tasks(case_id, status)",
  "CREATE INDEX IF NOT EXISTS task_due_status_idx ON case_tasks(due_date, status)",
  "CREATE INDEX IF NOT EXISTS case_document_case_idx ON case_documents(case_id, deleted_at, created_at)",
  "CREATE INDEX IF NOT EXISTS case_document_analysis_case_idx ON case_document_analyses(case_id, status)",
  "CREATE INDEX IF NOT EXISTS private_ai_attempt_active_idx ON private_ai_analysis_attempts(kind, document_id, workflow_token, operation, status, attempt_number)",
  "CREATE INDEX IF NOT EXISTS private_ai_receipt_document_idx ON private_ai_analysis_receipts(kind, document_id, published_at)",
  "CREATE INDEX IF NOT EXISTS private_ai_receipt_ack_pending_idx ON private_ai_analysis_receipts(acked_at, ack_terminal_at, published_at, ack_attempts)",
  "CREATE INDEX IF NOT EXISTS private_ai_r2_cleanup_pending_idx ON private_ai_r2_cleanup_outbox(status, attempts, created_at)",
  "CREATE INDEX IF NOT EXISTS case_requirement_case_idx ON case_document_requirements(case_id, status)",
  "CREATE UNIQUE INDEX IF NOT EXISTS case_requirement_template_unique ON case_document_requirements(case_id, template_key) WHERE template_key IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS case_reminder_due_idx ON case_reminders(status, remind_on)",
  "CREATE INDEX IF NOT EXISTS case_reminder_case_idx ON case_reminders(case_id, status)",
  "CREATE INDEX IF NOT EXISTS account_notification_inbox_idx ON account_notifications(account_id, read_at, created_at)",
  "CREATE INDEX IF NOT EXISTS account_notification_case_idx ON account_notifications(case_id, created_at)",
  "CREATE INDEX IF NOT EXISTS case_event_case_idx ON case_events(case_id, occurred_at)",
  "CREATE INDEX IF NOT EXISTS case_module_result_case_idx ON case_module_results(case_id, created_at)",
  "CREATE INDEX IF NOT EXISTS case_interview_status_idx ON case_interviews(status, updated_at)",
  "CREATE INDEX IF NOT EXISTS profile_email_idx ON profile_email_access(email, status)",
  "CREATE INDEX IF NOT EXISTS grant_representative_idx ON profile_access_grants(representative_id, status)",
  "CREATE INDEX IF NOT EXISTS audit_profile_idx ON audit_events(profile_id, created_at)",
  "CREATE INDEX IF NOT EXISTS code_attempt_idx ON code_lookup_attempts(account_id, attempted_at)",
] as const;

function runtimeEnv(): RuntimeEnv {
  return env as RuntimeEnv;
}

export function portalDb(): D1Database {
  const binding = runtimeEnv().DB;
  if (!binding) throw new Error("Brak bezpiecznego magazynu danych DB.");
  return binding;
}

export function portalBucket(): R2Bucket {
  const binding = runtimeEnv().BUCKET;
  if (!binding) throw new Error("Brak prywatnego magazynu dokumentów BUCKET.");
  return binding;
}

let activePortalSchemaDatabase: D1Database | null = null;
let activePortalSchemaBootstrap: Promise<void> | null = null;

export function ensurePortalSchema() {
  const db = portalDb();
  if (activePortalSchemaDatabase === db && activePortalSchemaBootstrap) {
    return activePortalSchemaBootstrap;
  }
  activePortalSchemaDatabase = db;
  const bootstrap = preparePortalSchema(db);
  activePortalSchemaBootstrap = bootstrap.catch((error) => {
    if (activePortalSchemaDatabase === db) {
      activePortalSchemaDatabase = null;
      activePortalSchemaBootstrap = null;
    }
    throw error;
  });
  return activePortalSchemaBootstrap;
}

async function preparePortalSchema(db: D1Database) {
  try {
    const row = await db.prepare(`SELECT COUNT(*) AS count FROM sqlite_master
      WHERE type = 'table' AND name IN (
        'accounts', 'account_roles', 'representative_profiles',
        'intake_account_deletion_locks'
      )`).first<{ count: number }>();
    if (Number(row?.count ?? 0) === 4) {
      // Owner staff provisioning creates account_roles independently. Its
      // presence therefore cannot prove that portal bootstrap added the
      // authenticated-user link required by every account operation.
      await db.prepare("SELECT auth_user_id FROM accounts LIMIT 0").all();
      return;
    }
  } catch {
    // A fresh database falls through to the idempotent bootstrap.
  }
  await bootstrapPortalSchema(db);
}

async function bootstrapPortalSchema(db: D1Database) {
  await db.batch(SCHEMA_STATEMENTS.map((statement) => db.prepare(statement)));
  const accountColumns = await db.prepare("PRAGMA table_info(accounts)").all<{ name: string }>();
  if (!accountColumns.results.some((column) => column.name === "auth_user_id")) {
    await db.prepare("ALTER TABLE accounts ADD COLUMN auth_user_id TEXT").run();
  }
  const profileColumns = await db.prepare("PRAGMA table_info(person_profiles)").all<{ name: string }>();
  if (!profileColumns.results.some((column) => column.name === "current_location")) {
    await db.prepare("ALTER TABLE person_profiles ADD COLUMN current_location TEXT NOT NULL DEFAULT 'unknown' CHECK (current_location IN ('unknown', 'at_liberty', 'detained'))").run();
  }
  if (!profileColumns.results.some((column) => column.name === "protection_status")) {
    await db.prepare("ALTER TABLE person_profiles ADD COLUMN protection_status TEXT NOT NULL DEFAULT 'unknown' CHECK (protection_status IN ('unknown', 'in_procedure', 'not_in_procedure'))").run();
  }
  if (!profileColumns.results.some((column) => column.name === "context_updated_at")) {
    await db.prepare("ALTER TABLE person_profiles ADD COLUMN context_updated_at TEXT").run();
  }
  const taskColumns = await db.prepare("PRAGMA table_info(case_tasks)").all<{ name: string }>();
  if (!taskColumns.results.some((column) => column.name === "source_key")) {
    await db.prepare("ALTER TABLE case_tasks ADD COLUMN source_key TEXT").run();
  }
  const caseColumns = await db.prepare("PRAGMA table_info(portal_cases)").all<{ name: string }>();
  if (!caseColumns.results.some((column) => column.name === "deadline_status")) {
    await db.prepare("ALTER TABLE portal_cases ADD COLUMN deadline_status TEXT NOT NULL DEFAULT 'unverified' CHECK (deadline_status IN ('unverified', 'verified'))").run();
  }
  if (!caseColumns.results.some((column) => column.name === "deadline_source")) {
    await db.prepare("ALTER TABLE portal_cases ADD COLUMN deadline_source TEXT").run();
  }
  if (!caseColumns.results.some((column) => column.name === "deadline_verified_at")) {
    await db.prepare("ALTER TABLE portal_cases ADD COLUMN deadline_verified_at TEXT").run();
  }
  if (!caseColumns.results.some((column) => column.name === "deadline_verified_by_account_id")) {
    await db.prepare("ALTER TABLE portal_cases ADD COLUMN deadline_verified_by_account_id TEXT").run();
  }
  const reminderColumns = await db.prepare("PRAGMA table_info(case_reminders)").all<{ name: string }>();
  if (!reminderColumns.results.some((column) => column.name === "source_key")) {
    await db.prepare("ALTER TABLE case_reminders ADD COLUMN source_key TEXT").run();
  }
  await db.prepare(
    "CREATE UNIQUE INDEX IF NOT EXISTS case_task_source_unique ON case_tasks(case_id, source_key) WHERE source_key IS NOT NULL",
  ).run();
  await db.prepare(
    "CREATE INDEX IF NOT EXISTS case_verified_deadline_idx ON portal_cases(deadline_status, deadline_date, status)",
  ).run();
  await db.prepare(
    "CREATE UNIQUE INDEX IF NOT EXISTS case_reminder_source_unique ON case_reminders(case_id, source_key) WHERE source_key IS NOT NULL",
  ).run();
  await db.prepare(
    "CREATE UNIQUE INDEX IF NOT EXISTS account_notification_source_unique ON account_notifications(account_id, source_key)",
  ).run();
  await db.prepare(
    "CREATE INDEX IF NOT EXISTS account_notification_inbox_idx ON account_notifications(account_id, read_at, created_at)",
  ).run();
  await db.prepare(
    "CREATE INDEX IF NOT EXISTS account_notification_case_idx ON account_notifications(case_id, created_at)",
  ).run();
  await db.prepare(
    "CREATE UNIQUE INDEX IF NOT EXISTS accounts_auth_user_unique ON accounts(auth_user_id) WHERE auth_user_id IS NOT NULL",
  ).run();
}

function normalizedEmail(value: string) {
  return value.trim().toLowerCase();
}

function makeAccountCode() {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(25));
  let token = "";
  for (const byte of bytes) token += alphabet[byte % alphabet.length];
  return `AG-R-${token.match(/.{1,5}/g)?.join("-")}`;
}

async function assertAccountDeletionUnlocked(
  db: D1Database,
  authUserId: string,
) {
  await ensureAccountDeletionLockSchema(db);
  if (await accountDeletionLocked(db, authUserId)) {
    throw new PortalActionError(ACCOUNT_DELETION_LOCKED_CODE, 410);
  }
}

async function createRepresentative(db: D1Database, accountId: string) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const representative: RepresentativeRow = {
      id: crypto.randomUUID(),
      account_id: accountId,
      account_code: makeAccountCode(),
    };
    try {
      await db.prepare(
        "INSERT INTO representative_profiles (id, account_id, account_code) VALUES (?, ?, ?)",
      ).bind(representative.id, representative.account_id, representative.account_code).run();
      return representative;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
  throw new Error("Nie udało się utworzyć kodu konta.");
}

export async function ensureAccount(user: PortalUser) {
  await ensurePortalSchema();
  const db = portalDb();
  const email = normalizedEmail(user.email);
  await assertAccountDeletionUnlocked(db, user.authUserId);
  let account = await db.prepare(
    "SELECT id, auth_user_id, email, display_name FROM accounts WHERE auth_user_id = ?",
  ).bind(user.authUserId).first<AccountRow>();

  if (!account) {
    account = await db.prepare(
      "SELECT id, auth_user_id, email, display_name FROM accounts WHERE email = ? COLLATE NOCASE",
    ).bind(email).first<AccountRow>();
  }

  if (!account) {
    account = { id: crypto.randomUUID(), auth_user_id: user.authUserId, email, display_name: user.displayName };
    await db.prepare(`INSERT INTO accounts (id, auth_user_id, email, display_name)
      SELECT ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM intake_account_deletion_locks WHERE auth_user_id = ?
      )`).bind(
      account.id,
      account.auth_user_id,
      account.email,
      account.display_name,
      user.authUserId,
    ).run();
    await assertAccountDeletionUnlocked(db, user.authUserId);
  } else {
    if (account.auth_user_id && account.auth_user_id !== user.authUserId) {
      throw new PortalActionError("Ten adres e-mail jest już połączony z innym kontem.", 409);
    }
    await db.prepare(`UPDATE accounts
      SET auth_user_id = ?, email = ?, display_name = ?,
        last_seen_at = CURRENT_TIMESTAMP
      WHERE id = ?
        AND NOT EXISTS (
          SELECT 1 FROM intake_account_deletion_locks WHERE auth_user_id = ?
        )`).bind(
      user.authUserId,
      email,
      user.displayName,
      account.id,
      user.authUserId,
    ).run();
    await assertAccountDeletionUnlocked(db, user.authUserId);
    account.auth_user_id = user.authUserId;
    account.email = email;
    account.display_name = user.displayName;
  }

  await assertAccountDeletionUnlocked(db, user.authUserId);
  let representative = await db.prepare(
    "SELECT id, account_id, account_code FROM representative_profiles WHERE account_id = ?",
  ).bind(account.id).first<RepresentativeRow>();
  if (!representative) representative = await createRepresentative(db, account.id);
  await assertAccountDeletionUnlocked(db, user.authUserId);

  const roleRows = await db.prepare(
    "SELECT role FROM account_roles WHERE account_id = ? ORDER BY created_at, role",
  ).bind(account.id).all<{ role: AccountRole }>();
  const roles = roleRows.results.map((row) => row.role);

  await assertAccountDeletionUnlocked(db, user.authUserId);
  return {
    account: {
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      emailVerified: user.emailVerified,
      roles,
      mode: accountMode(roles),
    },
    representative,
  };
}

export async function findExistingPortalAccount(user: PortalUser) {
  const rows = await portalDb().prepare(`SELECT
      account.id, account.email, account.display_name, role.role,
      CASE WHEN deletion_lock.auth_user_id IS NULL THEN 0 ELSE 1 END AS deletion_locked
    FROM (SELECT ? AS auth_user_id) requested
    LEFT JOIN intake_account_deletion_locks deletion_lock
      ON deletion_lock.auth_user_id = requested.auth_user_id
    LEFT JOIN accounts account
      ON account.auth_user_id = requested.auth_user_id
    LEFT JOIN account_roles role
      ON role.account_id = account.id
    ORDER BY role.created_at, role.role`
  ).bind(user.authUserId).all<ExistingPortalAccountRow>();
  const first = rows.results[0];
  if (!first || first.deletion_locked) {
    return { account: null, deletionLocked: Boolean(first?.deletion_locked) };
  }
  if (!first.id || !first.email || first.display_name === null) {
    return { account: null, deletionLocked: false };
  }
  const roles = rows.results.flatMap((row) => row.role ? [row.role] : []);
  return {
    account: {
      id: first.id,
      email: first.email,
      displayName: first.display_name,
      emailVerified: user.emailVerified,
      roles,
      mode: accountMode(roles),
    } satisfies PortalAccount,
    deletionLocked: false,
  };
}

const SELF_SERVICE_ROLES = new Set<AccountRole>(["applicant", "helper", "lawyer"]);
const HELPER_ROLES = new Set<AccountRole>(["helper", "volunteer", "lawyer", "organization_staff", "system_admin"]);

export function isIntakeR1SelfAccount(account: PortalAccount) {
  return account.roles.length === 1
    && account.roles[0] === "applicant"
    && account.mode === "self";
}

function accountMode(roles: AccountRole[]): AccountMode {
  return roles.some((role) => HELPER_ROLES.has(role)) ? "helper" : "self";
}

export async function addSelfServiceRole(user: PortalUser, role: AccountRole) {
  if (!SELF_SERVICE_ROLES.has(role)) {
    throw new PortalActionError("Tej roli nie można nadać samodzielnie.", 403);
  }
  const { account } = await ensureAccount(user);
  const db = portalDb();
  if (account.roles.length > 0) {
    if (account.mode !== accountMode([role])) {
      throw new PortalActionError("Sposób korzystania z konta został już wybrany.", 409);
    }
    return;
  }
  const existingRoles = await db.prepare(
    `SELECT role FROM account_roles
     WHERE account_id = ? AND source = 'self'
       AND role IN ('applicant', 'helper', 'volunteer', 'lawyer')`,
  ).bind(account.id).all<{ role: AccountRole }>();
  if (existingRoles.results.length > 0) {
    if (accountMode(existingRoles.results.map((row) => row.role)) !== accountMode([role])) {
      throw new PortalActionError("Sposób korzystania z konta został już wybrany.", 409);
    }
    return;
  }
  const result = await db.prepare(
    "INSERT OR IGNORE INTO account_roles (id, account_id, role, source) VALUES (?, ?, ?, 'self')",
  ).bind(crypto.randomUUID(), account.id, role).run();
  if (result.meta.changes) await audit(db, account.id, "account.role_added", null, account.id, { role });
}

async function audit(
  db: D1Database,
  accountId: string,
  action: string,
  profileId: string | null,
  targetId: string | null,
  metadata: Record<string, string> = {},
) {
  await db.prepare(
    "INSERT INTO audit_events (id, profile_id, actor_account_id, action, target_id, metadata_json) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), profileId, accountId, action, targetId, JSON.stringify(metadata)).run();
}

async function emailAccessForProfile(db: D1Database, profileId: string) {
  const result = await db.prepare(
    "SELECT id, email, role, status FROM profile_email_access WHERE profile_id = ? ORDER BY created_at",
  ).bind(profileId).all<{ id: string; email: string; role: string; status: string }>();
  return result.results;
}

async function representativeAccessForProfile(db: D1Database, profileId: string) {
  const result = await db.prepare(
    `SELECT g.id, a.display_name, g.status, r.account_code
     FROM profile_access_grants g
     JOIN representative_profiles r ON r.id = g.representative_id
     JOIN accounts a ON a.id = r.account_id
     WHERE g.profile_id = ? AND g.status != 'revoked'
     ORDER BY g.created_at`,
  ).bind(profileId).all<{ id: string; display_name: string; status: string; account_code: string }>();
  return result.results.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    status: row.status,
    codeSuffix: row.account_code.slice(-5),
  }));
}

async function casesForProfile(db: D1Database, profileId: string): Promise<PortalCaseSummary[]> {
  const result = await db.prepare(
    `SELECT c.id, c.profile_id, c.case_type, c.title, c.status, c.priority, c.deadline_date,
      c.deadline_basis, c.deadline_status, c.deadline_source, c.deadline_verified_at,
      c.institution, c.case_number, c.summary, c.updated_at,
      a.display_name AS assigned_to_name, verifier.display_name AS deadline_verified_by_name,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id) AS task_count,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open') AS open_task_count,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open' AND t.due_date IS NOT NULL AND t.due_date <= date('now')) AS due_task_count,
      (SELECT MIN(t.due_date) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open' AND t.due_date IS NOT NULL) AS next_task_date,
      (SELECT COUNT(*) FROM case_reminders r WHERE r.case_id = c.id AND r.status = 'active' AND r.remind_on <= date('now')) AS due_reminder_count,
      (SELECT MIN(r.remind_on) FROM case_reminders r WHERE r.case_id = c.id AND r.status = 'active') AS next_reminder_date,
      (SELECT COUNT(*) FROM case_document_requirements q WHERE q.case_id = c.id AND q.status IN ('missing', 'requested')) AS missing_document_count,
      (SELECT COUNT(*) FROM case_document_requirements q WHERE q.case_id = c.id AND q.status != 'not_applicable') AS requirement_count,
      (SELECT COUNT(*) FROM case_document_requirements q WHERE q.case_id = c.id AND q.status IN ('received', 'verified')) AS satisfied_requirement_count
     FROM portal_cases c
     LEFT JOIN accounts a ON a.id = c.assigned_to_account_id
     LEFT JOIN accounts verifier ON verifier.id = c.deadline_verified_by_account_id
     WHERE c.profile_id = ? AND c.status != 'archived'
     ORDER BY CASE c.priority WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
       CASE WHEN c.deadline_status = 'verified' AND c.deadline_date IS NOT NULL THEN 0 ELSE 1 END,
       CASE WHEN c.deadline_status = 'verified' THEN c.deadline_date END, c.updated_at DESC`,
  ).bind(profileId).all<{
    id: string; profile_id: string; case_type: string; title: string; status: string; priority: string;
    deadline_date: string | null; deadline_basis: string | null; deadline_status: DeadlineStatus; deadline_source: DeadlineSource | null;
    deadline_verified_at: string | null; deadline_verified_by_name: string | null; institution: string | null;
    case_number: string | null; summary: string; assigned_to_name: string | null;
    task_count: number; open_task_count: number | null; due_task_count: number; next_task_date: string | null; updated_at: string;
    due_reminder_count: number; next_reminder_date: string | null; missing_document_count: number;
    requirement_count: number; satisfied_requirement_count: number;
  }>();
  return result.results.map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    caseType: row.case_type,
    title: row.title,
    status: row.status,
    priority: row.priority,
    deadlineDate: row.deadline_date,
    deadlineBasis: row.deadline_basis,
    deadlineStatus: row.deadline_status,
    deadlineSource: isDeadlineSource(row.deadline_source ?? "") ? row.deadline_source : null,
    deadlineVerifiedAt: row.deadline_verified_at,
    deadlineVerifiedByName: row.deadline_verified_by_name,
    institution: row.institution,
    caseNumber: row.case_number,
    summary: row.summary,
    assignedToName: row.assigned_to_name,
    taskCount: Number(row.task_count ?? 0),
    openTaskCount: Number(row.open_task_count ?? 0),
    dueTaskCount: Number(row.due_task_count ?? 0),
    nextTaskDate: row.next_task_date,
    dueReminderCount: Number(row.due_reminder_count ?? 0),
    nextReminderDate: row.next_reminder_date,
    missingDocumentCount: Number(row.missing_document_count ?? 0),
    requirementCount: Number(row.requirement_count ?? 0),
    satisfiedRequirementCount: Number(row.satisfied_requirement_count ?? 0),
    updatedAt: row.updated_at,
  }));
}

async function latestIntakeForProfile(db: D1Database, profileId: string): Promise<PortalIntakeSummary | null> {
  const intake = await db.prepare(
    `SELECT id, known_deadline, notes, created_at
     FROM profile_intakes WHERE profile_id = ? AND status = 'completed'
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).bind(profileId).first<{ id: string; known_deadline: string | null; notes: string; created_at: string }>();
  if (!intake) return null;
  const items = await db.prepare(
    `SELECT problem_key, case_id, priority, reused_existing
     FROM profile_intake_items WHERE intake_id = ? ORDER BY rowid`,
  ).bind(intake.id).all<{ problem_key: string; case_id: string; priority: TriagePriority; reused_existing: number }>();
  return {
    id: intake.id,
    knownDeadline: intake.known_deadline,
    notes: intake.notes,
    createdAt: intake.created_at,
    items: items.results.flatMap((item) => isTriageProblemKey(item.problem_key) ? [{
      problemKey: item.problem_key,
      caseId: item.case_id,
      priority: item.priority,
      reusedExisting: Boolean(item.reused_existing),
    }] : []),
  };
}

async function hydrateProfile(db: D1Database, row: ProfileRow): Promise<PortalProfile> {
  const accessRole = row.access_role ?? "creator";
  const canSeeAccessList = accessRole === "creator" || accessRole === "owner";
  const [emailAccess, representativeAccess, cases, latestIntake] = await Promise.all([
    canSeeAccessList ? emailAccessForProfile(db, row.id) : Promise.resolve([]),
    canSeeAccessList ? representativeAccessForProfile(db, row.id) : Promise.resolve([]),
    casesForProfile(db, row.id),
    latestIntakeForProfile(db, row.id),
  ]);
  return {
    id: row.id,
    fullName: row.full_name,
    birthDate: row.birth_date,
    nationality: row.nationality,
    identifierKind: row.identifier_kind,
    identifierValue: row.identifier_value,
    procedureStage: row.procedure_stage,
    currentLocation: row.current_location,
    protectionStatus: row.protection_status,
    contextUpdatedAt: row.context_updated_at,
    createdAt: row.created_at,
    accessRole,
    emailAccess,
    representativeAccess,
    cases,
    latestIntake,
  };
}

function jsonStringArray(value: string | null) {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 20) : [];
  } catch {
    return [];
  }
}

function jsonInterviewAnswers(value: string | null): InterviewAnswers {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string")
      .slice(0, 120));
  } catch {
    return {};
  }
}

function jsonImportantDates(value: string | null): DocumentImportantDate[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 20).flatMap((item) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
      const candidate = item as Record<string, unknown>;
      return typeof candidate.date === "string" && typeof candidate.label === "string" && typeof candidate.sourceText === "string"
        ? [{ date: candidate.date, label: candidate.label, sourceText: candidate.sourceText }]
        : [];
    });
  } catch {
    return [];
  }
}

function utcDateKey(value = new Date()) {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())).toISOString().slice(0, 10);
}

function sortedWorkItems(items: PortalWorkItem[]) {
  const priority = { critical: 0, urgent: 1, normal: 2, low: 3 } as Record<string, number>;
  return [...items].sort((a, b) =>
    (priority[a.priority] ?? 4) - (priority[b.priority] ?? 4)
    || (a.dueReminderCount > 0 || a.dueTaskCount > 0 ? 0 : 1) - (b.dueReminderCount > 0 || b.dueTaskCount > 0 ? 0 : 1)
    || (a.daysLeft ?? a.taskDaysLeft ?? Number.MAX_SAFE_INTEGER) - (b.daysLeft ?? b.taskDaysLeft ?? Number.MAX_SAFE_INTEGER)
    || a.title.localeCompare(b.title, "pl"));
}

function dailyQueueFor(items: PortalWorkItem[], generatedOn: string): PortalDailyQueue {
  const today: PortalWorkItem[] = [];
  const nextSevenDays: PortalWorkItem[] = [];
  const needsVerification: PortalWorkItem[] = [];
  const later: PortalWorkItem[] = [];
  for (const item of items) {
    if (item.dueReminderCount > 0 || item.dueTaskCount > 0 || (item.daysLeft !== null && item.daysLeft <= 0)) {
      today.push(item);
    } else if ((item.daysLeft !== null && item.daysLeft <= 7)
      || (item.taskDaysLeft !== null && item.taskDaysLeft <= 7)) {
      nextSevenDays.push(item);
    } else if (item.deadlineStatus !== "verified" && Boolean(item.deadlineDate)) {
      needsVerification.push(item);
    } else {
      later.push(item);
    }
  }
  return {
    generatedOn,
    today: sortedWorkItems(today).slice(0, 8),
    nextSevenDays: sortedWorkItems(nextSevenDays).slice(0, 8),
    needsVerification: sortedWorkItems(needsVerification).slice(0, 8),
    later: sortedWorkItems(later).slice(0, 8),
  };
}

async function materializeAccountNotifications(
  db: D1Database,
  accountId: string,
  items: PortalWorkItem[],
  today: string,
) {
  const statements: D1PreparedStatement[] = [];
  for (const item of items) {
    if (item.dueReminderCount > 0) {
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO account_notifications
          (id, account_id, profile_id, case_id, source_key, kind, due_on)
         VALUES (?, ?, ?, ?, ?, 'reminder_due', ?)`,
      ).bind(crypto.randomUUID(), accountId, item.profileId, item.id, `daily.${today}.${item.id}.reminders`, item.nextReminderDate));
    }
    if (item.dueTaskCount > 0) {
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO account_notifications
          (id, account_id, profile_id, case_id, source_key, kind, due_on)
         VALUES (?, ?, ?, ?, ?, 'task_due', ?)`,
      ).bind(crypto.randomUUID(), accountId, item.profileId, item.id, `daily.${today}.${item.id}.tasks`, item.nextTaskDate));
    }
    if (item.deadlineStatus !== "verified" && item.deadlineDate) {
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO account_notifications
          (id, account_id, profile_id, case_id, source_key, kind, due_on)
         VALUES (?, ?, ?, ?, ?, 'deadline_unverified', ?)`,
      ).bind(
        crypto.randomUUID(),
        accountId,
        item.profileId,
        item.id,
        `deadline.unverified.${item.id}.${item.deadlineDate}`,
        item.deadlineDate,
      ));
    }
  }
  for (let index = 0; index < statements.length; index += 50) {
    await db.batch(statements.slice(index, index + 50));
  }
}

async function notificationsForAccount(
  db: D1Database,
  accountId: string,
  items: PortalWorkItem[],
): Promise<PortalNotification[]> {
  if (!items.length) return [];
  const caseMap = new Map(items.map((item) => [item.id, item]));
  type NotificationRow = {
    id: string;
    profile_id: string;
    case_id: string;
    kind: string;
    due_on: string | null;
    read_at: string | null;
    created_at: string;
  };
  const rows: NotificationRow[] = [];
  for (let index = 0; index < items.length; index += 80) {
    const chunk = items.slice(index, index + 80);
    const placeholders = chunk.map(() => "?").join(", ");
    const result = await db.prepare(
      `SELECT id, profile_id, case_id, kind, due_on, read_at, created_at
       FROM account_notifications
       WHERE account_id = ? AND case_id IN (${placeholders})
       ORDER BY CASE WHEN read_at IS NULL THEN 0 ELSE 1 END, created_at DESC
       LIMIT 30`,
    ).bind(accountId, ...chunk.map((item) => item.id)).all<NotificationRow>();
    rows.push(...result.results);
  }
  rows.sort((a, b) => Number(Boolean(a.read_at)) - Number(Boolean(b.read_at))
    || b.created_at.localeCompare(a.created_at)
    || a.id.localeCompare(b.id));
  return rows.slice(0, 30).flatMap((row) => {
    const item = caseMap.get(row.case_id);
    if (!item || !isPortalNotificationKind(row.kind)) return [];
    return [{
      id: row.id,
      kind: row.kind,
      profileId: row.profile_id,
      profileName: item.profileName,
      caseId: row.case_id,
      caseTitle: item.title,
      dueOn: row.due_on,
      readAt: row.read_at,
      createdAt: row.created_at,
    }];
  });
}

function normalizedOrganizationRole(role: string): OrganizationRole {
  if (role === "owner" || role === "admin") return role;
  return "case_worker";
}

async function organizationMembership(db: D1Database, accountId: string, organizationId: string) {
  const row = await db.prepare(
    `SELECT m.id, m.role, o.id AS organization_id, o.name
     FROM organization_memberships m
     JOIN organizations o ON o.id = m.organization_id
     WHERE m.organization_id = ? AND m.account_id = ?
       AND m.status = 'active' AND o.status = 'active'
     LIMIT 1`,
  ).bind(organizationId, accountId).first<{
    id: string;
    role: string;
    organization_id: string;
    name: string;
  }>();
  return row ? { ...row, role: normalizedOrganizationRole(row.role) } : null;
}

async function organizationsForAccount(db: D1Database, account: PortalAccount): Promise<PortalOrganization[]> {
  if (account.mode !== "helper") return [];
  const memberships = await db.prepare(
    `SELECT o.id, o.name, o.kind, m.role
     FROM organization_memberships m
     JOIN organizations o ON o.id = m.organization_id
     WHERE m.account_id = ? AND m.status = 'active' AND o.status = 'active'
     ORDER BY o.name COLLATE NOCASE, o.id`,
  ).bind(account.id).all<{ id: string; name: string; kind: OrganizationKind; role: string }>();

  return Promise.all(memberships.results.map(async (organization) => {
    const role = normalizedOrganizationRole(organization.role);
    const [memberRows, profileRows, caseRows] = await Promise.all([
      db.prepare(
        `SELECT m.id, m.account_id, m.role, a.display_name, r.account_code
         FROM organization_memberships m
         JOIN accounts a ON a.id = m.account_id
         JOIN representative_profiles r ON r.account_id = m.account_id
         WHERE m.organization_id = ? AND m.status = 'active'
         ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
           a.display_name COLLATE NOCASE, m.id`,
      ).bind(organization.id).all<{
        id: string;
        account_id: string;
        role: string;
        display_name: string;
        account_code: string;
      }>(),
      db.prepare(
        `SELECT x.id, x.profile_id, x.granted_by_account_id, p.full_name,
          (SELECT COUNT(*) FROM portal_cases c WHERE c.profile_id = p.id AND c.status != 'archived') AS case_count
         FROM organization_profile_access x
         JOIN person_profiles p ON p.id = x.profile_id
         WHERE x.organization_id = ? AND x.status = 'active' AND p.deleted_at IS NULL
         ORDER BY p.full_name COLLATE NOCASE, x.id`,
      ).bind(organization.id).all<{
        id: string;
        profile_id: string;
        granted_by_account_id: string;
        full_name: string;
        case_count: number;
      }>(),
      db.prepare(
        `SELECT c.id, c.profile_id, p.full_name AS profile_name, c.title, c.status, c.priority,
          c.deadline_date, c.deadline_status, c.updated_at,
          assignee_membership.account_id AS assigned_to_account_id,
          assignee.display_name AS assigned_to_name,
          (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open') AS open_task_count
         FROM organization_profile_access profile_access
         JOIN person_profiles p ON p.id = profile_access.profile_id AND p.deleted_at IS NULL
         JOIN portal_cases c ON c.profile_id = p.id AND c.status NOT IN ('completed', 'archived')
         LEFT JOIN organization_case_assignments assignment
           ON assignment.organization_id = ? AND assignment.case_id = c.id
         LEFT JOIN organization_memberships assignee_membership
           ON assignee_membership.organization_id = ?
          AND assignee_membership.account_id = CASE
            WHEN assignment.id IS NOT NULL THEN assignment.assigned_to_account_id
            ELSE c.assigned_to_account_id
          END
          AND assignee_membership.status = 'active'
         LEFT JOIN accounts assignee ON assignee.id = assignee_membership.account_id
         WHERE profile_access.organization_id = ? AND profile_access.status = 'active'
         ORDER BY CASE c.priority WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
           CASE WHEN c.deadline_status = 'verified' AND c.deadline_date IS NOT NULL THEN 0 ELSE 1 END,
           CASE WHEN c.deadline_status = 'verified' THEN c.deadline_date END,
           c.updated_at DESC, c.id`,
      ).bind(organization.id, organization.id, organization.id).all<{
        id: string;
        profile_id: string;
        profile_name: string;
        title: string;
        status: string;
        priority: string;
        deadline_date: string | null;
        deadline_status: DeadlineStatus;
        assigned_to_account_id: string | null;
        assigned_to_name: string | null;
        open_task_count: number;
        updated_at: string;
      }>(),
    ]);
    const canManageMembers = role === "owner" || role === "admin";
    const allCases: PortalOrganizationCase[] = caseRows.results.map((portalCase) => ({
      id: portalCase.id,
      profileId: portalCase.profile_id,
      profileName: portalCase.profile_name,
      title: portalCase.title,
      status: portalCase.status,
      priority: portalCase.priority,
      deadlineDate: portalCase.deadline_date,
      deadlineStatus: portalCase.deadline_status,
      assignedToAccountId: portalCase.assigned_to_account_id,
      assignedToName: portalCase.assigned_to_name,
      isMine: portalCase.assigned_to_account_id === account.id,
      openTaskCount: Number(portalCase.open_task_count ?? 0),
      updatedAt: portalCase.updated_at,
    }));
    return {
      id: organization.id,
      name: organization.name,
      kind: organization.kind,
      role,
      canManageMembers,
      canAddAdmin: role === "owner",
      members: memberRows.results.map((member) => {
        const memberRole = normalizedOrganizationRole(member.role);
        const isCurrentAccount = member.account_id === account.id;
        return {
          membershipId: member.id,
          accountId: member.account_id,
          displayName: member.display_name,
          role: memberRole,
          codeSuffix: member.account_code.slice(-5),
          isCurrentAccount,
          canRemove: !isCurrentAccount && memberRole !== "owner"
            && (role === "owner" || (role === "admin" && memberRole === "case_worker")),
        };
      }),
      profiles: profileRows.results.map((profile) => ({
        accessId: profile.id,
        profileId: profile.profile_id,
        fullName: profile.full_name,
        caseCount: Number(profile.case_count ?? 0),
        grantedByCurrentAccount: profile.granted_by_account_id === account.id,
        canRemove: role === "owner" || role === "admin" || profile.granted_by_account_id === account.id,
      })),
      caseQueue: {
        mine: allCases.filter((portalCase) => portalCase.isMine),
        unassigned: allCases.filter((portalCase) => !portalCase.assignedToAccountId),
        all: allCases,
      },
    };
  }));
}

async function teamAssignmentsForCase(
  db: D1Database,
  account: PortalAccount,
  caseId: string,
  profileId: string,
): Promise<PortalTeamCaseAssignment[]> {
  if (account.mode !== "helper") return [];
  const organizations = await db.prepare(
    `SELECT o.id, o.name, membership.role,
      assignee_membership.account_id AS assigned_to_account_id,
      assignee.display_name AS assigned_to_name
     FROM organization_memberships membership
     JOIN organizations o ON o.id = membership.organization_id AND o.status = 'active'
     JOIN organization_profile_access profile_access
       ON profile_access.organization_id = o.id AND profile_access.profile_id = ? AND profile_access.status = 'active'
     JOIN portal_cases c ON c.id = ? AND c.profile_id = profile_access.profile_id
     LEFT JOIN organization_case_assignments assignment
       ON assignment.organization_id = o.id AND assignment.case_id = c.id
     LEFT JOIN organization_memberships assignee_membership
       ON assignee_membership.organization_id = o.id
      AND assignee_membership.account_id = CASE
        WHEN assignment.id IS NOT NULL THEN assignment.assigned_to_account_id
        ELSE c.assigned_to_account_id
      END
      AND assignee_membership.status = 'active'
     LEFT JOIN accounts assignee ON assignee.id = assignee_membership.account_id
     WHERE membership.account_id = ? AND membership.status = 'active'
     ORDER BY o.name COLLATE NOCASE, o.id`,
  ).bind(profileId, caseId, account.id).all<{
    id: string;
    name: string;
    role: string;
    assigned_to_account_id: string | null;
    assigned_to_name: string | null;
  }>();

  return Promise.all(organizations.results.map(async (organization) => {
    const role = normalizedOrganizationRole(organization.role);
    const members = await db.prepare(
      `SELECT membership.account_id, membership.role, account.display_name
       FROM organization_memberships membership
       JOIN accounts account ON account.id = membership.account_id
       WHERE membership.organization_id = ? AND membership.status = 'active'
       ORDER BY CASE membership.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
         account.display_name COLLATE NOCASE, membership.id`,
    ).bind(organization.id).all<{ account_id: string; role: string; display_name: string }>();
    return {
      organizationId: organization.id,
      organizationName: organization.name,
      role,
      currentAccountId: account.id,
      assignedToAccountId: organization.assigned_to_account_id,
      assignedToName: organization.assigned_to_name,
      isMine: organization.assigned_to_account_id === account.id,
      canManage: role === "owner" || role === "admin",
      canTake: role === "case_worker" && !organization.assigned_to_account_id,
      members: members.results.map((member) => ({
        accountId: member.account_id,
        displayName: member.display_name,
        role: normalizedOrganizationRole(member.role),
      })),
    };
  }));
}

function organizationSlug(name: string) {
  const base = name.normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "zespol";
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function createOrganization(
  user: PortalUser,
  input: { name: string; kind: OrganizationKind },
) {
  const { account } = await ensureAccount(user);
  if (account.mode !== "helper") throw new PortalActionError("Konto osobiste nie może tworzyć zespołów.", 403);
  const db = portalDb();
  const count = await db.prepare(
    "SELECT COUNT(*) AS count FROM organizations WHERE created_by_account_id = ? AND status != 'archived'",
  ).bind(account.id).first<{ count: number }>();
  if (Number(count?.count ?? 0) >= 5) throw new PortalActionError("Jedno konto może utworzyć maksymalnie pięć aktywnych zespołów.", 403);
  const organizationId = crypto.randomUUID();
  const membershipId = crypto.randomUUID();
  await db.batch([
    db.prepare(
      "INSERT INTO organizations (id, name, slug, kind, created_by_account_id) VALUES (?, ?, ?, ?, ?)",
    ).bind(organizationId, input.name, organizationSlug(input.name), input.kind, account.id),
    db.prepare(
      `INSERT INTO organization_memberships
       (id, organization_id, account_id, role, created_by_account_id)
       VALUES (?, ?, ?, 'owner', ?)`,
    ).bind(membershipId, organizationId, account.id, account.id),
  ]);
  await audit(db, account.id, "organization.created", null, organizationId, { kind: input.kind });
  return organizationId;
}

async function ensureCodeLookupAllowed(db: D1Database, accountId: string) {
  const failedAttempts = await db.prepare(
    `SELECT COUNT(*) AS count FROM code_lookup_attempts
     WHERE account_id = ? AND success = 0 AND attempted_at >= datetime('now', '-1 hour')`,
  ).bind(accountId).first<{ count: number }>();
  if (Number(failedAttempts?.count ?? 0) >= 20) {
    throw new PortalActionError("Zbyt wiele błędnych prób. Spróbuj ponownie za godzinę.", 429);
  }
}

async function recordCodeLookup(db: D1Database, accountId: string, success: boolean) {
  await db.prepare(
    "INSERT INTO code_lookup_attempts (id, account_id, success) VALUES (?, ?, ?)",
  ).bind(crypto.randomUUID(), accountId, success ? 1 : 0).run();
}

export async function addOrganizationMemberByCode(
  user: PortalUser,
  organizationId: string,
  codeValue: string,
  requestedRole: Exclude<OrganizationRole, "owner">,
) {
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const membership = await organizationMembership(db, account.id, organizationId);
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    throw new PortalActionError("Nie możesz zarządzać osobami w tym zespole.", 403);
  }
  if (requestedRole === "admin" && membership.role !== "owner") {
    throw new PortalActionError("Tylko właściciel zespołu może dodać administratora.", 403);
  }
  const memberCount = await db.prepare(
    "SELECT COUNT(*) AS count FROM organization_memberships WHERE organization_id = ? AND status = 'active'",
  ).bind(organizationId).first<{ count: number }>();
  if (Number(memberCount?.count ?? 0) >= 100) {
    throw new PortalActionError("Zespół osiągnął limit stu aktywnych osób.", 403);
  }
  const code = codeValue.trim().toUpperCase();
  await ensureCodeLookupAllowed(db, account.id);
  const target = await db.prepare(
    `SELECT r.account_id, a.display_name
     FROM representative_profiles r
     JOIN accounts a ON a.id = r.account_id
     WHERE r.account_code = ?
       AND EXISTS (
         SELECT 1 FROM account_roles ar
         WHERE ar.account_id = r.account_id
           AND ar.role IN ('helper', 'volunteer', 'lawyer', 'organization_staff', 'system_admin')
       )
     LIMIT 1`,
  ).bind(code).first<{ account_id: string; display_name: string }>();
  await recordCodeLookup(db, account.id, Boolean(target));
  if (!target) throw new PortalActionError("Nie znaleziono konta osoby pomagającej o takim Account Code.", 404);
  if (target.account_id === account.id) throw new PortalActionError("Twoje konto już należy do tego zespołu.");

  const existing = await db.prepare(
    "SELECT id, role, status FROM organization_memberships WHERE organization_id = ? AND account_id = ?",
  ).bind(organizationId, target.account_id).first<{ id: string; role: string; status: string }>();
  if (existing?.status === "active") throw new PortalActionError("Ta osoba już należy do zespołu.", 409);
  if (existing && normalizedOrganizationRole(existing.role) === "owner") {
    throw new PortalActionError("Nie można zmienić właściciela tym działaniem.", 403);
  }
  const membershipId = existing?.id ?? crypto.randomUUID();
  if (existing) {
    await db.prepare(
      `UPDATE organization_memberships
       SET role = ?, status = 'active', created_by_account_id = ?, revoked_at = NULL
       WHERE id = ?`,
    ).bind(requestedRole, account.id, membershipId).run();
  } else {
    await db.prepare(
      `INSERT INTO organization_memberships
       (id, organization_id, account_id, role, created_by_account_id)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(membershipId, organizationId, target.account_id, requestedRole, account.id).run();
  }
  await audit(db, account.id, "organization.member_added", null, membershipId, {
    organizationId,
    role: requestedRole,
    codeSuffix: code.slice(-5),
  });
  return membershipId;
}

export async function revokeOrganizationMember(user: PortalUser, organizationId: string, membershipId: string) {
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const membership = await organizationMembership(db, account.id, organizationId);
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    throw new PortalActionError("Nie możesz zarządzać osobami w tym zespole.", 403);
  }
  const target = await db.prepare(
    `SELECT id, account_id, role FROM organization_memberships
     WHERE id = ? AND organization_id = ? AND status = 'active'`,
  ).bind(membershipId, organizationId).first<{ id: string; account_id: string; role: string }>();
  if (!target) throw new PortalActionError("Nie znaleziono aktywnej osoby w zespole.", 404);
  const targetRole = normalizedOrganizationRole(target.role);
  if (target.account_id === account.id || targetRole === "owner") {
    throw new PortalActionError("Właściciela ani własnego członkostwa nie można usunąć tym działaniem.", 403);
  }
  if (membership.role === "admin" && targetRole !== "case_worker") {
    throw new PortalActionError("Administrator może usuwać tylko osoby pomagające.", 403);
  }
  await db.prepare(
    "UPDATE organization_memberships SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).bind(target.id).run();
  await audit(db, account.id, "organization.member_revoked", null, target.id, { organizationId });
}

export async function addProfileToOrganization(user: PortalUser, organizationId: string, profileId: string) {
  const { account } = await ensureAccount(user);
  const db = portalDb();
  if (!(await organizationMembership(db, account.id, organizationId))) {
    throw new PortalActionError("Nie należysz do tego zespołu.", 403);
  }
  const profileCount = await db.prepare(
    "SELECT COUNT(*) AS count FROM organization_profile_access WHERE organization_id = ? AND status = 'active'",
  ).bind(organizationId).first<{ count: number }>();
  if (Number(profileCount?.count ?? 0) >= 500) {
    throw new PortalActionError("Zespół osiągnął limit pięciuset aktywnych profili.", 403);
  }
  const profile = await db.prepare(
    `SELECT id FROM person_profiles
     WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL LIMIT 1`,
  ).bind(profileId, account.id).first<{ id: string }>();
  if (!profile) {
    throw new PortalActionError("Do zespołu możesz dodać tylko profil utworzony przez siebie.", 403);
  }
  const existing = await db.prepare(
    "SELECT id, status FROM organization_profile_access WHERE organization_id = ? AND profile_id = ?",
  ).bind(organizationId, profileId).first<{ id: string; status: string }>();
  if (existing?.status === "active") throw new PortalActionError("Ten profil jest już dostępny dla zespołu.", 409);
  const accessId = existing?.id ?? crypto.randomUUID();
  if (existing) {
    await db.prepare(
      `UPDATE organization_profile_access
       SET status = 'active', granted_by_account_id = ?, revoked_at = NULL WHERE id = ?`,
    ).bind(account.id, accessId).run();
  } else {
    await db.prepare(
      `INSERT INTO organization_profile_access
       (id, organization_id, profile_id, granted_by_account_id)
       VALUES (?, ?, ?, ?)`,
    ).bind(accessId, organizationId, profileId, account.id).run();
  }
  await audit(db, account.id, "organization.profile_added", profileId, accessId, { organizationId });
  return accessId;
}

export async function removeProfileFromOrganization(user: PortalUser, organizationId: string, accessId: string) {
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const membership = await organizationMembership(db, account.id, organizationId);
  if (!membership) throw new PortalActionError("Nie należysz do tego zespołu.", 403);
  const access = await db.prepare(
    `SELECT id, profile_id, granted_by_account_id FROM organization_profile_access
     WHERE id = ? AND organization_id = ? AND status = 'active'`,
  ).bind(accessId, organizationId).first<{ id: string; profile_id: string; granted_by_account_id: string }>();
  if (!access) throw new PortalActionError("Nie znaleziono profilu w tym zespole.", 404);
  if (membership.role === "case_worker" && access.granted_by_account_id !== account.id) {
    throw new PortalActionError("Możesz odłączyć tylko profil dodany przez siebie.", 403);
  }
  await db.prepare(
    "UPDATE organization_profile_access SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).bind(access.id).run();
  await audit(db, account.id, "organization.profile_removed", access.profile_id, access.id, { organizationId });
}

export async function getDashboard(
  user: PortalUser,
  preparedAccount?: Awaited<ReturnType<typeof ensureAccount>>,
): Promise<PortalDashboard> {
  const { account, representative } = preparedAccount ?? await ensureAccount(user);
  const db = portalDb();
  const rows = new Map<string, ProfileRow>();

  const created = await db.prepare(
    `SELECT id, full_name, birth_date, nationality, identifier_kind, identifier_value, procedure_stage,
      current_location, protection_status, context_updated_at, created_at,
      'creator' AS access_role
     FROM person_profiles WHERE created_by_account_id = ? AND deleted_at IS NULL
     ORDER BY created_at, id${account.mode === "self" ? " LIMIT 1" : ""}`,
  ).bind(account.id).all<ProfileRow>();
  for (const row of created.results) rows.set(row.id, row);

  if (account.mode === "helper" && account.emailVerified) {
    const emailProfiles = await db.prepare(
      `SELECT p.id, p.full_name, p.birth_date, p.nationality, p.identifier_kind, p.identifier_value, p.procedure_stage,
        p.current_location, p.protection_status, p.context_updated_at, p.created_at,
        e.role AS access_role
       FROM person_profiles p
       JOIN profile_email_access e ON e.profile_id = p.id
       WHERE e.email = ? COLLATE NOCASE AND e.status = 'active' AND p.deleted_at IS NULL`,
    ).bind(account.email).all<ProfileRow>();
    for (const row of emailProfiles.results) if (!rows.has(row.id)) rows.set(row.id, row);
  }

  if (account.mode === "helper") {
    const representativeProfiles = await db.prepare(
      `SELECT p.id, p.full_name, p.birth_date, p.nationality, p.identifier_kind, p.identifier_value, p.procedure_stage,
        p.current_location, p.protection_status, p.context_updated_at, p.created_at,
        'representative' AS access_role
       FROM person_profiles p
       JOIN profile_access_grants g ON g.profile_id = p.id
       WHERE g.representative_id = ? AND g.status = 'active' AND p.deleted_at IS NULL`,
    ).bind(representative.id).all<ProfileRow>();
    for (const row of representativeProfiles.results) if (!rows.has(row.id)) rows.set(row.id, row);

    const organizationProfiles = await db.prepare(
      `SELECT p.id, p.full_name, p.birth_date, p.nationality, p.identifier_kind, p.identifier_value, p.procedure_stage,
        p.current_location, p.protection_status, p.context_updated_at, p.created_at,
        'organization' AS access_role
       FROM person_profiles p
       JOIN organization_profile_access x ON x.profile_id = p.id AND x.status = 'active'
       JOIN organizations o ON o.id = x.organization_id AND o.status = 'active'
       JOIN organization_memberships m ON m.organization_id = o.id
       WHERE m.account_id = ? AND m.status = 'active' AND p.deleted_at IS NULL`,
    ).bind(account.id).all<ProfileRow>();
    for (const row of organizationProfiles.results) if (!rows.has(row.id)) rows.set(row.id, row);
  }

  const profiles = await Promise.all([...rows.values()].map((row) => hydrateProfile(db, row)));
  profiles.sort((a, b) => a.fullName.localeCompare(b.fullName, "pl"));
  const organizations = await organizationsForAccount(db, account);

  const pending = await db.prepare(
    `SELECT g.id, g.profile_id, p.full_name AS profile_name, a.display_name AS representative_name,
      r.account_code, g.status
     FROM profile_access_grants g
     JOIN person_profiles p ON p.id = g.profile_id
     JOIN representative_profiles r ON r.id = g.representative_id
     JOIN accounts a ON a.id = r.account_id
     WHERE g.granted_by_account_id = ? AND g.status = 'pending_document' AND p.deleted_at IS NULL
     ORDER BY g.created_at DESC`,
  ).bind(account.id).all<{
    id: string;
    profile_id: string;
    profile_name: string;
    representative_name: string;
    account_code: string;
    status: string;
  }>();

  const generatedOn = utcDateKey();
  const workItems = sortedWorkItems(profiles
    .flatMap((profile) => profile.cases
      .filter((portalCase) => portalCase.status !== "completed")
      .map((portalCase) => ({
        ...portalCase,
        profileName: profile.fullName,
        daysLeft: verifiedDeadlineDays(portalCase.deadlineDate, portalCase.deadlineStatus === "verified"),
        taskDaysLeft: verifiedDeadlineDays(portalCase.nextTaskDate, true),
      }))));
  await materializeAccountNotifications(db, account.id, workItems, generatedOn);
  const notifications = await notificationsForAccount(db, account.id, workItems);

  return {
    account,
    representative: account.mode === "helper" ? { id: representative.id, accountCode: representative.account_code } : null,
    canCreateProfiles: account.mode === "helper" || profiles.length === 0,
    profiles,
    pendingGrants: pending.results.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      profileName: row.profile_name,
      representativeName: row.representative_name,
      codeSuffix: row.account_code.slice(-5),
      status: row.status,
    })),
    organizations,
    workQueue: workItems.slice(0, 12),
    dailyQueue: dailyQueueFor(workItems, generatedOn),
    notifications,
    unreadNotificationCount: notifications.filter((notification) => !notification.readAt).length,
  };
}

export async function markNotificationRead(user: PortalUser, notificationId: string) {
  const { account } = await ensureAccount(user);
  const result = await portalDb().prepare(
    "UPDATE account_notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE id = ? AND account_id = ?",
  ).bind(notificationId, account.id).run();
  if (!result.meta.changes) throw new PortalActionError("Nie znaleziono powiadomienia.", 404);
}

export async function markAllNotificationsRead(user: PortalUser) {
  const { account } = await ensureAccount(user);
  await portalDb().prepare(
    "UPDATE account_notifications SET read_at = CURRENT_TIMESTAMP WHERE account_id = ? AND read_at IS NULL",
  ).bind(account.id).run();
}

async function canAccessProfile(account: PortalAccount, representativeId: string, profileId: string) {
  if (account.mode === "self") {
    const owned = await portalDb().prepare(
      `SELECT id FROM person_profiles
       WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL LIMIT 1`,
    ).bind(profileId, account.id).first<{ id: string }>();
    return Boolean(owned);
  }
  const verifiedEmail = account.emailVerified ? account.email : "";
  const row = await portalDb().prepare(
    `SELECT p.id FROM person_profiles p
     WHERE p.id = ? AND p.deleted_at IS NULL AND (
       p.created_by_account_id = ?
       OR EXISTS (SELECT 1 FROM profile_email_access e WHERE e.profile_id = p.id AND e.email = ? COLLATE NOCASE AND e.status = 'active')
       OR EXISTS (SELECT 1 FROM profile_access_grants g WHERE g.profile_id = p.id AND g.representative_id = ? AND g.status = 'active')
       OR EXISTS (
         SELECT 1 FROM organization_profile_access x
         JOIN organizations o ON o.id = x.organization_id AND o.status = 'active'
         JOIN organization_memberships m ON m.organization_id = o.id
         WHERE x.profile_id = p.id AND x.status = 'active'
           AND m.account_id = ? AND m.status = 'active'
       )
     ) LIMIT 1`,
  ).bind(profileId, account.id, verifiedEmail, representativeId, account.id).first<{ id: string }>();
  return Boolean(row);
}

const DEFAULT_REQUIREMENTS_BY_CASE_TYPE: Record<string, readonly string[]> = {
  payments: ["tztc", "benefit_decision", "address_confirmation", "authority_correspondence"],
  negative_decision: ["full_decision", "instruction", "delivery_proof", "interview_protocol", "new_evidence"],
  detention: ["detention_order", "return_decision", "medical_documentation", "authorization"],
  complex: ["identity_or_tztc", "latest_letters"],
  correspondence: ["full_letter", "delivery_proof"],
  documents: ["identity_document", "tztc_or_case_number"],
};

function caseEventStatement(
  db: D1Database,
  caseId: string,
  accountId: string,
  eventType: string,
  title: string,
  description = "",
  occurredAt: string | null = null,
) {
  return db.prepare(
    `INSERT INTO case_events (id, case_id, event_type, title, description, occurred_at, created_by_account_id)
     VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?)`,
  ).bind(crypto.randomUUID(), caseId, eventType, title, description, occurredAt, accountId);
}

export async function createPortalCase(
  user: PortalUser,
  input: { profileId: string; caseType: string; title: string; priority: string; deadlineDate: string | null; deadlineBasis: string; institution: string; caseNumber: string; summary: string },
) {
  const { account, representative } = await ensureAccount(user);
  if (!(await canAccessProfile(account, representative.id, input.profileId))) throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  const id = crypto.randomUUID();
  const db = portalDb();
  await createPortalCaseRecord(db, account.id, id, input);
  return id;
}

type NewPortalCaseInput = {
  profileId: string;
  caseType: string;
  title: string;
  priority: string;
  deadlineDate: string | null;
  deadlineBasis: string;
  institution: string;
  caseNumber: string;
  summary: string;
};

async function createPortalCaseRecord(db: D1Database, accountId: string, id: string, input: NewPortalCaseInput) {
  const statements = [
    db.prepare(
      `INSERT INTO portal_cases
        (id, profile_id, case_type, title, status, priority, deadline_date, deadline_basis, institution, case_number, summary, created_by_account_id, assigned_to_account_id)
       VALUES (?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, input.profileId, input.caseType, input.title, input.priority, input.deadlineDate, input.deadlineBasis || null, input.institution || null, input.caseNumber || null, input.summary, accountId, accountId),
    caseEventStatement(db, id, accountId, "system", "system.case_created"),
  ];
  for (const templateKey of DEFAULT_REQUIREMENTS_BY_CASE_TYPE[input.caseType] ?? []) {
    statements.push(db.prepare(
      `INSERT INTO case_document_requirements (id, case_id, template_key, label, created_by_account_id)
       VALUES (?, ?, ?, '', ?)`,
    ).bind(crypto.randomUUID(), id, templateKey, accountId));
  }
  await db.batch(statements);
  await audit(db, accountId, "case.created", input.profileId, id, { caseType: input.caseType, priority: input.priority });
}

const PRIORITY_RANK: Record<TriagePriority, number> = { critical: 0, urgent: 1, normal: 2, low: 3 };

function institutionForTriage(caseType: string) {
  if (caseType === "payments" || caseType === "negative_decision") return "Urząd do Spraw Cudzoziemców";
  if (caseType === "detention") return "Straż Graniczna / sąd";
  return "";
}

export async function submitProfileIntake(
  user: PortalUser,
  input: {
    profileId: string;
    problemKeys: TriageProblemKey[];
    knownDeadline: string | null;
    notes: string;
  },
) {
  const { account, representative } = await ensureAccount(user);
  if (!(await canAccessProfile(account, representative.id, input.profileId))) {
    throw new PortalActionError("Nie masz dostępu do tego profilu.", 403);
  }
  const db = portalDb();
  const profile = await db.prepare(
    `SELECT current_location, protection_status FROM person_profiles
     WHERE id = ? AND deleted_at IS NULL`,
  ).bind(input.profileId).first<{ current_location: CurrentLocation; protection_status: ProtectionStatus }>();
  if (!profile) throw new PortalActionError("Nie znaleziono profilu osoby.", 404);
  if (profile.current_location === "unknown" || profile.protection_status === "unknown") {
    throw new PortalActionError("Najpierw uzupełnij miejsce pobytu i status procedury.", 409);
  }
  const context: TriageContext = {
    currentLocation: profile.current_location,
    protectionStatus: profile.protection_status,
  };
  const available = new Set(availableTriageProblems(context));
  const problemKeys = [...new Set(input.problemKeys)];
  if (problemKeys.length === 0 || problemKeys.length > 23 || problemKeys.some((key) => !available.has(key))) {
    throw new PortalActionError("Wybierz co najmniej jeden problem dostępny dla tej sytuacji.", 400);
  }

  const intakeId = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO profile_intakes
      (id, profile_id, current_location, protection_status, known_deadline, notes, status, created_by_account_id)
     VALUES (?, ?, ?, ?, ?, ?, 'processing', ?)`,
  ).bind(intakeId, input.profileId, context.currentLocation, context.protectionStatus, input.knownDeadline, input.notes, account.id).run();

  try {
    for (const problemKey of problemKeys) {
      const recipe = triageRecipe(problemKey, context, input.knownDeadline);
      const existing = await db.prepare(
        `SELECT c.id, c.priority, c.deadline_date
         FROM profile_problem_cases ppc
         JOIN portal_cases c ON c.id = ppc.case_id
         WHERE ppc.profile_id = ? AND ppc.problem_key = ?
           AND c.status NOT IN ('completed', 'archived')
         LIMIT 1`,
      ).bind(input.profileId, problemKey).first<{ id: string; priority: TriagePriority; deadline_date: string | null }>();

      let caseId = existing?.id ?? "";
      const reusedExisting = Boolean(existing);
      const deadlineDate = recipe.deadlineRelevant ? input.knownDeadline : null;
      const deadlineBasis = deadlineDate ? "Termin podany podczas wstępnego wywiadu — wymaga sprawdzenia w dokumencie." : "";

      if (existing) {
        const priority = PRIORITY_RANK[recipe.priority] < PRIORITY_RANK[existing.priority] ? recipe.priority : existing.priority;
        await db.batch([
          db.prepare(
            `UPDATE portal_cases SET priority = ?, deadline_date = COALESCE(deadline_date, ?),
              deadline_basis = CASE WHEN deadline_date IS NULL AND ? IS NOT NULL THEN ? ELSE deadline_basis END,
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          ).bind(priority, deadlineDate, deadlineDate, deadlineBasis, caseId),
          caseEventStatement(db, caseId, account.id, "system", "system.intake_updated"),
        ]);
      } else {
        caseId = crypto.randomUUID();
        const summary = input.notes ? `${recipe.summary}\n\nDodatkowe informacje z wywiadu: ${input.notes}` : recipe.summary;
        await createPortalCaseRecord(db, account.id, caseId, {
          profileId: input.profileId,
          caseType: recipe.caseType,
          title: recipe.title,
          priority: recipe.priority,
          deadlineDate,
          deadlineBasis,
          institution: institutionForTriage(recipe.caseType),
          caseNumber: "",
          summary,
        });
        const taskStatements = recipe.tasks.flatMap((title, index) => [
          db.prepare(
            `INSERT INTO case_tasks (id, case_id, source_key, title, status, created_by_account_id, assigned_to_account_id)
             VALUES (?, ?, ?, ?, 'open', ?, ?)`,
          ).bind(crypto.randomUUID(), caseId, `triage.${problemKey}.${index + 1}`, title, account.id, account.id),
          caseEventStatement(db, caseId, account.id, "system", "system.task_added", title),
        ]);
        if (taskStatements.length) await db.batch(taskStatements);
        await db.prepare(
          `INSERT INTO profile_problem_cases (id, profile_id, problem_key, case_id)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(profile_id, problem_key) DO UPDATE SET case_id = excluded.case_id, updated_at = CURRENT_TIMESTAMP`,
        ).bind(crypto.randomUUID(), input.profileId, problemKey, caseId).run();
      }

      await db.prepare(
        `INSERT INTO profile_intake_items
          (id, intake_id, profile_id, problem_key, case_id, priority, reused_existing)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), intakeId, input.profileId, problemKey, caseId, recipe.priority, reusedExisting ? 1 : 0).run();
    }

    await db.prepare("UPDATE profile_intakes SET status = 'completed' WHERE id = ?").bind(intakeId).run();
    await audit(db, account.id, "profile.intake_submitted", input.profileId, intakeId, {
      problemCount: String(problemKeys.length),
      currentLocation: context.currentLocation,
      protectionStatus: context.protectionStatus,
    });
    return intakeId;
  } catch (error) {
    await db.prepare("UPDATE profile_intakes SET status = 'failed' WHERE id = ?").bind(intakeId).run();
    throw error;
  }
}

export async function getPortalCase(user: PortalUser, caseId: string): Promise<PortalCaseDetail> {
  const { account, representative } = await ensureAccount(user);
  const db = portalDb();
  const row = await db.prepare(
    `SELECT c.id, c.profile_id, c.case_type, c.title, c.status, c.priority, c.deadline_date,
      c.deadline_basis, c.deadline_status, c.deadline_source, c.deadline_verified_at,
      c.institution, c.case_number, c.summary, c.updated_at,
      a.display_name AS assigned_to_name, verifier.display_name AS deadline_verified_by_name,
      p.full_name, p.birth_date, p.nationality, p.identifier_kind, p.identifier_value, p.procedure_stage,
      p.current_location, p.protection_status,
      (SELECT ppc.problem_key FROM profile_problem_cases ppc
       WHERE ppc.case_id = c.id AND ppc.profile_id = c.profile_id LIMIT 1) AS problem_key,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id) AS task_count,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open') AS open_task_count,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open' AND t.due_date IS NOT NULL AND t.due_date <= date('now')) AS due_task_count,
      (SELECT MIN(t.due_date) FROM case_tasks t WHERE t.case_id = c.id AND t.status = 'open' AND t.due_date IS NOT NULL) AS next_task_date,
      (SELECT COUNT(*) FROM case_reminders r WHERE r.case_id = c.id AND r.status = 'active' AND r.remind_on <= date('now')) AS due_reminder_count,
      (SELECT MIN(r.remind_on) FROM case_reminders r WHERE r.case_id = c.id AND r.status = 'active') AS next_reminder_date,
      (SELECT COUNT(*) FROM case_document_requirements q WHERE q.case_id = c.id AND q.status IN ('missing', 'requested')) AS missing_document_count,
      (SELECT COUNT(*) FROM case_document_requirements q WHERE q.case_id = c.id AND q.status != 'not_applicable') AS requirement_count,
      (SELECT COUNT(*) FROM case_document_requirements q WHERE q.case_id = c.id AND q.status IN ('received', 'verified')) AS satisfied_requirement_count
     FROM portal_cases c
     JOIN person_profiles p ON p.id = c.profile_id
     LEFT JOIN accounts a ON a.id = c.assigned_to_account_id
     LEFT JOIN accounts verifier ON verifier.id = c.deadline_verified_by_account_id
     WHERE c.id = ? AND p.deleted_at IS NULL`,
  ).bind(caseId).first<{
    id: string; profile_id: string; case_type: string; title: string; status: string; priority: string;
    deadline_date: string | null; deadline_basis: string | null; deadline_status: DeadlineStatus; deadline_source: DeadlineSource | null;
    deadline_verified_at: string | null; deadline_verified_by_name: string | null; institution: string | null; case_number: string | null;
    summary: string; updated_at: string; assigned_to_name: string | null; task_count: number; open_task_count: number | null;
    due_task_count: number; next_task_date: string | null;
    due_reminder_count: number; next_reminder_date: string | null; missing_document_count: number;
    requirement_count: number; satisfied_requirement_count: number;
    full_name: string; birth_date: string; nationality: string; identifier_kind: string; identifier_value: string; procedure_stage: string;
    current_location: CurrentLocation; protection_status: ProtectionStatus; problem_key: string | null;
  }>();
  if (!row) throw new PortalActionError("Nie znaleziono sprawy.", 404);
  if (!(await canAccessProfile(account, representative.id, row.profile_id))) throw new PortalActionError("Nie masz dostępu do tej sprawy.", 403);

  let accessRole: PortalProfile["accessRole"] = "organization";
  const manageable = await canManageProfile(account, row.profile_id);
  const creator = await db.prepare("SELECT id FROM person_profiles WHERE id = ? AND created_by_account_id = ?").bind(row.profile_id, account.id).first<{ id: string }>();
  if (creator) {
    accessRole = "creator";
  } else if (manageable) {
    accessRole = "owner";
  } else if (account.emailVerified) {
    const email = await db.prepare("SELECT role FROM profile_email_access WHERE profile_id = ? AND email = ? COLLATE NOCASE AND status = 'active'").bind(row.profile_id, account.email).first<{ role: "owner" | "helper" }>();
    if (email) accessRole = email.role;
  }
  if (!creator && !manageable && accessRole === "organization") {
    const directGrant = await db.prepare(
      "SELECT id FROM profile_access_grants WHERE profile_id = ? AND representative_id = ? AND status = 'active' LIMIT 1",
    ).bind(row.profile_id, representative.id).first<{ id: string }>();
    if (directGrant) accessRole = "representative";
  }

  const [tasks, documents, requirements, reminders, moduleResults, interview, events, teamAssignments] = await Promise.all([
    db.prepare(
      `SELECT t.id, t.source_key, t.title, t.status, t.due_date, t.created_at, a.display_name AS assigned_to_name
       FROM case_tasks t LEFT JOIN accounts a ON a.id = t.assigned_to_account_id
       WHERE t.case_id = ? ORDER BY CASE t.status WHEN 'open' THEN 0 ELSE 1 END, CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date, t.created_at`,
    ).bind(caseId).all<{ id: string; source_key: string | null; title: string; status: "open" | "done"; due_date: string | null; assigned_to_name: string | null; created_at: string }>(),
    db.prepare(
      `SELECT d.id, d.original_filename, d.content_type, d.size_bytes, d.category, d.note, d.created_at, a.display_name AS uploaded_by_name,
        x.status AS analysis_status, x.provider AS analysis_provider, x.extracted_object_key,
        x.detected_type, x.detected_title, x.authority AS analysis_authority, x.case_number AS analysis_case_number,
        x.document_date, x.deadline_text, x.summary AS analysis_summary, x.text_preview,
        x.missing_page_warnings_json, x.important_dates_json, x.warnings_json, x.failure_reason, x.analyzed_at
       FROM case_documents d JOIN accounts a ON a.id = d.uploaded_by_account_id
       LEFT JOIN case_document_analyses x ON x.document_id = d.id
       WHERE d.case_id = ? AND d.deleted_at IS NULL ORDER BY d.created_at DESC`,
    ).bind(caseId).all<{
      id: string; original_filename: string; content_type: string; size_bytes: number; category: string; note: string;
      created_at: string; uploaded_by_name: string; analysis_status: PortalDocumentAnalysis["status"] | null;
      analysis_provider: string | null; extracted_object_key: string | null; detected_type: string | null;
      detected_title: string | null; analysis_authority: string | null; analysis_case_number: string | null;
      document_date: string | null; deadline_text: string | null; analysis_summary: string | null;
      text_preview: string | null; missing_page_warnings_json: string | null; important_dates_json: string | null;
      warnings_json: string | null; failure_reason: string | null; analyzed_at: string | null;
    }>(),
    db.prepare(
      `SELECT id, template_key, label, status, document_id, updated_at FROM case_document_requirements
       WHERE case_id = ? ORDER BY created_at`,
    ).bind(caseId).all<{ id: string; template_key: string | null; label: string; status: "missing" | "requested" | "received" | "verified" | "not_applicable"; document_id: string | null; updated_at: string }>(),
    db.prepare(
      `SELECT id, source_key, title, remind_on, status, created_at FROM case_reminders
       WHERE case_id = ? ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, remind_on, created_at`,
    ).bind(caseId).all<{ id: string; source_key: string | null; title: string; remind_on: string; status: "active" | "done"; created_at: string }>(),
    db.prepare(
      `SELECT r.id, r.module_type, r.title, r.summary, r.created_at, a.display_name AS created_by_name
       FROM case_module_results r JOIN accounts a ON a.id = r.created_by_account_id
       WHERE r.case_id = ? ORDER BY r.created_at DESC LIMIT 50`,
    ).bind(caseId).all<{ id: string; module_type: string; title: string; summary: string; created_at: string; created_by_name: string }>(),
    db.prepare(
      `SELECT id, template_key, template_version, status, current_section, answers_json,
        missing_keys_json, next_step_keys_json, urgent_signals_json, updated_at, completed_at
       FROM case_interviews WHERE case_id = ? LIMIT 1`,
    ).bind(caseId).first<{
      id: string; template_key: InterviewTemplateKey; template_version: number; status: "draft" | "completed";
      current_section: string; answers_json: string; missing_keys_json: string; next_step_keys_json: string;
      urgent_signals_json: string; updated_at: string; completed_at: string | null;
    }>(),
    db.prepare(
      `SELECT e.id, e.event_type, e.title, e.description, e.occurred_at, a.display_name AS actor_name
       FROM case_events e JOIN accounts a ON a.id = e.created_by_account_id
       WHERE e.case_id = ? ORDER BY e.occurred_at DESC, e.created_at DESC LIMIT 100`,
    ).bind(caseId).all<{ id: string; event_type: string; title: string; description: string; occurred_at: string; actor_name: string }>(),
    teamAssignmentsForCase(db, account, caseId, row.profile_id),
  ]);

  const interviewAnswers = interview ? jsonInterviewAnswers(interview.answers_json) : {};
  const interviewUrgentSignals = interview ? jsonStringArray(interview.urgent_signals_json) : [];
  const workPlan = interview?.status === "completed"
    ? interviewWorkPlan(interview.template_key, interviewAnswers, interviewUrgentSignals)
    : null;

  return {
    id: row.id, profileId: row.profile_id, caseType: row.case_type, problemKey: isTriageProblemKey(row.problem_key ?? "") ? row.problem_key as TriageProblemKey : null, title: row.title, status: row.status,
    priority: row.priority, deadlineDate: row.deadline_date, deadlineBasis: row.deadline_basis,
    deadlineStatus: row.deadline_status,
    deadlineSource: isDeadlineSource(row.deadline_source ?? "") ? row.deadline_source : null,
    deadlineVerifiedAt: row.deadline_verified_at,
    deadlineVerifiedByName: row.deadline_verified_by_name,
    institution: row.institution, caseNumber: row.case_number, summary: row.summary,
    assignedToName: row.assigned_to_name, taskCount: Number(row.task_count ?? 0), openTaskCount: Number(row.open_task_count ?? 0),
    dueTaskCount: Number(row.due_task_count ?? 0), nextTaskDate: row.next_task_date, updatedAt: row.updated_at,
    dueReminderCount: Number(row.due_reminder_count ?? 0), nextReminderDate: row.next_reminder_date,
    missingDocumentCount: Number(row.missing_document_count ?? 0), requirementCount: Number(row.requirement_count ?? 0),
    satisfiedRequirementCount: Number(row.satisfied_requirement_count ?? 0),
    profile: { id: row.profile_id, fullName: row.full_name, birthDate: row.birth_date, nationality: row.nationality, identifierKind: row.identifier_kind, identifierValue: row.identifier_value, procedureStage: row.procedure_stage, currentLocation: row.current_location, protectionStatus: row.protection_status, accessRole },
    tasks: tasks.results.map((task) => ({ id: task.id, sourceKey: task.source_key, title: task.title, status: task.status, dueDate: task.due_date, assignedToName: task.assigned_to_name, createdAt: task.created_at })),
    documents: documents.results.map((document) => ({
      id: document.id,
      originalFilename: document.original_filename,
      contentType: document.content_type,
      sizeBytes: document.size_bytes,
      category: document.category,
      note: document.note,
      uploadedByName: document.uploaded_by_name,
      createdAt: document.created_at,
      analysis: document.analysis_status ? {
        status: document.analysis_status,
        provider: document.analysis_provider ?? "",
        extractedTextAvailable: Boolean(document.extracted_object_key),
        detectedType: document.detected_type ?? "",
        detectedTitle: document.detected_title ?? "",
        authority: document.analysis_authority ?? "",
        caseNumber: document.analysis_case_number ?? "",
        documentDate: document.document_date,
        deadlineText: document.deadline_text ?? "",
        summary: document.analysis_summary ?? "",
        textPreview: document.text_preview ?? "",
        missingPageWarnings: jsonStringArray(document.missing_page_warnings_json),
        importantDates: jsonImportantDates(document.important_dates_json),
        warnings: jsonStringArray(document.warnings_json),
        failureCode: sanitizePrivateAiFailure(document.failure_reason).code,
        failureReason: sanitizePrivateAiFailure(document.failure_reason).reason,
        analyzedAt: document.analyzed_at,
      } : null,
    })),
    requirements: requirements.results.map((requirement) => ({ id: requirement.id, templateKey: requirement.template_key, label: requirement.label, status: requirement.status, documentId: requirement.document_id, updatedAt: requirement.updated_at })),
    reminders: reminders.results.map((reminder) => ({ id: reminder.id, sourceKey: reminder.source_key, title: reminder.title, remindOn: reminder.remind_on, status: reminder.status, createdAt: reminder.created_at })),
    moduleResults: moduleResults.results.map((result) => ({ id: result.id, moduleType: result.module_type, title: result.title, summary: result.summary, createdByName: result.created_by_name, createdAt: result.created_at })),
    interview: interview ? {
      id: interview.id,
      templateKey: interview.template_key,
      templateVersion: interview.template_version,
      status: interview.status,
      currentSection: interview.current_section,
      answers: interviewAnswers,
      missingKeys: jsonStringArray(interview.missing_keys_json),
      nextStepKeys: jsonStringArray(interview.next_step_keys_json),
      urgentSignals: interviewUrgentSignals,
      workPlan,
      updatedAt: interview.updated_at,
      completedAt: interview.completed_at,
    } : null,
    events: events.results.map((event) => ({ id: event.id, eventType: event.event_type, title: event.title, description: event.description, occurredAt: event.occurred_at, actorName: event.actor_name })),
    teamAssignments,
  };
}

export async function assignOrganizationCase(
  user: PortalUser,
  caseId: string,
  organizationId: string,
  assigneeAccountId: string | null,
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const membership = await organizationMembership(db, account.id, organizationId);
  if (!membership) throw new PortalActionError("Nie należysz do tego zespołu.", 403);

  const organizationAccess = await db.prepare(
    `SELECT profile_access.id
     FROM organization_profile_access profile_access
     JOIN portal_cases c ON c.profile_id = profile_access.profile_id
     WHERE profile_access.organization_id = ? AND profile_access.status = 'active'
       AND c.id = ? AND c.profile_id = ?
     LIMIT 1`,
  ).bind(organizationId, caseId, current.profileId).first<{ id: string }>();
  if (!organizationAccess) throw new PortalActionError("Ta sprawa nie jest udostępniona temu zespołowi.", 403);

  const existing = await db.prepare(
    `SELECT assignment.id, active_assignee.account_id AS effective_assignee_id
     FROM portal_cases c
     LEFT JOIN organization_case_assignments assignment
       ON assignment.organization_id = ? AND assignment.case_id = c.id
     LEFT JOIN organization_memberships active_assignee
       ON active_assignee.organization_id = ?
      AND active_assignee.account_id = CASE
        WHEN assignment.id IS NOT NULL THEN assignment.assigned_to_account_id
        ELSE c.assigned_to_account_id
      END
      AND active_assignee.status = 'active'
     WHERE c.id = ?`,
  ).bind(organizationId, organizationId, caseId).first<{ id: string | null; effective_assignee_id: string | null }>();

  if (membership.role === "case_worker") {
    if (assigneeAccountId !== account.id) {
      throw new PortalActionError("Osoba pomagająca może przejąć tylko nieprzypisaną sprawę dla siebie.", 403);
    }
    if (existing?.effective_assignee_id && existing.effective_assignee_id !== account.id) {
      throw new PortalActionError("Ta sprawa jest już przypisana do innej osoby.", 409);
    }
  }

  let assigneeName: string | null = null;
  if (assigneeAccountId) {
    const target = await db.prepare(
      `SELECT account.display_name
       FROM organization_memberships target_membership
       JOIN accounts account ON account.id = target_membership.account_id
       WHERE target_membership.organization_id = ? AND target_membership.account_id = ?
         AND target_membership.status = 'active' LIMIT 1`,
    ).bind(organizationId, assigneeAccountId).first<{ display_name: string }>();
    if (!target) throw new PortalActionError("Wybrana osoba nie należy już do tego zespołu.", 400);
    assigneeName = target.display_name;
  } else if (membership.role === "case_worker") {
    throw new PortalActionError("Osoba pomagająca nie może cofnąć przypisania sprawy.", 403);
  }

  const assignmentId = existing?.id ?? crypto.randomUUID();
  await db.batch([
    db.prepare(
      `INSERT INTO organization_case_assignments
        (id, organization_id, case_id, assigned_to_account_id, assigned_by_account_id)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (organization_id, case_id) DO UPDATE SET
         assigned_to_account_id = excluded.assigned_to_account_id,
         assigned_by_account_id = excluded.assigned_by_account_id,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(assignmentId, organizationId, caseId, assigneeAccountId, account.id),
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
    caseEventStatement(
      db,
      caseId,
      account.id,
      "system",
      assigneeAccountId ? "system.organization_case_assigned" : "system.organization_case_unassigned",
      assigneeAccountId ? `${membership.name} · ${assigneeName}` : membership.name,
    ),
  ]);
  await audit(db, account.id, assigneeAccountId ? "organization.case_assigned" : "organization.case_unassigned", current.profileId, assignmentId, {
    organizationId,
    caseId,
    assigneeAccountId: assigneeAccountId ?? "",
  });
  return getPortalCase(user, caseId);
}

export async function updatePortalCase(
  user: PortalUser,
  caseId: string,
  input: { title: string; status: string; priority: string; deadlineDate: string | null; deadlineBasis: string; institution: string; caseNumber: string; summary: string },
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const closedAt = input.status === "completed" || input.status === "archived" ? "CURRENT_TIMESTAMP" : "NULL";
  const db = portalDb();
  const normalizedBasis = input.deadlineBasis || null;
  const deadlineChanged = input.deadlineDate !== current.deadlineDate || normalizedBasis !== current.deadlineBasis;
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `UPDATE portal_cases SET title = ?, status = ?, priority = ?, deadline_date = ?, deadline_basis = ?,
        deadline_status = ?, deadline_source = ?, deadline_verified_at = ?, deadline_verified_by_account_id = ?,
        institution = ?, case_number = ?, summary = ?, assigned_to_account_id = COALESCE(assigned_to_account_id, ?),
        updated_at = CURRENT_TIMESTAMP, closed_at = ${closedAt}
       WHERE id = ?`,
    ).bind(
      input.title, input.status, input.priority, input.deadlineDate, normalizedBasis,
      deadlineChanged ? "unverified" : current.deadlineStatus,
      deadlineChanged ? null : current.deadlineSource,
      deadlineChanged ? null : current.deadlineVerifiedAt,
      deadlineChanged ? null : await deadlineVerifierAccountId(db, caseId),
      input.institution || null, input.caseNumber || null, input.summary, account.id, caseId,
    ),
    caseEventStatement(db, caseId, account.id, "status", "system.case_updated"),
  ];
  if (deadlineChanged) {
    statements.push(db.prepare(
      `UPDATE case_reminders SET status = 'done', completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
       WHERE case_id = ? AND status = 'active' AND source_key LIKE 'deadline.auto.%'`,
    ).bind(caseId));
    if (current.deadlineStatus === "verified") {
      statements.push(caseEventStatement(db, caseId, account.id, "deadline", "system.deadline_unverified"));
    }
  }
  await db.batch(statements);
  await audit(db, account.id, "case.updated", current.profileId, caseId, { status: input.status, priority: input.priority });
  return getPortalCase(user, caseId);
}

async function deadlineVerifierAccountId(db: D1Database, caseId: string) {
  const row = await db.prepare(
    "SELECT deadline_verified_by_account_id FROM portal_cases WHERE id = ?",
  ).bind(caseId).first<{ deadline_verified_by_account_id: string | null }>();
  return row?.deadline_verified_by_account_id ?? null;
}

const DEADLINE_REMINDER_TITLES: Record<string, string> = {
  "14d": "Automatycznie: termin za 14 dni",
  "7d": "Automatycznie: termin za 7 dni",
  "3d": "Automatycznie: termin za 3 dni",
  "1d": "Automatycznie: termin upływa jutro",
  "0d": "Automatycznie: termin upływa dzisiaj",
};

export async function verifyCaseDeadline(
  user: PortalUser,
  caseId: string,
  input: { deadlineDate: string; deadlineBasis: string; deadlineSource: DeadlineSource },
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  if (!isDeadlineSource(input.deadlineSource) || input.deadlineBasis.trim().length < 5) {
    throw new PortalActionError("Wskaż sprawdzone źródło i opisz podstawę terminu.", 400);
  }
  const daysLeft = verifiedDeadlineDays(input.deadlineDate, true);
  if (daysLeft === null) throw new PortalActionError("Podaj poprawną datę terminu.", 400);
  const changed = current.deadlineStatus !== "verified"
    || current.deadlineDate !== input.deadlineDate
    || current.deadlineBasis !== input.deadlineBasis
    || current.deadlineSource !== input.deadlineSource;
  const db = portalDb();
  const plan = deadlineReminderPlan(input.deadlineDate);
  const statements: D1PreparedStatement[] = [];

  if (changed) {
    statements.push(
      db.prepare(
        `UPDATE portal_cases SET deadline_date = ?, deadline_basis = ?, deadline_status = 'verified', deadline_source = ?,
          deadline_verified_at = CURRENT_TIMESTAMP, deadline_verified_by_account_id = ?, priority = ?,
          assigned_to_account_id = COALESCE(assigned_to_account_id, ?), updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).bind(
        input.deadlineDate,
        input.deadlineBasis,
        input.deadlineSource,
        account.id,
        keepHigherPriority(current.priority, priorityForVerifiedDeadline(daysLeft)),
        account.id,
        caseId,
      ),
      db.prepare(
        `UPDATE case_reminders SET status = 'done', completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
         WHERE case_id = ? AND status = 'active' AND source_key LIKE 'deadline.auto.%'`,
      ).bind(caseId),
    );
  }

  for (const reminder of plan) {
    const title = DEADLINE_REMINDER_TITLES[reminder.labelKey];
    if (!title) throw new Error(`Missing deadline reminder label: ${reminder.labelKey}`);
    statements.push(db.prepare(
      `INSERT OR IGNORE INTO case_reminders
        (id, case_id, source_key, title, remind_on, status, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
    ).bind(crypto.randomUUID(), caseId, reminder.sourceKey, title, reminder.remindOn, account.id));
  }

  if (changed) {
    statements.push(caseEventStatement(
      db,
      caseId,
      account.id,
      "deadline",
      "system.deadline_verified",
      input.deadlineDate,
    ));
  }
  if (statements.length) await db.batch(statements);
  if (changed) {
    await audit(db, account.id, "case.deadline_verified", current.profileId, caseId, {
      deadlineDate: input.deadlineDate,
      deadlineSource: input.deadlineSource,
      daysLeft: String(daysLeft),
      reminderCount: String(plan.length),
    });
  }
  return getPortalCase(user, caseId);
}

export async function addCaseTask(user: PortalUser, caseId: string, title: string, dueDate: string | null) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const id = crypto.randomUUID();
  const db = portalDb();
  await db.prepare(
    "INSERT INTO case_tasks (id, case_id, title, due_date, created_by_account_id, assigned_to_account_id) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(id, caseId, title, dueDate, account.id, account.id).run();
  await db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId).run();
  await caseEventStatement(db, caseId, account.id, "task", "system.task_added", title).run();
  await audit(db, account.id, "case.task_added", current.profileId, id);
  return getPortalCase(user, caseId);
}

export async function setCaseTaskStatus(user: PortalUser, caseId: string, taskId: string, status: "open" | "done") {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const completedAt = status === "done" ? "CURRENT_TIMESTAMP" : "NULL";
  const result = await db.prepare(
    `UPDATE case_tasks SET status = ?, completed_at = ${completedAt} WHERE id = ? AND case_id = ?`,
  ).bind(status, taskId, caseId).run();
  if (!result.meta.changes) throw new PortalActionError("Nie znaleziono zadania.", 404);
  await db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId).run();
  await caseEventStatement(db, caseId, account.id, "task", status === "done" ? "system.task_done" : "system.task_reopened").run();
  await audit(db, account.id, "case.task_status", current.profileId, taskId, { status });
  return getPortalCase(user, caseId);
}

export async function addCaseReminder(user: PortalUser, caseId: string, title: string, remindOn: string) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(
      "INSERT INTO case_reminders (id, case_id, title, remind_on, created_by_account_id) VALUES (?, ?, ?, ?, ?)",
    ).bind(id, caseId, title, remindOn, account.id),
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
    caseEventStatement(db, caseId, account.id, "reminder", "system.reminder_added", title),
  ]);
  await audit(db, account.id, "case.reminder_added", current.profileId, id, { remindOn });
  return getPortalCase(user, caseId);
}

export async function setCaseReminderStatus(user: PortalUser, caseId: string, reminderId: string, status: "active" | "done") {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const completedAt = status === "done" ? "CURRENT_TIMESTAMP" : "NULL";
  const result = await db.prepare(
    `UPDATE case_reminders SET status = ?, completed_at = ${completedAt} WHERE id = ? AND case_id = ?`,
  ).bind(status, reminderId, caseId).run();
  if (!result.meta.changes) throw new PortalActionError("Nie znaleziono przypomnienia.", 404);
  await caseEventStatement(db, caseId, account.id, "reminder", status === "done" ? "system.reminder_done" : "system.reminder_reopened").run();
  await audit(db, account.id, "case.reminder_status", current.profileId, reminderId, { status });
  return getPortalCase(user, caseId);
}

export async function addCaseRequirement(user: PortalUser, caseId: string, label: string) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const id = crypto.randomUUID();
  await db.prepare(
    "INSERT INTO case_document_requirements (id, case_id, label, created_by_account_id) VALUES (?, ?, ?, ?)",
  ).bind(id, caseId, label, account.id).run();
  await audit(db, account.id, "case.requirement_added", current.profileId, id);
  return getPortalCase(user, caseId);
}

export async function setCaseRequirementStatus(
  user: PortalUser,
  caseId: string,
  requirementId: string,
  status: "missing" | "requested" | "received" | "verified" | "not_applicable",
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const result = await db.prepare(
    "UPDATE case_document_requirements SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND case_id = ?",
  ).bind(status, requirementId, caseId).run();
  if (!result.meta.changes) throw new PortalActionError("Nie znaleziono pozycji checklisty.", 404);
  await caseEventStatement(db, caseId, account.id, "document", "system.requirement_updated").run();
  await audit(db, account.id, "case.requirement_status", current.profileId, requirementId, { status });
  return getPortalCase(user, caseId);
}

export async function addCaseEvent(
  user: PortalUser,
  caseId: string,
  input: { eventType: string; title: string; description: string; occurredAt: string },
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(
      `INSERT INTO case_events (id, case_id, event_type, title, description, occurred_at, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, caseId, input.eventType, input.title, input.description, input.occurredAt, account.id),
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
  ]);
  await audit(db, account.id, "case.event_added", current.profileId, id, { eventType: input.eventType });
  return getPortalCase(user, caseId);
}

const INTERVIEW_OPTION_VALUES = {
  yes_no_unknown: new Set(["yes", "no", "unknown"]),
  delivery: new Set(["personal", "post", "electronic", "representative", "unknown"]),
  procedure: new Set(["in_procedure", "not_in_procedure", "appeal", "return", "unknown"]),
  frequency: new Set(["once", "several", "ongoing", "unknown"]),
} as const;

const INTERVIEW_PLAN_TASK_LABELS: Record<string, string> = interviewPlanPl.tasks;
const INTERVIEW_PLAN_DOCUMENT_LABELS: Record<string, string> = interviewPlanPl.documents;

function validInterviewDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year <= 2200
    && parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function sanitizedInterviewSectionAnswers(
  definition: ReturnType<typeof interviewDefinition>,
  sectionKey: string,
  rawAnswers: Record<string, unknown>,
) {
  const section = definition.sections.find((candidate) => candidate.key === sectionKey);
  if (!section) throw new PortalActionError("Nie znaleziono wybranego bloku wywiadu.", 400);
  if (Object.keys(rawAnswers).length > section.questions.length) {
    throw new PortalActionError("Wywiad zawiera nieprawidłowe odpowiedzi.", 400);
  }
  const allowed = new Map(section.questions.map((question) => [question.key, question]));
  const sanitized: InterviewAnswers = {};
  for (const [key, rawValue] of Object.entries(rawAnswers)) {
    const question = allowed.get(key);
    if (!question || typeof rawValue !== "string") {
      throw new PortalActionError("Wywiad zawiera nieprawidłowe odpowiedzi.", 400);
    }
    const value = rawValue.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
    if (!value) {
      sanitized[key] = "";
      continue;
    }
    if (question.type === "date" && !validInterviewDate(value)) {
      throw new PortalActionError("Sprawdź daty wpisane w wywiadzie.", 400);
    }
    if (question.type === "select" && (!question.optionSet || !INTERVIEW_OPTION_VALUES[question.optionSet].has(value))) {
      throw new PortalActionError("Wybierz jedną z dostępnych odpowiedzi.", 400);
    }
    const maxLength = question.type === "textarea" ? question.maxLength ?? 3000 : question.maxLength ?? 300;
    if (value.length > maxLength) throw new PortalActionError("Jedna z odpowiedzi jest zbyt długa.", 400);
    sanitized[key] = value;
  }
  return { section, sanitized };
}

export async function saveCaseInterview(
  user: PortalUser,
  caseId: string,
  input: { sectionKey: string; answers: Record<string, unknown>; advance: boolean; complete: boolean },
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const selectedTemplate = interviewTemplateForCase({
    problemKey: current.problemKey,
    caseType: current.caseType,
    currentLocation: current.profile.currentLocation,
    protectionStatus: current.profile.protectionStatus,
  });
  const templateKey = current.interview?.templateKey ?? selectedTemplate;
  const definition = interviewDefinition(templateKey);
  const { section, sanitized } = sanitizedInterviewSectionAnswers(definition, input.sectionKey, input.answers);
  const merged: InterviewAnswers = { ...(current.interview?.answers ?? {}) };
  for (const [key, value] of Object.entries(sanitized)) {
    if (value) merged[key] = value;
    else delete merged[key];
  }
  const answers = pruneHiddenInterviewAnswers(definition, merged);
  const visibleCurrent = section.questions.filter((question) => isInterviewQuestionVisible(question, answers));
  const missingCurrent = visibleCurrent.filter((question) => question.required && !answers[question.key]?.trim()).map((question) => question.key);
  if (input.advance && missingCurrent.length) {
    throw new PortalActionError("Uzupełnij wymagane odpowiedzi w tym bloku albo wybierz „Nie wiem”.", 400);
  }
  const missingKeys = missingInterviewAnswers(definition, answers);
  if (input.complete && missingKeys.length) {
    throw new PortalActionError("Przed zakończeniem uzupełnij wymagane odpowiedzi we wszystkich blokach.", 400);
  }
  const urgentSignals = urgentInterviewSignals(definition, answers);
  const nextStepKeys = [
    ...(urgentSignals.length ? ["urgent_response"] : []),
    ...(missingKeys.length ? ["complete_missing_information"] : []),
    ...definition.nextStepKeys,
  ];
  const sectionIndex = definition.sections.findIndex((candidate) => candidate.key === section.key);
  const nextSection = input.advance && sectionIndex < definition.sections.length - 1
    ? definition.sections[sectionIndex + 1].key
    : section.key;
  const wasCompleted = current.interview?.status === "completed";
  const status: "draft" | "completed" = input.complete || (wasCompleted && missingKeys.length === 0) ? "completed" : "draft";
  const interviewId = current.interview?.id ?? crypto.randomUUID();
  const db = portalDb();
  const previousSignals = new Set(current.interview?.urgentSignals ?? []);
  const hasNewUrgentSignal = urgentSignals.some((key) => !previousSignals.has(key));
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO case_interviews
        (id, case_id, template_key, template_version, status, current_section, answers_json,
         missing_keys_json, next_step_keys_json, urgent_signals_json, created_by_account_id,
         updated_by_account_id, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE NULL END)
       ON CONFLICT(case_id) DO UPDATE SET
         template_key = excluded.template_key,
         template_version = excluded.template_version,
         status = excluded.status,
         current_section = excluded.current_section,
         answers_json = excluded.answers_json,
         missing_keys_json = excluded.missing_keys_json,
         next_step_keys_json = excluded.next_step_keys_json,
         urgent_signals_json = excluded.urgent_signals_json,
         updated_by_account_id = excluded.updated_by_account_id,
         updated_at = CURRENT_TIMESTAMP,
         completed_at = CASE WHEN excluded.status = 'completed' THEN COALESCE(case_interviews.completed_at, CURRENT_TIMESTAMP) ELSE NULL END`,
    ).bind(
      interviewId, caseId, templateKey, definition.version, status, nextSection,
      JSON.stringify(answers), JSON.stringify(missingKeys), JSON.stringify(nextStepKeys), JSON.stringify(urgentSignals),
      account.id, account.id, status,
    ),
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
  ];
  let createdTaskCount = 0;
  let createdRequirementCount = 0;
  if (status === "completed") {
    const workPlan = interviewWorkPlan(templateKey, answers, urgentSignals);
    const existingTaskSources = new Set(current.tasks.map((taskItem) => taskItem.sourceKey).filter(Boolean));
    const existingTaskTitles = new Map(current.tasks.map((taskItem) => [taskItem.title, taskItem]));
    for (const planTask of workPlan.tasks) {
      if (existingTaskSources.has(planTask.sourceKey)) continue;
      const title = INTERVIEW_PLAN_TASK_LABELS[planTask.key];
      if (!title) throw new Error(`Missing interview task label: ${planTask.key}`);
      const matchingTask = existingTaskTitles.get(title);
      if (matchingTask) {
        if (!matchingTask.sourceKey) {
          statements.push(db.prepare(
            "UPDATE OR IGNORE case_tasks SET source_key = ? WHERE id = ? AND case_id = ? AND source_key IS NULL",
          ).bind(planTask.sourceKey, matchingTask.id, caseId));
        }
        continue;
      }
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO case_tasks
          (id, case_id, source_key, title, status, due_date, created_by_account_id, assigned_to_account_id)
         VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`,
      ).bind(crypto.randomUUID(), caseId, planTask.sourceKey, title, planTask.dueDate, account.id, account.id));
      createdTaskCount += 1;
    }

    const existingRequirementKeys = new Set(current.requirements.map((item) => item.templateKey).filter(Boolean));
    const existingRequirementLabels = new Map(current.requirements.map((item) => [item.label, item]));
    for (const requirementKey of workPlan.requirementKeys) {
      if (existingRequirementKeys.has(requirementKey)) continue;
      const label = INTERVIEW_PLAN_DOCUMENT_LABELS[requirementKey];
      if (!label) throw new Error(`Missing interview document label: ${requirementKey}`);
      const matchingRequirement = existingRequirementLabels.get(label);
      if (matchingRequirement && !matchingRequirement.templateKey) {
        statements.push(db.prepare(
          "UPDATE OR IGNORE case_document_requirements SET template_key = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND case_id = ? AND template_key IS NULL",
        ).bind(requirementKey, matchingRequirement.id, caseId));
        continue;
      }
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO case_document_requirements
          (id, case_id, template_key, label, created_by_account_id)
         VALUES (?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), caseId, requirementKey, label, account.id));
      createdRequirementCount += 1;
    }
  }
  if (!current.interview) statements.push(caseEventStatement(db, caseId, account.id, "system", "system.interview_started"));
  if (status === "completed" && !wasCompleted) statements.push(caseEventStatement(db, caseId, account.id, "system", "system.interview_completed"));
  if (createdTaskCount + createdRequirementCount > 0) {
    statements.push(caseEventStatement(db, caseId, account.id, "system", "system.interview_plan_created"));
  }
  if (hasNewUrgentSignal) {
    statements.push(
      db.prepare("UPDATE portal_cases SET priority = 'critical', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
      caseEventStatement(db, caseId, account.id, "system", "system.interview_urgent_risk"),
    );
  }
  await db.batch(statements);
  await audit(db, account.id, status === "completed" ? "case.interview_completed" : "case.interview_saved", current.profileId, interviewId, {
    templateKey,
    sectionKey: section.key,
    urgentSignals: String(urgentSignals.length),
    createdTasks: String(createdTaskCount),
    createdRequirements: String(createdRequirementCount),
  });
  return getPortalCase(user, caseId);
}

export async function saveCaseModuleResult(
  user: PortalUser,
  caseId: string,
  input: { moduleType: string; title: string; summary: string; resultJson: string },
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const id = crypto.randomUUID();
  const db = portalDb();
  await db.batch([
    db.prepare(
      `INSERT INTO case_module_results
       (id, case_id, module_type, title, summary, result_json, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, caseId, input.moduleType, input.title, input.summary, input.resultJson, account.id),
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
    caseEventStatement(db, caseId, account.id, "system", "system.module_result_saved", input.title),
  ]);
  await audit(db, account.id, "case.module_result_saved", current.profileId, id, { moduleType: input.moduleType });
  return getPortalCase(user, caseId);
}

export async function registerCaseDocument(
  user: PortalUser,
  caseId: string,
  file: { documentId: string; objectKey: string; originalFilename: string; contentType: string; sizeBytes: number; digest: string; objectVersion: string; category: string; note: string; requirementId: string | null },
) {
  const current = await getPortalCase(user, caseId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  if (file.requirementId) {
    const requirement = await db.prepare(
      "SELECT id FROM case_document_requirements WHERE id = ? AND case_id = ?",
    ).bind(file.requirementId, caseId).first<{ id: string }>();
    if (!requirement) throw new PortalActionError("Nie znaleziono wybranej pozycji checklisty.", 404);
  }
  if (!/^[A-Za-z0-9-]{8,64}$/.test(file.documentId)) throw new PortalActionError("Nieprawidłowy identyfikator dokumentu.", 400);
  const documentId = file.documentId;
  const statements = [
    db.prepare(
      `INSERT INTO case_documents
       (id, case_id, profile_id, object_key, original_filename, content_type, size_bytes, digest, object_version,
        category, note, uploaded_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      documentId, caseId, current.profileId, file.objectKey, file.originalFilename, file.contentType,
      file.sizeBytes, file.digest, file.objectVersion, file.category, file.note, account.id,
    ),
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(caseId),
    caseEventStatement(db, caseId, account.id, "document", "system.document_uploaded", file.originalFilename),
  ];
  if (file.requirementId) {
    statements.push(db.prepare(
      `UPDATE case_document_requirements SET status = 'received', document_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND case_id = ?`,
    ).bind(documentId, file.requirementId, caseId));
  }
  await db.batch(statements);
  await audit(db, account.id, "case.document_uploaded", current.profileId, documentId, { category: file.category, contentType: file.contentType });
  return getPortalCase(user, caseId);
}

export async function caseDocumentRegistrationState(
  user: PortalUser,
  input: { caseId: string; documentId: string; objectKey: string },
): Promise<"registered" | "absent" | "conflict"> {
  await getPortalCase(user, input.caseId);
  const rows = await portalDb().prepare(
    `SELECT id, case_id, object_key FROM case_documents
     WHERE (id = ? OR object_key = ?) AND deleted_at IS NULL LIMIT 2`,
  ).bind(input.documentId, input.objectKey).all<{ id: string; case_id: string; object_key: string }>();
  if (rows.results.length === 0) return "absent";
  if (
    rows.results.length === 1
    && rows.results[0].id === input.documentId
    && rows.results[0].case_id === input.caseId
    && rows.results[0].object_key === input.objectKey
  ) return "registered";
  return "conflict";
}

export async function getCaseDocument(user: PortalUser, documentId: string): Promise<CaseDocumentRecord> {
  const { account, representative } = await ensureAccount(user);
  const db = portalDb();
  const document = await db.prepare(
    `SELECT id, case_id, profile_id, object_key, original_filename, content_type, size_bytes
     FROM case_documents WHERE id = ? AND deleted_at IS NULL`,
  ).bind(documentId).first<{
    id: string; case_id: string; profile_id: string; object_key: string; original_filename: string; content_type: string; size_bytes: number;
  }>();
  if (!document) throw new PortalActionError("Nie znaleziono dokumentu.", 404);
  if (!(await canAccessProfile(account, representative.id, document.profile_id))) throw new PortalActionError("Nie masz dostępu do tego dokumentu.", 403);
  return {
    id: document.id,
    caseId: document.case_id,
    profileId: document.profile_id,
    objectKey: document.object_key,
    originalFilename: document.original_filename,
    contentType: document.content_type,
    sizeBytes: document.size_bytes,
  };
}

type CaseAnalysisAdmissionRow = {
  status: string;
  provider: string;
  requested_by_account_id: string | null;
};

const CASE_ANALYSIS_RESTARTABLE_STATUSES = new Set(["pending", "ready", "needs_review", "failed", "unavailable"]);

async function currentCaseAnalysisAdmission(
  db: D1Database,
  documentId: string,
  caseId: string,
) {
  return db.prepare(
    `SELECT status, provider, requested_by_account_id
     FROM case_document_analyses
     WHERE document_id = ? AND case_id = ?`,
  ).bind(documentId, caseId).first<CaseAnalysisAdmissionRow>();
}

export async function claimCaseDocumentAnalysisAttempt(
  db: D1Database,
  documentId: string,
  caseId: string,
  requestedByAccountId: string,
): Promise<PrivateAiAnalysisAdmission> {
  const current = await currentCaseAnalysisAdmission(db, documentId, caseId);
  const active = current && activePrivateAiAnalysisAdmission({
    status: current.status,
    provider: current.provider,
    requestedByAccountId: current.requested_by_account_id,
  });
  if (active) return active;
  if (current && !CASE_ANALYSIS_RESTARTABLE_STATUSES.has(current.status)) {
    throw new PortalActionError("Nie można teraz rozpocząć analizy dokumentu.", 409);
  }

  const token = createPrivateAiWorkflowToken();
  const provider = privateAiProviderPhase(token, "pending");
  const analysisId = crypto.randomUUID();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await db.prepare(
      `INSERT INTO case_document_analyses
        (id, document_id, case_id, status, provider, requested_by_account_id)
       VALUES (?, ?, ?, 'processing', ?, ?)
       ON CONFLICT(document_id) DO UPDATE SET
         status = 'processing', provider = excluded.provider,
         requested_by_account_id = excluded.requested_by_account_id,
         failure_reason = '', analyzed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE case_document_analyses.status IN ('pending', 'ready', 'needs_review', 'failed', 'unavailable')`,
    ).bind(analysisId, documentId, caseId, provider, requestedByAccountId).run();
    if (Number(result.meta.changes ?? 0) === 1) {
      return { state: "started", token, provider, requestedByAccountId };
    }

    const winner = await currentCaseAnalysisAdmission(db, documentId, caseId);
    const existing = winner && activePrivateAiAnalysisAdmission({
      status: winner.status,
      provider: winner.provider,
      requestedByAccountId: winner.requested_by_account_id,
    });
    if (existing) return existing;
    if (!winner || !CASE_ANALYSIS_RESTARTABLE_STATUSES.has(winner.status)) break;
  }
  throw new PortalActionError("Nie można teraz rozpocząć analizy dokumentu.", 409);
}

export async function startCaseDocumentAnalysis(user: PortalUser, documentId: string) {
  const document = await getCaseDocument(user, documentId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const admission = await claimCaseDocumentAnalysisAttempt(db, document.id, document.caseId, account.id);
  if (admission.state === "started") {
    await audit(db, account.id, "case.document_analysis_started", document.profileId, document.id);
  }
  return { document, admission };
}

export async function completeCaseDocumentAnalysis(
  user: PortalUser,
  documentId: string,
  input: { provider: string; extractedObjectKey: string; extractedText: string; analysis: DocumentAnalysis },
) {
  const document = await getCaseDocument(user, documentId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const textPreview = input.extractedText.replace(/\s+/g, " ").trim().slice(0, 1_400);
  const result = await db.prepare(
    `UPDATE case_document_analyses SET
       status = 'needs_review', provider = ?, extracted_object_key = ?, detected_type = ?, detected_title = ?,
       authority = ?, case_number = ?, document_date = ?, deadline_text = ?, summary = ?, text_preview = ?,
       missing_page_warnings_json = ?, important_dates_json = ?, warnings_json = ?, failure_reason = '',
       analyzed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE document_id = ? AND case_id = ?`,
  ).bind(
    input.provider,
    input.extractedObjectKey,
    input.analysis.documentType,
    input.analysis.documentTitle,
    input.analysis.authority,
    input.analysis.caseNumber,
    input.analysis.documentDate,
    input.analysis.deadlineText,
    input.analysis.summary,
    textPreview,
    JSON.stringify(input.analysis.missingPageWarnings),
    JSON.stringify(input.analysis.importantDates),
    JSON.stringify(input.analysis.warnings),
    document.id,
    document.caseId,
  ).run();
  if (!result.meta.changes) throw new PortalActionError("Nie znaleziono rozpoczętej analizy dokumentu.", 409);
  await db.batch([
    db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(document.caseId),
    caseEventStatement(db, document.caseId, account.id, "system", "system.document_analyzed", document.originalFilename),
  ]);
  await audit(db, account.id, "case.document_analyzed", document.profileId, document.id, { provider: input.provider });
  return getPortalCase(user, document.caseId);
}

export async function failCaseDocumentAnalysis(
  user: PortalUser,
  documentId: string,
  status: "failed" | "unavailable",
  reason: string,
  expectedProvider?: string,
) {
  const document = await getCaseDocument(user, documentId);
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const statement = expectedProvider
    ? db.prepare(
        `UPDATE case_document_analyses SET status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
      ).bind(status, reason.slice(0, 500), document.id, document.caseId, expectedProvider)
    : db.prepare(
        `UPDATE case_document_analyses SET status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE document_id = ? AND case_id = ?`,
      ).bind(status, reason.slice(0, 500), document.id, document.caseId);
  await statement.run();
  await audit(db, account.id, `case.document_analysis_${status}`, document.profileId, document.id);
}

export async function getCaseDocumentAnalysisText(user: PortalUser, documentId: string) {
  const document = await getCaseDocument(user, documentId);
  const row = await portalDb().prepare(
    `SELECT extracted_object_key FROM case_document_analyses
     WHERE document_id = ? AND case_id = ? AND status IN ('ready', 'needs_review')`,
  ).bind(document.id, document.caseId).first<{ extracted_object_key: string | null }>();
  if (!row?.extracted_object_key) throw new PortalActionError("Rozpoznany tekst nie jest jeszcze dostępny.", 404);
  return { document, objectKey: row.extracted_object_key };
}

export async function canManageProfile(account: PortalAccount, profileId: string) {
  if (account.mode === "self") {
    const owned = await portalDb().prepare(
      `SELECT id FROM person_profiles
       WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL LIMIT 1`,
    ).bind(profileId, account.id).first<{ id: string }>();
    return Boolean(owned);
  }
  const verifiedEmail = account.emailVerified ? account.email : "";
  const row = await portalDb().prepare(
    `SELECT p.id FROM person_profiles p
     LEFT JOIN profile_email_access e ON e.profile_id = p.id AND e.email = ? COLLATE NOCASE
     WHERE p.id = ? AND p.deleted_at IS NULL
       AND (p.created_by_account_id = ? OR (e.status = 'active' AND e.role = 'owner'))
     LIMIT 1`,
  ).bind(verifiedEmail, profileId, account.id).first<{ id: string }>();
  return Boolean(row);
}

export async function createPersonProfile(
  user: PortalUser,
  input: {
    fullName: string;
    birthDate: string;
    nationality: string;
    identifierKind: string;
    identifierValue: string;
    currentLocation: Exclude<CurrentLocation, "unknown">;
    protectionStatus: Exclude<ProtectionStatus, "unknown">;
  },
) {
  const { account } = await ensureAccount(user);
  const db = portalDb();
  if (account.mode === "self") {
    const existing = await db.prepare(
      "SELECT id FROM person_profiles WHERE created_by_account_id = ? AND deleted_at IS NULL LIMIT 1",
    ).bind(account.id).first<{ id: string }>();
    if (existing) throw new PortalActionError("Konto osobiste może mieć tylko jeden własny profil.", 403);
  }
  const id = crypto.randomUUID();
  const procedureStage = input.protectionStatus === "in_procedure" ? "pending" : "unknown";
  await db.batch([
    db.prepare(
      `INSERT INTO person_profiles
        (id, full_name, birth_date, nationality, identifier_kind, identifier_value, procedure_stage,
         current_location, protection_status, context_updated_at, created_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)`,
    ).bind(
      id,
      input.fullName,
      input.birthDate,
      input.nationality,
      input.identifierKind,
      input.identifierValue,
      procedureStage,
      input.currentLocation,
      input.protectionStatus,
      account.id,
    ),
    db.prepare(
      `INSERT INTO profile_context_history
        (id, profile_id, current_location, protection_status, source, changed_by_account_id)
       VALUES (?, ?, ?, ?, 'onboarding', ?)`,
    ).bind(crypto.randomUUID(), id, input.currentLocation, input.protectionStatus, account.id),
  ]);
  await audit(db, account.id, "profile.created", id, id, {
    identifierKind: input.identifierKind,
    currentLocation: input.currentLocation,
    protectionStatus: input.protectionStatus,
  });
  return id;
}

export async function updateProfileContext(
  user: PortalUser,
  profileId: string,
  input: {
    currentLocation: Exclude<CurrentLocation, "unknown">;
    protectionStatus: Exclude<ProtectionStatus, "unknown">;
  },
) {
  const { account, representative } = await ensureAccount(user);
  if (!(await canAccessProfile(account, representative.id, profileId))) {
    throw new PortalActionError("Nie masz dostępu do sytuacji tej osoby.", 403);
  }
  const db = portalDb();
  const current = await db.prepare(
    "SELECT current_location, protection_status FROM person_profiles WHERE id = ? AND deleted_at IS NULL",
  ).bind(profileId).first<{ current_location: CurrentLocation; protection_status: ProtectionStatus }>();
  if (!current) throw new PortalActionError("Nie znaleziono profilu osoby.", 404);
  if (current.current_location === input.currentLocation && current.protection_status === input.protectionStatus) return;

  await db.batch([
    db.prepare(
      `UPDATE person_profiles
       SET current_location = ?, protection_status = ?, context_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).bind(input.currentLocation, input.protectionStatus, profileId),
    db.prepare(
      `INSERT INTO profile_context_history
        (id, profile_id, current_location, protection_status, source, changed_by_account_id)
       VALUES (?, ?, ?, ?, 'manual', ?)`,
    ).bind(crypto.randomUUID(), profileId, input.currentLocation, input.protectionStatus, account.id),
  ]);
  await audit(db, account.id, "profile.context_updated", profileId, profileId, {
    previousLocation: current.current_location,
    previousProtectionStatus: current.protection_status,
    currentLocation: input.currentLocation,
    protectionStatus: input.protectionStatus,
  });
}

export async function addEmailAccess(
  user: PortalUser,
  profileId: string,
  emailValue: string,
  role: "owner" | "helper",
) {
  const { account } = await ensureAccount(user);
  if (!(await canManageProfile(account, profileId))) throw new PortalActionError("Nie masz prawa nadawać dostępu do tego profilu.", 403);
  const db = portalDb();
  const email = normalizedEmail(emailValue);
  const existing = await db.prepare(
    "SELECT id FROM profile_email_access WHERE profile_id = ? AND email = ? COLLATE NOCASE",
  ).bind(profileId, email).first<{ id: string }>();
  const id = existing?.id ?? crypto.randomUUID();
  if (existing) {
    await db.prepare(
      "UPDATE profile_email_access SET role = ?, status = 'active', revoked_at = NULL WHERE id = ?",
    ).bind(role, id).run();
  } else {
    await db.prepare(
      "INSERT INTO profile_email_access (id, profile_id, email, role, invited_by_account_id) VALUES (?, ?, ?, ?, ?)",
    ).bind(id, profileId, email, role, account.id).run();
  }
  await audit(db, account.id, "access.email_added", profileId, id, { role });
  return id;
}

export async function addRepresentativeByCode(user: PortalUser, profileId: string, codeValue: string) {
  const { account, representative: ownRepresentative } = await ensureAccount(user);
  if (!(await canManageProfile(account, profileId))) throw new PortalActionError("Nie masz prawa nadawać dostępu do tego profilu.", 403);
  const db = portalDb();
  await ensureCodeLookupAllowed(db, account.id);

  const code = codeValue.trim().toUpperCase();
  const representative = await db.prepare(
    `SELECT r.id, r.account_id, r.account_code, a.display_name
     FROM representative_profiles r JOIN accounts a ON a.id = r.account_id
     WHERE r.account_code = ?
       AND EXISTS (
         SELECT 1 FROM account_roles ar
         WHERE ar.account_id = r.account_id
           AND ar.role IN ('helper', 'volunteer', 'lawyer', 'organization_staff', 'system_admin')
       )`,
  ).bind(code).first<RepresentativeRow>();
  await recordCodeLookup(db, account.id, Boolean(representative));
  if (!representative) throw new PortalActionError("Nie znaleziono pełnomocnika o takim account code.", 404);
  if (representative.id === ownRepresentative.id) throw new PortalActionError("Nie możesz nadać dostępu własnemu profilowi pełnomocnika.");

  const existing = await db.prepare(
    "SELECT id, status FROM profile_access_grants WHERE profile_id = ? AND representative_id = ?",
  ).bind(profileId, representative.id).first<{ id: string; status: string }>();
  const grantId = existing?.id ?? crypto.randomUUID();
  if (existing) {
    await db.prepare(
      `UPDATE profile_access_grants SET status = 'pending_document', granted_by_account_id = ?,
       authorization_document_id = NULL, activated_at = NULL, revoked_at = NULL WHERE id = ?`,
    ).bind(account.id, grantId).run();
  } else {
    await db.prepare(
      `INSERT INTO profile_access_grants
       (id, profile_id, representative_id, granted_by_account_id) VALUES (?, ?, ?, ?)`,
    ).bind(grantId, profileId, representative.id, account.id).run();
  }
  await audit(db, account.id, "access.code_pending", profileId, grantId, { codeSuffix: code.slice(-5) });
  return { grantId, representativeName: representative.display_name ?? "Pełnomocnik" };
}

export async function revokeAccess(user: PortalUser, profileId: string, accessId: string, accessType: "email" | "code") {
  const { account } = await ensureAccount(user);
  if (!(await canManageProfile(account, profileId))) throw new PortalActionError("Nie masz prawa odwołać tego dostępu.", 403);
  const db = portalDb();
  let result: D1Result;
  if (accessType === "email") {
    result = await db.prepare(
      "UPDATE profile_email_access SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND profile_id = ?",
    ).bind(accessId, profileId).run();
  } else {
    result = await db.prepare(
      "UPDATE profile_access_grants SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND profile_id = ?",
    ).bind(accessId, profileId).run();
  }
  if (!result.meta.changes) throw new PortalActionError("Nie znaleziono wskazanego dostępu.", 404);
  await audit(db, account.id, `access.${accessType}_revoked`, profileId, accessId);
}

export async function rotateAccountCode(user: PortalUser) {
  const { account, representative } = await ensureAccount(user);
  if (account.mode !== "helper") throw new PortalActionError("Konto osobiste nie ma kodu pomocnika.", 403);
  const db = portalDb();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const nextCode = makeAccountCode();
    try {
      await db.prepare(
        "UPDATE representative_profiles SET account_code = ?, code_rotated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).bind(nextCode, representative.id).run();
      await audit(db, account.id, "representative.code_rotated", null, representative.id);
      return nextCode;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
  throw new Error("Nie udało się zmienić account code.");
}

export async function activateGrantWithDocument(
  user: PortalUser,
  grantId: string,
  file: { objectKey: string; originalFilename: string; contentType: string; sizeBytes: number },
) {
  const { account } = await ensureAccount(user);
  const db = portalDb();
  const grant = await db.prepare(
    "SELECT id, profile_id, status FROM profile_access_grants WHERE id = ? AND granted_by_account_id = ?",
  ).bind(grantId, account.id).first<{ id: string; profile_id: string; status: string }>();
  if (!grant || grant.status !== "pending_document") throw new PortalActionError("Nie znaleziono oczekującego upoważnienia.", 404);
  if (!(await canManageProfile(account, grant.profile_id))) throw new PortalActionError("Nie masz prawa aktywować tego dostępu.", 403);

  const documentId = crypto.randomUUID();
  await db.batch([
    db.prepare(
      `INSERT INTO authorization_documents
       (id, profile_id, grant_id, object_key, original_filename, content_type, size_bytes, uploaded_by_account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(documentId, grant.profile_id, grant.id, file.objectKey, file.originalFilename, file.contentType, file.sizeBytes, account.id),
    db.prepare(
      `UPDATE profile_access_grants SET status = 'active', authorization_document_id = ?,
       activated_at = CURRENT_TIMESTAMP, revoked_at = NULL WHERE id = ?`,
    ).bind(documentId, grant.id),
    db.prepare(
      "INSERT INTO audit_events (id, profile_id, actor_account_id, action, target_id, metadata_json) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), grant.profile_id, account.id, "access.code_activated", grant.id, JSON.stringify({ contentType: file.contentType })),
  ]);
  return grant.profile_id;
}

import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  authUserId: text("auth_user_id"),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("accounts_auth_user_unique").on(table.authUserId),
  uniqueIndex("accounts_email_unique").on(table.email),
]);

export const accountRoles = sqliteTable("account_roles", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  role: text("role").notNull(),
  source: text("source").notNull().default("self"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("account_role_unique").on(table.accountId, table.role),
  index("account_role_lookup_idx").on(table.role, table.accountId),
  check("account_role_check", sql`${table.role} IN ('applicant', 'helper', 'volunteer', 'lawyer', 'organization_staff', 'system_admin')`),
  check("account_role_source_check", sql`${table.source} IN ('self', 'organization', 'admin')`),
]);

export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  kind: text("kind").notNull().default("foundation"),
  status: text("status").notNull().default("active"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("organization_slug_unique").on(table.slug),
  check("organization_kind_check", sql`${table.kind} IN ('foundation', 'ngo', 'law_office', 'volunteer_group', 'other')`),
  check("organization_status_check", sql`${table.status} IN ('active', 'suspended', 'archived')`),
]);

export const organizationMemberships = sqliteTable("organization_memberships", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organizations.id),
  accountId: text("account_id").notNull().references(() => accounts.id),
  role: text("role").notNull(),
  status: text("status").notNull().default("active"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("organization_member_unique").on(table.organizationId, table.accountId),
  index("organization_member_account_idx").on(table.accountId, table.status),
  check("organization_member_role_check", sql`${table.role} IN ('owner', 'admin', 'lawyer', 'volunteer', 'case_worker', 'viewer')`),
  check("organization_member_status_check", sql`${table.status} IN ('active', 'suspended', 'revoked')`),
]);

export const representativeProfiles = sqliteTable("representative_profiles", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  accountCode: text("account_code").notNull(),
  organizationName: text("organization_name"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  codeRotatedAt: text("code_rotated_at"),
}, (table) => [
  uniqueIndex("representative_account_unique").on(table.accountId),
  uniqueIndex("representative_code_unique").on(table.accountCode),
]);

export const personProfiles = sqliteTable("person_profiles", {
  id: text("id").primaryKey(),
  fullName: text("full_name").notNull(),
  birthDate: text("birth_date").notNull(),
  nationality: text("nationality").notNull(),
  identifierKind: text("identifier_kind").notNull(),
  identifierValue: text("identifier_value").notNull(),
  procedureStage: text("procedure_stage").notNull().default("unknown"),
  currentLocation: text("current_location").notNull().default("unknown"),
  protectionStatus: text("protection_status").notNull().default("unknown"),
  contextUpdatedAt: text("context_updated_at"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  deletedAt: text("deleted_at"),
}, (table) => [
  index("profile_creator_idx").on(table.createdByAccountId, table.deletedAt),
  check("profile_current_location_check", sql`${table.currentLocation} IN ('unknown', 'at_liberty', 'detained')`),
  check("profile_protection_status_check", sql`${table.protectionStatus} IN ('unknown', 'in_procedure', 'not_in_procedure')`),
]);

export const organizationProfileAccess = sqliteTable("organization_profile_access", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organizations.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  grantedByAccountId: text("granted_by_account_id").notNull().references(() => accounts.id),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("organization_profile_unique").on(table.organizationId, table.profileId),
  index("organization_profile_org_idx").on(table.organizationId, table.status),
  index("organization_profile_profile_idx").on(table.profileId, table.status),
  check("organization_profile_status_check", sql`${table.status} IN ('active', 'revoked')`),
]);

export const profileContextHistory = sqliteTable("profile_context_history", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  currentLocation: text("current_location").notNull(),
  protectionStatus: text("protection_status").notNull(),
  source: text("source").notNull().default("manual"),
  changedByAccountId: text("changed_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("profile_context_history_idx").on(table.profileId, table.createdAt),
  check("profile_context_location_check", sql`${table.currentLocation} IN ('at_liberty', 'detained')`),
  check("profile_context_protection_check", sql`${table.protectionStatus} IN ('in_procedure', 'not_in_procedure')`),
  check("profile_context_source_check", sql`${table.source} IN ('onboarding', 'manual')`),
]);

export const profileIntakes = sqliteTable("profile_intakes", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  currentLocation: text("current_location").notNull(),
  protectionStatus: text("protection_status").notNull(),
  knownDeadline: text("known_deadline"),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("processing"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("profile_intake_profile_idx").on(table.profileId, table.createdAt),
  check("profile_intake_location_check", sql`${table.currentLocation} IN ('at_liberty', 'detained')`),
  check("profile_intake_protection_check", sql`${table.protectionStatus} IN ('in_procedure', 'not_in_procedure')`),
  check("profile_intake_status_check", sql`${table.status} IN ('processing', 'completed', 'failed')`),
]);

export const profileIntakeItems = sqliteTable("profile_intake_items", {
  id: text("id").primaryKey(),
  intakeId: text("intake_id").notNull().references(() => profileIntakes.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  problemKey: text("problem_key").notNull(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  priority: text("priority").notNull(),
  reusedExisting: integer("reused_existing", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("profile_intake_problem_unique").on(table.intakeId, table.problemKey),
  index("profile_intake_item_problem_idx").on(table.profileId, table.problemKey, table.createdAt),
  check("profile_intake_item_priority_check", sql`${table.priority} IN ('critical', 'urgent', 'normal', 'low')`),
]);

export const profileProblemCases = sqliteTable("profile_problem_cases", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  problemKey: text("problem_key").notNull(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("profile_problem_unique").on(table.profileId, table.problemKey),
  index("profile_problem_case_idx").on(table.caseId),
]);

export const portalCases = sqliteTable("portal_cases", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  caseType: text("case_type").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull().default("new"),
  priority: text("priority").notNull().default("normal"),
  deadlineDate: text("deadline_date"),
  deadlineBasis: text("deadline_basis"),
  deadlineStatus: text("deadline_status").notNull().default("unverified"),
  deadlineSource: text("deadline_source"),
  deadlineVerifiedAt: text("deadline_verified_at"),
  deadlineVerifiedByAccountId: text("deadline_verified_by_account_id").references(() => accounts.id),
  institution: text("institution"),
  caseNumber: text("case_number"),
  summary: text("summary").notNull().default(""),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  assignedToAccountId: text("assigned_to_account_id").references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  closedAt: text("closed_at"),
}, (table) => [
  index("case_profile_status_idx").on(table.profileId, table.status),
  index("case_deadline_status_idx").on(table.deadlineDate, table.status),
  index("case_verified_deadline_idx").on(table.deadlineStatus, table.deadlineDate, table.status),
  index("case_assignee_idx").on(table.assignedToAccountId, table.status),
  check("portal_case_status_check", sql`${table.status} IN ('new', 'active', 'waiting_person', 'waiting_authority', 'needs_lawyer', 'completed', 'archived')`),
  check("portal_case_priority_check", sql`${table.priority} IN ('critical', 'urgent', 'normal', 'low')`),
  check("portal_case_deadline_status_check", sql`${table.deadlineStatus} IN ('unverified', 'verified')`),
  check("portal_case_deadline_source_check", sql`${table.deadlineSource} IS NULL OR ${table.deadlineSource} IN ('instruction', 'delivery_proof', 'court_order', 'official_letter', 'representative_confirmation', 'other')`),
]);

export const organizationCaseAssignments = sqliteTable("organization_case_assignments", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organizations.id),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  assignedToAccountId: text("assigned_to_account_id").references(() => accounts.id),
  assignedByAccountId: text("assigned_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("organization_case_assignment_unique").on(table.organizationId, table.caseId),
  index("organization_case_assignment_queue_idx").on(table.organizationId, table.assignedToAccountId, table.updatedAt),
  index("organization_case_assignment_case_idx").on(table.caseId, table.organizationId),
]);

export const caseTasks = sqliteTable("case_tasks", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  sourceKey: text("source_key"),
  title: text("title").notNull(),
  status: text("status").notNull().default("open"),
  dueDate: text("due_date"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  assignedToAccountId: text("assigned_to_account_id").references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text("completed_at"),
}, (table) => [
  index("task_case_status_idx").on(table.caseId, table.status),
  index("task_due_status_idx").on(table.dueDate, table.status),
  uniqueIndex("case_task_source_unique").on(table.caseId, table.sourceKey).where(sql`${table.sourceKey} IS NOT NULL`),
  check("case_task_status_check", sql`${table.status} IN ('open', 'done')`),
]);

export const caseDocuments = sqliteTable("case_documents", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  objectKey: text("object_key").notNull(),
  originalFilename: text("original_filename").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  digest: text("digest").notNull().default(""),
  objectVersion: text("object_version").notNull().default(""),
  category: text("category").notNull().default("other"),
  note: text("note").notNull().default(""),
  uploadedByAccountId: text("uploaded_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  deletedAt: text("deleted_at"),
}, (table) => [
  uniqueIndex("case_document_object_key_unique").on(table.objectKey),
  index("case_document_case_idx").on(table.caseId, table.deletedAt, table.createdAt),
  check("case_document_category_check", sql`${table.category} IN ('decision', 'letter', 'identity', 'evidence', 'medical', 'other')`),
]);

export const caseDocumentAnalyses = sqliteTable("case_document_analyses", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => caseDocuments.id),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  status: text("status").notNull().default("pending"),
  provider: text("provider").notNull().default(""),
  extractedObjectKey: text("extracted_object_key"),
  extractedObjectVersion: text("extracted_object_version"),
  extractedDigest: text("extracted_digest"),
  detectedType: text("detected_type").notNull().default(""),
  detectedTitle: text("detected_title").notNull().default(""),
  authority: text("authority").notNull().default(""),
  caseNumber: text("case_number").notNull().default(""),
  documentDate: text("document_date"),
  deadlineText: text("deadline_text").notNull().default(""),
  summary: text("summary").notNull().default(""),
  textPreview: text("text_preview").notNull().default(""),
  missingPageWarningsJson: text("missing_page_warnings_json").notNull().default("[]"),
  importantDatesJson: text("important_dates_json").notNull().default("[]"),
  warningsJson: text("warnings_json").notNull().default("[]"),
  failureReason: text("failure_reason").notNull().default(""),
  requestedByAccountId: text("requested_by_account_id").notNull().references(() => accounts.id),
  analyzedAt: text("analyzed_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("case_document_analysis_document_unique").on(table.documentId),
  index("case_document_analysis_case_idx").on(table.caseId, table.status),
  check("case_document_analysis_status_check", sql`${table.status} IN ('pending', 'processing', 'ready', 'needs_review', 'failed', 'unavailable')`),
]);

export const privateAiAnalysisAttempts = sqliteTable("private_ai_analysis_attempts", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  documentId: text("document_id").notNull(),
  workflowToken: text("workflow_token").notNull(),
  operation: text("operation").notNull(),
  attemptNumber: integer("attempt_number").notNull(),
  jobId: text("job_id").notNull(),
  attemptId: text("attempt_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  manifestId: text("manifest_id").notNull().default(""),
  inputDigest: text("input_digest").notNull().default(""),
  sourceDigest: text("source_digest").notNull().default(""),
  sourceVersionId: text("source_version_id").notNull().default(""),
  status: text("status").notNull().default("active"),
  errorCode: text("error_code").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("private_ai_attempt_identity_unique").on(table.attemptId),
  uniqueIndex("private_ai_attempt_idempotency_unique").on(table.idempotencyKey),
  uniqueIndex("private_ai_attempt_number_unique")
    .on(table.kind, table.documentId, table.workflowToken, table.operation, table.attemptNumber),
  index("private_ai_attempt_active_idx")
    .on(table.kind, table.documentId, table.workflowToken, table.operation, table.status, table.attemptNumber),
  check("private_ai_attempt_kind_check", sql`${table.kind} IN ('case', 'v118')`),
  check("private_ai_attempt_operation_check", sql`${table.operation} IN ('ocr-layout', 'extract-facts')`),
  check("private_ai_attempt_number_check", sql`${table.attemptNumber} >= 1`),
  check("private_ai_attempt_status_check", sql`${table.status} IN ('active', 'retryable_terminal', 'published', 'failed')`),
]);

export const privateAiAnalysisReceipts = sqliteTable("private_ai_analysis_receipts", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  documentId: text("document_id").notNull(),
  workflowToken: text("workflow_token").notNull(),
  operation: text("operation").notNull(),
  attemptNumber: integer("attempt_number").notNull(),
  jobId: text("job_id").notNull(),
  attemptId: text("attempt_id").notNull(),
  manifestId: text("manifest_id").notNull(),
  inputDigest: text("input_digest").notNull(),
  resultDigest: text("result_digest").notNull(),
  sourceDigest: text("source_digest").notNull(),
  sourceVersionId: text("source_version_id").notNull(),
  claimsJson: text("claims_json").notNull(),
  unknownsJson: text("unknowns_json").notNull(),
  extractedObjectKey: text("extracted_object_key"),
  extractedObjectVersion: text("extracted_object_version"),
  extractedDigest: text("extracted_digest"),
  publishedAt: text("published_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  ackStartedAt: text("ack_started_at"),
  ackAttempts: integer("ack_attempts").notNull().default(0),
  ackLastError: text("ack_last_error").notNull().default(""),
  ackTerminalAt: text("ack_terminal_at"),
  ackTerminalCode: text("ack_terminal_code").notNull().default(""),
  ackedAt: text("acked_at"),
}, (table) => [
  uniqueIndex("private_ai_receipt_job_unique").on(table.jobId),
  uniqueIndex("private_ai_receipt_operation_unique")
    .on(table.kind, table.documentId, table.workflowToken, table.operation),
  index("private_ai_receipt_document_idx").on(table.kind, table.documentId, table.publishedAt),
  index("private_ai_receipt_ack_pending_idx")
    .on(table.ackedAt, table.ackTerminalAt, table.publishedAt, table.ackAttempts),
  check("private_ai_receipt_kind_check", sql`${table.kind} IN ('case', 'v118')`),
  check("private_ai_receipt_operation_check", sql`${table.operation} IN ('ocr-layout', 'extract-facts')`),
  check("private_ai_receipt_attempt_number_check", sql`${table.attemptNumber} >= 1`),
]);

export const privateAiR2CleanupOutbox = sqliteTable("private_ai_r2_cleanup_outbox", {
  id: text("id").primaryKey(),
  objectKey: text("object_key").notNull(),
  kind: text("kind").notNull(),
  documentId: text("document_id").notNull(),
  workflowToken: text("workflow_token").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text("completed_at"),
}, (table) => [
  uniqueIndex("private_ai_r2_cleanup_object_unique").on(table.objectKey),
  index("private_ai_r2_cleanup_pending_idx").on(table.status, table.attempts, table.createdAt),
  check("private_ai_r2_cleanup_kind_check", sql`${table.kind} IN ('case', 'v118')`),
  check("private_ai_r2_cleanup_status_check", sql`${table.status} IN ('pending', 'done')`),
]);

export const caseDocumentRequirements = sqliteTable("case_document_requirements", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  templateKey: text("template_key"),
  label: text("label").notNull().default(""),
  status: text("status").notNull().default("missing"),
  documentId: text("document_id").references(() => caseDocuments.id),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("case_requirement_case_idx").on(table.caseId, table.status),
  uniqueIndex("case_requirement_template_unique").on(table.caseId, table.templateKey).where(sql`${table.templateKey} IS NOT NULL`),
  check("case_requirement_status_check", sql`${table.status} IN ('missing', 'requested', 'received', 'verified', 'not_applicable')`),
]);

export const caseReminders = sqliteTable("case_reminders", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  sourceKey: text("source_key"),
  title: text("title").notNull(),
  remindOn: text("remind_on").notNull(),
  status: text("status").notNull().default("active"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text("completed_at"),
}, (table) => [
  index("case_reminder_due_idx").on(table.status, table.remindOn),
  index("case_reminder_case_idx").on(table.caseId, table.status),
  uniqueIndex("case_reminder_source_unique").on(table.caseId, table.sourceKey).where(sql`${table.sourceKey} IS NOT NULL`),
  check("case_reminder_status_check", sql`${table.status} IN ('active', 'done')`),
]);

export const accountNotifications = sqliteTable("account_notifications", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  sourceKey: text("source_key").notNull(),
  kind: text("kind").notNull(),
  dueOn: text("due_on"),
  readAt: text("read_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("account_notification_source_unique").on(table.accountId, table.sourceKey),
  index("account_notification_inbox_idx").on(table.accountId, table.readAt, table.createdAt),
  index("account_notification_case_idx").on(table.caseId, table.createdAt),
  check("account_notification_kind_check", sql`${table.kind} IN ('reminder_due', 'task_due', 'deadline_unverified')`),
]);

export const caseEvents = sqliteTable("case_events", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  eventType: text("event_type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  occurredAt: text("occurred_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("case_event_case_idx").on(table.caseId, table.occurredAt),
  check("case_event_type_check", sql`${table.eventType} IN ('note', 'contact', 'document', 'deadline', 'status', 'task', 'reminder', 'system')`),
]);

export const caseModuleResults = sqliteTable("case_module_results", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  moduleType: text("module_type").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  resultJson: text("result_json").notNull(),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("case_module_result_case_idx").on(table.caseId, table.createdAt),
  check("case_module_result_type_check", sql`${table.moduleType} IN ('payments', 'negative_decision', 'detention', 'complex', 'correspondence')`),
]);

export const caseInterviews = sqliteTable("case_interviews", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => portalCases.id),
  templateKey: text("template_key").notNull(),
  templateVersion: integer("template_version").notNull().default(1),
  status: text("status").notNull().default("draft"),
  currentSection: text("current_section").notNull(),
  answersJson: text("answers_json").notNull().default("{}"),
  missingKeysJson: text("missing_keys_json").notNull().default("[]"),
  nextStepKeysJson: text("next_step_keys_json").notNull().default("[]"),
  urgentSignalsJson: text("urgent_signals_json").notNull().default("[]"),
  createdByAccountId: text("created_by_account_id").notNull().references(() => accounts.id),
  updatedByAccountId: text("updated_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text("completed_at"),
}, (table) => [
  uniqueIndex("case_interview_case_unique").on(table.caseId),
  index("case_interview_status_idx").on(table.status, table.updatedAt),
  check("case_interview_status_check", sql`${table.status} IN ('draft', 'completed')`),
  check("case_interview_template_check", sql`${table.templateKey} IN ('negative_decision', 'detention', 'deportation', 'asylum_access', 'health', 'safety', 'housing', 'payments', 'documents', 'correspondence', 'general')`),
]);

export const profileEmailAccess = sqliteTable("profile_email_access", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  email: text("email").notNull(),
  role: text("role").notNull(),
  status: text("status").notNull().default("active"),
  invitedByAccountId: text("invited_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("profile_email_unique").on(table.profileId, table.email),
  index("profile_email_idx").on(table.email, table.status),
  check("profile_email_role_check", sql`${table.role} IN ('owner', 'helper')`),
  check("profile_email_status_check", sql`${table.status} IN ('active', 'revoked')`),
]);

export const profileAccessGrants = sqliteTable("profile_access_grants", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  representativeId: text("representative_id").notNull().references(() => representativeProfiles.id),
  grantedByAccountId: text("granted_by_account_id").notNull().references(() => accounts.id),
  status: text("status").notNull().default("pending_document"),
  authorizationDocumentId: text("authorization_document_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  activatedAt: text("activated_at"),
  revokedAt: text("revoked_at"),
}, (table) => [
  uniqueIndex("profile_representative_unique").on(table.profileId, table.representativeId),
  index("grant_representative_idx").on(table.representativeId, table.status),
  check("profile_grant_status_check", sql`${table.status} IN ('pending_document', 'active', 'revoked')`),
]);

export const authorizationDocuments = sqliteTable("authorization_documents", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => personProfiles.id),
  grantId: text("grant_id").notNull().references(() => profileAccessGrants.id),
  objectKey: text("object_key").notNull(),
  originalFilename: text("original_filename").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  uploadedByAccountId: text("uploaded_by_account_id").notNull().references(() => accounts.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("authorization_object_key_unique").on(table.objectKey)]);

export const auditEvents = sqliteTable("audit_events", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").references(() => personProfiles.id),
  actorAccountId: text("actor_account_id").notNull().references(() => accounts.id),
  action: text("action").notNull(),
  targetId: text("target_id"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("audit_profile_idx").on(table.profileId, table.createdAt)]);

export const codeLookupAttempts = sqliteTable("code_lookup_attempts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  success: integer("success", { mode: "boolean" }).notNull().default(false),
  attemptedAt: text("attempted_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("code_attempt_idx").on(table.accountId, table.attemptedAt)]);

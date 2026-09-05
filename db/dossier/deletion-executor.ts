import { canonicalJson, sha256Hex } from "../../lib/server/crypto/canonical";

const MAX_ATTEMPTS = 6;
const REQUEST_LEASE_MS = 15 * 60_000;
const ITEM_LEASE_MS = 5 * 60_000;

function opaqueId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

export type ClaimedDeletion = {
  id: string;
  dossierId: string;
  accountId: string;
  intakeId: string;
  revision: number;
  attemptCount: number;
  leaseOwner: string;
  approvalActionId: string;
};

export type DeletionItem = {
  id: string;
  resourceKind: "r2_source" | "r2_derivative" | "r2_export" | "d1_dossier";
  resourceId: string;
  storageKey: string | null;
  multipartUploadId: string | null;
  status: string;
  attemptCount: number;
  leaseOwner: string | null;
};

function sqliteDelayModifier(milliseconds: number) {
  return `+${Math.max(0, Math.ceil(milliseconds / 1_000))} seconds`;
}

export async function claimDeletionExecution(
  db: D1Database,
  requestId: string,
  workerId: string,
): Promise<ClaimedDeletion | null> {
  const claimed = await db.prepare(`UPDATE dossier_deletion_requests
    SET execution_status = 'processing', attempt_count = attempt_count + 1,
      lease_owner = ?, lease_expires_at = datetime(CURRENT_TIMESTAMP, ?), next_attempt_at = NULL,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'executing' AND attempt_count < ?
      AND (
        (execution_status = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= CURRENT_TIMESTAMP))
        OR (execution_status = 'processing' AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP))
      )`
  ).bind(workerId, sqliteDelayModifier(REQUEST_LEASE_MS), requestId, MAX_ATTEMPTS).run();
  if (!Number(claimed.meta.changes ?? 0)) return null;
  const row = await db.prepare(`SELECT request.id, request.dossier_id,
      request.requested_by_account_id, request.revision, request.attempt_count,
      request.lease_owner, request.approval_action_id, dossier.intake_id
    FROM dossier_deletion_requests request
    JOIN dossiers dossier ON dossier.id = request.dossier_id
    WHERE request.id = ? AND request.status = 'executing'
      AND request.execution_status = 'processing' AND request.lease_owner = ?
      AND dossier.status = 'deletion_pending'`
  ).bind(requestId, workerId).first<{
    id: string;
    dossier_id: string;
    requested_by_account_id: string;
    revision: number;
    attempt_count: number;
    lease_owner: string;
    approval_action_id: string;
    intake_id: string;
  }>();
  if (!row) return null;
  return {
    id: row.id,
    dossierId: row.dossier_id,
    accountId: row.requested_by_account_id,
    intakeId: row.intake_id,
    revision: Number(row.revision),
    attemptCount: Number(row.attempt_count),
    leaseOwner: row.lease_owner,
    approvalActionId: row.approval_action_id,
  };
}

export async function deletionRequestState(db: D1Database, requestId: string) {
  return db.prepare(`SELECT status, execution_status, attempt_count, lease_expires_at,
      next_attempt_at FROM dossier_deletion_requests WHERE id = ?`
  ).bind(requestId).first<{
    status: string;
    execution_status: string;
    attempt_count: number;
    lease_expires_at: string | null;
    next_attempt_at: string | null;
  }>();
}

export async function activeLegalHold(db: D1Database, dossierId: string) {
  return Boolean(await db.prepare(`SELECT id FROM dossier_legal_holds
    WHERE dossier_id = ? AND status = 'active' LIMIT 1`
  ).bind(dossierId).first<{ id: string }>());
}

export async function blockDeletionForLegalHold(db: D1Database, job: ClaimedDeletion) {
  await db.batch([
    db.prepare(`UPDATE dossier_deletion_items
      SET status = 'retained_hold', failure_code = 'LEGAL_HOLD_ACTIVE',
        lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL
      WHERE deletion_request_id = ? AND status IN ('pending','failed')`
    ).bind(job.id),
    db.prepare(`UPDATE dossier_deletion_requests
      SET status = 'blocked_legal_hold', execution_status = 'manual_required',
        failure_code = 'LEGAL_HOLD_ACTIVE', lease_owner = NULL,
        lease_expires_at = NULL, next_attempt_at = NULL,
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'executing' AND execution_status = 'processing'
        AND lease_owner = ?`
    ).bind(job.id, job.leaseOwner),
  ]);
}

export async function r2DeletionItems(db: D1Database, requestId: string) {
  const rows = await db.prepare(`SELECT id, resource_kind, resource_id, storage_key,
      multipart_upload_id, status, attempt_count, lease_owner
    FROM dossier_deletion_items
    WHERE deletion_request_id = ? AND resource_kind IN ('r2_source','r2_derivative','r2_export')
    ORDER BY CASE resource_kind WHEN 'r2_source' THEN 0 WHEN 'r2_derivative' THEN 1 ELSE 2 END,
      resource_id`
  ).bind(requestId).all<{
    id: string;
    resource_kind: DeletionItem["resourceKind"];
    resource_id: string;
    storage_key: string | null;
    multipart_upload_id: string | null;
    status: string;
    attempt_count: number;
    lease_owner: string | null;
  }>();
  return rows.results.map((row): DeletionItem => ({
    id: row.id,
    resourceKind: row.resource_kind,
    resourceId: row.resource_id,
    storageKey: row.storage_key,
    multipartUploadId: row.multipart_upload_id,
    status: row.status,
    attemptCount: Number(row.attempt_count),
    leaseOwner: row.lease_owner,
  }));
}

export async function d1DeletionItem(db: D1Database, requestId: string) {
  const row = await db.prepare(`SELECT id, resource_kind, resource_id, storage_key,
      multipart_upload_id, status, attempt_count, lease_owner
    FROM dossier_deletion_items
    WHERE deletion_request_id = ? AND resource_kind = 'd1_dossier' LIMIT 1`
  ).bind(requestId).first<{
    id: string;
    resource_kind: DeletionItem["resourceKind"];
    resource_id: string;
    storage_key: string | null;
    multipart_upload_id: string | null;
    status: string;
    attempt_count: number;
    lease_owner: string | null;
  }>();
  return row ? {
    id: row.id,
    resourceKind: row.resource_kind,
    resourceId: row.resource_id,
    storageKey: row.storage_key,
    multipartUploadId: row.multipart_upload_id,
    status: row.status,
    attemptCount: Number(row.attempt_count),
    leaseOwner: row.lease_owner,
  } satisfies DeletionItem : null;
}

export async function claimDeletionItem(
  db: D1Database,
  requestId: string,
  itemId: string,
  leaseOwner: string,
): Promise<DeletionItem | null> {
  const result = await db.prepare(`UPDATE dossier_deletion_items
    SET attempt_count = attempt_count + 1, lease_owner = ?,
      lease_expires_at = datetime(CURRENT_TIMESTAMP, ?),
      next_attempt_at = NULL
    WHERE id = ? AND deletion_request_id = ? AND status IN ('pending','failed')
      AND attempt_count < ?
      AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)
      AND (next_attempt_at IS NULL OR next_attempt_at <= CURRENT_TIMESTAMP)`
  ).bind(leaseOwner, sqliteDelayModifier(ITEM_LEASE_MS), itemId, requestId, MAX_ATTEMPTS).run();
  if (!Number(result.meta.changes ?? 0)) return null;
  const row = await db.prepare(`SELECT id, resource_kind, resource_id, storage_key,
      multipart_upload_id, status, attempt_count, lease_owner
    FROM dossier_deletion_items WHERE id = ? AND deletion_request_id = ? AND lease_owner = ?`
  ).bind(itemId, requestId, leaseOwner).first<{
    id: string;
    resource_kind: DeletionItem["resourceKind"];
    resource_id: string;
    storage_key: string | null;
    multipart_upload_id: string | null;
    status: string;
    attempt_count: number;
    lease_owner: string | null;
  }>();
  return row ? {
    id: row.id,
    resourceKind: row.resource_kind,
    resourceId: row.resource_id,
    storageKey: row.storage_key,
    multipartUploadId: row.multipart_upload_id,
    status: row.status,
    attemptCount: Number(row.attempt_count),
    leaseOwner: row.lease_owner,
  } : null;
}

export async function completeR2DeletionItem(
  db: D1Database,
  itemId: string,
  leaseOwner: string,
) {
  const result = await db.prepare(`UPDATE dossier_deletion_items
    SET status = 'deleted', storage_key = NULL, multipart_upload_id = NULL,
      failure_code = '', lease_owner = NULL, lease_expires_at = NULL,
      next_attempt_at = NULL, processed_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status IN ('pending','failed') AND lease_owner = ?`
  ).bind(itemId, leaseOwner).run();
  return Number(result.meta.changes ?? 0) > 0;
}

export async function failR2DeletionItem(
  db: D1Database,
  item: DeletionItem,
  leaseOwner: string,
) {
  const exhausted = item.attemptCount >= MAX_ATTEMPTS;
  const exhaustedValue = exhausted ? 1 : 0;
  await db.prepare(`UPDATE dossier_deletion_items
    SET status = 'failed', failure_code = ?, lease_owner = NULL,
      lease_expires_at = NULL,
      next_attempt_at = CASE WHEN ? THEN NULL ELSE datetime(CURRENT_TIMESTAMP, '+5 minutes') END,
      processed_at = NULL
    WHERE id = ? AND lease_owner = ?`
  ).bind(
    exhausted ? "STORAGE_RETRY_EXHAUSTED" : "STORAGE_UNAVAILABLE",
    exhaustedValue,
    item.id,
    leaseOwner,
  ).run();
  return exhausted;
}

export async function releaseDeletionForRetry(
  db: D1Database,
  job: ClaimedDeletion,
  code: string,
  delaySeconds: number,
) {
  const exhausted = job.attemptCount >= MAX_ATTEMPTS;
  const exhaustedValue = exhausted ? 1 : 0;
  const result = await db.prepare(`UPDATE dossier_deletion_requests
    SET status = CASE WHEN ? THEN 'failed' ELSE status END,
      execution_status = CASE WHEN ? THEN 'manual_required' ELSE 'queued' END,
      failure_code = ?, lease_owner = NULL, lease_expires_at = NULL,
      next_attempt_at = CASE WHEN ? THEN NULL ELSE datetime(CURRENT_TIMESTAMP, ?) END,
      revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'executing' AND execution_status = 'processing'
      AND lease_owner = ?`
  ).bind(
    exhaustedValue, exhaustedValue, exhausted ? "DELETION_RETRY_EXHAUSTED" : code,
    exhaustedValue, sqliteDelayModifier(Math.max(0, delaySeconds) * 1_000),
    job.id, job.leaseOwner,
  ).run();
  return { exhausted, changed: Number(result.meta.changes ?? 0) > 0 };
}

export async function markDeletionManual(
  db: D1Database,
  job: ClaimedDeletion,
  code: string,
) {
  await db.prepare(`UPDATE dossier_deletion_requests
    SET status = 'failed', execution_status = 'manual_required', failure_code = ?,
      lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL,
      revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'executing' AND execution_status = 'processing'
      AND lease_owner = ?`
  ).bind(code, job.id, job.leaseOwner).run();
}

async function completionAuditStatement(db: D1Database, job: ClaimedDeletion, itemCount: number) {
  const previous = await db.prepare(`SELECT parent.event_hash FROM dossier_audit_events parent
    WHERE parent.dossier_id = ? AND NOT EXISTS (
      SELECT 1 FROM dossier_audit_events child
      WHERE child.dossier_id = parent.dossier_id AND child.previous_hash = parent.event_hash)
    ORDER BY parent.created_at DESC, parent.id DESC LIMIT 1`
  ).bind(job.dossierId).first<{ event_hash: string }>();
  const id = opaqueId("audit");
  const metadata = { item_count: itemCount, purge_mode: "delete_and_tombstone" };
  const payload = {
    id,
    dossierId: job.dossierId,
    actorKind: "service",
    actorId: "dossier-deletion-executor",
    capability: "privacy.manage",
    purposeKey: "privacy_request",
    action: "deletion.completed",
    targetKind: "deletion_request",
    targetId: job.id,
    targetVersion: job.revision + 1,
    outcome: "succeeded",
    requestId: `deletion:${job.id}`,
    idempotencyKey: null,
    previousHash: previous?.event_hash ?? null,
    metadata,
  };
  const eventHash = await sha256Hex(canonicalJson(payload));
  return db.prepare(`INSERT INTO dossier_audit_events
      (id, dossier_id, actor_kind, actor_id, capability, purpose_key, action,
       target_kind, target_id, target_version, outcome, request_id, approval_id,
       metadata_json, previous_hash, event_hash)
    VALUES (?, ?, 'service', 'dossier-deletion-executor', 'privacy.manage',
      'privacy_request', 'deletion.completed', 'deletion_request', ?, ?,
      'succeeded', ?, ?, ?, ?, ?)`
  ).bind(
    id,
    job.dossierId,
    job.id,
    job.revision + 1,
    `deletion:${job.id}`,
    job.approvalActionId,
    canonicalJson(metadata),
    previous?.event_hash ?? null,
    eventHash,
  );
}

export async function completeD1Anonymization(
  db: D1Database,
  job: ClaimedDeletion,
  d1Item: DeletionItem,
  itemCount: number,
) {
  const d = job.dossierId;
  const a = job.accountId;
  const statements: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM dossier_notification_delivery_jobs WHERE notification_id IN
      (SELECT id FROM dossier_notifications WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_notifications WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_second_reviews WHERE first_decision_id IN
      (SELECT id FROM dossier_review_decisions WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_review_corrections WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_review_decisions WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_review_claims WHERE review_item_id IN
      (SELECT id FROM dossier_review_items WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_information_requests WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_review_items WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_package_warnings WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_package_pages WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_package_documents WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_package_runs WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_packages WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_draft_citations WHERE draft_version_id IN
      (SELECT version.id FROM dossier_draft_versions version JOIN dossier_drafts draft
       ON draft.id = version.draft_id WHERE draft.dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_grounded_draft_citations WHERE draft_version_id IN
      (SELECT version.id FROM dossier_draft_versions version JOIN dossier_drafts draft
       ON draft.id = version.draft_id WHERE draft.dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_grounded_draft_outputs WHERE job_id IN
      (SELECT id FROM dossier_grounded_draft_jobs WHERE dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_grounded_draft_observation_sources WHERE job_id IN
      (SELECT id FROM dossier_grounded_draft_jobs WHERE dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_grounded_draft_legal_sources WHERE job_id IN
      (SELECT id FROM dossier_grounded_draft_jobs WHERE dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_grounded_draft_runs WHERE job_id IN
      (SELECT id FROM dossier_grounded_draft_jobs WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_grounded_draft_jobs WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_submission_records WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_delivery_evidence WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_deadline_confirmations WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_event_sources WHERE event_id IN
      (SELECT id FROM dossier_timeline_events WHERE dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_conflict_members WHERE conflict_id IN
      (SELECT id FROM dossier_conflicts WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_conflicts WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_translation_artifacts WHERE source_ocr_artifact_id IN
      (SELECT ocr.id FROM dossier_ocr_artifacts ocr JOIN dossier_processing_artifacts artifact
       ON artifact.id = ocr.processing_artifact_id WHERE artifact.dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_ocr_artifacts WHERE processing_artifact_id IN
      (SELECT id FROM dossier_processing_artifacts WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_extraction_unknowns WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_extraction_candidates WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_source_anchors WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_observations WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_extraction_runs WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_processing_artifacts WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_artifact_manifests WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_assembly_pages WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_document_assembly_batches WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_processing_runs WHERE job_id IN
      (SELECT id FROM dossier_processing_jobs WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_processing_jobs WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_export_files WHERE export_id IN
      (SELECT id FROM dossier_exports WHERE dossier_id = ?)` ).bind(d),
    db.prepare(`DELETE FROM dossier_export_manifests WHERE export_id IN
      (SELECT id FROM dossier_exports WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_privacy_requests WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_exports WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_draft_versions WHERE draft_id IN
      (SELECT id FROM dossier_drafts WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_drafts WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_deadline_candidates WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_timeline_events WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_proceeding_versions WHERE proceeding_id IN
      (SELECT id FROM dossier_proceedings WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_proceedings WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_document_version_pages WHERE document_version_id IN
      (SELECT version.id FROM dossier_document_versions version JOIN dossier_documents document
       ON document.id = version.document_id WHERE document.dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_duplicate_suggestions WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_document_versions WHERE document_id IN
      (SELECT id FROM dossier_documents WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_documents WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_page_versions WHERE page_id IN
      (SELECT id FROM dossier_pages WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_pages WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM source_assets WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_upload_sessions WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_subjects WHERE dossier_id = ?").bind(d),
    db.prepare(`DELETE FROM dossier_grant_scopes WHERE grant_id IN
      (SELECT id FROM dossier_grants WHERE dossier_id = ?)` ).bind(d),
    db.prepare("DELETE FROM dossier_grants WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_queue_assignments WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_jit_access WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_consents WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_comment_translations WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_comments WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_tasks WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_ownership_history WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM legacy_entity_links WHERE dossier_id = ?").bind(d),
    db.prepare("DELETE FROM dossier_api_idempotency WHERE actor_kind = 'account' AND actor_id = ?").bind(a),
    db.prepare(`DELETE FROM machine_extractions WHERE job_id IN
      (SELECT id FROM processing_jobs WHERE account_id = ?)` ).bind(a),
    db.prepare(`DELETE FROM document_pages WHERE job_id IN
      (SELECT id FROM processing_jobs WHERE account_id = ?)` ).bind(a),
    db.prepare(`DELETE FROM processing_runs WHERE job_id IN
      (SELECT id FROM processing_jobs WHERE account_id = ?)` ).bind(a),
    db.prepare("DELETE FROM processing_jobs WHERE account_id = ?").bind(a),
    db.prepare(`DELETE FROM intake_document_deletion_queue WHERE file_id IN
      (SELECT id FROM intake_document_files WHERE account_id = ?)` ).bind(a),
    db.prepare(`DELETE FROM intake_document_tombstones WHERE file_id IN
      (SELECT id FROM intake_document_files WHERE account_id = ?)` ).bind(a),
    db.prepare(`DELETE FROM intake_document_upload_parts WHERE file_id IN
      (SELECT id FROM intake_document_files WHERE account_id = ?)` ).bind(a),
    db.prepare("DELETE FROM intake_document_files WHERE account_id = ?").bind(a),
    db.prepare("DELETE FROM intake_document_packages WHERE account_id = ?").bind(a),
    db.prepare("DELETE FROM intake_document_cases WHERE account_id = ?").bind(a),
    db.prepare("DELETE FROM intake_tztc_captures WHERE account_id = ?").bind(a),
    db.prepare("DELETE FROM intake_r1_pii_migrations WHERE draft_id = ?").bind(job.intakeId),
    db.prepare("DELETE FROM intake_r1_citizenships WHERE draft_id = ?").bind(job.intakeId),
    db.prepare("DELETE FROM intake_r1_revisions WHERE draft_id = ?").bind(job.intakeId),
    db.prepare(`UPDATE intake_r1_drafts SET status = 'documents', current_step = 'documents',
      location = NULL, housing = NULL, protection_accepted = NULL, procedure_status = NULL,
      procedure_status_version = NULL, return_decision = NULL, identity_method = NULL,
      given_names = '', family_name = '', birth_date = '', tztc_number = '',
      tztc_issued_at = '', tztc_expires_at = '', stateless = 0, phone_e164 = '',
      submitted_at = NULL, version = version + 1, last_mutation_id = ?,
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND account_id = ?`
    ).bind(`privacy:${job.id}`, job.intakeId, a),
    await completionAuditStatement(db, job, itemCount),
    db.prepare(`UPDATE dossier_deletion_items
      SET status = 'anonymized', storage_key = NULL, multipart_upload_id = NULL,
        failure_code = '', lease_owner = NULL, lease_expires_at = NULL,
        next_attempt_at = NULL, processed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deletion_request_id = ? AND resource_kind = 'd1_dossier'
        AND lease_owner = ?`
    ).bind(d1Item.id, job.id, job.leaseOwner),
    db.prepare(`UPDATE dossiers SET status = 'deleted', revision = revision + 1,
      last_mutation_id = ?, deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'deletion_pending'`
    ).bind(`deletion-complete:${job.id}:${job.leaseOwner}`, d),
    db.prepare(`UPDATE dossier_deletion_requests
      SET status = 'completed', execution_status = 'complete', failure_code = '',
        lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL,
        revision = revision + 1, completed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'executing' AND execution_status = 'processing'
        AND lease_owner = ?`
    ).bind(job.id, job.leaseOwner),
  ];
  const results = await db.batch(statements);
  return Number(results.at(-2)?.meta.changes ?? 0) > 0
    && Number(results.at(-1)?.meta.changes ?? 0) > 0;
}

export async function recoverDeletionJobs(db: D1Database, limit = 100) {
  const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = await db.prepare(`SELECT id FROM dossier_deletion_requests
    WHERE status = 'executing' AND attempt_count < ? AND (
      (execution_status = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= CURRENT_TIMESTAMP))
      OR (execution_status = 'processing' AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP))
    ) ORDER BY requested_at LIMIT ?`
  ).bind(MAX_ATTEMPTS, bounded).all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

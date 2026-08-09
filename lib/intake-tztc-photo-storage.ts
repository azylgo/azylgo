import { env } from "cloudflare:workers";
import {
  readOwnedIntakeProcessingPageCandidates,
  type TrustedIntakeProcessingSource,
} from "../db/intake-processing";
import { getIntakeR1State } from "../db/intake-r1";
import { ensureIntakeTztcPhotoSchema } from "../db/intake-tztc-photo-bootstrap";
import { getDashboard, portalBucket, portalDb } from "../db/portal";
import type { PortalUser } from "./portal-auth";
import type { AzylGoLocale } from "./azylgo-locale";
import {
  presignIntakeDocumentR2Put,
  resolveIntakeDocumentR2Config,
  type IntakeDocumentR2SettingSource,
} from "./intake-documents-r2";
import { reconcileIntakeProcessingSource } from "./intake-processing-service";
import {
  INTAKE_TZTC_LEGAL_FIELDS,
  INTAKE_TZTC_PHOTO_PRESIGN_SECONDS,
  IntakeTztcPhotoError,
  intakeTztcPhotoPurgeDueAt,
  assertConfirmedIntakeTztcFields,
  assertIntakeTztcPhotoBranch,
  emptyIntakeTztcFieldCandidates,
  extractIntakeTztcFieldCandidates,
  normalizeIntakeTztcPhotoContentType,
  requireIntakeTztcOpaqueId,
  requireIntakeTztcVersion,
  validateIntakeTztcPhotoUpload,
  verifyIntakeTztcPhotoMagic,
  type IntakeTztcFieldCandidates,
  type IntakeTztcPhotoContentType,
} from "./intake-tztc-photo";

type CaptureRow = {
  id: string;
  account_id: string;
  draft_id: string;
  version: number;
  status: string;
  declared_content_type: IntakeTztcPhotoContentType;
  declared_size_bytes: number;
  verified_content_type: IntakeTztcPhotoContentType | null;
  object_key: string;
  object_etag: string | null;
  object_version: string | null;
  r2_upload_id: string | null;
  upload_nonce: string;
  owner_binding: string;
  client_request_id: string;
  last_mutation_id: string;
  last_mutation_kind: string;
  authorization_expires_at: string;
  reservation_expires_at: string;
  purge_status: "NONE" | "PENDING" | "PURGED";
  purge_due_at: string | null;
  created_at: string;
};

export type IntakeTztcPhotoViewStatus =
  | "AWAITING_UPLOAD"
  | "PROCESSING"
  | "REVIEW_REQUIRED"
  | "MANUAL_REQUIRED";

export type IntakeTztcPhotoView = {
  captureId: string;
  captureVersion: number;
  status: IntakeTztcPhotoViewStatus;
  candidates: IntakeTztcFieldCandidates;
};

export type IntakeTztcPhotoUploadPlan = IntakeTztcPhotoView & {
  upload: {
    method: "PUT";
    url: string;
    headers: Record<string, string>;
    authorizationExpiresAt: string;
    reservationExpiresAt: string;
  };
};

type CaptureBindings = { db: D1Database; bucket: R2Bucket };

function parseUtc(value: string) {
  const millis = Date.parse(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  if (!Number.isFinite(millis)) throw new IntakeTztcPhotoError("STORAGE_UNAVAILABLE", 503, true);
  return millis;
}

function isoAt(millis: number) {
  return new Date(millis).toISOString();
}

function assertVerified(user: PortalUser) {
  if (!user.emailVerified) throw new IntakeTztcPhotoError("EMAIL_NOT_VERIFIED", 403);
}

async function accountContext(user: PortalUser, expectedIntakeVersion: number) {
  assertVerified(user);
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode !== "self") {
    throw new IntakeTztcPhotoError("SELF_ACCOUNT_REQUIRED", 403);
  }
  const state = assertIntakeTztcPhotoBranch(
    await getIntakeR1State(user),
    requireIntakeTztcVersion(expectedIntakeVersion, "expected intake version"),
  );
  const draft = await portalDb().prepare(
    "SELECT id FROM intake_r1_drafts WHERE account_id = ? ORDER BY created_at DESC LIMIT 1",
  ).bind(dashboard.account.id).first<{ id: string }>();
  if (!draft) throw new IntakeTztcPhotoError("INTAKE_NOT_FOUND", 404);
  return { accountId: dashboard.account.id, draftId: draft.id, state };
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function directConfig() {
  try {
    return resolveIntakeDocumentR2Config(env as IntakeDocumentR2SettingSource);
  } catch {
    throw new IntakeTztcPhotoError("UPLOAD_CONFIGURATION_UNAVAILABLE", 503);
  }
}

function captureBucket() {
  try {
    return portalBucket();
  } catch {
    throw new IntakeTztcPhotoError("UPLOAD_CONFIGURATION_UNAVAILABLE", 503);
  }
}

async function ownedCapture(user: PortalUser, captureId: string) {
  assertVerified(user);
  await ensureIntakeTztcPhotoSchema();
  const row = await portalDb().prepare(
    "SELECT c.* FROM intake_tztc_captures c JOIN accounts a ON a.id = c.account_id "
      + "WHERE c.id = ? AND a.auth_user_id = ? AND a.email = ? COLLATE NOCASE",
  ).bind(
    requireIntakeTztcOpaqueId(captureId, "capture id"),
    user.authUserId,
    user.email.trim(),
  ).first<CaptureRow>();
  if (!row) throw new IntakeTztcPhotoError("CAPTURE_NOT_FOUND", 404);
  return row;
}

function assertActive(row: CaptureRow) {
  if (row.purge_status !== "NONE") throw new IntakeTztcPhotoError("CAPTURE_NOT_FOUND", 404);
}

function mutationState(
  row: CaptureRow,
  kind: "COMPLETE" | "RETRY" | "CONFIRM" | "CANCEL",
  mutationId: string,
  expectedVersion: number,
) {
  const id = requireIntakeTztcOpaqueId(mutationId, "mutation id");
  if (row.last_mutation_kind === kind && row.last_mutation_id === id) return "REPLAY" as const;
  if (row.version !== requireIntakeTztcVersion(expectedVersion, "expected capture version")) {
    throw new IntakeTztcPhotoError("VERSION_CONFLICT", 409, false, {
      captureId: row.id,
      captureVersion: row.version,
    });
  }
  assertActive(row);
  return "NEW" as const;
}

async function signedPlan(row: CaptureRow): Promise<IntakeTztcPhotoUploadPlan> {
  assertActive(row);
  if (row.status !== "RESERVED" || parseUtc(row.authorization_expires_at) <= Date.now()) {
    throw new IntakeTztcPhotoError("UPLOAD_EXPIRED", 409, true);
  }
  const headers = {
    "content-type": row.declared_content_type,
    "if-none-match": "*",
    "x-amz-meta-capture": row.id,
    "x-amz-meta-owner-binding": row.owner_binding,
    "x-amz-meta-upload-nonce": row.upload_nonce,
  };
  const signed = await presignIntakeDocumentR2Put({
    config: directConfig(),
    objectKey: row.object_key,
    headers,
    now: new Date(row.created_at),
    expiresSeconds: INTAKE_TZTC_PHOTO_PRESIGN_SECONDS,
  });
  if (signed.expiresAt !== row.authorization_expires_at) {
    throw new IntakeTztcPhotoError("STORAGE_UNAVAILABLE", 503, true);
  }
  return {
    captureId: row.id,
    captureVersion: Number(row.version),
    status: "AWAITING_UPLOAD",
    candidates: emptyIntakeTztcFieldCandidates(),
    upload: {
      method: "PUT",
      url: signed.url,
      headers: signed.headers,
      authorizationExpiresAt: row.authorization_expires_at,
      reservationExpiresAt: row.reservation_expires_at,
    },
  };
}

export async function createIntakeTztcPhotoUpload(input: {
  user: PortalUser;
  expectedIntakeVersion: number;
  requestId: string;
  contentType: unknown;
  sizeBytes: unknown;
}) {
  await ensureIntakeTztcPhotoSchema();
  const requestId = requireIntakeTztcOpaqueId(input.requestId, "request id");
  const upload = validateIntakeTztcPhotoUpload(input);
  const { accountId, draftId } = await accountContext(input.user, input.expectedIntakeVersion);
  const captureId = crypto.randomUUID();
  const uploadNonce = crypto.randomUUID();
  const objectKey = "intake-r1/tztc-captures/" + crypto.randomUUID();
  const ownerBinding = await sha256Hex(accountId + ":" + captureId + ":" + uploadNonce);
  const now = new Date();
  const authorizationExpiresAt = isoAt(now.getTime() + INTAKE_TZTC_PHOTO_PRESIGN_SECONDS * 1000);
  const reservationExpiresAt = isoAt(
    parseUtc(intakeTztcPhotoPurgeDueAt(authorizationExpiresAt)),
  );
  const db = portalDb();
  await db.prepare(
    "INSERT OR IGNORE INTO intake_tztc_captures "
      + "(id,account_id,draft_id,version,status,declared_content_type,declared_size_bytes,"
      + "object_key,upload_nonce,owner_binding,client_request_id,last_mutation_id,last_mutation_kind,"
      + "authorization_expires_at,reservation_expires_at,created_at,updated_at) "
      + "VALUES (?,?,?,1,'RESERVED',?,?,?,?,?,? ,?,'INIT',?,?,?,?)",
  ).bind(
    captureId, accountId, draftId, upload.contentType, upload.sizeBytes, objectKey,
    uploadNonce, ownerBinding, requestId, requestId, authorizationExpiresAt,
    reservationExpiresAt, now.toISOString(), now.toISOString(),
  ).run();
  const row = await db.prepare(
    "SELECT * FROM intake_tztc_captures WHERE account_id = ? AND client_request_id = ?",
  ).bind(accountId, requestId).first<CaptureRow>();
  if (
    !row
    || row.draft_id !== draftId
    || row.declared_content_type !== upload.contentType
    || Number(row.declared_size_bytes) !== upload.sizeBytes
  ) throw new IntakeTztcPhotoError("IDEMPOTENCY_CONFLICT", 409);
  return signedPlan(row);
}

async function rejectObject(row: CaptureRow): Promise<never> {
  const dueAt = intakeTztcPhotoPurgeDueAt(row.authorization_expires_at);
  await portalDb().prepare(
    "UPDATE intake_tztc_captures SET status = 'FAILED', purge_status = 'PENDING', "
      + "purge_due_at = ?, version = version + 1, "
      + "updated_at = CURRENT_TIMESTAMP WHERE id = ? AND version = ? AND purge_status = 'NONE'",
  ).bind(dueAt, row.id, row.version).run();
  throw new IntakeTztcPhotoError("PHOTO_INTEGRITY_FAILED", 415);
}

async function verifyStoredObject(row: CaptureRow) {
  const bucket = captureBucket();
  let object: R2Object | null;
  try {
    object = await bucket.head(row.object_key);
  } catch {
    throw new IntakeTztcPhotoError("STORAGE_UNAVAILABLE", 503, true);
  }
  if (!object) throw new IntakeTztcPhotoError("UPLOAD_INCOMPLETE", 409, true);
  let contentType: IntakeTztcPhotoContentType;
  try {
    contentType = normalizeIntakeTztcPhotoContentType(object.httpMetadata?.contentType);
  } catch {
    return rejectObject(row);
  }
  if (
    Number(object.size) !== Number(row.declared_size_bytes)
    || contentType !== row.declared_content_type
    || object.customMetadata?.capture !== row.id
    || object.customMetadata?.ownerBinding !== row.owner_binding
    || object.customMetadata?.uploadNonce !== row.upload_nonce
  ) return rejectObject(row);
  let prefix: R2ObjectBody | null;
  try {
    prefix = await bucket.get(row.object_key, { range: { offset: 0, length: 32 } });
  } catch {
    throw new IntakeTztcPhotoError("STORAGE_UNAVAILABLE", 503, true);
  }
  if (!prefix) return rejectObject(row);
  try {
    return {
      object,
      detected: verifyIntakeTztcPhotoMagic(await prefix.bytes(), row.declared_content_type),
    };
  } catch {
    return rejectObject(row);
  }
}

function trustedSource(row: CaptureRow, preferredLocale: AzylGoLocale): TrustedIntakeProcessingSource {
  if (!row.verified_content_type) throw new IntakeTztcPhotoError("UPLOAD_INCOMPLETE", 409, true);
  return {
    sourceKind: "TZTC_CAPTURE",
    sourceRefId: row.id,
    fileId: null,
    caseId: null,
    accountId: row.account_id,
    objectKey: row.object_key,
    contentType: row.verified_content_type,
    sizeBytes: Number(row.declared_size_bytes),
    preferredLocale,
  };
}

async function candidatesFor(user: PortalUser, row: CaptureRow) {
  const empty = emptyIntakeTztcFieldCandidates();
  if (row.purge_status !== "NONE") return { status: "MANUAL_REQUIRED" as const, candidates: empty };
  const processing = await readOwnedIntakeProcessingPageCandidates(user, "TZTC_CAPTURE", row.id);
  if (!processing) {
    return {
      status: row.status === "RESERVED" ? "AWAITING_UPLOAD" as const : "PROCESSING" as const,
      candidates: empty,
    };
  }
  if (processing.processingStatus !== "AUTO_COMPLETE" || processing.failureCode !== "NONE") {
    const terminal = ["AUTO_PARTIAL", "AUTO_FAILED", "MANUAL_REQUIRED", "CANCELLED"]
      .includes(processing.processingStatus);
    return { status: terminal ? "MANUAL_REQUIRED" as const : "PROCESSING" as const, candidates: empty };
  }
  const merged = emptyIntakeTztcFieldCandidates();
  for (const page of processing.pages) {
    if (!page.machineCandidate) continue;
    const parsed = extractIntakeTztcFieldCandidates(page.machineCandidate.text, page.confidenceBps);
    for (const field of INTAKE_TZTC_LEGAL_FIELDS) {
      if (!merged[field].value && parsed[field].value) merged[field] = parsed[field];
    }
  }
  return { status: "REVIEW_REQUIRED" as const, candidates: merged };
}

async function publicView(user: PortalUser, row: CaptureRow): Promise<IntakeTztcPhotoView> {
  const result = await candidatesFor(user, row);
  return {
    captureId: row.id,
    captureVersion: Number(row.version),
    status: result.status,
    candidates: result.candidates,
  };
}

export async function getIntakeTztcPhotoCapture(user: PortalUser, captureId: string) {
  const row = await ownedCapture(user, captureId);
  assertActive(row);
  return publicView(user, row);
}

export async function completeIntakeTztcPhotoUpload(input: {
  user: PortalUser;
  captureId: string;
  expectedCaptureVersion: number;
  expectedIntakeVersion: number;
  mutationId: string;
  preferredLocale: AzylGoLocale;
  runtime?: unknown;
}) {
  let row = await ownedCapture(input.user, input.captureId);
  const mutation = mutationState(row, "COMPLETE", input.mutationId, input.expectedCaptureVersion);
  await accountContext(input.user, input.expectedIntakeVersion);
  if (mutation === "NEW") {
    if (row.status !== "RESERVED") throw new IntakeTztcPhotoError("CAPTURE_CONFLICT", 409);
    if (parseUtc(row.reservation_expires_at) <= Date.now()) {
      throw new IntakeTztcPhotoError("UPLOAD_EXPIRED", 409, true);
    }
    const verified = await verifyStoredObject(row);
    const result = await portalDb().prepare(
      "UPDATE intake_tztc_captures SET status = 'UPLOADED', verified_content_type = ?, "
        + "object_etag = ?, object_version = ?, completed_at = CURRENT_TIMESTAMP, "
        + "last_mutation_id = ?, last_mutation_kind = 'COMPLETE', version = version + 1, "
        + "updated_at = CURRENT_TIMESTAMP WHERE id = ? AND version = ? AND status = 'RESERVED' "
        + "AND purge_status = 'NONE'",
    ).bind(
      verified.detected, verified.object.etag, verified.object.version,
      input.mutationId, row.id, row.version,
    ).run();
    if (!result.meta.changes) throw new IntakeTztcPhotoError("VERSION_CONFLICT", 409);
    row = await ownedCapture(input.user, row.id);
  } else if (row.status === "PROCESSING") {
    return publicView(input.user, row);
  } else if (row.status !== "UPLOADED") {
    throw new IntakeTztcPhotoError("CAPTURE_CONFLICT", 409);
  }
  await reconcileIntakeProcessingSource(trustedSource(row, input.preferredLocale), input.runtime);
  await portalDb().prepare(
    "UPDATE intake_tztc_captures SET status = 'PROCESSING', updated_at = CURRENT_TIMESTAMP "
      + "WHERE id = ? AND status = 'UPLOADED' AND purge_status = 'NONE'",
  ).bind(row.id).run();
  return publicView(input.user, await ownedCapture(input.user, row.id));
}

export async function retryIntakeTztcPhotoProcessing(input: {
  user: PortalUser;
  captureId: string;
  expectedCaptureVersion: number;
  expectedIntakeVersion: number;
  mutationId: string;
  preferredLocale: AzylGoLocale;
  runtime?: unknown;
}) {
  let row = await ownedCapture(input.user, input.captureId);
  const mutation = mutationState(row, "RETRY", input.mutationId, input.expectedCaptureVersion);
  await accountContext(input.user, input.expectedIntakeVersion);
  if (!row.verified_content_type || !["UPLOADED", "PROCESSING", "FAILED"].includes(row.status)) {
    throw new IntakeTztcPhotoError("CAPTURE_CONFLICT", 409);
  }
  if (mutation === "NEW") {
    const result = await portalDb().prepare(
      "UPDATE intake_tztc_captures SET status = 'PROCESSING', last_mutation_id = ?, "
        + "last_mutation_kind = 'RETRY', version = version + 1, updated_at = CURRENT_TIMESTAMP "
        + "WHERE id = ? AND version = ? AND purge_status = 'NONE'",
    ).bind(input.mutationId, row.id, row.version).run();
    if (!result.meta.changes) throw new IntakeTztcPhotoError("VERSION_CONFLICT", 409);
    row = await ownedCapture(input.user, row.id);
  }
  await reconcileIntakeProcessingSource(trustedSource(row, input.preferredLocale), input.runtime);
  return publicView(input.user, row);
}

async function tableExists(db: D1Database, name: string) {
  const row = await db.prepare(
    "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).bind(name).first<{ present: number }>();
  return Boolean(row);
}

async function cancelProcessing(db: D1Database, captureId: string) {
  if (!await tableExists(db, "processing_jobs") || !await tableExists(db, "processing_runs")) return;
  await db.batch([
    db.prepare(
      "UPDATE processing_runs SET status = 'CANCELLED', failure_code = 'SOURCE_WITHDRAWN', "
        + "finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP) WHERE job_id IN "
        + "(SELECT id FROM processing_jobs WHERE source_kind = 'TZTC_CAPTURE' AND source_ref_id = ?) "
        + "AND status = 'STARTED'",
    ).bind(captureId),
    db.prepare(
      "UPDATE processing_jobs SET status = 'CANCELLED', failure_code = 'SOURCE_WITHDRAWN', "
        + "completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP), lease_expires_at = NULL, "
        + "updated_at = CURRENT_TIMESTAMP WHERE source_kind = 'TZTC_CAPTURE' AND source_ref_id = ?",
    ).bind(captureId),
  ]);
}

function exactReviewedFields(value: readonly string[]) {
  return value.length === INTAKE_TZTC_LEGAL_FIELDS.length
    && new Set(value).size === INTAKE_TZTC_LEGAL_FIELDS.length
    && INTAKE_TZTC_LEGAL_FIELDS.every((field) => value.includes(field));
}

async function schedulePurge(input: {
  user: PortalUser;
  captureId: string;
  expectedCaptureVersion: number;
  expectedIntakeVersion: number;
  mutationId: string;
  kind: "CONFIRM" | "CANCEL";
  reviewedFields?: readonly string[];
}) {
  const row = await ownedCapture(input.user, input.captureId);
  if (
    row.purge_status === "PENDING"
    && row.status === (input.kind === "CONFIRM" ? "CONFIRMED_PURGE_PENDING" : "CANCEL_PURGE_PENDING")
  ) {
    return { accepted: true } as const;
  }
  const mutation = mutationState(row, input.kind, input.mutationId, input.expectedCaptureVersion);
  const { state } = await accountContext(input.user, input.expectedIntakeVersion);
  if (input.kind === "CONFIRM") {
    assertConfirmedIntakeTztcFields(state);
    if (!input.reviewedFields || !exactReviewedFields(input.reviewedFields)) {
      throw new IntakeTztcPhotoError("ALL_TZTC_FIELDS_MUST_BE_REVIEWED", 409);
    }
  }
  if (mutation === "REPLAY") return { accepted: true } as const;
  const recordedAt = new Date();
  const dueAt = intakeTztcPhotoPurgeDueAt(row.authorization_expires_at, recordedAt);
  const status = input.kind === "CONFIRM" ? "CONFIRMED_PURGE_PENDING" : "CANCEL_PURGE_PENDING";
  const db = portalDb();
  const [result] = await db.batch([
    db.prepare(
      "UPDATE intake_tztc_captures SET status = ?, purge_status = 'PENDING', purge_due_at = ?, "
        + "last_mutation_id = ?, last_mutation_kind = ?, version = version + 1, "
        + "updated_at = CURRENT_TIMESTAMP WHERE id = ? AND version = ? AND purge_status = 'NONE'",
    ).bind(status, dueAt, input.mutationId, input.kind, row.id, row.version),
    db.prepare(
      "INSERT INTO audit_events (id, actor_account_id, action, target_id, metadata_json) "
        + "SELECT ?, account_id, ?, id, ? FROM intake_tztc_captures "
        + "WHERE id = ? AND last_mutation_id = ? AND last_mutation_kind = ?",
    ).bind(
      crypto.randomUUID(),
      input.kind === "CONFIRM" ? "intake.tztc_capture_confirmed" : "intake.tztc_capture_cancelled",
      JSON.stringify({ occurredAt: recordedAt.toISOString() }),
      row.id,
      input.mutationId,
      input.kind,
    ),
  ]);
  if (!result?.meta.changes) throw new IntakeTztcPhotoError("VERSION_CONFLICT", 409);
  await cancelProcessing(db, row.id);
  return { accepted: true } as const;
}

export function confirmIntakeTztcPhotoCapture(input: {
  user: PortalUser;
  captureId: string;
  expectedCaptureVersion: number;
  expectedIntakeVersion: number;
  mutationId: string;
  reviewedFields: readonly string[];
}) {
  return schedulePurge({ ...input, kind: "CONFIRM" });
}

export function cancelIntakeTztcPhotoCapture(input: {
  user: PortalUser;
  captureId: string;
  expectedCaptureVersion: number;
  expectedIntakeVersion: number;
  mutationId: string;
}) {
  return schedulePurge({ ...input, kind: "CANCEL" });
}

async function deleteProcessing(db: D1Database, captureId: string) {
  if (!await tableExists(db, "processing_jobs")) return;
  const job = await db.prepare(
    "SELECT id FROM processing_jobs WHERE source_kind = 'TZTC_CAPTURE' AND source_ref_id = ?",
  ).bind(captureId).first<{ id: string }>();
  if (!job) return;
  if (await tableExists(db, "machine_extractions")) {
    await db.prepare("DELETE FROM machine_extractions WHERE job_id = ?").bind(job.id).run();
  }
  if (await tableExists(db, "document_pages")) {
    await db.prepare("DELETE FROM document_pages WHERE job_id = ?").bind(job.id).run();
  }
  if (await tableExists(db, "processing_runs")) {
    await db.prepare("DELETE FROM processing_runs WHERE job_id = ?").bind(job.id).run();
  }
  await db.prepare(
    "DELETE FROM processing_jobs WHERE id = ? AND source_kind = 'TZTC_CAPTURE'",
  ).bind(job.id).run();
}

export async function reconcileDueTztcCapturePurges(input: {
  bindings: CaptureBindings;
  now?: Date;
  maxItems?: number;
}) {
  await ensureIntakeTztcPhotoSchema();
  const now = input.now ?? new Date();
  const maxItems = Math.min(Math.max(input.maxItems ?? 20, 1), 100);
  await input.bindings.db.prepare(
    "UPDATE intake_tztc_captures SET purge_status = 'PENDING', purge_due_at = reservation_expires_at, "
      + "updated_at = CURRENT_TIMESTAMP WHERE purge_status = 'NONE' AND status IN ('RESERVED','FAILED') "
      + "AND reservation_expires_at <= ?",
  ).bind(now.toISOString()).run();
  const due = await input.bindings.db.prepare(
    "SELECT id FROM intake_tztc_captures WHERE purge_status = 'PENDING' "
      + "AND purge_due_at <= ? ORDER BY purge_due_at, id LIMIT ?",
  ).bind(now.toISOString(), maxItems).all<{ id: string }>();
  let purged = 0;
  let failed = 0;
  for (const item of due.results) {
    const row = await input.bindings.db.prepare(
      "SELECT * FROM intake_tztc_captures WHERE id = ? AND purge_status = 'PENDING' "
        + "AND purge_due_at <= ?",
    ).bind(item.id, now.toISOString()).first<CaptureRow>();
    if (!row) continue;
    try {
      await cancelProcessing(input.bindings.db, row.id);
      if (row.r2_upload_id) {
        await input.bindings.bucket.resumeMultipartUpload(row.object_key, row.r2_upload_id).abort();
      }
      await input.bindings.bucket.delete(row.object_key);
      await deleteProcessing(input.bindings.db, row.id);
      await input.bindings.db.prepare(
        "DELETE FROM intake_tztc_captures WHERE id = ? AND purge_status = 'PENDING'",
      ).bind(row.id).run();
      purged += 1;
    } catch {
      failed += 1;
      await input.bindings.db.prepare(
        "UPDATE intake_tztc_captures SET purge_attempts = purge_attempts + 1, "
          + "purge_failure_code = 'PURGE_RETRY', updated_at = CURRENT_TIMESTAMP "
          + "WHERE id = ? AND purge_status = 'PENDING'",
      ).bind(row.id).run();
    }
  }
  return { purged, failed };
}

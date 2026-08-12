import { env, waitUntil } from "cloudflare:workers";
import {
  completeIntakeDocumentDeletion,
  failIntakeDocumentUpload,
  getOwnedIntakeDocumentUpload,
  listIntakeDocumentParts,
  markIntakeDocumentUploadReady,
  pendingIntakeDocumentDeletions,
  recordIntakeDocumentPart,
  reserveIntakeDocumentUpload,
  retryIntakeDocumentDeletion,
  storeCompletedIntakeDocument,
  tombstoneIntakeDocument,
  type IntakeDocumentFileRow,
} from "../db/intake-documents";
import { portalBucket } from "../db/portal";
import type { PortalUser } from "./portal-auth";
import {
  INTAKE_DOCUMENT_MAX_BYTES,
  INTAKE_DOCUMENT_PRESIGN_SECONDS,
  IntakeDocumentError,
  intakeDocumentContentTypesMatch,
  intakeDocumentPartSize,
  normalizeIntakeDocumentEtag,
  preferredIntakeDocumentTransport,
  sniffIntakeDocumentContentType,
  type IntakeDocumentUploadMetadata,
} from "./intake-documents";
import {
  presignIntakeDocumentR2Put,
  resolveIntakeDocumentR2Config,
  type IntakeDocumentR2Config,
  type IntakeDocumentR2SettingSource,
} from "./intake-documents-r2";

type IntakeUploadRuntimeEnv = IntakeDocumentR2SettingSource & { AZYLGO_DOCUMENT_UPLOAD_MODE?: string };
type IntakeDocumentDirectFile = IntakeDocumentFileRow & {
  transport: "direct_put" | "direct_multipart";
};

export const INTAKE_DOCUMENT_PROXY_MAX_BYTES = Math.min(INTAKE_DOCUMENT_MAX_BYTES, 10 * 1024 * 1024);

export function intakeDocumentProxyUploadEnabled(runtime: IntakeUploadRuntimeEnv = env as IntakeUploadRuntimeEnv) {
  return runtime.AZYLGO_DOCUMENT_UPLOAD_MODE?.trim().toLowerCase() === "worker_proxy";
}

export function intakeDocumentRuntimeMaxBytes() {
  return intakeDocumentProxyUploadEnabled() ? INTAKE_DOCUMENT_PROXY_MAX_BYTES : INTAKE_DOCUMENT_MAX_BYTES;
}

export type IntakeDocumentDirectUploadPlan = {
  fileId: string;
  transport: "direct_put" | "direct_multipart";
  status: "uploading" | "stored";
  partSizeBytes: number;
  partCount: number;
  authorizationExpiresAt: string;
  reservationExpiresAt: string;
  uploadedParts: number[];
  parts: Array<{
    partNumber: number;
    method: "PUT";
    url: string;
    headers: Record<string, string>;
    sizeBytes: number;
  }>;
};

function directUploadConfig() {
  return resolveIntakeDocumentR2Config(env as IntakeUploadRuntimeEnv);
}

function intakeDocumentBucket() {
  try {
    return portalBucket();
  } catch {
    throw new IntakeDocumentError(
      "UPLOAD_CONFIGURATION_UNAVAILABLE",
      "Direct upload configuration is unavailable.",
      503,
      false,
    );
  }
}

function parseSqliteUtc(value: string) {
  const timestamp = Date.parse(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function assertNotExpired(expiresAt: string) {
  if (parseSqliteUtc(expiresAt) <= Date.now()) {
    throw new IntakeDocumentError("UPLOAD_EXPIRED", "Upload reservation expired.", 409, true);
  }
}

function assertDirectTransport(
  file: IntakeDocumentFileRow,
): asserts file is IntakeDocumentDirectFile {
  if (file.transport !== "direct_put" && file.transport !== "direct_multipart") {
    throw new IntakeDocumentError("CONFLICT", "Upload transport does not match.", 409);
  }
}

async function prepareDirectUpload(
  user: PortalUser,
  initialFile: IntakeDocumentFileRow,
  bucket: R2Bucket,
) {
  let file = initialFile;
  assertDirectTransport(file);
  if (file.uploadStatus === "stored") return file;
  if (file.deleted) throw new IntakeDocumentError("CONFLICT", "File was deleted.", 409);
  assertNotExpired(file.uploadExpiresAt);
  if (file.uploadStatus === "uploading") return file;
  if (file.uploadStatus !== "initializing" && file.uploadStatus !== "failed") {
    throw new IntakeDocumentError("CONFLICT", "Upload cannot be restarted.", 409);
  }

  if (file.transport === "direct_put") {
    return markIntakeDocumentUploadReady(user, file.id, null);
  }

  if (file.r2UploadId) {
    try {
      await bucket.resumeMultipartUpload(file.objectKey, file.r2UploadId).abort();
    } catch {
      // The configured 24-hour lifecycle rule remains the final backstop.
    }
  }

  let upload: R2MultipartUpload | null = null;
  try {
    upload = await bucket.createMultipartUpload(file.objectKey, {
      httpMetadata: { contentType: file.declaredContentType },
      customMetadata: { upload: file.id },
    });
    file = await markIntakeDocumentUploadReady(user, file.id, upload.uploadId);
    if (file.r2UploadId !== upload.uploadId) {
      try {
        await upload.abort();
      } catch {
        // The D1-selected upload remains authoritative.
      }
    }
    return file;
  } catch {
    if (upload) {
      try {
        await upload.abort();
      } catch {
        // The configured 24-hour lifecycle rule remains the final backstop.
      }
    }
    await failIntakeDocumentUpload(user, file.id, "R2_MULTIPART_START_FAILED");
    throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Upload could not start.", 503, true);
  }
}

async function recoverDirectPutAcknowledgement(
  user: PortalUser,
  file: IntakeDocumentFileRow,
  bucket: R2Bucket,
) {
  if (file.transport !== "direct_put" || file.uploadStatus !== "uploading") return;
  let object: R2Object | null;
  try {
    object = await bucket.head(file.objectKey);
  } catch {
    throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Upload recovery failed.", 503, true);
  }
  if (!object) return;
  let etag = "";
  try {
    etag = normalizeIntakeDocumentEtag(object.etag);
  } catch {
    // The object is removed below so the conditional URL can be used again.
  }
  if (
    !etag
    || object.size !== file.sizeBytes
    || object.customMetadata?.upload !== file.id
    || object.httpMetadata?.contentType !== file.declaredContentType
  ) {
    try {
      await bucket.delete(file.objectKey);
    } catch {
      throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Upload recovery failed.", 503, true);
    }
    return;
  }
  await recordIntakeDocumentPart(user, file.id, 1, etag, file.sizeBytes);
}

async function directPlan(
  config: IntakeDocumentR2Config | null,
  file: IntakeDocumentFileRow,
  uploadedParts: number[],
): Promise<IntakeDocumentDirectUploadPlan> {
  assertDirectTransport(file);
  if (file.transport === "direct_multipart" && !file.r2UploadId) {
    throw new IntakeDocumentError("CONFLICT", "Multipart upload is not ready.", 409, true);
  }
  const uploaded = new Set(uploadedParts);
  const now = new Date();
  const authorizationExpiresAt = new Date(
    now.getTime() + INTAKE_DOCUMENT_PRESIGN_SECONDS * 1000,
  ).toISOString();
  const partNumbers = file.uploadStatus === "stored" ? [] : Array.from(
    { length: file.partCount },
    (_, index) => index + 1,
  ).filter((partNumber) => !uploaded.has(partNumber));
  const parts = await Promise.all(partNumbers.map(async (partNumber) => {
    const headers: Record<string, string> = file.transport === "direct_put"
      ? {
          "content-type": file.declaredContentType,
          "if-none-match": "*",
          "x-amz-meta-upload": file.id,
        }
      : { "content-type": "application/octet-stream" };
    const signed = config
      ? await presignIntakeDocumentR2Put({
          config,
          objectKey: file.objectKey,
          headers,
          query: file.transport === "direct_multipart"
            ? { partNumber: String(partNumber), uploadId: file.r2UploadId ?? "" }
            : undefined,
          now,
        })
      : {
          method: "PUT" as const,
          url: `/api/portal/intake/documents/uploads/${encodeURIComponent(file.id)}/parts/${partNumber}`,
          headers: { "content-type": file.declaredContentType },
          expiresAt: authorizationExpiresAt,
        };
    return {
      partNumber,
      method: signed.method,
      url: signed.url,
      headers: signed.headers,
      sizeBytes: file.transport === "direct_put"
        ? file.sizeBytes
        : intakeDocumentPartSize(file.sizeBytes, partNumber, file.partSizeBytes),
    };
  }));
  return {
    fileId: file.id,
    transport: file.transport,
    status: file.uploadStatus === "stored" ? "stored" : "uploading",
    partSizeBytes: file.partSizeBytes,
    partCount: file.partCount,
    authorizationExpiresAt,
    reservationExpiresAt: file.uploadExpiresAt,
    uploadedParts: [...uploaded].sort((left, right) => left - right),
    parts,
  };
}

export async function createIntakeDocumentDirectUpload(input: {
  user: PortalUser;
  packageId: string;
  clientUploadId: string;
  metadata: IntakeDocumentUploadMetadata;
}) {
  const proxy = intakeDocumentProxyUploadEnabled();
  if (proxy && input.metadata.sizeBytes > INTAKE_DOCUMENT_PROXY_MAX_BYTES) {
    throw new IntakeDocumentError("FILE_TOO_LARGE", "This release accepts files up to 10 MB.", 413);
  }
  const config = proxy ? null : directUploadConfig();
  const bucket = intakeDocumentBucket();
  const transport = proxy ? "direct_put" : preferredIntakeDocumentTransport(input.metadata.sizeBytes, true);
  let file = await reserveIntakeDocumentUpload(input.user, {
    packageId: input.packageId,
    clientUploadId: input.clientUploadId,
    metadata: input.metadata,
    transport,
  });
  file = await prepareDirectUpload(input.user, file, bucket);
  await recoverDirectPutAcknowledgement(input.user, file, bucket);
  const parts = await listIntakeDocumentParts(input.user, file.id);
  return directPlan(config, file, parts.map((part) => part.partNumber));
}

export async function refreshIntakeDocumentDirectUpload(
  user: PortalUser,
  fileId: string,
) {
  const config = intakeDocumentProxyUploadEnabled() ? null : directUploadConfig();
  const bucket = intakeDocumentBucket();
  let file = await getOwnedIntakeDocumentUpload(user, fileId);
  file = await prepareDirectUpload(user, file, bucket);
  await recoverDirectPutAcknowledgement(user, file, bucket);
  const parts = await listIntakeDocumentParts(user, file.id);
  return directPlan(config, file, parts.map((part) => part.partNumber));
}

export async function putIntakeDocumentProxyPart(input: {
  user: PortalUser;
  fileId: string;
  partNumber: number;
  body: ReadableStream<Uint8Array> | null;
  contentLength: number;
  contentType: string;
}) {
  if (!intakeDocumentProxyUploadEnabled()) {
    throw new IntakeDocumentError("NOT_FOUND", "Upload route is unavailable.", 404);
  }
  if (input.partNumber !== 1 || !input.body) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid upload part.", 400);
  }
  const file = await getOwnedIntakeDocumentUpload(input.user, input.fileId);
  assertDirectTransport(file);
  assertNotExpired(file.uploadExpiresAt);
  if (file.transport !== "direct_put" || file.deleted || file.uploadStatus !== "uploading") {
    throw new IntakeDocumentError("CONFLICT", "Upload is not ready.", 409);
  }
  if (
    input.contentLength !== file.sizeBytes
    || file.sizeBytes > INTAKE_DOCUMENT_PROXY_MAX_BYTES
    || input.contentType.trim().toLowerCase() !== file.declaredContentType
  ) {
    const tooLarge = file.sizeBytes > INTAKE_DOCUMENT_PROXY_MAX_BYTES;
    throw new IntakeDocumentError(
      tooLarge ? "FILE_TOO_LARGE" : "BAD_REQUEST",
      "Upload metadata does not match the reserved file.",
      tooLarge ? 413 : 400,
    );
  }
  const bucket = intakeDocumentBucket();
  let object: R2Object | null;
  try {
    object = await bucket.put(file.objectKey, input.body, {
      httpMetadata: { contentType: file.declaredContentType },
      customMetadata: { upload: file.id },
    });
  } catch {
    await failIntakeDocumentUpload(input.user, file.id, "R2_PROXY_PUT_FAILED");
    throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Upload could not be stored.", 503, true);
  }
  if (
    !object
    || object.size !== file.sizeBytes
    || object.customMetadata?.upload !== file.id
    || object.httpMetadata?.contentType !== file.declaredContentType
  ) {
    try {
      await bucket.delete(file.objectKey);
    } catch {
      // The database still marks the upload incomplete and deletion can be retried.
    }
    await failIntakeDocumentUpload(input.user, file.id, "OBJECT_INTEGRITY_FAILED");
    throw new IntakeDocumentError("UPLOAD_INCOMPLETE", "Uploaded object failed integrity checks.", 409, true);
  }
  await recordIntakeDocumentPart(input.user, file.id, 1, normalizeIntakeDocumentEtag(object.etag), object.size);
  return { etag: object.httpEtag, sizeBytes: object.size };
}

export async function confirmIntakeDocumentDirectPart(input: {
  user: PortalUser;
  fileId: string;
  partNumber: number;
  etag: string;
  sizeBytes: number;
}) {
  const file = await getOwnedIntakeDocumentUpload(input.user, input.fileId);
  assertDirectTransport(file);
  if (file.uploadStatus !== "uploading" || file.deleted) {
    throw new IntakeDocumentError("CONFLICT", "Upload no longer accepts parts.", 409);
  }
  assertNotExpired(file.uploadExpiresAt);
  if (file.transport === "direct_put" && input.partNumber !== 1) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid upload part number.");
  }
  const expectedBytes = file.transport === "direct_put"
    ? file.sizeBytes
    : intakeDocumentPartSize(file.sizeBytes, input.partNumber, file.partSizeBytes);
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes !== expectedBytes) {
    throw new IntakeDocumentError("UPLOAD_INCOMPLETE", "Part size does not match.", 409, true);
  }
  const etag = normalizeIntakeDocumentEtag(input.etag);
  await recordIntakeDocumentPart(input.user, file.id, input.partNumber, etag, input.sizeBytes);
  return { fileId: file.id, partNumber: input.partNumber, etag, sizeBytes: input.sizeBytes };
}

function scheduleIntakeDocumentDeletion(user: PortalUser) {
  waitUntil(processIntakeDocumentDeletionQueue(user).catch(() => {
    // The durable queue remains available to a later retry.
  }));
}

async function rejectInvalidObject(
  user: PortalUser,
  file: IntakeDocumentFileRow,
): Promise<never> {
  await failIntakeDocumentUpload(user, file.id, "OBJECT_INTEGRITY_FAILED");
  if (file.transport === "direct_multipart" && file.r2UploadId) {
    try {
      await intakeDocumentBucket().resumeMultipartUpload(file.objectKey, file.r2UploadId).abort();
    } catch {
      // Completion or the lifecycle rule may already have removed the upload.
    }
  }
  await tombstoneIntakeDocument(user, file.id, "integrity_failed");
  scheduleIntakeDocumentDeletion(user);
  throw new IntakeDocumentError("INTEGRITY_CHECK_FAILED", "Object integrity check failed.", 415);
}

export async function completeIntakeDocumentDirectUpload(user: PortalUser, fileId: string) {
  let file = await getOwnedIntakeDocumentUpload(user, fileId);
  if (file.deleted) throw new IntakeDocumentError("NOT_FOUND", "File was deleted.", 404);
  if (file.uploadStatus === "stored") return file;
  assertDirectTransport(file);
  if (file.uploadStatus !== "uploading") {
    throw new IntakeDocumentError("CONFLICT", "Upload is not ready to complete.", 409, true);
  }

  const parts = await listIntakeDocumentParts(user, file.id);
  if (
    parts.length !== file.partCount
    || parts.some((part, index) => (
      part.partNumber !== index + 1
      || part.sizeBytes !== (file.transport === "direct_put"
        ? file.sizeBytes
        : intakeDocumentPartSize(file.sizeBytes, part.partNumber, file.partSizeBytes))
    ))
  ) {
    throw new IntakeDocumentError("UPLOAD_INCOMPLETE", "Not all parts are present.", 409, true);
  }

  const bucket = intakeDocumentBucket();
  let completed: R2Object | null = null;
  if (file.transport === "direct_multipart") {
    if (!file.r2UploadId) {
      throw new IntakeDocumentError("UPLOAD_INCOMPLETE", "Multipart upload is missing.", 409, true);
    }
    try {
      completed = await bucket.resumeMultipartUpload(file.objectKey, file.r2UploadId).complete(
        parts.map((part) => ({ partNumber: part.partNumber, etag: part.etag })),
      );
    } catch {
      // A lost response after a successful completion is recovered by the head below.
    }
  }

  let object: R2Object | null;
  try {
    object = await bucket.head(file.objectKey);
  } catch {
    throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Object verification failed.", 503, true);
  }
  if (!object) {
    throw new IntakeDocumentError("UPLOAD_INCOMPLETE", "Uploaded object is not available.", 409, true);
  }

  let etagMatches = true;
  if (file.transport === "direct_put") {
    try {
      etagMatches = normalizeIntakeDocumentEtag(object.etag) === parts[0].etag;
    } catch {
      etagMatches = false;
    }
  } else if (completed) {
    etagMatches = completed.etag === object.etag && completed.version === object.version;
  }
  if (
    !etagMatches
    || object.size !== file.sizeBytes
    || object.customMetadata?.upload !== file.id
    || object.httpMetadata?.contentType !== file.declaredContentType
  ) {
    return rejectInvalidObject(user, file);
  }

  let prefix: R2ObjectBody | null;
  try {
    prefix = await bucket.get(file.objectKey, { range: { offset: 0, length: 32 } });
  } catch {
    throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Object verification failed.", 503, true);
  }
  if (!prefix) return rejectInvalidObject(user, file);
  const detected = sniffIntakeDocumentContentType(await prefix.bytes());
  if (!detected || !intakeDocumentContentTypesMatch(file.declaredContentType, detected)) {
    return rejectInvalidObject(user, file);
  }

  file = await storeCompletedIntakeDocument(user, file.id, {
    contentType: detected,
    etag: object.etag,
    objectVersion: object.version,
  });
  return file;
}

export async function cancelIntakeDocumentUpload(user: PortalUser, fileId: string) {
  const file = await getOwnedIntakeDocumentUpload(user, fileId);
  if (file.r2UploadId && file.uploadStatus !== "stored") {
    try {
      await intakeDocumentBucket().resumeMultipartUpload(file.objectKey, file.r2UploadId).abort();
    } catch {
      // The deletion queue and lifecycle rule remain authoritative.
    }
  }
  const deleted = await tombstoneIntakeDocument(user, file.id, "upload_cancelled");
  scheduleIntakeDocumentDeletion(user);
  return deleted;
}

export async function deleteStoredIntakeDocument(user: PortalUser, fileId: string) {
  const deleted = await tombstoneIntakeDocument(user, fileId, "user_deleted");
  scheduleIntakeDocumentDeletion(user);
  return deleted;
}

export async function processIntakeDocumentDeletionQueue(user: PortalUser) {
  const pending = await pendingIntakeDocumentDeletions(user, 10);
  const bucket = intakeDocumentBucket();
  for (const item of pending) {
    try {
      await bucket.delete(item.objectKey);
      await completeIntakeDocumentDeletion(user, item.id, item.fileId);
    } catch {
      await retryIntakeDocumentDeletion(user, item.id, item.fileId);
    }
  }
}

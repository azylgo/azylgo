import { md5 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  NORMALIZED_PDF_MAX_OUTPUT_BYTES,
  NormalizedPdfStageError,
  type LargeNormalizedPdfAssembler,
  type NormalizedPdfStoredOutput,
} from "../db/dossier/normalized-pdf-stage";

const CALLBACK_PROTOCOL = "normalized-pdf-callback-v1";
const OUTPUT_SCHEMA_VERSION = "normalized-pdf-v1";
const MULTIPART_INTEGRITY_PROTOCOL = "r2-multipart-etag-v1";
const PART_SIZE_BYTES = 8 * 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9:_-]{8,180}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const MULTIPART_ETAG = /^[a-f0-9]{32}-[1-9][0-9]{0,3}$/;

type SecretSource = SecretsStoreSecret | string | undefined;

type ProcessorContainer = {
  startAndWaitForPorts(): Promise<unknown>;
  fetch(request: Request): Promise<Response>;
};

type ProcessorContainerNamespace = {
  getByName(name: string): ProcessorContainer;
};

export type LargeNormalizedPdfRuntime = {
  DB: D1Database;
  DERIVATIVES: R2Bucket;
  INTAKE_PROCESSOR?: unknown;
  NORMALIZED_PDF_CALLBACK_HMAC?: SecretSource;
};

type CallbackContext = {
  jobId: string;
  runId: string;
  workerId: string;
  documentVersionId: string;
  manifestSha256: string;
};

type AuthorizedPage = CallbackContext & {
  storage_key: string;
  render_sha256: string;
  width_px: number;
  height_px: number;
};

function fail(code: string, retryable: boolean, delaySeconds?: number): never {
  throw new NormalizedPdfStageError(code, retryable, delaySeconds);
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeEtag(value: string | undefined) {
  return (value ?? "").trim().replace(/^"|"$/g, "").toLowerCase();
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
    return fail("NORMALIZED_CALLBACK_KEY_UNAVAILABLE", true);
  }
  const padded = normalized.replace(/=+$/g, "") + "=".repeat((4 - (normalized.replace(/=+$/g, "").length % 4)) % 4);
  try {
    return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  } catch {
    return fail("NORMALIZED_CALLBACK_KEY_UNAVAILABLE", true);
  }
}

async function secretBytes(source: SecretSource) {
  let value = "";
  try {
    value = typeof source === "string" ? source.trim() : (await source?.get() ?? "").trim();
  } catch {
    return fail("NORMALIZED_CALLBACK_KEY_UNAVAILABLE", true);
  }
  if (!value.startsWith("base64:")) return fail("NORMALIZED_CALLBACK_KEY_UNAVAILABLE", true);
  const bytes = decodeBase64(value.slice(7));
  if (bytes.byteLength !== 32) return fail("NORMALIZED_CALLBACK_KEY_UNAVAILABLE", true);
  return bytes;
}

function callbackMaterial(input: CallbackContext) {
  if (![input.jobId, input.runId, input.workerId, input.documentVersionId].every((value) => SAFE_ID.test(value))
    || !SHA256_HEX.test(input.manifestSha256)) {
    return fail("NORMALIZED_DATABASE_INVARIANT", false);
  }
  return [
    "azylgo",
    CALLBACK_PROTOCOL,
    input.jobId,
    input.runId,
    input.workerId,
    input.documentVersionId,
    input.manifestSha256,
  ].join("\n");
}

export async function createNormalizedPdfCallbackToken(
  source: SecretSource,
  input: CallbackContext,
) {
  const key = await crypto.subtle.importKey(
    "raw",
    (await secretBytes(source)).buffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(callbackMaterial(input)),
  );
  return base64Url(new Uint8Array(signature));
}

function constantTimeEqual(left: string, right: string) {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  if (leftBytes.byteLength !== rightBytes.byteLength) return false;
  let mismatch = 0;
  for (let index = 0; index < leftBytes.byteLength; index += 1) {
    mismatch |= leftBytes[index] ^ rightBytes[index];
  }
  return mismatch === 0;
}

function internalResponse(code: string, status: number) {
  return new Response(JSON.stringify({ code }), {
    status,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

function normalizeContentType(value: string | undefined) {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

async function renewLargePdfLease(input: {
  db: D1Database;
  jobId: string;
  runId: string;
  workerId: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const leaseExpiresAt = new Date(now.getTime() + 900_000).toISOString();
  const result = await input.db.prepare(`UPDATE dossier_processing_jobs
    SET lease_expires_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND lease_expires_at IS NOT NULL AND lease_expires_at > ?
      AND EXISTS (SELECT 1 FROM dossier_processing_runs
        WHERE id = ? AND job_id = dossier_processing_jobs.id AND status = 'started')`
  ).bind(
    leaseExpiresAt, nowIso, input.jobId, input.workerId, nowIso, input.runId,
  ).run();
  return Number(result.meta.changes ?? 0) === 1;
}

async function authorizedPage(
  runtime: LargeNormalizedPdfRuntime,
  input: { jobId: string; runId: string; pageVersionId: string; token: string },
) {
  const now = new Date();
  const nowIso = now.toISOString();
  const row = await runtime.DB.prepare(`SELECT job.id AS jobId, run.id AS runId,
      job.lease_owner AS workerId,
      version.id AS documentVersionId, version.manifest_sha256 AS manifestSha256,
      page_version.render_storage_key AS storage_key,
      page_version.render_sha256, page_version.width_px, page_version.height_px
    FROM dossier_processing_jobs job
    JOIN dossier_processing_runs run ON run.job_id = job.id
    JOIN dossier_document_versions version
      ON version.id = json_extract(job.input_version, '$.documentVersionId')
    JOIN dossier_documents document ON document.id = version.document_id
    JOIN dossier_document_version_pages manifest_page
      ON manifest_page.document_version_id = version.id
    JOIN dossier_page_versions page_version
      ON page_version.id = manifest_page.page_version_id
    JOIN dossier_pages page ON page.id = page_version.page_id
    WHERE job.id = ? AND run.id = ? AND page_version.id = ?
      AND job.stage = 'normalized_pdf' AND job.status = 'processing'
      AND job.lease_owner IS NOT NULL AND job.lease_expires_at IS NOT NULL
      AND job.lease_expires_at > ? AND run.status = 'started'
      AND document.dossier_id = job.dossier_id AND document.status = 'confirmed'
      AND version.confirmation_status IN ('user_confirmed','reviewer_confirmed')
      AND page.status = 'active' AND page_version.quality_status <> 'unusable'
      AND json_type(job.input_version, '$.pageVersionIds') = 'array'
      AND EXISTS (SELECT 1 FROM json_each(job.input_version, '$.pageVersionIds') member
        WHERE member.value = page_version.id)`
  ).bind(input.jobId, input.runId, input.pageVersionId, nowIso).first<AuthorizedPage>();
  if (!row) return null;
  const context: CallbackContext = {
    jobId: row.jobId,
    runId: row.runId,
    workerId: row.workerId,
    documentVersionId: row.documentVersionId,
    manifestSha256: row.manifestSha256,
  };
  const expected = await createNormalizedPdfCallbackToken(
    runtime.NORMALIZED_PDF_CALLBACK_HMAC,
    context,
  );
  if (!constantTimeEqual(input.token, expected)) return null;
  const leaseExpiresAt = new Date(now.getTime() + 900_000).toISOString();
  const renewed = await runtime.DB.prepare(`UPDATE dossier_processing_jobs
    SET lease_expires_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND lease_expires_at IS NOT NULL AND lease_expires_at > ?
      AND EXISTS (SELECT 1 FROM dossier_processing_runs
        WHERE id = ? AND job_id = dossier_processing_jobs.id AND status = 'started')`
  ).bind(
    leaseExpiresAt, nowIso, input.jobId, row.workerId, nowIso, input.runId,
  ).run();
  return Number(renewed.meta.changes ?? 0) === 1 ? row : null;
}

export async function handleLargeNormalizedPdfContainerOutbound(
  request: Request,
  runtime: LargeNormalizedPdfRuntime,
) {
  const url = new URL(request.url);
  const match = /^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})\/runs\/([A-Za-z0-9_-]{20,120})\/pages\/([A-Za-z0-9:_-]{8,180})$/.exec(url.pathname);
  if (url.hostname !== "normalized-pdf-source.internal" || request.method !== "GET" || !match) {
    return internalResponse("NOT_FOUND", 404);
  }
  try {
    const token = request.headers.get("x-azylgo-callback-token") ?? "";
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)
      || request.headers.get("x-azylgo-run-id") !== match[2]) {
      return internalResponse("UNAUTHORIZED", 401);
    }
    const page = await authorizedPage(runtime, {
      jobId: match[1],
      runId: match[2],
      pageVersionId: match[3],
      token,
    });
    if (!page) return internalResponse("UNAUTHORIZED", 401);
    const object = await runtime.DERIVATIVES.get(page.storage_key);
    const contentType = normalizeContentType(object?.httpMetadata?.contentType);
    if (!object?.body || !Number.isSafeInteger(object.size) || object.size < 1
      || object.size > 32_000_000
      || (contentType !== "image/jpeg" && contentType !== "image/png")
      || !SHA256_HEX.test(page.render_sha256)
      || (object.customMetadata?.sha256 && object.customMetadata.sha256 !== page.render_sha256)) {
      if (object?.body) await object.body.cancel();
      return internalResponse("SOURCE_UNAVAILABLE", 410);
    }
    return new Response(object.body, {
      status: 200,
      headers: {
        "cache-control": "private, no-store, max-age=0",
        "content-length": String(object.size),
        "content-type": contentType,
        "x-azylgo-source-sha256": page.render_sha256,
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof NormalizedPdfStageError
      && error.code === "NORMALIZED_CALLBACK_KEY_UNAVAILABLE") {
      return internalResponse("AUTH_UNAVAILABLE", 503);
    }
    return internalResponse("STORAGE_UNAVAILABLE", 503);
  }
}

function isContainer(value: unknown): value is ProcessorContainer {
  return value !== null && typeof value === "object"
    && typeof (value as { startAndWaitForPorts?: unknown }).startAndWaitForPorts === "function"
    && typeof (value as { fetch?: unknown }).fetch === "function";
}

function containerNamespace(runtime: LargeNormalizedPdfRuntime): ProcessorContainerNamespace {
  const candidate = runtime.INTAKE_PROCESSOR;
  if (!candidate || typeof candidate !== "object"
    || typeof (candidate as { getByName?: unknown }).getByName !== "function") {
    return fail("NORMALIZED_CONTAINER_UNAVAILABLE", true);
  }
  const getByName = (candidate as { getByName(name: string): unknown }).getByName.bind(candidate);
  return {
    getByName(name: string) {
      const container = getByName(name);
      if (!isContainer(container)) return fail("NORMALIZED_CONTAINER_UNAVAILABLE", true);
      return container;
    },
  };
}

function expectedOutputKey(input: {
  dossierId: string;
  documentVersionId: string;
  jobId: string;
  runId: string;
  sha256: string;
}) {
  if (![input.dossierId, input.documentVersionId, input.jobId, input.runId].every((value) => SAFE_ID.test(value))
    || !SHA256_HEX.test(input.sha256)) {
    return fail("NORMALIZED_DATABASE_INVARIANT", false);
  }
  return `normalized/${input.dossierId}/${input.documentVersionId}/${input.jobId}/${input.runId}/${input.sha256}.pdf`;
}

function exactLargeOutput(input: {
  object: R2Object | null;
  expected: NormalizedPdfStoredOutput;
  documentVersionId: string;
  manifestSha256: string;
  jobId: string;
  runId: string;
  multipartEtag: string;
}) {
  const object = input.object;
  if (!object
    || object.key !== input.expected.key
    || object.size !== input.expected.sizeBytes
    || normalizeContentType(object.httpMetadata?.contentType) !== "application/pdf"
    || object.customMetadata?.sha256 !== input.expected.sha256
    || object.customMetadata?.sizeBytes !== String(input.expected.sizeBytes)
    || object.customMetadata?.schemaVersion !== OUTPUT_SCHEMA_VERSION
    || object.customMetadata?.documentVersionId !== input.documentVersionId
    || object.customMetadata?.manifestSha256 !== input.manifestSha256
    || object.customMetadata?.jobId !== input.jobId
    || object.customMetadata?.runId !== input.runId
    || object.customMetadata?.integrityProtocol !== MULTIPART_INTEGRITY_PROTOCOL
    || object.customMetadata?.multipartEtag !== input.multipartEtag
    || normalizeEtag(object.etag) !== input.multipartEtag) {
    return fail("NORMALIZED_OUTPUT_INTEGRITY_FAILED", false);
  }
  return input.expected;
}

function concat(left: Uint8Array, right: Uint8Array) {
  const result = new Uint8Array(left.byteLength + right.byteLength);
  result.set(left);
  result.set(right, left.byteLength);
  return result;
}

async function uploadVerifiedMultipart(input: {
  response: Response;
  derivatives: R2Bucket;
  output: NormalizedPdfStoredOutput;
  documentVersionId: string;
  manifestSha256: string;
  jobId: string;
  runId: string;
  workerId: string;
  expectedMultipartEtag: string;
  db: D1Database;
  now?: Date;
}) {
  if (!input.response.body) return fail("NORMALIZED_CONTAINER_INVALID", true);
  const existing = await input.derivatives.head(input.output.key);
  if (existing) {
    await input.response.body.cancel();
    return exactLargeOutput({
      object: existing,
      expected: input.output,
      documentVersionId: input.documentVersionId,
      manifestSha256: input.manifestSha256,
      jobId: input.jobId,
      runId: input.runId,
      multipartEtag: input.expectedMultipartEtag,
    });
  }
  const upload = await input.derivatives.createMultipartUpload(input.output.key, {
    httpMetadata: {
      contentType: "application/pdf",
      cacheControl: "private, no-store, max-age=0",
      contentDisposition: "attachment; filename=\"document.pdf\"",
    },
    customMetadata: {
      sha256: input.output.sha256,
      sizeBytes: String(input.output.sizeBytes),
      schemaVersion: OUTPUT_SCHEMA_VERSION,
      documentVersionId: input.documentVersionId,
      manifestSha256: input.manifestSha256,
      jobId: input.jobId,
      runId: input.runId,
      integrityProtocol: MULTIPART_INTEGRITY_PROTOCOL,
      multipartEtag: input.expectedMultipartEtag,
    },
  });
  const reader = input.response.body.getReader();
  const uploadedParts: R2UploadedPart[] = [];
  const partDigests: Uint8Array[] = [];
  const fullDigest = sha256.create();
  let partBuffer = new Uint8Array(PART_SIZE_BYTES);
  let partOffset = 0;
  let received = 0;
  let completed = false;
  try {
    const uploadPart = async (bytes: Uint8Array) => {
      try {
        const digest = md5(bytes);
        const expectedEtag = hex(digest);
        const uploaded = await upload.uploadPart(uploadedParts.length + 1, bytes);
        if (normalizeEtag(uploaded.etag) !== expectedEtag) {
          return fail("NORMALIZED_OUTPUT_INTEGRITY_FAILED", false);
        }
        uploadedParts.push(uploaded);
        partDigests.push(digest);
        if (!await renewLargePdfLease({
          db: input.db,
          jobId: input.jobId,
          runId: input.runId,
          workerId: input.workerId,
          now: input.now,
        })) return fail("NORMALIZED_LEASE_LOST", true, 30);
      } finally {
        bytes.fill(0);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > input.output.sizeBytes || received > NORMALIZED_PDF_MAX_OUTPUT_BYTES) {
        await reader.cancel();
        return fail("NORMALIZED_OUTPUT_TOO_LARGE", false);
      }
      fullDigest.update(value);
      let valueOffset = 0;
      while (valueOffset < value.byteLength) {
        const length = Math.min(PART_SIZE_BYTES - partOffset, value.byteLength - valueOffset);
        partBuffer.set(value.subarray(valueOffset, valueOffset + length), partOffset);
        partOffset += length;
        valueOffset += length;
        if (partOffset === PART_SIZE_BYTES) {
          await uploadPart(partBuffer);
          partBuffer = new Uint8Array(PART_SIZE_BYTES);
          partOffset = 0;
        }
      }
      value.fill(0);
    }
    if (partOffset || !uploadedParts.length) await uploadPart(partBuffer.slice(0, partOffset));
    if (received !== input.output.sizeBytes || hex(fullDigest.digest()) !== input.output.sha256) {
      return fail("NORMALIZED_OUTPUT_INTEGRITY_FAILED", false);
    }
    const multipartBytes = new Uint8Array(partDigests.length * 16);
    for (const [index, digest] of partDigests.entries()) multipartBytes.set(digest, index * 16);
    const calculatedMultipartEtag = `${hex(md5(multipartBytes))}-${partDigests.length}`;
    if (calculatedMultipartEtag !== input.expectedMultipartEtag) {
      return fail("NORMALIZED_OUTPUT_INTEGRITY_FAILED", false);
    }
    const object = await upload.complete(uploadedParts);
    completed = true;
    return exactLargeOutput({
      object,
      expected: input.output,
      documentVersionId: input.documentVersionId,
      manifestSha256: input.manifestSha256,
      jobId: input.jobId,
      runId: input.runId,
      multipartEtag: input.expectedMultipartEtag,
    });
  } catch (error) {
    if (!completed) {
      await upload.abort().catch(() => undefined);
    } else {
      try {
        const object = await input.derivatives.head(input.output.key);
        if (object?.customMetadata?.jobId === input.jobId
          && object.customMetadata?.runId === input.runId
          && object.customMetadata?.sha256 === input.output.sha256) {
          await input.derivatives.delete(input.output.key);
        }
      } catch {
        // A private unattached object is safer than deleting an object whose ownership is uncertain.
      }
    }
    if (error instanceof NormalizedPdfStageError) throw error;
    return fail("NORMALIZED_OUTPUT_UNAVAILABLE", true);
  } finally {
    await reader.cancel().catch(() => undefined);
    partBuffer.fill(0);
  }
}

async function boundedContainerError(response: Response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  let bytes = new Uint8Array(0);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (bytes.byteLength + value.byteLength > 1_024) {
        await reader.cancel();
        return "";
      }
      bytes = concat(bytes, value);
    }
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      && typeof (parsed as { code?: unknown }).code === "string"
      ? (parsed as { code: string }).code
      : "";
  } catch {
    return "";
  }
}

export function createLargeNormalizedPdfAssembler(
  runtime: LargeNormalizedPdfRuntime,
): LargeNormalizedPdfAssembler {
  return async (input) => {
    const context: CallbackContext = {
      jobId: input.job.id,
      runId: input.runId,
      workerId: input.workerId,
      documentVersionId: input.documentVersionId,
      manifestSha256: input.manifestSha256,
    };
    const callbackToken = await createNormalizedPdfCallbackToken(
      runtime.NORMALIZED_PDF_CALLBACK_HMAC,
      context,
    );
    const payload = JSON.stringify({
      protocolVersion: 1,
      operation: "NORMALIZED_PDF",
      jobId: input.job.id,
      runId: input.runId,
      callbackToken,
      sourceManifestSha256: input.manifestSha256,
      maxOutputBytes: NORMALIZED_PDF_MAX_OUTPUT_BYTES,
      partSizeBytes: PART_SIZE_BYTES,
      jobTimeoutSeconds: 2_700,
      pages: input.pages.map((page) => ({
        pageVersionId: page.pageVersionId,
        position: page.position,
        sourceUrl: `http://normalized-pdf-source.internal/v1/jobs/${input.job.id}/runs/${input.runId}/pages/${page.pageVersionId}`,
        sourceSizeBytes: page.sizeBytes,
        sourceSha256: page.sha256,
        contentType: page.contentType,
        widthPx: page.widthPx,
        heightPx: page.heightPx,
      })),
    });
    if (new TextEncoder().encode(payload).byteLength > 512 * 1024) {
      return fail("NORMALIZED_MANIFEST_INVALID", false);
    }
    let response: Response;
    try {
      const container = containerNamespace(runtime).getByName(input.job.id);
      await container.startAndWaitForPorts();
      response = await container.fetch(new Request("http://container/v1/normalized-pdf", {
        method: "POST",
        headers: {
          "cache-control": "no-store",
          "content-type": "application/json; charset=utf-8",
        },
        body: payload,
      }));
    } catch (error) {
      if (error instanceof NormalizedPdfStageError) throw error;
      return fail("NORMALIZED_CONTAINER_UNAVAILABLE", true);
    }
    if (response.status !== 200) {
      const code = await boundedContainerError(response);
      if (response.status === 413 || response.status === 422) {
        return fail(
          code === "OUTPUT_TOO_LARGE" ? "NORMALIZED_OUTPUT_TOO_LARGE" : "NORMALIZED_SOURCE_INVALID",
          false,
        );
      }
      return fail("NORMALIZED_CONTAINER_UNAVAILABLE", true);
    }
    const sha = response.headers.get("x-azylgo-output-sha256") ?? "";
    const multipartEtag = response.headers.get("x-azylgo-r2-multipart-etag") ?? "";
    const declaredSize = Number(response.headers.get("content-length") ?? 0);
    if (normalizeContentType(response.headers.get("content-type") ?? undefined) !== "application/pdf"
      || response.headers.get("x-azylgo-protocol-version") !== "1"
      || response.headers.get("x-azylgo-source-manifest-sha256") !== input.manifestSha256
      || !SHA256_HEX.test(sha)
      || !MULTIPART_ETAG.test(multipartEtag)
      || !Number.isSafeInteger(declaredSize) || declaredSize < 1
      || declaredSize > NORMALIZED_PDF_MAX_OUTPUT_BYTES) {
      if (response.body) await response.body.cancel();
      return fail("NORMALIZED_CONTAINER_INVALID", true);
    }
    const output: NormalizedPdfStoredOutput = {
      key: expectedOutputKey({
        dossierId: input.job.dossier_id,
        documentVersionId: input.documentVersionId,
        jobId: input.job.id,
        runId: input.runId,
        sha256: sha,
      }),
      sha256: sha,
      sizeBytes: declaredSize,
    };
    return uploadVerifiedMultipart({
      response,
      derivatives: input.derivatives,
      output,
      documentVersionId: input.documentVersionId,
      manifestSha256: input.manifestSha256,
      jobId: input.job.id,
      runId: input.runId,
      workerId: input.workerId,
      expectedMultipartEtag: multipartEtag,
      db: input.db,
      now: input.now,
    });
  };
}

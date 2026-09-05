import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { DOCUMENT_ANALYSIS_PROVIDER, type DocumentAnalysis } from "../lib/document-analysis";
import {
  PrivateAiBridgeError,
  MAX_PRIVATE_AI_IMAGE_BYTES,
  buildPrivateAiFactsInput,
  buildPrivateAiOcrInput,
  canonicalPrivateAiJson,
  documentAnalysisFromPrivateAiResult,
  extractPrivateAiOcrText,
  isPrivateAiSupportedImage,
  isPrivateAiWorkflowPayload,
  privateAiErrorCode,
  privateAiFailureReason,
  privateAiJobIdentity,
  privateAiJobRequest,
  privateAiProviderPhase,
  privateAiResultAck,
  privateAiSha256Digest,
  privateAiSourceVersionId,
  sealPrivateAiInput,
  validatePrivateAiCapability,
  validatePrivateAiGroundedResult,
  validatePrivateAiJobStatus,
  type PrivateAiDocumentAnalysisPayload,
  type PrivateAiJobStatus,
  type PrivateAiGroundedResult,
  type PrivateAiOperation,
  type PrivateAiSubmittedJob,
} from "../lib/private-ai-document-analysis";

type PrivateAiWorkflowEnv = {
  DB: D1Database;
  BUCKET: R2Bucket;
  PRIVATE_AI_SERVICE: Fetcher;
};

type PrivateAiServiceEnv = Pick<PrivateAiWorkflowEnv, "PRIVATE_AI_SERVICE">;

type WorkflowDocument = {
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  profileId: string;
  caseId: string | null;
  accountId: string;
  extractedObjectKey: string | null;
  extractedObjectVersion: string | null;
  extractedDigest: string | null;
  sourceDigest: string;
  sourceObjectVersion: string;
};

type OcrSource = {
  objectKey: string;
  objectVersion: string;
  digest: string;
};

const PRIVATE_AI_URL = "https://private-ai.internal";
const MAX_JSON_BYTES = 4 * 1024 * 1024;
const MAX_OCR_BYTES = 400_000;
const MAX_POLL_ATTEMPTS = 125;
const MAX_RUNTIME_ATTEMPTS = 3;
const MUTATION_STEP = Object.freeze({
  retries: { limit: 0, delay: "1 second" as const },
  timeout: "5 minutes" as const,
  sensitive: "output" as const,
});
const STATUS_STEP = Object.freeze({
  retries: { limit: 2, delay: "5 seconds" as const, backoff: "constant" as const },
  timeout: "30 seconds" as const,
  sensitive: "output" as const,
});
const ACK_STEP = Object.freeze({
  retries: { limit: 16, delay: "30 seconds" as const, backoff: "constant" as const },
  timeout: "30 seconds" as const,
  sensitive: "output" as const,
});
const STAGE_RETRY_DELAYS = Object.freeze([
  "15 seconds",
  "30 seconds",
  "1 minute",
  "2 minutes",
  "4 minutes",
  "5 minutes",
  "5 minutes",
  "5 minutes",
  "5 minutes",
] as const);

type StageSubmitOutcome =
  | { ok: true; job: PrivateAiSubmittedJob }
  | { ok: false; code: string };

type PrivateAiRuntimeAttempt = {
  attemptNumber: number;
  jobId: string;
  attemptId: string;
  idempotencyKey: string;
};

export function privateAiStageRetryable(code: string) {
  return code === "PRIVATE_AI_SERVICE_UNAVAILABLE"
    || /^PRIVATE_AI_(CAPABILITY|INPUT_STAGE|JOB_SUBMIT)_HTTP_(429|502|503|504)$/.test(code);
}

export function privateAiRuntimeAttemptRetryable(code: string | null) {
  return code === "RUNTIME_RESTARTED"
    || code === "JOB_DEADLINE_EXCEEDED"
    || code === "MODEL_ENDPOINT_UNAVAILABLE"
    || code === "MODEL_DEADLINE_EXCEEDED";
}

function bridgeError(code: string): never {
  throw new PrivateAiBridgeError(code);
}

async function discardResponse(response: Response) {
  if (response.body) await response.body.cancel();
}

async function boundedJson(response: Response, maximumBytes = MAX_JSON_BYTES): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maximumBytes) {
    await discardResponse(response);
    bridgeError("PRIVATE_AI_RESPONSE_TOO_LARGE");
  }
  if (!response.body) bridgeError("PRIVATE_AI_RESPONSE_MISSING");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        bridgeError("PRIVATE_AI_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
    chunk.fill(0);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    bridgeError("PRIVATE_AI_RESPONSE_INVALID_JSON");
  } finally {
    bytes.fill(0);
  }
}

async function serviceRequest(env: PrivateAiServiceEnv, path: string, init: RequestInit = {}) {
  if (!path.startsWith("/v1/") || path.includes("?") || path.includes("#")) bridgeError("PRIVATE_AI_PATH_INVALID");
  try {
    const response = await env.PRIVATE_AI_SERVICE.fetch(new Request(`${PRIVATE_AI_URL}${path}`, {
      ...init,
      redirect: "manual",
      headers: {
        "cache-control": "private, no-store, max-age=0",
        ...(init.headers ?? {}),
      },
    }));
    if (response.status >= 300 && response.status < 400) {
      await discardResponse(response);
      bridgeError("PRIVATE_AI_REDIRECT_REJECTED");
    }
    return response;
  } catch {
    bridgeError("PRIVATE_AI_SERVICE_UNAVAILABLE");
  }
}

async function capability(env: PrivateAiWorkflowEnv) {
  const response = await serviceRequest(env, "/v1/capabilities", { method: "GET" });
  if (response.status !== 200) {
    await discardResponse(response);
    bridgeError(`PRIVATE_AI_CAPABILITY_HTTP_${response.status}`);
  }
  return validatePrivateAiCapability(await boundedJson(response, 64 * 1024));
}

function profileAuthorizationGuard(documentAlias: string, requesterIdExpression: string) {
  return `EXISTS (
    SELECT 1 FROM accounts requester
    JOIN person_profiles active_profile ON active_profile.id = ${documentAlias}.profile_id
      AND active_profile.deleted_at IS NULL
    WHERE requester.id = ${requesterIdExpression} AND (
      active_profile.created_by_account_id = requester.id
      OR EXISTS (SELECT 1 FROM profile_email_access e
        WHERE e.profile_id = active_profile.id AND e.email = requester.email COLLATE NOCASE AND e.status = 'active')
      OR EXISTS (SELECT 1 FROM profile_access_grants g
        JOIN representative_profiles r ON r.id = g.representative_id
        WHERE g.profile_id = active_profile.id AND r.account_id = requester.id AND g.status = 'active')
      OR EXISTS (SELECT 1 FROM organization_profile_access x
        JOIN organizations o ON o.id = x.organization_id AND o.status = 'active'
        JOIN organization_memberships m ON m.organization_id = o.id
          AND m.account_id = requester.id AND m.status = 'active'
        WHERE x.profile_id = active_profile.id AND x.status = 'active')
    )
  )`;
}

const CASE_ANALYSIS_AUTHORIZATION_GUARD = `EXISTS (
  SELECT 1 FROM case_documents source_document
  WHERE source_document.id = case_document_analyses.document_id
    AND source_document.case_id = case_document_analyses.case_id
    AND source_document.deleted_at IS NULL
    AND ${profileAuthorizationGuard("source_document", "case_document_analyses.requested_by_account_id")}
)`;

const V118_ANALYSIS_AUTHORIZATION_GUARD = profileAuthorizationGuard(
  "v118_profile_documents",
  "v118_profile_documents.analysis_requested_by_account_id",
);

export async function activeDocument(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  phase: "pending" | "ocr" | "publishing",
): Promise<WorkflowDocument> {
  const provider = privateAiProviderPhase(payload.token, phase);
  if (payload.kind === "case") {
    const row = await env.DB.prepare(
      `SELECT d.object_key, d.content_type, d.size_bytes, d.profile_id, d.case_id, d.digest, d.object_version,
        a.requested_by_account_id, a.extracted_object_key, a.extracted_object_version, a.extracted_digest
       FROM case_document_analyses a
       JOIN case_documents d ON d.id = a.document_id
       WHERE a.document_id = ? AND a.status = 'processing' AND a.provider = ?
         AND d.deleted_at IS NULL
         AND ${profileAuthorizationGuard("d", "a.requested_by_account_id")}`,
    ).bind(payload.documentId, provider).first<{
      object_key: string;
      content_type: string;
      size_bytes: number;
      profile_id: string;
      case_id: string;
      requested_by_account_id: string;
      extracted_object_key: string | null;
      extracted_object_version: string | null;
      extracted_digest: string | null;
      digest: string;
      object_version: string;
    }>();
    if (!row) bridgeError("PRIVATE_AI_STALE_TOKEN");
    return {
      objectKey: row.object_key,
      contentType: row.content_type,
      sizeBytes: Number(row.size_bytes),
      profileId: row.profile_id,
      caseId: row.case_id,
      accountId: row.requested_by_account_id,
      extractedObjectKey: row.extracted_object_key,
      extractedObjectVersion: row.extracted_object_version,
      extractedDigest: row.extracted_digest,
      sourceDigest: row.digest,
      sourceObjectVersion: row.object_version,
    };
  }
  const row = await env.DB.prepare(
    `SELECT d.object_key, d.content_type, d.size_bytes, d.profile_id, d.analysis_requested_by_account_id,
      d.extracted_object_key, d.extracted_object_version, d.extracted_digest, d.digest, d.object_version
     FROM v118_profile_documents d
     WHERE d.id = ? AND d.analysis_status = 'processing' AND d.analysis_provider = ? AND d.deleted_at IS NULL
       AND d.analysis_requested_by_account_id IS NOT NULL
       AND ${profileAuthorizationGuard("d", "d.analysis_requested_by_account_id")}`,
  ).bind(payload.documentId, provider).first<{
    object_key: string;
    content_type: string;
    size_bytes: number;
    profile_id: string;
    analysis_requested_by_account_id: string;
    extracted_object_key: string | null;
    extracted_object_version: string | null;
    extracted_digest: string | null;
    digest: string;
    object_version: string;
  }>();
  if (!row) bridgeError("PRIVATE_AI_STALE_TOKEN");
  return {
    objectKey: row.object_key,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    profileId: row.profile_id,
    caseId: null,
    accountId: row.analysis_requested_by_account_id,
    extractedObjectKey: row.extracted_object_key,
    extractedObjectVersion: row.extracted_object_version,
    extractedDigest: row.extracted_digest,
    sourceDigest: row.digest,
    sourceObjectVersion: row.object_version,
  };
}

async function activeOcrSource(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
): Promise<OcrSource> {
  const provider = privateAiProviderPhase(payload.token, "ocr");
  const activeDocumentJoin = payload.kind === "case"
    ? `JOIN case_document_analyses analysis ON analysis.document_id = r.document_id
       JOIN case_documents source_document ON source_document.id = analysis.document_id`
    : "JOIN v118_profile_documents source_document ON source_document.id = r.document_id";
  const activeDocumentGuard = payload.kind === "case"
    ? `analysis.status = 'processing' AND analysis.provider = ?
       AND source_document.deleted_at IS NULL
       AND ${profileAuthorizationGuard("source_document", "analysis.requested_by_account_id")}`
    : `source_document.analysis_status = 'processing' AND source_document.analysis_provider = ?
       AND source_document.deleted_at IS NULL
       AND source_document.analysis_requested_by_account_id IS NOT NULL
       AND ${profileAuthorizationGuard("source_document", "source_document.analysis_requested_by_account_id")}`;
  const row = await env.DB.prepare(
    `SELECT r.extracted_object_key, r.extracted_object_version, r.extracted_digest
     FROM private_ai_analysis_receipts r
     JOIN private_ai_analysis_attempts attempt
       ON attempt.kind = r.kind AND attempt.document_id = r.document_id
       AND attempt.workflow_token = r.workflow_token AND attempt.operation = r.operation
       AND attempt.attempt_number = r.attempt_number AND attempt.status = 'published'
       AND attempt.job_id = r.job_id AND attempt.attempt_id = r.attempt_id
       AND attempt.manifest_id = r.manifest_id AND attempt.input_digest = r.input_digest
       AND attempt.source_digest = r.source_digest AND attempt.source_version_id = r.source_version_id
     ${activeDocumentJoin}
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = 'ocr-layout'
       AND ${activeDocumentGuard}`,
  ).bind(
    receiptId(payload, "ocr-layout"), payload.kind, payload.documentId, payload.token,
    provider,
  ).first<{
    extracted_object_key: string | null;
    extracted_object_version: string | null;
    extracted_digest: string | null;
  }>();
  if (
    row?.extracted_object_key !== extractedObjectKey(payload)
    || !row.extracted_object_version
    || !/^sha256:[a-f0-9]{64}$/.test(row.extracted_digest ?? "")
  ) bridgeError("PRIVATE_AI_OCR_RECEIPT_INVALID");
  return {
    objectKey: row.extracted_object_key,
    objectVersion: row.extracted_object_version,
    digest: row.extracted_digest as string,
  };
}

function runtimeAttemptRowId(
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
  attemptNumber: number,
) {
  return `${payload.kind}:${payload.documentId}:${payload.token}:${operation}:${attemptNumber}`;
}

async function readLatestRuntimeAttempt(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
) {
  return env.DB.prepare(
    `SELECT attempt_number, job_id, attempt_id, idempotency_key, status, error_code
     FROM private_ai_analysis_attempts
     WHERE kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
     ORDER BY attempt_number DESC LIMIT 1`,
  ).bind(payload.kind, payload.documentId, payload.token, operation).first<{
    attempt_number: number;
    job_id: string;
    attempt_id: string;
    idempotency_key: string;
    status: string;
    error_code: string;
  }>();
}

async function validateRuntimeAttempt(
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
  row: Awaited<ReturnType<typeof readLatestRuntimeAttempt>>,
  expectedNumber?: number,
): Promise<PrivateAiRuntimeAttempt> {
  if (
    !row
    || !Number.isSafeInteger(Number(row.attempt_number))
    || Number(row.attempt_number) < 1
    || Number(row.attempt_number) > MAX_RUNTIME_ATTEMPTS
    || row.status !== "active"
    || (expectedNumber !== undefined && Number(row.attempt_number) !== expectedNumber)
  ) {
    bridgeError("PRIVATE_AI_RUNTIME_ATTEMPT_STATE_INVALID");
  }
  const attemptNumber = Number(row.attempt_number);
  const identity = await privateAiJobIdentity(payload.token, operation, attemptNumber);
  if (
    row.job_id !== identity.jobId
    || row.attempt_id !== identity.attemptId
    || row.idempotency_key !== identity.idempotencyKey
  ) {
    bridgeError("PRIVATE_AI_RUNTIME_ATTEMPT_IDENTITY_INVALID");
  }
  return { attemptNumber, ...identity };
}

export async function claimPrivateAiRuntimeAttempt(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
) {
  const identity = await privateAiJobIdentity(payload.token, operation, 1);
  let mutationError: unknown;
  try {
    await env.DB.prepare(
      `INSERT INTO private_ai_analysis_attempts
        (id, kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id, idempotency_key)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    ).bind(
      runtimeAttemptRowId(payload, operation, 1), payload.kind, payload.documentId, payload.token,
      operation, identity.jobId, identity.attemptId, identity.idempotencyKey,
    ).run();
  } catch (error) {
    mutationError = error;
  }
  try {
    return await validateRuntimeAttempt(payload, operation, await readLatestRuntimeAttempt(env, payload, operation), 1);
  } catch (error) {
    if (mutationError) throw mutationError;
    throw error;
  }
}

async function recordRuntimeAttemptSubmission(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
) {
  let mutationError: unknown;
  try {
    await env.DB.prepare(
      `UPDATE private_ai_analysis_attempts SET
         manifest_id = ?, input_digest = ?, source_digest = ?, source_version_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
         AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND idempotency_key = ? AND status = 'active'
         AND (manifest_id = '' OR (manifest_id = ? AND input_digest = ? AND source_digest = ? AND source_version_id = ?))
         AND NOT EXISTS (
           SELECT 1 FROM private_ai_analysis_attempts previous
           WHERE previous.kind = ? AND previous.document_id = ? AND previous.workflow_token = ?
             AND previous.operation = ? AND previous.attempt_number < ?
             AND (previous.manifest_id != ? OR previous.input_digest != ?
               OR previous.source_digest != ? OR previous.source_version_id != ?)
         )`,
    ).bind(
      job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
      runtimeAttemptRowId(payload, job.operation, job.attemptNumber), payload.kind, payload.documentId,
      payload.token, job.operation, job.attemptNumber, job.jobId, job.attemptId, job.idempotencyKey,
      job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
      payload.kind, payload.documentId, payload.token, job.operation, job.attemptNumber,
      job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
    ).run();
  } catch (error) {
    mutationError = error;
  }
  const row = await env.DB.prepare(
    `SELECT status FROM private_ai_analysis_attempts
     WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
       AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND idempotency_key = ?
       AND manifest_id = ? AND input_digest = ? AND source_digest = ? AND source_version_id = ?`,
  ).bind(
    runtimeAttemptRowId(payload, job.operation, job.attemptNumber), payload.kind, payload.documentId,
    payload.token, job.operation, job.attemptNumber, job.jobId, job.attemptId, job.idempotencyKey,
    job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
  ).first<{ status: string }>();
  if (row?.status === "active") return;
  if (mutationError) throw mutationError;
  bridgeError("PRIVATE_AI_RUNTIME_ATTEMPT_SUBMISSION_INVALID");
}

export async function supersedePrivateAiRuntimeAttempt(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
  current: PrivateAiRuntimeAttempt,
  errorCode: string,
) {
  if (!privateAiRuntimeAttemptRetryable(errorCode) || current.attemptNumber >= MAX_RUNTIME_ATTEMPTS) {
    bridgeError(`PRIVATE_AI_RUNTIME_${errorCode}`);
  }
  const nextNumber = current.attemptNumber + 1;
  const next = await privateAiJobIdentity(payload.token, operation, nextNumber);
  let mutationError: unknown;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE private_ai_analysis_attempts SET status = 'retryable_terminal', error_code = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
           AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND idempotency_key = ? AND status = 'active'`,
      ).bind(
        errorCode, runtimeAttemptRowId(payload, operation, current.attemptNumber), payload.kind,
        payload.documentId, payload.token, operation, current.attemptNumber, current.jobId,
        current.attemptId, current.idempotencyKey,
      ),
      env.DB.prepare(
        `INSERT INTO private_ai_analysis_attempts
          (id, kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id, idempotency_key)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM private_ai_analysis_attempts
           WHERE id = ? AND status = 'retryable_terminal' AND error_code = ?
         ) ON CONFLICT(id) DO NOTHING`,
      ).bind(
        runtimeAttemptRowId(payload, operation, nextNumber), payload.kind, payload.documentId, payload.token,
        operation, nextNumber, next.jobId, next.attemptId, next.idempotencyKey,
        runtimeAttemptRowId(payload, operation, current.attemptNumber), errorCode,
      ),
    ]);
  } catch (error) {
    mutationError = error;
  }
  try {
    return await validateRuntimeAttempt(
      payload,
      operation,
      await readLatestRuntimeAttempt(env, payload, operation),
      nextNumber,
    );
  } catch (error) {
    if (mutationError) throw mutationError;
    throw error;
  }
}

function publishRuntimeAttemptStatement(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
) {
  const attemptNumber = submittedAttemptNumber(job);
  return env.DB.prepare(
    `UPDATE private_ai_analysis_attempts SET status = 'published', error_code = '', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
       AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND idempotency_key = ?
       AND manifest_id = ? AND input_digest = ? AND source_digest = ? AND source_version_id = ? AND status = 'active'`,
  ).bind(
    runtimeAttemptRowId(payload, job.operation, attemptNumber), payload.kind, payload.documentId,
    payload.token, job.operation, attemptNumber, job.jobId, job.attemptId, job.idempotencyKey,
    job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
  );
}

export async function stageAndSubmit(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
  attemptNumber = 1,
): Promise<PrivateAiSubmittedJob> {
  const phase = operation === "ocr-layout" ? "pending" : "ocr";
  const preflightDocument = await activeDocument(env, payload, phase);
  const identity = await privateAiJobIdentity(payload.token, operation, attemptNumber);
  const currentCapability = await capability(env);
  // Capability can legitimately wait through a private-runtime cold start. Re-read
  // authorization and immutable source identity after that network boundary before
  // any dossier-bearing R2 read.
  const document = await activeDocument(env, payload, phase);
  if (
    document.objectKey !== preflightDocument.objectKey
    || document.contentType !== preflightDocument.contentType
    || document.sizeBytes !== preflightDocument.sizeBytes
    || document.profileId !== preflightDocument.profileId
    || document.caseId !== preflightDocument.caseId
    || document.accountId !== preflightDocument.accountId
    || document.extractedObjectKey !== preflightDocument.extractedObjectKey
    || document.extractedObjectVersion !== preflightDocument.extractedObjectVersion
    || document.extractedDigest !== preflightDocument.extractedDigest
    || document.sourceDigest !== preflightDocument.sourceDigest
    || document.sourceObjectVersion !== preflightDocument.sourceObjectVersion
  ) bridgeError("PRIVATE_AI_SOURCE_IDENTITY_CHANGED");
  let bundle: unknown;
  let sourceDigest: string;
  let sourceVersionId: string;
  if (operation === "ocr-layout") {
    if (!isPrivateAiSupportedImage(document.contentType)) bridgeError("PRIVATE_AI_INPUT_UNSUPPORTED");
    if (document.sizeBytes < 1 || document.sizeBytes > MAX_PRIVATE_AI_IMAGE_BYTES) bridgeError("PRIVATE_AI_INPUT_SIZE_INVALID");
    const object = await env.BUCKET.get(document.objectKey);
    if (!object || object.size !== document.sizeBytes) bridgeError("PRIVATE_AI_SOURCE_OBJECT_INVALID");
    const bytes = new Uint8Array(await object.arrayBuffer());
    try {
      if (bytes.byteLength !== document.sizeBytes) bridgeError("PRIVATE_AI_SOURCE_OBJECT_INVALID");
      sourceDigest = await privateAiSha256Digest(bytes);
      const storedDigest = document.sourceDigest
        ? (document.sourceDigest.startsWith("sha256:") ? document.sourceDigest : `sha256:${document.sourceDigest}`)
        : "";
      if (!storedDigest || !document.sourceObjectVersion) {
        if (storedDigest && storedDigest !== sourceDigest) bridgeError("PRIVATE_AI_SOURCE_DIGEST_MISMATCH");
        const provider = privateAiProviderPhase(payload.token, "pending");
        const backfilled = payload.kind === "case"
          ? await env.DB.prepare(
              `UPDATE case_documents SET digest = ?, object_version = ?
               WHERE id = ? AND object_key = ? AND digest = '' AND object_version = ''
                 AND EXISTS (SELECT 1 FROM case_document_analyses
                   WHERE document_id = ? AND status = 'processing' AND provider = ?)`,
            ).bind(sourceDigest, object.version, payload.documentId, document.objectKey, payload.documentId, provider).run()
          : await env.DB.prepare(
              `UPDATE v118_profile_documents SET object_version = ?
               WHERE id = ? AND object_key = ? AND object_version = '' AND digest = ?
                 AND analysis_status = 'processing' AND analysis_provider = ?`,
            ).bind(object.version, payload.documentId, document.objectKey, sourceDigest.slice(7), provider).run();
        if (backfilled.meta.changes !== 1) bridgeError("PRIVATE_AI_SOURCE_IDENTITY_MISSING");
      } else if (storedDigest !== sourceDigest || document.sourceObjectVersion !== object.version) {
        bridgeError("PRIVATE_AI_SOURCE_REVISION_MISMATCH");
      }
      sourceVersionId = await privateAiSourceVersionId({
        kind: payload.kind,
        objectKey: document.objectKey,
        objectVersion: object.version,
        sourceDigest,
      });
      ({ bundle, sourceDigest } = await buildPrivateAiOcrInput(bytes, document.contentType, sourceVersionId));
    } finally {
      bytes.fill(0);
    }
  } else {
    const source = await activeOcrSource(env, payload);
    const object = await env.BUCKET.get(source.objectKey);
    if (!object || object.size < 1 || object.size > MAX_OCR_BYTES) bridgeError("PRIVATE_AI_OCR_OBJECT_INVALID");
    const text = await object.text();
    if (!text || text.length > 300_000 || text !== text.trim()) bridgeError("PRIVATE_AI_OCR_OBJECT_INVALID");
    sourceDigest = await privateAiSha256Digest(text);
    if (source.digest !== sourceDigest || source.objectVersion !== object.version) {
      bridgeError("PRIVATE_AI_OCR_REVISION_MISMATCH");
    }
    sourceVersionId = await privateAiSourceVersionId({
      kind: payload.kind,
      objectKey: source.objectKey,
      objectVersion: object.version,
      sourceDigest,
    });
    ({ bundle, sourceDigest } = await buildPrivateAiFactsInput(text, sourceVersionId));
  }

  const sealed = await sealPrivateAiInput(bundle, identity.jobId, currentCapability);
  let stagedResponse: Response;
  try {
    stagedResponse = await serviceRequest(env, `/v1/job-inputs/${identity.jobId}`, {
      method: "PUT",
      headers: sealed.headers,
      body: sealed.ciphertext,
    });
  } finally {
    sealed.ciphertext.fill(0);
  }
  if (stagedResponse.status !== 200 && stagedResponse.status !== 201) {
    await discardResponse(stagedResponse);
    bridgeError(`PRIVATE_AI_INPUT_STAGE_HTTP_${stagedResponse.status}`);
  }
  await discardResponse(stagedResponse);

  const submitted: PrivateAiSubmittedJob = {
    ...identity,
    attemptNumber,
    operation,
    manifestId: currentCapability.manifestId,
    inputDigest: sealed.inputDigest,
    sourceDigest,
    sourceVersionId,
  };
  const jobResponse = await serviceRequest(env, "/v1/jobs", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: canonicalPrivateAiJson(privateAiJobRequest(identity, operation, submitted.manifestId, submitted.inputDigest)),
  });
  if (jobResponse.status !== 200 && jobResponse.status !== 202) {
    await discardResponse(jobResponse);
    bridgeError(`PRIVATE_AI_JOB_SUBMIT_HTTP_${jobResponse.status}`);
  }
  validatePrivateAiJobStatus(await boundedJson(jobResponse, 32 * 1024), submitted);
  return submitted;
}

async function readJobStatus(env: PrivateAiServiceEnv, job: PrivateAiSubmittedJob) {
  const response = await serviceRequest(env, `/v1/jobs/${job.jobId}`, { method: "GET" });
  if (response.status !== 200) {
    await discardResponse(response);
    bridgeError(`PRIVATE_AI_JOB_STATUS_HTTP_${response.status}`);
  }
  return validatePrivateAiJobStatus(await boundedJson(response, 32 * 1024), job);
}

async function readGroundedResult(
  env: PrivateAiWorkflowEnv,
  job: PrivateAiSubmittedJob,
  expectedResultDigest?: string,
  sourceTextLength?: number,
) {
  const response = await serviceRequest(env, `/v1/jobs/${job.jobId}/result`, { method: "GET" });
  if (response.status !== 200) {
    await discardResponse(response);
    bridgeError(`PRIVATE_AI_RESULT_HTTP_${response.status}`);
  }
  const result = await validatePrivateAiGroundedResult(await boundedJson(response), { ...job, sourceTextLength });
  if (expectedResultDigest && result.resultDigest !== expectedResultDigest) {
    bridgeError("PRIVATE_AI_RESULT_STATUS_DIGEST_MISMATCH");
  }
  return result;
}

async function postResultAcknowledgement(
  env: PrivateAiServiceEnv,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
) {
  const response = await serviceRequest(env, `/v1/jobs/${job.jobId}/result-ack`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: canonicalPrivateAiJson(privateAiResultAck(job, resultDigest)),
  });
  if (response.status !== 200) {
    await discardResponse(response);
    bridgeError(`PRIVATE_AI_RESULT_ACK_HTTP_${response.status}`);
  }
  const status = validatePrivateAiJobStatus(await boundedJson(response, 32 * 1024), job);
  if (status.status !== "delivered" || status.resultDigest !== resultDigest || status.errorCode !== null) {
    bridgeError("PRIVATE_AI_RESULT_ACK_INVALID");
  }
}

export async function acknowledgeResult(
  env: PrivateAiServiceEnv,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
) {
  let originalError: unknown;
  try {
    await postResultAcknowledgement(env, job, resultDigest);
    return;
  } catch (error) {
    originalError = error;
  }

  for (let reconciliation = 0; reconciliation < 2; reconciliation += 1) {
    let status: PrivateAiJobStatus;
    try {
      status = await readJobStatus(env, job);
    } catch {
      throw originalError;
    }
    if (status.status === "delivered" && status.resultDigest === resultDigest && status.errorCode === null) return;
    if (
      status.status === "failed"
      && status.errorCode === "RESULT_TTL_EXPIRED"
      && status.resultDigest === resultDigest
    ) bridgeError("PRIVATE_AI_RESULT_ACK_RESULT_EXPIRED");
    const retryable = status.resultDigest === resultDigest && (
      (status.status === "succeeded" && status.errorCode === null)
      || (status.status === "failed" && status.errorCode === "RUNTIME_RESTARTED")
    );
    if (!retryable || reconciliation > 0) {
      bridgeError("PRIVATE_AI_RESULT_ACK_RECONCILIATION_INVALID");
    }
    try {
      await postResultAcknowledgement(env, job, resultDigest);
      return;
    } catch (error) {
      originalError = error;
    }
  }
  throw originalError;
}

function extractedObjectKey(payload: PrivateAiDocumentAnalysisPayload) {
  return `private-ai-analysis/${payload.kind}/${payload.documentId}/${payload.token}/ocr.md`;
}

function receiptId(payload: PrivateAiDocumentAnalysisPayload, operation: PrivateAiOperation) {
  return `${payload.kind}:${payload.documentId}:${payload.token}:${operation}`;
}

function submittedAttemptNumber(job: PrivateAiSubmittedJob) {
  const attemptNumber = Number(job.attemptNumber ?? 1);
  if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 || attemptNumber > MAX_RUNTIME_ATTEMPTS) {
    bridgeError("PRIVATE_AI_ATTEMPT_NUMBER_INVALID");
  }
  return attemptNumber;
}

type ReceiptOcrArtifact = {
  extracted_object_key: string | null;
  extracted_object_version: string | null;
  extracted_digest: string | null;
};

async function assertReceiptOcrArtifact(
  env: Pick<PrivateAiWorkflowEnv, "BUCKET">,
  payload: PrivateAiDocumentAnalysisPayload,
  receipt: ReceiptOcrArtifact,
) {
  if (
    receipt.extracted_object_key !== extractedObjectKey(payload)
    || !receipt.extracted_object_version
    || receipt.extracted_object_version.length > 256
    || !/^sha256:[a-f0-9]{64}$/.test(receipt.extracted_digest ?? "")
  ) {
    bridgeError("PRIVATE_AI_RECEIPT_OBJECT_INVALID");
  }
  const object = await env.BUCKET.get(receipt.extracted_object_key);
  if (
    !object
    || object.version !== receipt.extracted_object_version
    || object.size < 1
    || object.size > MAX_OCR_BYTES
  ) {
    bridgeError("PRIVATE_AI_RECEIPT_OBJECT_INVALID");
  }
  const text = await object.text();
  if (
    !text
    || text.length > 300_000
    || text !== text.trim()
    || await privateAiSha256Digest(text) !== receipt.extracted_digest
  ) {
    bridgeError("PRIVATE_AI_RECEIPT_OBJECT_INVALID");
  }
  return { objectKey: receipt.extracted_object_key, text };
}

async function receiptClaims(result: PrivateAiGroundedResult, preserveFactValues = false) {
  return canonicalPrivateAiJson(await Promise.all(result.claims.map(async (claim) => ({
    claimId: claim.claimId,
    ...(preserveFactValues ? { value: claim.value } : {}),
    certainty: claim.certainty,
    sourceAnchors: claim.sourceAnchors,
    valueDigest: await privateAiSha256Digest(claim.value),
  }))));
}

function cleanupId(objectKey: string) {
  return `cleanup:${objectKey}`;
}

async function enqueueCleanup(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  objectKey: string,
  reason: string,
) {
  await env.DB.prepare(
    `INSERT INTO private_ai_r2_cleanup_outbox
      (id, object_key, kind, document_id, workflow_token, reason)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(object_key) DO NOTHING`,
  ).bind(cleanupId(objectKey), objectKey, payload.kind, payload.documentId, payload.token, reason).run();
}

async function deleteOrEnqueueCleanup(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  objectKey: string,
  reason: string,
) {
  try {
    await env.BUCKET.delete(objectKey);
    await env.DB.prepare(
      `UPDATE private_ai_r2_cleanup_outbox SET status = 'done', attempts = attempts + 1,
        last_error = '', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE object_key = ? AND status = 'pending'`,
    ).bind(objectKey).run();
  } catch {
    await enqueueCleanup(env, payload, objectKey, reason);
  }
}

export async function drainPrivateAiR2CleanupOutbox(
  env: Pick<PrivateAiWorkflowEnv, "DB" | "BUCKET">,
  options: {
    limit?: number;
    minimumAgeMinutes?: number;
    workflowToken?: string;
    includeStaging?: boolean;
  } = {},
) {
  const limit = Math.max(1, Math.min(100, options.limit ?? 25));
  const minimumAgeMinutes = Math.max(0, Math.min(24 * 60, Math.trunc(options.minimumAgeMinutes ?? 15)));
  const conditions = ["status = 'pending'", "created_at <= datetime('now', ?)"];
  const bindings: unknown[] = [`-${minimumAgeMinutes} minutes`];
  if (options.workflowToken) {
    conditions.push("workflow_token = ?");
    bindings.push(options.workflowToken);
  }
  if (!options.includeStaging) conditions.push("reason != 'staging-ocr'");
  const rows = await env.DB.prepare(
    `SELECT id, object_key FROM private_ai_r2_cleanup_outbox
     WHERE ${conditions.join(" AND ")}
     ORDER BY attempts ASC, created_at ASC, id ASC LIMIT ?`,
  ).bind(...bindings, limit)
    .all<{ id: string; object_key: string }>();
  let completed = 0;
  for (const row of rows.results) {
    try {
      await env.BUCKET.delete(row.object_key);
      const result = await env.DB.prepare(
        `UPDATE private_ai_r2_cleanup_outbox SET status = 'done', attempts = attempts + 1,
          last_error = '', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND object_key = ? AND status = 'pending'`,
      ).bind(row.id, row.object_key).run();
      completed += Number(result.meta.changes === 1);
    } catch (error) {
      await env.DB.prepare(
        `UPDATE private_ai_r2_cleanup_outbox SET attempts = attempts + 1, last_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND object_key = ? AND status = 'pending'`,
      ).bind(privateAiErrorCode(error), row.id, row.object_key).run();
    }
  }
  return { attempted: rows.results.length, completed };
}

async function assertDurableReceipt(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
) {
  const final = job.operation === "extract-facts";
  const table = payload.kind === "case" ? "case_document_analyses" : "v118_profile_documents";
  const idColumn = payload.kind === "case" ? "document_id" : "id";
  const statusColumn = payload.kind === "case" ? "status" : "analysis_status";
  const providerColumn = payload.kind === "case" ? "provider" : "analysis_provider";
  const expectedStatus = final ? "needs_review" : "processing";
  const expectedProvider = final ? DOCUMENT_ANALYSIS_PROVIDER : privateAiProviderPhase(payload.token, "ocr");
  const pointerGuard = final ? "AND r.extracted_object_key = d.extracted_object_key" : "";
  const row = await env.DB.prepare(
    `SELECT r.id, r.extracted_object_key, r.extracted_object_version, r.extracted_digest
     FROM private_ai_analysis_receipts r
     JOIN ${table} d ON d.${idColumn} = r.document_id
     JOIN private_ai_analysis_attempts attempt
       ON attempt.kind = r.kind AND attempt.document_id = r.document_id
       AND attempt.workflow_token = r.workflow_token AND attempt.operation = r.operation
       AND attempt.attempt_number = r.attempt_number
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = ?
       AND r.attempt_number = ? AND r.job_id = ? AND r.attempt_id = ? AND r.manifest_id = ? AND r.input_digest = ?
       AND r.result_digest = ? AND r.source_digest = ? AND r.source_version_id = ?
       AND attempt.status = 'published' AND attempt.job_id = r.job_id AND attempt.attempt_id = r.attempt_id
       AND attempt.manifest_id = r.manifest_id AND attempt.input_digest = r.input_digest
       AND attempt.source_digest = r.source_digest AND attempt.source_version_id = r.source_version_id
       ${pointerGuard}
       AND d.${statusColumn} = ? AND d.${providerColumn} = ?`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
    job.sourceVersionId, expectedStatus, expectedProvider,
  ).first<{ id: string } & ReceiptOcrArtifact>();
  if (!row) bridgeError("PRIVATE_AI_RESULT_NOT_DURABLE");
  await assertReceiptOcrArtifact(env, payload, row);
}

type ReceiptAcknowledgementState = {
  ack_started_at: string | null;
  ack_terminal_at: string | null;
  ack_terminal_code: string;
  acked_at: string | null;
};

async function receiptAcknowledgementState(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
) {
  return env.DB.prepare(
    `SELECT ack_started_at, ack_terminal_at, ack_terminal_code, acked_at FROM private_ai_analysis_receipts
     WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
       AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
       AND result_digest = ? AND source_digest = ? AND source_version_id = ?`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
    job.sourceVersionId,
  ).first<ReceiptAcknowledgementState>();
}

export async function prepareReceiptAcknowledgement(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
): Promise<"pending" | "acked"> {
  let mutationError: unknown;
  try {
    const updated = await env.DB.prepare(
      `UPDATE private_ai_analysis_receipts
       SET ack_started_at = COALESCE(ack_started_at, CURRENT_TIMESTAMP),
         ack_attempts = ack_attempts + 1, ack_last_error = ''
       WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
         AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
         AND result_digest = ? AND source_digest = ? AND source_version_id = ?
         AND acked_at IS NULL AND ack_terminal_at IS NULL`,
    ).bind(
      receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
      submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
      job.sourceVersionId,
    ).run();
    if (updated.meta.changes === 1) return "pending";
  } catch (error) {
    mutationError = error;
  }

  const state = await receiptAcknowledgementState(env, payload, job, resultDigest);
  if (state?.acked_at) return "acked";
  if (state?.ack_terminal_at) bridgeError("PRIVATE_AI_RECEIPT_ACK_TERMINAL");
  if (state?.ack_started_at) return "pending";
  if (mutationError) throw mutationError;
  bridgeError("PRIVATE_AI_RECEIPT_ACK_STATE_INVALID");
}

async function markReceiptAcknowledged(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
) {
  let mutationError: unknown;
  try {
    const updated = await env.DB.prepare(
      `UPDATE private_ai_analysis_receipts
       SET acked_at = COALESCE(acked_at, CURRENT_TIMESTAMP), ack_last_error = ''
       WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
         AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
         AND result_digest = ? AND source_digest = ? AND source_version_id = ?
         AND acked_at IS NULL AND ack_terminal_at IS NULL`,
    ).bind(
      receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
      submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
      job.sourceVersionId,
    ).run();
    if (updated.meta.changes === 1) return;
  } catch (error) {
    mutationError = error;
  }

  const state = await receiptAcknowledgementState(env, payload, job, resultDigest);
  if (state?.acked_at) return;
  if (mutationError) throw mutationError;
  bridgeError("PRIVATE_AI_RECEIPT_ACK_STATE_INVALID");
}

async function recordReceiptAcknowledgementFailure(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
  code: string,
) {
  await env.DB.prepare(
    `UPDATE private_ai_analysis_receipts SET ack_last_error = ?
     WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
       AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND result_digest = ?
       AND acked_at IS NULL AND ack_terminal_at IS NULL`,
  ).bind(
    code, receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    submittedAttemptNumber(job), job.jobId, job.attemptId, resultDigest,
  ).run();
}

async function markReceiptAcknowledgementTerminal(
  env: Pick<PrivateAiWorkflowEnv, "DB">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
  code: string,
) {
  let mutationError: unknown;
  try {
    const updated = await env.DB.prepare(
      `UPDATE private_ai_analysis_receipts
       SET ack_terminal_at = COALESCE(ack_terminal_at, CURRENT_TIMESTAMP),
         ack_terminal_code = ?, ack_last_error = ?
       WHERE id = ? AND kind = ? AND document_id = ? AND workflow_token = ? AND operation = ?
         AND attempt_number = ? AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
         AND result_digest = ? AND source_digest = ? AND source_version_id = ? AND acked_at IS NULL`,
    ).bind(
      code, code, receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token,
      job.operation, submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest,
      job.sourceDigest, job.sourceVersionId,
    ).run();
    if (updated.meta.changes === 1) return;
  } catch (error) {
    mutationError = error;
  }
  const state = await receiptAcknowledgementState(env, payload, job, resultDigest);
  if (state?.ack_terminal_at && state.ack_terminal_code === code) return;
  if (mutationError) throw mutationError;
  bridgeError("PRIVATE_AI_RECEIPT_ACK_STATE_INVALID");
}

export async function acknowledgeDurableReceipt(
  env: Pick<PrivateAiWorkflowEnv, "DB" | "PRIVATE_AI_SERVICE">,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
) {
  const state = await prepareReceiptAcknowledgement(env, payload, job, resultDigest);
  if (state === "acked") return;
  try {
    await acknowledgeResult(env, job, resultDigest);
  } catch (error) {
    const code = privateAiErrorCode(error);
    if (code === "PRIVATE_AI_RESULT_ACK_RESULT_EXPIRED") {
      await markReceiptAcknowledgementTerminal(env, payload, job, resultDigest, code);
    } else {
      try {
        await recordReceiptAcknowledgementFailure(env, payload, job, resultDigest, code);
      } catch {
        // The durable ACK intent remains pending for the scheduled reconciler.
      }
    }
    throw error;
  }
  await markReceiptAcknowledged(env, payload, job, resultDigest);
}

async function deferDurableReceiptAcknowledgement(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  resultDigest: string,
  failureCode: string,
) {
  if (
    failureCode === "PRIVATE_AI_RESULT_ACK_RESULT_EXPIRED"
    || failureCode === "PRIVATE_AI_RECEIPT_ACK_TERMINAL"
    || failureCode === "PRIVATE_AI_RECEIPT_OBJECT_INVALID"
    || failureCode === "PRIVATE_AI_RESULT_NOT_DURABLE"
    || failureCode === "PRIVATE_AI_RECEIPT_ACK_STATE_INVALID"
  ) bridgeError(failureCode);
  // The scheduled reconciler may own the ACK only after the publication and its
  // exact R2 artifact are still authoritative and the durable ACK intent exists.
  await assertDurableReceipt(env, payload, job, resultDigest);
  const state = await receiptAcknowledgementState(env, payload, job, resultDigest);
  if (state?.acked_at) return { acknowledged: true, deferred: false };
  if (!state?.ack_started_at || state.ack_terminal_at) bridgeError("PRIVATE_AI_RECEIPT_ACK_STATE_INVALID");
  return { acknowledged: false, deferred: true };
}

export async function reconcilePrivateAiResultAcknowledgements(
  env: Pick<PrivateAiWorkflowEnv, "DB" | "BUCKET" | "PRIVATE_AI_SERVICE">,
  options: { limit?: number; minimumAgeMinutes?: number } = {},
) {
  const limit = Math.max(1, Math.min(100, Math.trunc(options.limit ?? 25)));
  const minimumAgeMinutes = Math.max(1, Math.min(24 * 60, Math.trunc(options.minimumAgeMinutes ?? 10)));
  const receipts = await env.DB.prepare(
    `SELECT receipt.id, receipt.kind, receipt.document_id, receipt.workflow_token, receipt.operation,
       receipt.attempt_number, receipt.job_id, receipt.attempt_id, receipt.manifest_id,
       receipt.input_digest, receipt.result_digest, receipt.source_digest, receipt.source_version_id,
       receipt.extracted_object_key, receipt.extracted_object_version, receipt.extracted_digest
     FROM private_ai_analysis_receipts receipt
     JOIN private_ai_analysis_attempts attempt
       ON attempt.kind = receipt.kind AND attempt.document_id = receipt.document_id
       AND attempt.workflow_token = receipt.workflow_token AND attempt.operation = receipt.operation
       AND attempt.attempt_number = receipt.attempt_number AND attempt.status = 'published'
       AND attempt.job_id = receipt.job_id AND attempt.attempt_id = receipt.attempt_id
       AND attempt.manifest_id = receipt.manifest_id AND attempt.input_digest = receipt.input_digest
       AND attempt.source_digest = receipt.source_digest AND attempt.source_version_id = receipt.source_version_id
     WHERE receipt.acked_at IS NULL AND receipt.ack_terminal_at IS NULL
       AND receipt.published_at <= datetime('now', ?)
     ORDER BY receipt.ack_attempts ASC, receipt.published_at ASC, receipt.id ASC LIMIT ?`,
  ).bind(`-${minimumAgeMinutes} minutes`, limit).all<{
    id: string;
    kind: string;
    document_id: string;
    workflow_token: string;
    operation: string;
    attempt_number: number;
    job_id: string;
    attempt_id: string;
    manifest_id: string;
    input_digest: string;
    result_digest: string;
    source_digest: string;
    source_version_id: string;
  } & ReceiptOcrArtifact>();
  let completed = 0;
  for (const row of receipts.results) {
    try {
      const payloadCandidate = {
        kind: row.kind,
        documentId: row.document_id,
        token: row.workflow_token,
      };
      if (!isPrivateAiWorkflowPayload(payloadCandidate)) bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      if (row.operation !== "ocr-layout" && row.operation !== "extract-facts") {
        bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      }
      if (row.id !== receiptId(payloadCandidate, row.operation)) {
        bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      }
      if (
        !Number.isSafeInteger(Number(row.attempt_number))
        || Number(row.attempt_number) < 1
        || Number(row.attempt_number) > MAX_RUNTIME_ATTEMPTS
        || !row.manifest_id || row.manifest_id.length > 160
        || !/^sha256:[a-f0-9]{64}$/.test(row.input_digest)
        || !/^sha256:[a-f0-9]{64}$/.test(row.result_digest)
        || !/^sha256:[a-f0-9]{64}$/.test(row.source_digest)
        || !row.source_version_id || row.source_version_id.length > 256
      ) bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      const attemptNumber = Number(row.attempt_number);
      const identity = await privateAiJobIdentity(payloadCandidate.token, row.operation, attemptNumber);
      if (identity.jobId !== row.job_id || identity.attemptId !== row.attempt_id) {
        bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      }
      const job: PrivateAiSubmittedJob = {
        ...identity,
        attemptNumber,
        operation: row.operation,
        manifestId: row.manifest_id,
        inputDigest: row.input_digest,
        sourceDigest: row.source_digest,
        sourceVersionId: row.source_version_id,
      };
      await assertReceiptOcrArtifact(env, payloadCandidate, row);
      await acknowledgeDurableReceipt(env, payloadCandidate, job, row.result_digest);
      completed += 1;
    } catch (error) {
      const code = privateAiErrorCode(error);
      try {
        const terminal = code === "PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID"
          || code === "PRIVATE_AI_RECEIPT_OBJECT_INVALID";
        const statement = terminal
          ? env.DB.prepare(
              `UPDATE private_ai_analysis_receipts
               SET ack_terminal_at = COALESCE(ack_terminal_at, CURRENT_TIMESTAMP),
                 ack_terminal_code = ?, ack_last_error = ?
               WHERE id = ? AND acked_at IS NULL AND ack_terminal_at IS NULL`,
            ).bind(code, code, row.id)
          : env.DB.prepare(
              `UPDATE private_ai_analysis_receipts SET ack_last_error = ?
               WHERE id = ? AND acked_at IS NULL AND ack_terminal_at IS NULL`,
            ).bind(code, row.id);
        await statement.run();
      } catch {
        // The immutable unacknowledged receipt remains discoverable by the next scheduled pass.
      }
    }
  }
  return { attempted: receipts.results.length, completed };
}

async function existingDurableReceipt(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
) {
  const final = job.operation === "extract-facts";
  const table = payload.kind === "case" ? "case_document_analyses" : "v118_profile_documents";
  const idColumn = payload.kind === "case" ? "document_id" : "id";
  const statusColumn = payload.kind === "case" ? "status" : "analysis_status";
  const providerColumn = payload.kind === "case" ? "provider" : "analysis_provider";
  const row = await env.DB.prepare(
    `SELECT r.result_digest, r.extracted_object_key, r.extracted_object_version, r.extracted_digest
     FROM private_ai_analysis_receipts r JOIN ${table} d ON d.${idColumn} = r.document_id
     JOIN private_ai_analysis_attempts attempt
       ON attempt.kind = r.kind AND attempt.document_id = r.document_id
       AND attempt.workflow_token = r.workflow_token AND attempt.operation = r.operation
       AND attempt.attempt_number = r.attempt_number
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = ?
       AND r.attempt_number = ? AND r.job_id = ? AND r.attempt_id = ? AND r.manifest_id = ? AND r.input_digest = ?
       AND r.source_digest = ? AND r.source_version_id = ?
       AND attempt.status = 'published' AND attempt.job_id = r.job_id AND attempt.attempt_id = r.attempt_id
       AND attempt.manifest_id = r.manifest_id AND attempt.input_digest = r.input_digest
       AND attempt.source_digest = r.source_digest AND attempt.source_version_id = r.source_version_id
       AND d.${statusColumn} = ? AND d.${providerColumn} = ?
       ${final ? "AND d.extracted_object_key = r.extracted_object_key" : ""}`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
    final ? "needs_review" : "processing",
    final ? DOCUMENT_ANALYSIS_PROVIDER : privateAiProviderPhase(payload.token, "ocr"),
  ).first<{
    result_digest: string;
    extracted_object_key: string | null;
    extracted_object_version: string | null;
    extracted_digest: string | null;
  }>();
  if (!row) return null;
  if (!/^sha256:[a-f0-9]{64}$/.test(row.result_digest)) bridgeError("PRIVATE_AI_RECEIPT_INVALID");
  const artifact = await assertReceiptOcrArtifact(env, payload, row);
  return { resultDigest: row.result_digest, objectKey: artifact.objectKey };
}

export async function persistOcr(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  expectedResultDigest?: string,
) {
  const replay = await existingDurableReceipt(env, payload, job);
  if (replay) {
    if (expectedResultDigest && replay.resultDigest !== expectedResultDigest) {
      bridgeError("PRIVATE_AI_RESULT_STATUS_DIGEST_MISMATCH");
    }
    return replay;
  }
  const document = await activeDocument(env, payload, "pending");
  const result = await readGroundedResult(env, job, expectedResultDigest);
  const text = extractPrivateAiOcrText(result);
  const objectKey = extractedObjectKey(payload);
  await enqueueCleanup(env, payload, objectKey, "staging-ocr");
  const stored = await env.BUCKET.put(objectKey, text, {
    httpMetadata: { contentType: "text/markdown; charset=utf-8" },
    customMetadata: { kind: payload.kind, documentId: payload.documentId, workflowToken: payload.token },
  });
  if (!stored?.version) {
    await deleteOrEnqueueCleanup(env, payload, objectKey, "ocr-put-version-missing");
    bridgeError("PRIVATE_AI_OCR_VERSION_MISSING");
  }
  const extractedDigest = await privateAiSha256Digest(text);
  const claimsJson = await receiptClaims(result);
  const pending = privateAiProviderPhase(payload.token, "pending");
  const ocr = privateAiProviderPhase(payload.token, "ocr");
  const claim = payload.kind === "case"
      ? env.DB.prepare(
        `UPDATE case_document_analyses
         SET provider = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
         WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?
           AND ${CASE_ANALYSIS_AUTHORIZATION_GUARD}`,
      ).bind(ocr, payload.documentId, document.caseId, pending)
    : env.DB.prepare(
        `UPDATE v118_profile_documents
         SET analysis_provider = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL
           AND ${V118_ANALYSIS_AUTHORIZATION_GUARD}`,
      ).bind(ocr, payload.documentId, pending);
  const table = payload.kind === "case" ? "case_document_analyses" : "v118_profile_documents";
  const idColumn = payload.kind === "case" ? "document_id" : "id";
  const statusColumn = payload.kind === "case" ? "status" : "analysis_status";
  const providerColumn = payload.kind === "case" ? "provider" : "analysis_provider";
  try {
    const results = await env.DB.batch([
      claim,
      env.DB.prepare(
        `INSERT INTO private_ai_analysis_receipts
          (id, kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id, manifest_id,
           input_digest, result_digest, source_digest, source_version_id, claims_json, unknowns_json,
           extracted_object_key, extracted_object_version, extracted_digest)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM ${table}
           WHERE ${idColumn} = ? AND ${statusColumn} = 'processing' AND ${providerColumn} = ?)`,
      ).bind(
        receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
        submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, result.resultDigest, job.sourceDigest,
        job.sourceVersionId, claimsJson, canonicalPrivateAiJson(result.unknowns), objectKey, stored.version, extractedDigest,
        payload.documentId, ocr,
      ),
      publishRuntimeAttemptStatement(env, payload, job),
      env.DB.prepare(
        `DELETE FROM private_ai_r2_cleanup_outbox
         WHERE object_key = ? AND workflow_token = ? AND reason = 'staging-ocr' AND status = 'pending'`,
      ).bind(objectKey, payload.token),
    ]);
    if (
      results[0]?.meta.changes !== 1
      || results[1]?.meta.changes !== 1
      || results[2]?.meta.changes !== 1
    ) bridgeError("PRIVATE_AI_STALE_TOKEN");
  } catch (error) {
    try {
      const committed = await existingDurableReceipt(env, payload, job);
      if (committed) return committed;
    } catch {
      // An ambiguous D1 response must retain the staged object and durable cleanup
      // intent until an authoritative receipt read succeeds on a later retry.
      throw error;
    }
    await deleteOrEnqueueCleanup(env, payload, objectKey, "ocr-publication-failed");
    throw error;
  }
  return { resultDigest: result.resultDigest, objectKey };
}

function textPreview(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, 1_400);
}

function reviewLevelForDocument(type: string) {
  if (["negative_decision", "detention_order", "return_decision"].includes(type)) return "R3";
  if (["positive_decision", "summons", "interview_protocol", "letter"].includes(type)) return "R2";
  return "R1";
}

function documentCandidate(type: string) {
  if (type === "negative_decision") return { key: "international_protection:negative_decision", kind: "international_protection", stage: "negative_decision", level: "R3" };
  if (type === "positive_decision") return { key: "international_protection:positive_decision", kind: "international_protection", stage: "positive_decision", level: "R2" };
  if (type === "interview_protocol") return { key: "international_protection:after_interview", kind: "international_protection", stage: "after_interview", level: "R2" };
  if (type === "summons") return { key: "international_protection:summons_found", kind: "international_protection", stage: "summons_found", level: "R2" };
  if (type === "detention_order") return { key: "detention:order_found", kind: "detention", stage: "order_found", level: "R3" };
  if (type === "return_decision") return { key: "return_or_transfer:decision_found", kind: "return_or_transfer", stage: "decision_found", level: "R3" };
  return null;
}

const V118_PRIVATE_AI_PUBLICATION_GUARD = `EXISTS (SELECT 1 FROM v118_profile_documents
  WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL)`;

export function privateAiV118SubjectBoundaryStatements() {
  const ownerSubject = `COALESCE((SELECT subject_type FROM v118_document_subjects WHERE document_id = ?), 'unknown') = 'profile_owner'`;
  return {
    candidates: `UPDATE v118_proceeding_candidates SET
       status = CASE
         WHEN (${ownerSubject}) AND status IN ('rejected', 'confirmed') THEN 'candidate'
         WHEN NOT (${ownerSubject}) AND status IN ('candidate', 'confirmed') THEN 'rejected'
         ELSE status
       END,
       confidence = CASE WHEN confidence = 'verified' THEN 'medium' ELSE confidence END,
       updated_at = CURRENT_TIMESTAMP
     WHERE profile_id = ? AND source_type = 'document' AND source_id = ? AND status != 'superseded'
       AND ${V118_PRIVATE_AI_PUBLICATION_GUARD}`,
    observations: `UPDATE v118_profile_observations SET
       verification_status = CASE WHEN (${ownerSubject}) THEN 'unverified' ELSE 'conflict' END,
       confidence = CASE WHEN confidence = 'verified' THEN 'medium' ELSE confidence END
     WHERE profile_id = ? AND source_type = 'ocr' AND source_id = ? AND superseded_at IS NULL
       AND ${V118_PRIVATE_AI_PUBLICATION_GUARD}`,
  } as const;
}

async function publishCaseAnalysis(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  document: WorkflowDocument,
  analysis: DocumentAnalysis,
  extractedText: string,
  source: OcrSource,
  job: PrivateAiSubmittedJob,
  result: PrivateAiGroundedResult,
) {
  const ocr = privateAiProviderPhase(payload.token, "ocr");
  const publishing = privateAiProviderPhase(payload.token, "publishing");
  const authorized = await activeDocument(env, payload, "ocr");
  if (authorized.accountId !== document.accountId || authorized.profileId !== document.profileId) {
    bridgeError("PRIVATE_AI_AUTHORIZATION_REVOKED");
  }
  const guard = `EXISTS (SELECT 1 FROM case_document_analyses
    WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?)`;
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE case_document_analyses SET provider = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
       WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?
         AND ${CASE_ANALYSIS_AUTHORIZATION_GUARD}`,
    ).bind(publishing, payload.documentId, document.caseId, ocr),
    env.DB.prepare(
      `UPDATE case_document_analyses SET
        detected_type = ?, detected_title = ?, authority = ?, case_number = ?, document_date = ?,
        deadline_text = ?, summary = ?, text_preview = ?, missing_page_warnings_json = ?, important_dates_json = ?,
        warnings_json = ?, extracted_object_key = ?, extracted_object_version = ?, extracted_digest = ?,
        failure_reason = '', updated_at = CURRENT_TIMESTAMP
       WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
    ).bind(
      analysis.documentType, analysis.documentTitle, analysis.authority, analysis.caseNumber,
      analysis.documentDate, analysis.deadlineText, analysis.summary, textPreview(extractedText),
      JSON.stringify(analysis.missingPageWarnings), JSON.stringify(analysis.importantDates), JSON.stringify(analysis.warnings),
      source.objectKey, source.objectVersion, source.digest,
      payload.documentId, document.caseId, publishing,
    ),
    env.DB.prepare(`UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND ${guard}`)
      .bind(document.caseId, payload.documentId, document.caseId, publishing),
    env.DB.prepare(
      `INSERT INTO case_events (id, case_id, event_type, title, description, occurred_at, created_by_account_id)
       SELECT ?, ?, 'system', 'system.document_analyzed', '', CURRENT_TIMESTAMP, ? WHERE ${guard}`,
    ).bind(crypto.randomUUID(), document.caseId, document.accountId, payload.documentId, document.caseId, publishing),
    env.DB.prepare(
      `INSERT INTO audit_events (id, profile_id, actor_account_id, action, target_id, metadata_json)
       SELECT ?, ?, ?, 'case.document_analyzed', ?, ? WHERE ${guard}`,
    ).bind(
      crypto.randomUUID(), document.profileId, document.accountId, payload.documentId,
      JSON.stringify({ provider: DOCUMENT_ANALYSIS_PROVIDER }), payload.documentId, document.caseId, publishing,
    ),
    env.DB.prepare(
      `INSERT INTO private_ai_r2_cleanup_outbox
        (id, object_key, kind, document_id, workflow_token, reason)
       SELECT ?, ?, ?, ?, ?, 'replaced-ocr' WHERE ? IS NOT NULL AND ? != ? AND ${guard}
       ON CONFLICT(object_key) DO NOTHING`,
    ).bind(
      document.extractedObjectKey ? cleanupId(document.extractedObjectKey) : "cleanup:none",
      document.extractedObjectKey, payload.kind, payload.documentId, payload.token,
      document.extractedObjectKey, document.extractedObjectKey, source.objectKey,
      payload.documentId, document.caseId, publishing,
    ),
    env.DB.prepare(
      `INSERT INTO private_ai_analysis_receipts
        (id, kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id, manifest_id,
         input_digest, result_digest, source_digest, source_version_id, claims_json, unknowns_json,
         extracted_object_key, extracted_object_version, extracted_digest)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
    ).bind(
      receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
      submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, result.resultDigest, job.sourceDigest,
      job.sourceVersionId, await receiptClaims(result, true), canonicalPrivateAiJson(result.unknowns),
      source.objectKey, source.objectVersion, source.digest,
      payload.documentId, document.caseId, publishing,
    ),
    publishRuntimeAttemptStatement(env, payload, job),
    env.DB.prepare(
      `UPDATE case_document_analyses SET status = 'needs_review', provider = ?, analyzed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
       WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
    ).bind(DOCUMENT_ANALYSIS_PROVIDER, payload.documentId, document.caseId, publishing),
  ]);
  if (
    results[0]?.meta.changes !== 1
    || results.at(-3)?.meta.changes !== 1
    || results.at(-2)?.meta.changes !== 1
    || results.at(-1)?.meta.changes !== 1
  ) {
    bridgeError("PRIVATE_AI_STALE_TOKEN");
  }
}

async function publishV118Analysis(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  document: WorkflowDocument,
  analysis: DocumentAnalysis,
  source: OcrSource,
  job: PrivateAiSubmittedJob,
  result: PrivateAiGroundedResult,
) {
  const ocr = privateAiProviderPhase(payload.token, "ocr");
  const publishing = privateAiProviderPhase(payload.token, "publishing");
  const authorized = await activeDocument(env, payload, "ocr");
  if (authorized.accountId !== document.accountId || authorized.profileId !== document.profileId) {
    bridgeError("PRIVATE_AI_AUTHORIZATION_REVOKED");
  }

  const reviewLevel = reviewLevelForDocument(analysis.documentType);
  const guard = V118_PRIVATE_AI_PUBLICATION_GUARD;
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE v118_profile_documents SET analysis_provider = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL
         AND ${V118_ANALYSIS_AUTHORIZATION_GUARD}`,
    ).bind(publishing, payload.documentId, ocr),
    env.DB.prepare(
      `UPDATE v118_profile_documents SET
        detected_type = ?, detected_title = ?, authority = ?, case_number = ?, document_date = ?,
        deadline_text = ?, summary = ?, missing_page_warnings_json = ?, important_dates_json = ?, warnings_json = ?,
        extracted_object_key = ?, extracted_object_version = ?, extracted_digest = ?,
        failure_reason = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL`,
    ).bind(
      analysis.documentType, analysis.documentTitle, analysis.authority, analysis.caseNumber,
      analysis.documentDate, analysis.deadlineText, analysis.summary, JSON.stringify(analysis.missingPageWarnings),
      JSON.stringify(analysis.importantDates), JSON.stringify(analysis.warnings),
      source.objectKey, source.objectVersion, source.digest, payload.documentId, publishing,
    ),
    env.DB.prepare(
      `UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'ocr' AND source_id = ? AND superseded_at IS NULL AND ${guard}`,
    ).bind(document.profileId, payload.documentId, payload.documentId, publishing),
    env.DB.prepare(
      `UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'document' AND source_id = ? AND status != 'superseded' AND ${guard}`,
    ).bind(document.profileId, payload.documentId, payload.documentId, publishing),
  ];
  const extracted: Array<[string, unknown, string]> = [
    ["document.type", analysis.documentType, analysis.documentType === "unknown" ? "low" : "medium"],
    ["document.title", analysis.documentTitle, "medium"],
    ["document.authority", analysis.authority || null, analysis.authority ? "medium" : "unknown"],
    ["document.case_number", analysis.caseNumber || null, analysis.caseNumber ? "medium" : "unknown"],
    ["document.date", analysis.documentDate, analysis.documentDate ? "medium" : "unknown"],
    ["document.deadline_text", analysis.deadlineText || null, analysis.deadlineText ? "low" : "unknown"],
  ];
  const observedClaims = new Set(result.claims
    .filter((claim) => claim.certainty === "observed")
    .map((claim) => claim.claimId));
  for (const [key, value, confidence] of extracted.filter(([key]) => observedClaims.has(key))) {
    statements.push(env.DB.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, source_id, confidence, review_level, created_by_account_id)
       SELECT ?, ?, ?, ?, 'ocr', ?, ?, ?, ? WHERE ${guard}`,
    ).bind(
      crypto.randomUUID(), document.profileId, key, JSON.stringify(value), payload.documentId,
      confidence, reviewLevel, document.accountId, payload.documentId, publishing,
    ));
  }
  const candidate = observedClaims.has("document.type") ? documentCandidate(analysis.documentType) : null;
  if (candidate) {
    statements.push(env.DB.prepare(
      `INSERT INTO v118_proceeding_candidates
        (id, profile_id, candidate_key, kind, stage, confidence, review_level, status,
         reason_keys_json, source_type, source_id, created_by_account_id)
       SELECT ?, ?, ?, ?, ?, 'medium', ?, 'candidate', ?, 'document', ?, ? WHERE ${guard}
       ON CONFLICT(profile_id, candidate_key) DO UPDATE SET
         stage = excluded.stage, confidence = excluded.confidence, review_level = excluded.review_level,
         status = CASE WHEN v118_proceeding_candidates.status = 'confirmed' THEN 'confirmed' ELSE 'candidate' END,
         source_type = 'document', source_id = excluded.source_id, updated_at = CURRENT_TIMESTAMP`,
    ).bind(
      crypto.randomUUID(), document.profileId, candidate.key, candidate.kind, candidate.stage, candidate.level,
      JSON.stringify(["document.type"]), payload.documentId, document.accountId, payload.documentId, publishing,
    ));
  }
  const subjectBoundary = privateAiV118SubjectBoundaryStatements();
  statements.push(env.DB.prepare(subjectBoundary.candidates).bind(
    payload.documentId, payload.documentId, document.profileId, payload.documentId, payload.documentId, publishing,
  ));
  statements.push(env.DB.prepare(subjectBoundary.observations)
    .bind(payload.documentId, document.profileId, payload.documentId, payload.documentId, publishing));
  statements.push(env.DB.prepare(
    `INSERT INTO v118_review_items
      (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
     SELECT ?, ?, ?, 'document_analysis', ?, 'pending', ?, ? WHERE ${guard}
     ON CONFLICT(profile_id, source_key) DO UPDATE SET
       review_level = excluded.review_level, status = 'pending', payload_json = excluded.payload_json,
       decision_note = '', reviewed_by_account_id = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    crypto.randomUUID(), document.profileId, `document.${payload.documentId}`, reviewLevel,
    JSON.stringify({
      documentId: payload.documentId,
      analysis,
      grounding: {
        claims: JSON.parse(await receiptClaims(result, true)),
        unknowns: result.unknowns,
      },
      candidateKey: candidate?.key ?? null,
    }),
    document.accountId, payload.documentId, publishing,
  ));
  statements.push(env.DB.prepare(
    `UPDATE v118_document_bundles SET status = 'needs_review', updated_at = CURRENT_TIMESTAMP
     WHERE id IN (SELECT bundle_id FROM v118_document_bundle_items WHERE document_id = ?)
       AND profile_id = ? AND deleted_at IS NULL AND status != 'dissolved' AND ${guard}`,
  ).bind(payload.documentId, document.profileId, payload.documentId, publishing));
  statements.push(env.DB.prepare(
    `UPDATE v118_review_items SET status = 'pending', decision_note = '', reviewed_by_account_id = NULL,
       reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE profile_id = ? AND kind = 'document_bundle'
       AND source_key IN (
         SELECT 'bundle.' || bundle_id FROM v118_document_bundle_items WHERE document_id = ?
       ) AND ${guard}`,
  ).bind(document.profileId, payload.documentId, payload.documentId, publishing));
  statements.push(env.DB.prepare(
    `INSERT INTO v118_audit_events (id, account_id, profile_id, action, object_id, metadata_json)
     SELECT ?, ?, ?, 'v118.document_analysis_completed', ?, ? WHERE ${guard}`,
  ).bind(
    crypto.randomUUID(), document.accountId, document.profileId, payload.documentId,
    JSON.stringify({ detectedType: analysis.documentType, reviewLevel, provider: DOCUMENT_ANALYSIS_PROVIDER }),
    payload.documentId, publishing,
  ));
  statements.push(env.DB.prepare(
    `INSERT INTO private_ai_r2_cleanup_outbox
      (id, object_key, kind, document_id, workflow_token, reason)
     SELECT ?, ?, ?, ?, ?, 'replaced-ocr' WHERE ? IS NOT NULL AND ? != ? AND ${guard}
     ON CONFLICT(object_key) DO NOTHING`,
  ).bind(
    document.extractedObjectKey ? cleanupId(document.extractedObjectKey) : "cleanup:none",
    document.extractedObjectKey, payload.kind, payload.documentId, payload.token,
    document.extractedObjectKey, document.extractedObjectKey, source.objectKey, payload.documentId, publishing,
  ));
  statements.push(env.DB.prepare(
    `INSERT INTO private_ai_analysis_receipts
      (id, kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id, manifest_id,
       input_digest, result_digest, source_digest, source_version_id, claims_json, unknowns_json,
       extracted_object_key, extracted_object_version, extracted_digest)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    submittedAttemptNumber(job), job.jobId, job.attemptId, job.manifestId, job.inputDigest, result.resultDigest, job.sourceDigest,
    job.sourceVersionId, await receiptClaims(result, true), canonicalPrivateAiJson(result.unknowns),
    source.objectKey, source.objectVersion, source.digest,
    payload.documentId, publishing,
  ));
  statements.push(publishRuntimeAttemptStatement(env, payload, job));
  statements.push(env.DB.prepare(
    `UPDATE v118_profile_documents SET analysis_status = 'needs_review', analysis_provider = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL`,
  ).bind(DOCUMENT_ANALYSIS_PROVIDER, payload.documentId, publishing));
  const results = await env.DB.batch(statements);
  if (
    results[0]?.meta.changes !== 1
    || results.at(-3)?.meta.changes !== 1
    || results.at(-2)?.meta.changes !== 1
    || results.at(-1)?.meta.changes !== 1
  ) {
    bridgeError("PRIVATE_AI_STALE_TOKEN");
  }
}

async function persistFacts(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
  expectedResultDigest?: string,
) {
  const replay = await existingDurableReceipt(env, payload, job);
  if (replay) {
    if (expectedResultDigest && replay.resultDigest !== expectedResultDigest) {
      bridgeError("PRIVATE_AI_RESULT_STATUS_DIGEST_MISMATCH");
    }
    return replay;
  }
  const document = await activeDocument(env, payload, "ocr");
  const source = await activeOcrSource(env, payload);
  const object = await env.BUCKET.get(source.objectKey);
  if (!object || object.size < 1 || object.size > MAX_OCR_BYTES) bridgeError("PRIVATE_AI_OCR_OBJECT_INVALID");
  const extractedText = await object.text();
  if (!extractedText || extractedText.length > 300_000 || extractedText !== extractedText.trim()) {
    bridgeError("PRIVATE_AI_OCR_OBJECT_INVALID");
  }
  if (object.version !== source.objectVersion || await privateAiSha256Digest(extractedText) !== source.digest) {
    bridgeError("PRIVATE_AI_OCR_REVISION_MISMATCH");
  }
  const result = await readGroundedResult(env, job, expectedResultDigest, extractedText.length);
  const analysis = documentAnalysisFromPrivateAiResult(result);
  if (payload.kind === "case") {
    await publishCaseAnalysis(env, payload, document, analysis, extractedText, source, job, result);
  } else {
    await publishV118Analysis(env, payload, document, analysis, source, job, result);
  }
  return { resultDigest: result.resultDigest, objectKey: source.objectKey };
}

export async function markUnavailable(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  code: string,
) {
  const phases = (["pending", "ocr", "publishing"] as const).map((phase) => privateAiProviderPhase(payload.token, phase));
  const reason = privateAiFailureReason(code);
  const table = payload.kind === "case" ? "case_document_analyses" : "v118_profile_documents";
  const idColumn = payload.kind === "case" ? "document_id" : "id";
  const statusColumn = payload.kind === "case" ? "status" : "analysis_status";
  const providerColumn = payload.kind === "case" ? "provider" : "analysis_provider";
  const enqueue = env.DB.prepare(
    `INSERT INTO private_ai_r2_cleanup_outbox
      (id, object_key, kind, document_id, workflow_token, reason)
     SELECT 'cleanup:' || r.extracted_object_key, r.extracted_object_key, ?, ?, ?, 'failed-attempt'
     FROM private_ai_analysis_receipts r
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = 'ocr-layout'
       AND EXISTS (SELECT 1 FROM ${table}
         WHERE ${idColumn} = ? AND ${statusColumn} = 'processing' AND ${providerColumn} IN (?, ?, ?))
     ON CONFLICT(object_key) DO NOTHING`,
  ).bind(
    payload.kind, payload.documentId, payload.token, receiptId(payload, "ocr-layout"),
    payload.kind, payload.documentId, payload.token, payload.documentId, ...phases,
  );
  const close = payload.kind === "case"
    ? env.DB.prepare(
      `UPDATE case_document_analyses SET status = 'unavailable', failure_reason = ?, updated_at = CURRENT_TIMESTAMP
       WHERE document_id = ? AND status = 'processing' AND provider IN (?, ?, ?)`,
    ).bind(reason, payload.documentId, ...phases)
    : env.DB.prepare(
      `UPDATE v118_profile_documents SET analysis_status = 'unavailable', failure_reason = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND analysis_status = 'processing' AND analysis_provider IN (?, ?, ?) AND deleted_at IS NULL`,
    ).bind(reason, payload.documentId, ...phases);
  const closeAttempt = env.DB.prepare(
    `UPDATE private_ai_analysis_attempts SET status = 'failed', error_code = ?, updated_at = CURRENT_TIMESTAMP
     WHERE kind = ? AND document_id = ? AND workflow_token = ? AND status = 'active'`,
  ).bind(code, payload.kind, payload.documentId, payload.token);
  const results = await env.DB.batch([enqueue, closeAttempt, close]);
  if (results[2]?.meta.changes === 1) {
    await drainPrivateAiR2CleanupOutbox(env, {
      limit: 10,
      minimumAgeMinutes: 0,
      workflowToken: payload.token,
      includeStaging: false,
    });
  }
}

export class PrivateAiDocumentAnalysisWorkflow extends WorkflowEntrypoint<
  PrivateAiWorkflowEnv,
  PrivateAiDocumentAnalysisPayload
> {
  private async stageWithRecovery(
    step: WorkflowStep,
    payload: PrivateAiDocumentAnalysisPayload,
    operation: PrivateAiOperation,
    runtimeAttempt: PrivateAiRuntimeAttempt,
  ) {
    for (let attempt = 0; attempt <= STAGE_RETRY_DELAYS.length; attempt += 1) {
      const outcome = await step.do(
        `stage-and-submit-${operation}-attempt-${runtimeAttempt.attemptNumber}-try-${attempt + 1}`,
        MUTATION_STEP,
        async (): Promise<StageSubmitOutcome> => {
          try {
            const job = await stageAndSubmit(this.env, payload, operation, runtimeAttempt.attemptNumber);
            if (
              job.jobId !== runtimeAttempt.jobId
              || job.attemptId !== runtimeAttempt.attemptId
              || job.idempotencyKey !== runtimeAttempt.idempotencyKey
            ) {
              bridgeError("PRIVATE_AI_RUNTIME_ATTEMPT_IDENTITY_INVALID");
            }
            await recordRuntimeAttemptSubmission(this.env, payload, job);
            return { ok: true, job };
          } catch (error) {
            return { ok: false, code: privateAiErrorCode(error) };
          }
        },
      );
      if (outcome.ok) return outcome.job;
      if (!privateAiStageRetryable(outcome.code) || attempt === STAGE_RETRY_DELAYS.length) {
        bridgeError(outcome.code);
      }
      const delay = STAGE_RETRY_DELAYS[attempt];
      if (!delay) bridgeError("PRIVATE_AI_STAGE_RETRY_EXHAUSTED");
      await step.sleep(
        `wait-stage-and-submit-${operation}-attempt-${runtimeAttempt.attemptNumber}-try-${attempt + 1}`,
        delay,
      );
    }
    bridgeError("PRIVATE_AI_STAGE_RETRY_EXHAUSTED");
  }

  private async poll(
    step: WorkflowStep,
    payload: PrivateAiDocumentAnalysisPayload,
    job: PrivateAiSubmittedJob,
    phase: "pending" | "ocr",
  ): Promise<PrivateAiJobStatus> {
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
      const status = await step.do(
        `poll-${job.operation}-attempt-${job.attemptNumber}-${attempt + 1}`,
        STATUS_STEP,
        async () => {
        await activeDocument(this.env, payload, phase);
        return readJobStatus(this.env, job);
        },
      );
      if (status.status === "succeeded") return status;
      if (status.status === "failed" || status.status === "delivered") {
        return status;
      }
      if (attempt + 1 < MAX_POLL_ATTEMPTS) {
        await step.sleep(`wait-${job.operation}-attempt-${job.attemptNumber}-${attempt + 1}`, "10 seconds");
      }
    }
    bridgeError("PRIVATE_AI_POLL_DEADLINE_EXCEEDED");
  }

  private async submitAndPoll(
    step: WorkflowStep,
    payload: PrivateAiDocumentAnalysisPayload,
    operation: PrivateAiOperation,
    phase: "pending" | "ocr",
  ) {
    let runtimeAttempt = await step.do(
      `claim-${operation}-runtime-attempt`,
      MUTATION_STEP,
      () => claimPrivateAiRuntimeAttempt(this.env, payload, operation),
    );
    while (true) {
      const job = await this.stageWithRecovery(step, payload, operation, runtimeAttempt);
      const status = await this.poll(step, payload, job, phase);
      if (status.status === "succeeded" && status.resultDigest) {
        return { job, resultDigest: status.resultDigest };
      }
      if (
        status.status === "failed"
        && privateAiRuntimeAttemptRetryable(status.errorCode)
        && runtimeAttempt.attemptNumber < MAX_RUNTIME_ATTEMPTS
      ) {
        runtimeAttempt = await step.do(
          `supersede-${operation}-runtime-attempt-${runtimeAttempt.attemptNumber}`,
          MUTATION_STEP,
          () => supersedePrivateAiRuntimeAttempt(
            this.env,
            payload,
            operation,
            runtimeAttempt,
            status.errorCode as string,
          ),
        );
        await step.sleep(
          `wait-${operation}-runtime-attempt-${runtimeAttempt.attemptNumber}`,
          "30 seconds",
        );
        continue;
      }
      bridgeError(status.errorCode ? `PRIVATE_AI_RUNTIME_${status.errorCode}` : "PRIVATE_AI_RUNTIME_TERMINAL_INVALID");
    }
  }

  async run(event: Readonly<WorkflowEvent<PrivateAiDocumentAnalysisPayload>>, step: WorkflowStep) {
    if (!isPrivateAiWorkflowPayload(event.payload)) throw new NonRetryableError("PRIVATE_AI_WORKFLOW_PAYLOAD_INVALID");
    const payload = event.payload;
    try {
      const ocr = await this.submitAndPoll(step, payload, "ocr-layout", "pending");
      const ocrReceipt = await step.do(
        "persist-ocr",
        MUTATION_STEP,
        () => persistOcr(this.env, payload, ocr.job, ocr.resultDigest),
      );
      try {
        await step.do("ack-ocr-result", ACK_STEP, async () => {
          await assertDurableReceipt(this.env, payload, ocr.job, ocrReceipt.resultDigest);
          await acknowledgeDurableReceipt(this.env, payload, ocr.job, ocrReceipt.resultDigest);
          return { acknowledged: true };
        });
      } catch (error) {
        await step.do("defer-ocr-result-ack", STATUS_STEP, () => deferDurableReceiptAcknowledgement(
          this.env, payload, ocr.job, ocrReceipt.resultDigest, privateAiErrorCode(error),
        ));
      }

      const facts = await this.submitAndPoll(step, payload, "extract-facts", "ocr");
      const factsReceipt = await step.do(
        "publish-facts",
        MUTATION_STEP,
        () => persistFacts(this.env, payload, facts.job, facts.resultDigest),
      );
      try {
        await step.do("ack-facts-result", ACK_STEP, async () => {
          await assertDurableReceipt(this.env, payload, facts.job, factsReceipt.resultDigest);
          await acknowledgeDurableReceipt(this.env, payload, facts.job, factsReceipt.resultDigest);
          return { acknowledged: true };
        });
      } catch (error) {
        await step.do("defer-facts-result-ack", STATUS_STEP, () => deferDurableReceiptAcknowledgement(
          this.env, payload, facts.job, factsReceipt.resultDigest, privateAiErrorCode(error),
        ));
      }
      await step.do("cleanup-replaced-ocr", MUTATION_STEP, () => drainPrivateAiR2CleanupOutbox(this.env, {
        limit: 10,
        minimumAgeMinutes: 0,
        workflowToken: payload.token,
        includeStaging: false,
      }));
      return { status: "published" };
    } catch (error) {
      const code = privateAiErrorCode(error);
      try {
        await step.do("mark-analysis-unavailable", MUTATION_STEP, async () => {
          await markUnavailable(this.env, payload, code);
          return { status: "closed" };
        });
      } catch {
        // The original content-free workflow code remains authoritative.
      }
      throw new NonRetryableError(code);
    }
  }
}

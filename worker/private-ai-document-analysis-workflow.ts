import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { DOCUMENT_ANALYSIS_PROVIDER, MAX_ANALYSIS_FILE_BYTES, type DocumentAnalysis } from "../lib/document-analysis";
import {
  PrivateAiBridgeError,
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
const MAX_POLL_ATTEMPTS = 105;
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
      if (total > maximumBytes) bridgeError("PRIVATE_AI_RESPONSE_TOO_LARGE");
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
    return await env.PRIVATE_AI_SERVICE.fetch(new Request(`${PRIVATE_AI_URL}${path}`, {
      ...init,
      redirect: "error",
      headers: {
        "cache-control": "private, no-store, max-age=0",
        ...(init.headers ?? {}),
      },
    }));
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
         AND EXISTS (
           SELECT 1 FROM accounts requester
           WHERE requester.id = a.requested_by_account_id AND (
             d.profile_id IN (SELECT id FROM person_profiles WHERE created_by_account_id = requester.id AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM profile_email_access e WHERE e.profile_id = d.profile_id AND e.email = requester.email COLLATE NOCASE AND e.status = 'active')
             OR EXISTS (SELECT 1 FROM profile_access_grants g JOIN representative_profiles r ON r.id = g.representative_id
               WHERE g.profile_id = d.profile_id AND r.account_id = requester.id AND g.status = 'active')
             OR EXISTS (SELECT 1 FROM organization_profile_access x
               JOIN organizations o ON o.id = x.organization_id AND o.status = 'active'
               JOIN organization_memberships m ON m.organization_id = o.id AND m.account_id = requester.id AND m.status = 'active'
               WHERE x.profile_id = d.profile_id AND x.status = 'active')
           )
         )`,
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
       AND EXISTS (
         SELECT 1 FROM accounts requester
         WHERE requester.id = d.analysis_requested_by_account_id AND (
           d.profile_id IN (SELECT id FROM person_profiles WHERE created_by_account_id = requester.id AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM profile_email_access e WHERE e.profile_id = d.profile_id AND e.email = requester.email COLLATE NOCASE AND e.status = 'active')
           OR EXISTS (SELECT 1 FROM profile_access_grants g JOIN representative_profiles r ON r.id = g.representative_id
             WHERE g.profile_id = d.profile_id AND r.account_id = requester.id AND g.status = 'active')
           OR EXISTS (SELECT 1 FROM organization_profile_access x
             JOIN organizations o ON o.id = x.organization_id AND o.status = 'active'
             JOIN organization_memberships m ON m.organization_id = o.id AND m.account_id = requester.id AND m.status = 'active'
             WHERE x.profile_id = d.profile_id AND x.status = 'active')
         )
       )`,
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
  const table = payload.kind === "case" ? "case_document_analyses" : "v118_profile_documents";
  const idColumn = payload.kind === "case" ? "document_id" : "id";
  const statusColumn = payload.kind === "case" ? "status" : "analysis_status";
  const providerColumn = payload.kind === "case" ? "provider" : "analysis_provider";
  const row = await env.DB.prepare(
    `SELECT r.extracted_object_key, r.extracted_object_version, r.extracted_digest
     FROM private_ai_analysis_receipts r
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = 'ocr-layout'
       AND EXISTS (SELECT 1 FROM ${table}
         WHERE ${idColumn} = ? AND ${statusColumn} = 'processing' AND ${providerColumn} = ?)`,
  ).bind(
    receiptId(payload, "ocr-layout"), payload.kind, payload.documentId, payload.token,
    payload.documentId, provider,
  ).first<{
    extracted_object_key: string | null;
    extracted_object_version: string | null;
    extracted_digest: string | null;
  }>();
  if (
    !row?.extracted_object_key?.startsWith(`private-ai-analysis/${payload.kind}/${payload.documentId}/${payload.token}/`)
    || !row.extracted_object_version
    || !/^sha256:[a-f0-9]{64}$/.test(row.extracted_digest ?? "")
  ) bridgeError("PRIVATE_AI_OCR_RECEIPT_INVALID");
  return {
    objectKey: row.extracted_object_key,
    objectVersion: row.extracted_object_version,
    digest: row.extracted_digest as string,
  };
}

export async function stageAndSubmit(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  operation: PrivateAiOperation,
): Promise<PrivateAiSubmittedJob> {
  const phase = operation === "ocr-layout" ? "pending" : "ocr";
  const document = await activeDocument(env, payload, phase);
  const identity = await privateAiJobIdentity(payload.token, operation);
  let bundle: unknown;
  let sourceDigest: string;
  let sourceVersionId: string;
  if (operation === "ocr-layout") {
    if (!isPrivateAiSupportedImage(document.contentType)) bridgeError("PRIVATE_AI_INPUT_UNSUPPORTED");
    if (document.sizeBytes < 1 || document.sizeBytes > MAX_ANALYSIS_FILE_BYTES) bridgeError("PRIVATE_AI_INPUT_SIZE_INVALID");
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
    sourceDigest = await privateAiSha256Digest(text.trim().slice(0, 300_000));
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

  const currentCapability = await capability(env);
  const sealed = await sealPrivateAiInput(bundle, identity.jobId, currentCapability);
  const stagedResponse = await serviceRequest(env, `/v1/job-inputs/${identity.jobId}`, {
    method: "PUT",
    headers: sealed.headers,
    body: sealed.ciphertext,
  });
  sealed.ciphertext.fill(0);
  if (stagedResponse.status !== 200 && stagedResponse.status !== 201) {
    await discardResponse(stagedResponse);
    bridgeError(`PRIVATE_AI_INPUT_STAGE_HTTP_${stagedResponse.status}`);
  }
  await discardResponse(stagedResponse);

  const submitted: PrivateAiSubmittedJob = {
    ...identity,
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
  sourceTextLength?: number,
) {
  const response = await serviceRequest(env, `/v1/jobs/${job.jobId}/result`, { method: "GET" });
  if (response.status !== 200) {
    await discardResponse(response);
    bridgeError(`PRIVATE_AI_RESULT_HTTP_${response.status}`);
  }
  return validatePrivateAiGroundedResult(await boundedJson(response), { ...job, sourceTextLength });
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
     ORDER BY created_at LIMIT ?`,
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
    `SELECT r.id FROM private_ai_analysis_receipts r
     JOIN ${table} d ON d.${idColumn} = r.document_id
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = ?
       AND r.job_id = ? AND r.attempt_id = ? AND r.manifest_id = ? AND r.input_digest = ?
       AND r.result_digest = ? AND r.source_digest = ? AND r.source_version_id = ?
       ${pointerGuard}
       AND d.${statusColumn} = ? AND d.${providerColumn} = ?`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
    job.sourceVersionId, expectedStatus, expectedProvider,
  ).first<{ id: string }>();
  if (!row) bridgeError("PRIVATE_AI_RESULT_NOT_DURABLE");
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
       AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
       AND result_digest = ? AND source_digest = ? AND source_version_id = ?`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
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
         AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
         AND result_digest = ? AND source_digest = ? AND source_version_id = ?
         AND acked_at IS NULL AND ack_terminal_at IS NULL`,
    ).bind(
      receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
      job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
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
         AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
         AND result_digest = ? AND source_digest = ? AND source_version_id = ?
         AND acked_at IS NULL AND ack_terminal_at IS NULL`,
    ).bind(
      receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
      job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest, job.sourceDigest,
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
       AND job_id = ? AND attempt_id = ? AND result_digest = ?
       AND acked_at IS NULL AND ack_terminal_at IS NULL`,
  ).bind(
    code, receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    job.jobId, job.attemptId, resultDigest,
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
         AND job_id = ? AND attempt_id = ? AND manifest_id = ? AND input_digest = ?
         AND result_digest = ? AND source_digest = ? AND source_version_id = ? AND acked_at IS NULL`,
    ).bind(
      code, code, receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token,
      job.operation, job.jobId, job.attemptId, job.manifestId, job.inputDigest, resultDigest,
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

export async function reconcilePrivateAiResultAcknowledgements(
  env: Pick<PrivateAiWorkflowEnv, "DB" | "PRIVATE_AI_SERVICE">,
  options: { limit?: number; minimumAgeMinutes?: number } = {},
) {
  const limit = Math.max(1, Math.min(100, Math.trunc(options.limit ?? 25)));
  const minimumAgeMinutes = Math.max(1, Math.min(24 * 60, Math.trunc(options.minimumAgeMinutes ?? 10)));
  const receipts = await env.DB.prepare(
    `SELECT id, kind, document_id, workflow_token, operation, job_id, attempt_id, manifest_id,
       input_digest, result_digest, source_digest, source_version_id
     FROM private_ai_analysis_receipts
     WHERE acked_at IS NULL AND ack_terminal_at IS NULL AND published_at <= datetime('now', ?)
     ORDER BY published_at, id LIMIT ?`,
  ).bind(`-${minimumAgeMinutes} minutes`, limit).all<{
    id: string;
    kind: string;
    document_id: string;
    workflow_token: string;
    operation: string;
    job_id: string;
    attempt_id: string;
    manifest_id: string;
    input_digest: string;
    result_digest: string;
    source_digest: string;
    source_version_id: string;
  }>();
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
      if (
        !row.manifest_id || row.manifest_id.length > 160
        || !/^sha256:[a-f0-9]{64}$/.test(row.input_digest)
        || !/^sha256:[a-f0-9]{64}$/.test(row.result_digest)
        || !/^sha256:[a-f0-9]{64}$/.test(row.source_digest)
        || !row.source_version_id || row.source_version_id.length > 256
      ) bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      const identity = await privateAiJobIdentity(payloadCandidate.token, row.operation);
      if (identity.jobId !== row.job_id || identity.attemptId !== row.attempt_id) {
        bridgeError("PRIVATE_AI_RECEIPT_ACK_IDENTITY_INVALID");
      }
      const job: PrivateAiSubmittedJob = {
        ...identity,
        operation: row.operation,
        manifestId: row.manifest_id,
        inputDigest: row.input_digest,
        sourceDigest: row.source_digest,
        sourceVersionId: row.source_version_id,
      };
      await acknowledgeDurableReceipt(env, payloadCandidate, job, row.result_digest);
      completed += 1;
    } catch (error) {
      try {
        await env.DB.prepare(
          `UPDATE private_ai_analysis_receipts SET ack_last_error = ?
           WHERE id = ? AND acked_at IS NULL AND ack_terminal_at IS NULL`,
        ).bind(privateAiErrorCode(error), row.id).run();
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
     WHERE r.id = ? AND r.kind = ? AND r.document_id = ? AND r.workflow_token = ? AND r.operation = ?
       AND r.job_id = ? AND r.attempt_id = ? AND r.manifest_id = ? AND r.input_digest = ?
       AND r.source_digest = ? AND r.source_version_id = ?
       AND d.${statusColumn} = ? AND d.${providerColumn} = ?
       ${final ? "AND d.extracted_object_key = r.extracted_object_key" : ""}`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    job.jobId, job.attemptId, job.manifestId, job.inputDigest, job.sourceDigest, job.sourceVersionId,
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
  if (!row.extracted_object_key || !row.extracted_object_version || !/^sha256:[a-f0-9]{64}$/.test(row.extracted_digest ?? "")) {
    bridgeError("PRIVATE_AI_RECEIPT_INVALID");
  }
  const object = await env.BUCKET.get(row.extracted_object_key);
  if (!object || object.version !== row.extracted_object_version) bridgeError("PRIVATE_AI_RECEIPT_OBJECT_INVALID");
  const text = (await object.text()).trim().slice(0, 300_000);
  if (await privateAiSha256Digest(text) !== row.extracted_digest) bridgeError("PRIVATE_AI_RECEIPT_OBJECT_INVALID");
  return { resultDigest: row.result_digest, objectKey: row.extracted_object_key };
}

export async function persistOcr(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
) {
  const replay = await existingDurableReceipt(env, payload, job);
  if (replay) return replay;
  const document = await activeDocument(env, payload, "pending");
  const result = await readGroundedResult(env, job);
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
  const extractedDigest = await privateAiSha256Digest(text.trim().slice(0, 300_000));
  const claimsJson = await receiptClaims(result);
  const pending = privateAiProviderPhase(payload.token, "pending");
  const ocr = privateAiProviderPhase(payload.token, "ocr");
  const claim = payload.kind === "case"
      ? env.DB.prepare(
        `UPDATE case_document_analyses
         SET provider = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
         WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
      ).bind(ocr, payload.documentId, document.caseId, pending)
    : env.DB.prepare(
        `UPDATE v118_profile_documents
         SET analysis_provider = ?, failure_reason = '', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL`,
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
          (id, kind, document_id, workflow_token, operation, job_id, attempt_id, manifest_id,
           input_digest, result_digest, source_digest, source_version_id, claims_json, unknowns_json,
           extracted_object_key, extracted_object_version, extracted_digest)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM ${table}
           WHERE ${idColumn} = ? AND ${statusColumn} = 'processing' AND ${providerColumn} = ?)`,
      ).bind(
        receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
        job.jobId, job.attemptId, job.manifestId, job.inputDigest, result.resultDigest, job.sourceDigest,
        job.sourceVersionId, claimsJson, canonicalPrivateAiJson(result.unknowns), objectKey, stored.version, extractedDigest,
        payload.documentId, ocr,
      ),
      env.DB.prepare(
        `DELETE FROM private_ai_r2_cleanup_outbox
         WHERE object_key = ? AND workflow_token = ? AND reason = 'staging-ocr' AND status = 'pending'`,
      ).bind(objectKey, payload.token),
    ]);
    if (results[0]?.meta.changes !== 1 || results[1]?.meta.changes !== 1) bridgeError("PRIVATE_AI_STALE_TOKEN");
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
       WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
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
        (id, kind, document_id, workflow_token, operation, job_id, attempt_id, manifest_id,
         input_digest, result_digest, source_digest, source_version_id, claims_json, unknowns_json,
         extracted_object_key, extracted_object_version, extracted_digest)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
    ).bind(
      receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
      job.jobId, job.attemptId, job.manifestId, job.inputDigest, result.resultDigest, job.sourceDigest,
      job.sourceVersionId, await receiptClaims(result, true), canonicalPrivateAiJson(result.unknowns),
      source.objectKey, source.objectVersion, source.digest,
      payload.documentId, document.caseId, publishing,
    ),
    env.DB.prepare(
      `UPDATE case_document_analyses SET status = 'needs_review', provider = ?, analyzed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
       WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
    ).bind(DOCUMENT_ANALYSIS_PROVIDER, payload.documentId, document.caseId, publishing),
  ]);
  if (results[0]?.meta.changes !== 1 || results.at(-2)?.meta.changes !== 1 || results.at(-1)?.meta.changes !== 1) {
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
       WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL`,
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
      (id, kind, document_id, workflow_token, operation, job_id, attempt_id, manifest_id,
       input_digest, result_digest, source_digest, source_version_id, claims_json, unknowns_json,
       extracted_object_key, extracted_object_version, extracted_digest)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
  ).bind(
    receiptId(payload, job.operation), payload.kind, payload.documentId, payload.token, job.operation,
    job.jobId, job.attemptId, job.manifestId, job.inputDigest, result.resultDigest, job.sourceDigest,
    job.sourceVersionId, await receiptClaims(result, true), canonicalPrivateAiJson(result.unknowns),
    source.objectKey, source.objectVersion, source.digest,
    payload.documentId, publishing,
  ));
  statements.push(env.DB.prepare(
    `UPDATE v118_profile_documents SET analysis_status = 'needs_review', analysis_provider = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND analysis_status = 'processing' AND analysis_provider = ? AND deleted_at IS NULL`,
  ).bind(DOCUMENT_ANALYSIS_PROVIDER, payload.documentId, publishing));
  const results = await env.DB.batch(statements);
  if (results[0]?.meta.changes !== 1 || results.at(-2)?.meta.changes !== 1 || results.at(-1)?.meta.changes !== 1) {
    bridgeError("PRIVATE_AI_STALE_TOKEN");
  }
}

async function persistFacts(
  env: PrivateAiWorkflowEnv,
  payload: PrivateAiDocumentAnalysisPayload,
  job: PrivateAiSubmittedJob,
) {
  const replay = await existingDurableReceipt(env, payload, job);
  if (replay) return replay;
  const document = await activeDocument(env, payload, "ocr");
  const source = await activeOcrSource(env, payload);
  const object = await env.BUCKET.get(source.objectKey);
  if (!object || object.size < 1 || object.size > MAX_OCR_BYTES) bridgeError("PRIVATE_AI_OCR_OBJECT_INVALID");
  const extractedText = (await object.text()).trim().slice(0, 300_000);
  if (!extractedText) bridgeError("PRIVATE_AI_OCR_OBJECT_INVALID");
  if (object.version !== source.objectVersion || await privateAiSha256Digest(extractedText) !== source.digest) {
    bridgeError("PRIVATE_AI_OCR_REVISION_MISMATCH");
  }
  const result = await readGroundedResult(env, job, extractedText.length);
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
  const results = await env.DB.batch([enqueue, close]);
  if (results[1]?.meta.changes === 1) {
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
  private async poll(
    step: WorkflowStep,
    payload: PrivateAiDocumentAnalysisPayload,
    job: PrivateAiSubmittedJob,
    phase: "pending" | "ocr",
  ): Promise<PrivateAiJobStatus> {
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
      const status = await step.do(`poll-${job.operation}-${attempt + 1}`, STATUS_STEP, async () => {
        await activeDocument(this.env, payload, phase);
        return readJobStatus(this.env, job);
      });
      if (status.status === "succeeded") return status;
      if (status.status === "failed" || status.status === "delivered") {
        bridgeError(status.errorCode ? `PRIVATE_AI_RUNTIME_${status.errorCode}` : "PRIVATE_AI_RUNTIME_TERMINAL_INVALID");
      }
      if (attempt + 1 < MAX_POLL_ATTEMPTS) {
        await step.sleep(`wait-${job.operation}-${attempt + 1}`, "10 seconds");
      }
    }
    bridgeError("PRIVATE_AI_POLL_DEADLINE_EXCEEDED");
  }

  async run(event: Readonly<WorkflowEvent<PrivateAiDocumentAnalysisPayload>>, step: WorkflowStep) {
    if (!isPrivateAiWorkflowPayload(event.payload)) throw new NonRetryableError("PRIVATE_AI_WORKFLOW_PAYLOAD_INVALID");
    const payload = event.payload;
    try {
      const ocrJob = await step.do("stage-and-submit-ocr", MUTATION_STEP, () => (
        stageAndSubmit(this.env, payload, "ocr-layout")
      ));
      await this.poll(step, payload, ocrJob, "pending");
      const ocrReceipt = await step.do("persist-ocr", MUTATION_STEP, () => persistOcr(this.env, payload, ocrJob));
      await step.do("ack-ocr-result", MUTATION_STEP, async () => {
        await assertDurableReceipt(this.env, payload, ocrJob, ocrReceipt.resultDigest);
        await acknowledgeDurableReceipt(this.env, payload, ocrJob, ocrReceipt.resultDigest);
        return { acknowledged: true };
      });

      const factsJob = await step.do("stage-and-submit-facts", MUTATION_STEP, () => (
        stageAndSubmit(this.env, payload, "extract-facts")
      ));
      await this.poll(step, payload, factsJob, "ocr");
      const factsReceipt = await step.do("publish-facts", MUTATION_STEP, () => persistFacts(this.env, payload, factsJob));
      await step.do("ack-facts-result", MUTATION_STEP, async () => {
        await assertDurableReceipt(this.env, payload, factsJob, factsReceipt.resultDigest);
        await acknowledgeDurableReceipt(this.env, payload, factsJob, factsReceipt.resultDigest);
        return { acknowledged: true };
      });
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

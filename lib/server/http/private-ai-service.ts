import { canonicalJson, sha256Hex } from "../crypto/canonical";
import {
  sealPrivateAiInput,
  type PrivateAiInputEncryption,
} from "../crypto/private-ai-sealed-input";

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const BARE_DIGEST = /^[0-9a-f]{64}$/;
const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const SAFE_ID = /^[A-Za-z0-9_.:@/-]{1,160}$/;
const KEY_ID = /^[A-Za-z0-9_.:-]{20,128}$/;
const RUNTIME_ERROR_CODE = /^[A-Z0-9_:.-]{1,160}$/;
const RETRYABLE_RUNTIME_ATTEMPT_ERRORS = new Set([
  "RUNTIME_RESTARTED",
  "JOB_DEADLINE_EXCEEDED",
  "MODEL_ENDPOINT_UNAVAILABLE",
  "MODEL_DEADLINE_EXCEEDED",
]);
const OPERATIONS = new Set([
  "ocr-layout", "translate", "extract-facts", "detect-contradictions",
  "retrieve-law", "draft", "policy-classify",
]);

export class PrivateAiServiceError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly runtimeErrorCode: string | null = null,
    readonly runtimeAttemptTerminal = false,
  ) {
    super(code);
  }
}

export type PrivateAiCapability = {
  schemaVersion: "azylgo.private-ai.capability.v1";
  protocolVersion: "private-ai-runtime-v1";
  available: true;
  mode: "inference-only";
  trainingAllowed: false;
  acceptsDossierContent: true;
  manifestId: string;
  manifestDigest: string;
  deploymentDigest: string;
  transportProfile: "private-tunnel-hmac";
  inputEncryption: PrivateAiInputEncryption;
};

export type PrivateAiSource = {
  documentVersionId: string;
  page: number;
  sourceDigest: string;
  mediaType: string;
  language?: string;
  direction?: "ltr" | "rtl" | "auto";
  text?: string;
  bytesBase64?: string;
};

export type PrivateAiInputBundle = {
  schemaVersion: "azylgo.private-ai.input.v1";
  sources: PrivateAiSource[];
  task?: Readonly<Record<string, string>>;
};

export type PrivateAiSourceAnchor = {
  documentVersionId: string;
  page: number;
  sourceDigest: string;
  textStart?: number;
  textEnd?: number;
  region?: { x: number; y: number; width: number; height: number };
};

export type PrivateAiGroundedResult = {
  schemaVersion: "azylgo.private-ai.result.v1";
  jobId: string;
  attemptId: string;
  manifestId: string;
  inputDigest: string;
  resultDigest: string;
  claims: Array<{
    claimId: string;
    value: unknown;
    certainty: "observed" | "inferred" | "uncertain";
    sourceAnchors: PrivateAiSourceAnchor[];
  }>;
  unknowns: Array<{
    field: string;
    reasonCode: "not-in-source" | "ambiguous" | "illegible"
      | "conflicting-sources" | "unsupported-language";
  }>;
};

type FetcherLike = { fetch(input: Request): Promise<Response> };

async function boundedJson(response: Response, maximumBytes: number): Promise<unknown> {
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    if (response.body) await response.body.cancel();
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) {
    if (response.body) await response.body.cancel();
    throw new PrivateAiServiceError("PRIVATE_AI_RESPONSE_TOO_LARGE", false);
  }
  if (!response.body) throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximumBytes) {
      await reader.cancel();
      throw new PrivateAiServiceError("PRIVATE_AI_RESPONSE_TOO_LARGE", false);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  } finally {
    bytes.fill(0);
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  }
  return value as Record<string, unknown>;
}

function safeString(value: unknown, pattern = SAFE_ID) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  }
  return value;
}

function statusError(status: number) {
  if (status === 429 || status === 503 || status === 504) {
    return new PrivateAiServiceError("PRIVATE_AI_UNAVAILABLE", true);
  }
  if (status === 409) return new PrivateAiServiceError("PRIVATE_AI_STATE_CONFLICT", true);
  return new PrivateAiServiceError("PRIVATE_AI_REJECTED", false);
}

async function serviceFetch(fetcher: FetcherLike, request: Request) {
  try {
    return await fetcher.fetch(request);
  } catch {
    throw new PrivateAiServiceError("PRIVATE_AI_UNAVAILABLE", true);
  }
}

export async function privateAiPreflight(fetcher: FetcherLike): Promise<PrivateAiCapability> {
  const response = await serviceFetch(fetcher, new Request("https://private-ai.internal/v1/capabilities", {
    method: "GET",
    headers: { "cache-control": "private, no-store, max-age=0" },
  }));
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    throw statusError(response.status);
  }
  const value = object(await boundedJson(response, 32_768));
  const encryption = object(value.inputEncryption);
  const publicKeyJwk = object(encryption.publicKeyJwk) as JsonWebKey & { kid?: string };
  const maximumCiphertextBytes = Number(encryption.maximumCiphertextBytes);
  if (value.schemaVersion !== "azylgo.private-ai.capability.v1"
    || value.protocolVersion !== "private-ai-runtime-v1"
    || value.available !== true
    || value.mode !== "inference-only"
    || value.trainingAllowed !== false
    || value.acceptsDossierContent !== true
    || encryption.keyAlgorithm !== "RSA-OAEP-256"
    || encryption.contentAlgorithm !== "A256GCM"
    || !Number.isSafeInteger(maximumCiphertextBytes)
    || maximumCiphertextBytes < 1_048_576 || maximumCiphertextBytes > 536_870_912
    || publicKeyJwk.kty !== "RSA" || publicKeyJwk.alg !== "RSA-OAEP-256"
    || publicKeyJwk.use !== "enc" || typeof publicKeyJwk.n !== "string"
    || typeof publicKeyJwk.e !== "string") {
    throw new PrivateAiServiceError("PRIVATE_AI_PREFLIGHT_FAILED", true);
  }
  const manifestId = safeString(value.manifestId);
  if (value.transportProfile !== "private-tunnel-hmac") {
    throw new PrivateAiServiceError("PRIVATE_AI_PREFLIGHT_FAILED", true);
  }
  const manifestDigest = safeString(value.manifestDigest, BARE_DIGEST);
  const deploymentDigest = safeString(value.deploymentDigest, BARE_DIGEST);
  const keyId = safeString(encryption.keyId, KEY_ID);
  if (publicKeyJwk.kid !== keyId) {
    throw new PrivateAiServiceError("PRIVATE_AI_PREFLIGHT_FAILED", true);
  }
  return {
    schemaVersion: "azylgo.private-ai.capability.v1",
    protocolVersion: "private-ai-runtime-v1",
    available: true,
    mode: "inference-only",
    trainingAllowed: false,
    acceptsDossierContent: true,
    manifestId,
    manifestDigest,
    deploymentDigest,
    transportProfile: "private-tunnel-hmac",
    inputEncryption: {
      keyId,
      keyAlgorithm: "RSA-OAEP-256",
      contentAlgorithm: "A256GCM",
      publicKeyJwk,
      maximumCiphertextBytes,
    },
  };
}

type JobStatus = {
  attemptId: string;
  status: "accepted" | "processing" | "succeeded" | "failed" | "delivered";
  resultDigest: string | null;
  errorCode: string | null;
};

function validateJobStatus(value: unknown, expected: {
  jobId: string;
  attemptId?: string;
  manifestId?: string;
  operation?: string;
}): JobStatus {
  const record = object(value);
  const statuses = new Set(["accepted", "processing", "succeeded", "failed", "delivered"]);
  const attemptId = typeof record.attemptId === "string" ? record.attemptId : "";
  const resultDigest = record.resultDigest as string | null;
  const errorCode = record.errorCode as string | null;
  if (record.schemaVersion !== "azylgo.private-ai.job-status.v1"
    || record.jobId !== expected.jobId || !JOB_ID.test(attemptId)
    || (expected.attemptId !== undefined && attemptId !== expected.attemptId)
    || (expected.manifestId !== undefined && record.manifestId !== expected.manifestId)
    || (expected.operation !== undefined && record.operation !== expected.operation)
    || typeof record.manifestId !== "string" || !SAFE_ID.test(record.manifestId)
    || typeof record.operation !== "string" || !OPERATIONS.has(record.operation)
    || typeof record.status !== "string" || !statuses.has(record.status)
    || !(resultDigest === null || (typeof resultDigest === "string" && DIGEST.test(resultDigest)))
    || !(errorCode === null || (typeof errorCode === "string" && RUNTIME_ERROR_CODE.test(errorCode)))
    || typeof record.updatedAt !== "string" || !Number.isFinite(Date.parse(record.updatedAt))
    || (record.status === "failed") !== (errorCode !== null)
    || (["succeeded", "delivered"].includes(record.status) !== (resultDigest !== null))) {
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  }
  return {
    attemptId,
    status: record.status as JobStatus["status"],
    resultDigest,
    errorCode,
  };
}

function terminalStatusError(status: JobStatus) {
  if (status.status === "failed" && status.errorCode) {
    return new PrivateAiServiceError(
      "PRIVATE_AI_RUNTIME_ATTEMPT_FAILED",
      RETRYABLE_RUNTIME_ATTEMPT_ERRORS.has(status.errorCode),
      status.errorCode,
      true,
    );
  }
  return new PrivateAiServiceError("PRIVATE_AI_RESULT_ALREADY_DELIVERED", false);
}

async function readPrivateAiJobStatus(input: {
  service: FetcherLike;
  jobId: string;
  manifestId: string;
  operation: string;
}) {
  const response = await serviceFetch(input.service, new Request(
    `https://private-ai.internal/v1/jobs/${input.jobId}`,
    { method: "GET", headers: { "cache-control": "private, no-store, max-age=0" } },
  ));
  if (response.status === 404) {
    if (response.body) await response.body.cancel();
    return null;
  }
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    throw statusError(response.status);
  }
  return validateJobStatus(await boundedJson(response, 32_768), {
    jobId: input.jobId,
    manifestId: input.manifestId,
    operation: input.operation,
  });
}

function validateRegion(value: unknown) {
  const region = object(value);
  const x = Number(region.x);
  const y = Number(region.y);
  const width = Number(region.width);
  const height = Number(region.height);
  if (![x, y, width, height].every(Number.isFinite)
    || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) {
    throw new PrivateAiServiceError("PRIVATE_AI_UNGROUNDED_RESULT", false);
  }
  return { x, y, width, height };
}

async function validateGroundedResult(input: {
  value: unknown;
  jobId: string;
  attemptId: string;
  manifestId: string;
  inputDigest: string;
  bundle: PrivateAiInputBundle;
}): Promise<PrivateAiGroundedResult> {
  const record = object(input.value);
  if (record.schemaVersion !== "azylgo.private-ai.result.v1"
    || record.jobId !== input.jobId || record.attemptId !== input.attemptId
    || record.manifestId !== input.manifestId
    || record.inputDigest !== input.inputDigest || !Array.isArray(record.claims)
    || !Array.isArray(record.unknowns) || record.claims.length > 5_000
    || record.unknowns.length > 1_000 || typeof record.resultDigest !== "string"
    || !DIGEST.test(record.resultDigest)) {
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  }
  const sources = new Map(input.bundle.sources.map((source) => [
    `${source.documentVersionId}\u0000${source.page}\u0000${source.sourceDigest}`,
    source,
  ]));
  const claims: PrivateAiGroundedResult["claims"] = [];
  const claimIds = new Set<string>();
  for (const rawClaim of record.claims) {
    const claim = object(rawClaim);
    const claimId = safeString(claim.claimId);
    if (claimIds.has(claimId) || !["observed", "inferred", "uncertain"].includes(String(claim.certainty))
      || !Array.isArray(claim.sourceAnchors) || claim.sourceAnchors.length < 1
      || claim.sourceAnchors.length > 100) {
      throw new PrivateAiServiceError("PRIVATE_AI_UNGROUNDED_RESULT", false);
    }
    claimIds.add(claimId);
    const sourceAnchors: PrivateAiSourceAnchor[] = [];
    for (const rawAnchor of claim.sourceAnchors) {
      const anchor = object(rawAnchor);
      const documentVersionId = safeString(anchor.documentVersionId);
      const page = Number(anchor.page);
      const sourceDigest = safeString(anchor.sourceDigest, DIGEST);
      const source = sources.get(`${documentVersionId}\u0000${page}\u0000${sourceDigest}`);
      if (!source || !Number.isSafeInteger(page) || page < 1) {
        throw new PrivateAiServiceError("PRIVATE_AI_UNGROUNDED_RESULT", false);
      }
      const hasText = anchor.textStart !== undefined || anchor.textEnd !== undefined;
      const hasRegion = anchor.region !== undefined;
      if (hasText === hasRegion) throw new PrivateAiServiceError("PRIVATE_AI_UNGROUNDED_RESULT", false);
      if (hasText) {
        const textStart = Number(anchor.textStart);
        const textEnd = Number(anchor.textEnd);
        if (typeof source.text !== "string" || !Number.isSafeInteger(textStart)
          || !Number.isSafeInteger(textEnd) || textStart < 0 || textEnd <= textStart
          || textEnd > source.text.length) {
          throw new PrivateAiServiceError("PRIVATE_AI_UNGROUNDED_RESULT", false);
        }
        sourceAnchors.push({ documentVersionId, page, sourceDigest, textStart, textEnd });
      } else {
        sourceAnchors.push({ documentVersionId, page, sourceDigest, region: validateRegion(anchor.region) });
      }
    }
    if (new TextEncoder().encode(canonicalJson(claim.value)).byteLength > 262_144) {
      throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
    }
    claims.push({
      claimId,
      value: claim.value,
      certainty: claim.certainty as "observed" | "inferred" | "uncertain",
      sourceAnchors,
    });
  }
  const reasons = new Set([
    "not-in-source", "ambiguous", "illegible", "conflicting-sources", "unsupported-language",
  ]);
  const unknowns: PrivateAiGroundedResult["unknowns"] = [];
  const unknownFields = new Set<string>();
  for (const rawUnknown of record.unknowns) {
    const unknown = object(rawUnknown);
    const field = safeString(unknown.field);
    if (typeof unknown.reasonCode !== "string" || !reasons.has(unknown.reasonCode)
      || unknownFields.has(field)) {
      throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
    }
    unknownFields.add(field);
    unknowns.push({
      field,
      reasonCode: unknown.reasonCode as PrivateAiGroundedResult["unknowns"][number]["reasonCode"],
    });
  }
  const digestBody = {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: input.jobId,
    attemptId: input.attemptId,
    manifestId: input.manifestId,
    inputDigest: input.inputDigest,
    claims,
    unknowns,
  };
  if (`sha256:${await sha256Hex(canonicalJson(digestBody))}` !== record.resultDigest) {
    throw new PrivateAiServiceError("PRIVATE_AI_RESULT_DIGEST_MISMATCH", false);
  }
  return { ...digestBody, resultDigest: record.resultDigest } as PrivateAiGroundedResult;
}

export async function submitPrivateAiJob(input: {
  service: FetcherLike;
  jobId: string;
  attemptId: string;
  operation: string;
  bundle: PrivateAiInputBundle;
  idempotencyKey: string;
  capability?: PrivateAiCapability;
}) {
  if (!JOB_ID.test(input.jobId) || !JOB_ID.test(input.attemptId)
    || input.attemptId === input.jobId || !OPERATIONS.has(input.operation)
    || !SAFE_ID.test(input.idempotencyKey) || input.idempotencyKey.length < 20) {
    throw new PrivateAiServiceError("PRIVATE_AI_REQUEST_INVALID", false);
  }
  const capability = input.capability ?? await privateAiPreflight(input.service);
  const sealed = await sealPrivateAiInput({
    jobId: input.jobId,
    bundle: input.bundle,
    encryption: capability.inputEncryption,
  });
  const ciphertextBody = new Uint8Array(sealed.ciphertext.byteLength);
  ciphertextBody.set(sealed.ciphertext);
  let status = await readPrivateAiJobStatus({
    service: input.service,
    jobId: input.jobId,
    manifestId: capability.manifestId,
    operation: input.operation,
  });
  const needsSubmission = status === null || status.attemptId !== input.attemptId;
  if (status && status.attemptId !== input.attemptId
    && !(status.status === "failed" && status.errorCode
      && RETRYABLE_RUNTIME_ATTEMPT_ERRORS.has(status.errorCode))) {
    throw new PrivateAiServiceError(
      "PRIVATE_AI_RUNTIME_ATTEMPT_CONFLICT",
      false,
      status.errorCode,
      status.status === "failed",
    );
  }
  if (needsSubmission) {
    const staged = await serviceFetch(input.service, new Request(
      `https://private-ai.internal/v1/job-inputs/${input.jobId}`,
      { method: "PUT", headers: sealed.headers, body: ciphertextBody.buffer },
    ));
    if (staged.status !== 200 && staged.status !== 201) {
      if (staged.body) await staged.body.cancel();
      throw statusError(staged.status);
    }
    const stagedBody = object(await boundedJson(staged, 32_768));
    if (stagedBody.schemaVersion !== "azylgo.private-ai.input-status.v1"
      || stagedBody.jobId !== input.jobId || stagedBody.inputDigest !== sealed.inputDigest
      || stagedBody.staged !== true) {
      throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
    }
  }
  const jobRequest = {
    schemaVersion: "azylgo.private-ai.job.v1",
    jobId: input.jobId,
    attemptId: input.attemptId,
    operation: input.operation,
    manifestId: capability.manifestId,
    inputRef: `private://job-input/${input.jobId}`,
    inputDigest: sealed.inputDigest,
    idempotencyKey: input.idempotencyKey,
  };
  if (needsSubmission) {
    const submitted = await serviceFetch(input.service, new Request("https://private-ai.internal/v1/jobs", {
      method: "POST",
      headers: {
        "cache-control": "private, no-store, max-age=0",
        "content-type": "application/json; charset=utf-8",
      },
      body: canonicalJson(jobRequest),
    }));
    if (submitted.status !== 200 && submitted.status !== 202) {
      if (submitted.body) await submitted.body.cancel();
      throw statusError(submitted.status);
    }
    status = validateJobStatus(await boundedJson(submitted, 32_768), {
      jobId: input.jobId,
      attemptId: input.attemptId,
      manifestId: capability.manifestId,
      operation: input.operation,
    });
  }
  if (!status) throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  if (status.status === "accepted" || status.status === "processing") {
    const polled = await readPrivateAiJobStatus({
      service: input.service,
      jobId: input.jobId,
      manifestId: capability.manifestId,
      operation: input.operation,
    });
    if (!polled || polled.attemptId !== input.attemptId) {
      throw new PrivateAiServiceError("PRIVATE_AI_RUNTIME_ATTEMPT_CONFLICT", false);
    }
    status = polled;
  }
  if (status.status === "accepted" || status.status === "processing") {
    return {
      state: "pending" as const,
      capability,
      attemptId: input.attemptId,
      inputDigest: sealed.inputDigest,
    };
  }
  if (status.status !== "succeeded" || !status.resultDigest) {
    throw terminalStatusError(status);
  }
  const response = await serviceFetch(input.service, new Request(
    `https://private-ai.internal/v1/jobs/${input.jobId}/result`,
    { method: "GET", headers: { "cache-control": "private, no-store, max-age=0" } },
  ));
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    throw statusError(response.status);
  }
  const result = await validateGroundedResult({
    value: await boundedJson(response, 18_000_000),
    jobId: input.jobId,
    attemptId: input.attemptId,
    manifestId: capability.manifestId,
    inputDigest: sealed.inputDigest,
    bundle: input.bundle,
  });
  if (result.resultDigest !== status.resultDigest) {
    throw new PrivateAiServiceError("PRIVATE_AI_RESULT_DIGEST_MISMATCH", false);
  }
  return { state: "succeeded" as const, capability, inputDigest: sealed.inputDigest, result };
}

export async function acknowledgePrivateAiResult(input: {
  service: FetcherLike;
  jobId: string;
  attemptId: string;
  resultDigest: string;
}) {
  if (!JOB_ID.test(input.jobId) || !JOB_ID.test(input.attemptId)
    || input.attemptId === input.jobId || !DIGEST.test(input.resultDigest)) {
    throw new PrivateAiServiceError("PRIVATE_AI_REQUEST_INVALID", false);
  }
  const response = await serviceFetch(input.service, new Request(
    `https://private-ai.internal/v1/jobs/${input.jobId}/result-ack`,
    {
      method: "POST",
      headers: {
        "cache-control": "private, no-store, max-age=0",
        "content-type": "application/json; charset=utf-8",
      },
      body: canonicalJson({
        schemaVersion: "azylgo.private-ai.result-ack.v1",
        jobId: input.jobId,
        attemptId: input.attemptId,
        resultDigest: input.resultDigest,
      }),
    },
  ));
  if (response.status === 410) {
    if (response.body) await response.body.cancel();
    return;
  }
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    throw statusError(response.status);
  }
  const acknowledgement = validateJobStatus(await boundedJson(response, 32_768), {
    jobId: input.jobId,
    attemptId: input.attemptId,
  });
  if (acknowledgement.status !== "delivered"
    || acknowledgement.resultDigest !== input.resultDigest || acknowledgement.errorCode !== null) {
    throw new PrivateAiServiceError("PRIVATE_AI_INVALID_RESPONSE", false);
  }
}

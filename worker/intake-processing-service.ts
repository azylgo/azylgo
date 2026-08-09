import {
  claimIntakeProcessingJob,
  finishIntakeProcessingRun,
  getAuthorizedIntakeProcessingSource,
  listReadyIntakeProcessingJobIds,
  purgeDueIntakeProcessingMalware,
  reconcileStalledIntakeProcessingJobs,
  recordIntakeProcessingPageCandidate,
  releaseIntakeProcessingClaim,
  IntakeProcessingStorageError,
} from "../db/intake-processing";
import { reconcileIntakeRetention } from "../lib/intake-retention";
import { reconcileDueTztcCapturePurges } from "../lib/intake-tztc-photo-storage";
import { portalBucket, portalDb } from "../db/portal";
import {
  INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS,
  INTAKE_PROCESSING_MAX_FINISH_BYTES,
  INTAKE_PROCESSING_MAX_IMAGE_PIXELS,
  INTAKE_PROCESSING_MAX_PAGE_RESULT_BYTES,
  INTAKE_PROCESSING_MAX_PDF_PAGES,
  INTAKE_PROCESSING_PAGE_TIMEOUT_SECONDS,
  INTAKE_PROCESSING_PROTOCOL_VERSION,
  INTAKE_PROCESSING_RENDER_DPI,
  IntakeProcessingContractError,
  parseIntakeProcessingFinish,
  parseIntakeProcessingPageCandidate,
  parseIntakeProcessingWake,
} from "../lib/intake-processing";

type ProcessorContainer = {
  startAndWaitForPorts(): Promise<unknown>;
  fetch(request: Request): Promise<Response>;
};

type ProcessorContainerNamespace = {
  getByName(name: string): ProcessorContainer;
};

function isContainer(value: unknown): value is ProcessorContainer {
  return value !== null
    && typeof value === "object"
    && "startAndWaitForPorts" in value
    && typeof (value as { startAndWaitForPorts?: unknown }).startAndWaitForPorts === "function"
    && "fetch" in value
    && typeof (value as { fetch?: unknown }).fetch === "function";
}

function processorContainerNamespace(runtime: unknown): ProcessorContainerNamespace | null {
  if (!runtime || typeof runtime !== "object" || !("INTAKE_PROCESSOR" in runtime)) return null;
  const candidate = (runtime as { INTAKE_PROCESSOR?: unknown }).INTAKE_PROCESSOR;
  if (!candidate || typeof candidate !== "object" || !("getByName" in candidate)) return null;
  const getByName = (candidate as { getByName?: unknown }).getByName;
  if (typeof getByName !== "function") return null;
  return {
    getByName(name: string) {
      const container = getByName.call(candidate, name) as unknown;
      if (!isContainer(container)) throw new Error("CONTAINER_BINDING_INVALID");
      return container;
    },
  };
}

function processorVersion(runtime: unknown) {
  if (!runtime || typeof runtime !== "object" || !("INTAKE_PROCESSOR_VERSION" in runtime)) {
    return "intake-r1";
  }
  const value = (runtime as { INTAKE_PROCESSOR_VERSION?: unknown }).INTAKE_PROCESSOR_VERSION;
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value)
    ? value
    : "intake-r1";
}

const INTERNAL_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
} as const;

function internalJson(code: string, status: number, extra: Record<string, number> = {}) {
  return new Response(JSON.stringify({ code, ...extra }), { status, headers: INTERNAL_HEADERS });
}

async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new IntakeProcessingContractError("PAYLOAD_TOO_LARGE");
  }
  if (!request.body) throw new IntakeProcessingContractError("INVALID_REQUEST");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new IntakeProcessingContractError("PAYLOAD_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
}

async function dispatchIntakeProcessingJob(jobId: string, runtime: unknown) {
  const claim = await claimIntakeProcessingJob(jobId, processorVersion(runtime));
  if (claim.state !== "claimed") return true;
  const namespace = processorContainerNamespace(runtime);
  if (!namespace) {
    await releaseIntakeProcessingClaim(claim.job.id, claim.runId);
    return false;
  }
  try {
    const container = namespace.getByName(claim.job.id);
    await container.startAndWaitForPorts();
    const response = await container.fetch(new Request("http://container/v1/process", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION,
        jobId: claim.job.id,
        runId: claim.runId,
        callbackToken: claim.callbackToken,
        sourceUrl: `http://intake-source.internal/v1/jobs/${claim.job.id}/source`,
        sourceSizeBytes: claim.job.sizeBytes,
        pageResultUrl: `http://intake-results.internal/v1/jobs/${claim.job.id}/runs/${claim.runId}/pages`,
        finishUrl: `http://intake-results.internal/v1/jobs/${claim.job.id}/runs/${claim.runId}/finish`,
        primaryOcr: claim.ocrPlan.primary,
        retryOcr: claim.ocrPlan.retry,
        limits: {
          maxImagePixels: INTAKE_PROCESSING_MAX_IMAGE_PIXELS,
          maxPdfPages: INTAKE_PROCESSING_MAX_PDF_PAGES,
          renderDpi: INTAKE_PROCESSING_RENDER_DPI,
          pageTimeoutSeconds: INTAKE_PROCESSING_PAGE_TIMEOUT_SECONDS,
          jobTimeoutSeconds: INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS,
        },
      }),
    }));
    const accepted = response.status === 202 || response.status === 204;
    if (response.body) await response.body.cancel();
    if (!accepted) await releaseIntakeProcessingClaim(claim.job.id, claim.runId);
    return accepted;
  } catch {
    await releaseIntakeProcessingClaim(claim.job.id, claim.runId);
    return false;
  }
}

async function handleWake(request: Request, runtime: unknown) {
  const wake = parseIntakeProcessingWake(await readBoundedJson(request, 1_024));
  return await dispatchIntakeProcessingJob(wake.jobId, runtime)
    ? internalJson("ACCEPTED", 202)
    : internalJson("PROCESSOR_UNAVAILABLE", 503);
}

async function handleReconcile(request: Request, runtime: unknown) {
  const input = await readBoundedJson(request, 256);
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || Object.keys(input).length !== 2
    || (input as { protocolVersion?: unknown }).protocolVersion !== INTAKE_PROCESSING_PROTOCOL_VERSION
    || (input as { command?: unknown }).command !== "RECONCILE"
  ) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  const requeued = await reconcileStalledIntakeProcessingJobs();
  const purged = await purgeDueIntakeProcessingMalware(25);
  const retention = await reconcileIntakeRetention({
    bindings: { db: portalDb(), bucket: portalBucket() },
    maxItems: 25,
  });
  const tztcCapturePurge = await reconcileDueTztcCapturePurges({
    bindings: { db: portalDb(), bucket: portalBucket() },
    maxItems: 25,
  });
  const ready = await listReadyIntakeProcessingJobIds(10);
  let dispatched = 0;
  for (const jobId of ready) {
    if (await dispatchIntakeProcessingJob(jobId, runtime)) dispatched += 1;
  }
  return internalJson("ACCEPTED", 202, {
    requeued,
    purged,
    dispatched,
    retentionUnverifiedAccounts: retention.unverifiedAccounts,
    retentionInactiveIntakes: retention.inactiveIntakes,
    retentionMultipartUploads: retention.multipartUploads,
    retentionRemovedDocuments: retention.removedDocuments,
    retentionMalwareObjects: retention.malwareObjects,
    retentionExpiredAuditEvents: retention.expiredAuditEvents,
    retentionOrphanedAccountDeletions: retention.orphanedAccountDeletions,
    tztcCapturePurged: tztcCapturePurge.purged,
    tztcCapturePurgeFailed: tztcCapturePurge.failed,
  });
}

export async function handleIntakeProcessingServiceRequest(
  request: Request,
  runtime: unknown,
) {
  const url = new URL(request.url);
  if (url.hostname !== "intake-processing.internal") return internalJson("NOT_FOUND", 404);
  if (request.method !== "POST") return internalJson("METHOD_NOT_ALLOWED", 405);
  try {
    if (url.pathname === "/v1/jobs/wake") return await handleWake(request, runtime);
    if (url.pathname === "/v1/reconcile") return await handleReconcile(request, runtime);
    return internalJson("NOT_FOUND", 404);
  } catch (error) {
    if (error instanceof IntakeProcessingContractError) {
      return internalJson(error.code, error.code === "PAYLOAD_TOO_LARGE" ? 413 : 400);
    }
    if (error instanceof IntakeProcessingStorageError) {
      return internalJson(error.code === "JOB_NOT_FOUND" ? "NOT_FOUND" : "STORAGE_UNAVAILABLE",
        error.code === "JOB_NOT_FOUND" ? 404 : 503);
    }
    return internalJson("INTERNAL_ERROR", 503);
  }
}

function callbackHeaders(request: Request) {
  const runId = request.headers.get("x-azylgo-run-id") ?? "";
  const token = request.headers.get("x-azylgo-callback-token") ?? "";
  return { runId, token };
}

async function sourceResponse(request: Request, jobId: string) {
  const { runId, token } = callbackHeaders(request);
  const source = await getAuthorizedIntakeProcessingSource(jobId, runId, token);
  const object = await portalBucket().get(source.objectKey);
  if (!object || object.size !== source.sizeBytes) return internalJson("SOURCE_UNAVAILABLE", 410);
  return new Response(object.body, {
    status: 200,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "content-type": source.contentType,
      "content-length": String(source.sizeBytes),
      "x-azylgo-primary-ocr": source.ocrPlan.primary.join("+"),
      "x-azylgo-retry-ocr": source.ocrPlan.retry.join("+"),
      "x-content-type-options": "nosniff",
    },
  });
}

async function pageResultResponse(request: Request, jobId: string, runId: string) {
  const token = request.headers.get("x-azylgo-callback-token") ?? "";
  const candidate = parseIntakeProcessingPageCandidate(
    await readBoundedJson(request, INTAKE_PROCESSING_MAX_PAGE_RESULT_BYTES),
  );
  if (candidate.jobId !== jobId || candidate.runId !== runId) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  await recordIntakeProcessingPageCandidate(candidate, token);
  return internalJson("STORED", 204);
}

async function finishResponse(request: Request, jobId: string, runId: string) {
  const token = request.headers.get("x-azylgo-callback-token") ?? "";
  const finish = parseIntakeProcessingFinish(
    await readBoundedJson(request, INTAKE_PROCESSING_MAX_FINISH_BYTES),
  );
  if (finish.jobId !== jobId || finish.runId !== runId) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  await finishIntakeProcessingRun(finish, token);
  return internalJson("FINISHED", 204);
}

export async function handleIntakeProcessingContainerOutbound(request: Request) {
  const url = new URL(request.url);
  try {
    const source = /^\/v1\/jobs\/([A-Za-z0-9_-]{8,96})\/source$/.exec(url.pathname);
    if (url.hostname === "intake-source.internal" && request.method === "GET" && source) {
      return await sourceResponse(request, source[1]);
    }
    const page = /^\/v1\/jobs\/([A-Za-z0-9_-]{8,96})\/runs\/([A-Za-z0-9_-]{8,96})\/pages$/.exec(url.pathname);
    if (url.hostname === "intake-results.internal" && request.method === "POST" && page) {
      return await pageResultResponse(request, page[1], page[2]);
    }
    const finish = /^\/v1\/jobs\/([A-Za-z0-9_-]{8,96})\/runs\/([A-Za-z0-9_-]{8,96})\/finish$/.exec(url.pathname);
    if (url.hostname === "intake-results.internal" && request.method === "POST" && finish) {
      return await finishResponse(request, finish[1], finish[2]);
    }
    return internalJson("NOT_FOUND", 404);
  } catch (error) {
    if (error instanceof IntakeProcessingContractError) {
      return internalJson(error.code, error.code === "PAYLOAD_TOO_LARGE" ? 413 : 400);
    }
    if (error instanceof IntakeProcessingStorageError) {
      if (error.code === "RUN_NOT_AUTHORIZED") return internalJson("UNAUTHORIZED", 401);
      if (error.code === "RUN_NOT_ACTIVE" || error.code === "SOURCE_NOT_STORED") {
        return internalJson("SOURCE_UNAVAILABLE", 410);
      }
      if (error.code === "ENCRYPTION_UNAVAILABLE") return internalJson("MANUAL_REQUIRED", 503);
      return internalJson("STORAGE_UNAVAILABLE", 503);
    }
    return internalJson("INTERNAL_ERROR", 503);
  }
}

export default {
  async fetch(request: Request, runtime: object): Promise<Response> {
    return handleIntakeProcessingServiceRequest(request, runtime);
  },
} satisfies ExportedHandler<object>;

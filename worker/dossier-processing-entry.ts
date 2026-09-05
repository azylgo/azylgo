import { publishPrivateAiExtraction } from "../db/dossier/internal-commands";
import { DossierError } from "../db/dossier/errors";
import {
  claimDossierProcessingJob,
  completeDossierProcessingJob,
  DOSSIER_PROCESSING_MAX_ATTEMPTS,
  deferDossierProcessingJob,
  dossierProcessingJobExists,
  ensurePrivateAiRuntimeAttempt,
  listRecoverableDossierJobs,
  persistedPrivateAiResult,
  privateAiAttemptIdempotencyKey,
  readDossierProcessingJobState,
  releaseDossierProcessingJob,
  requireManualDossierProcessing,
  rotatePrivateAiRuntimeAttempt,
  type DossierProcessingJob,
} from "../db/dossier/processing-jobs";
import {
  DossierIsolationStageError,
  inspectDossierIsolationStage,
  processDossierIsolationStage,
} from "../db/dossier/intake-processing-bridge";
import {
  preparePrivateAiExtraction,
  privateAiResultCommandBody,
} from "../db/dossier/private-ai-input";
import {
  claimGroundedDraftJob,
  completeGroundedDraftJob,
  deferGroundedDraftJob,
  ensureGroundedDraftAudit,
  ensureGroundedDraftRequestAudit,
  ensureGroundedDraftRuntimeAttempt,
  GROUNDED_DRAFT_MAX_ATTEMPTS,
  groundedDraftJobExists,
  listRecoverableGroundedDraftJobs,
  manualGroundedDraftJob,
  persistedGroundedDraftResult,
  prepareGroundedDraft,
  publishGroundedDraft,
  releaseGroundedDraftJob,
  rotateGroundedDraftRuntimeAttempt,
  type GroundedDraftJob,
} from "../db/dossier/grounded-drafting";
import {
  isDocumentAssemblyJob,
  persistedDocumentAssemblyResult,
  prepareDocumentAssemblyClassification,
  publishDocumentAssemblyClassification,
} from "../db/dossier/document-assembly";
import {
  fallbackDocumentPackage,
  isDocumentPackageJob,
  persistedDocumentPackageRun,
  prepareDocumentPackageAnalysis,
  publishDocumentPackageProposal,
} from "../db/dossier/document-package";
import {
  claimCommentTranslation,
  commentTranslationExists,
  listRecoverableCommentTranslations,
  prepareCommentTranslation,
  publishCommentTranslation,
  releaseCommentTranslation,
  translatedTextFromResult,
} from "../db/dossier/message-translation";
import {
  NormalizedPdfStageError,
  processNormalizedPdfStage,
} from "../db/dossier/normalized-pdf-stage";
import {
  DossierRenderStageError,
  processDossierRenderStage,
} from "../db/dossier/render-stage";
import { parseOpaqueJobMessage, type OpaqueJobMessage } from "../lib/infra/contracts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";
import { createLargeNormalizedPdfAssembler } from "./large-normalized-pdf";
import { handleIntakeProcessingServiceRequest } from "./intake-processing-service";
import {
  acknowledgePrivateAiResult,
  privateAiPreflight,
  PrivateAiServiceError,
  submitPrivateAiJob,
} from "../lib/server/http/private-ai-service";

export {
  ContainerProxy,
  DocumentProcessingWorkflow,
  IntakeProcessorContainer,
} from "./document-processing-workflow";

type Metrics = { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };

type ProcessingEnv = {
  DB: D1Database;
  DERIVATIVES: R2Bucket;
  IMAGES: ImagesBinding;
  PRIVATE_AI_SERVICE: Fetcher;
  DOCUMENT_PROCESSING_QUEUE: Queue<OpaqueJobMessage>;
  DOCUMENT_PROCESSING_WORKFLOW: Workflow<OpaqueJobMessage>;
  INTAKE_PROCESSOR?: unknown;
  NORMALIZED_PDF_CALLBACK_HMAC?: SecretsStoreSecret | string;
  PROCESSING_METRICS?: Metrics;
  DOSSIER_PROCESSOR_RELEASE?: string;
};

type QueueMessage = Message<unknown>;
const PRIVATE_AI_POLL_SECONDS = 45;

function processorRelease(env: ProcessingEnv) {
  const release = env.DOSSIER_PROCESSOR_RELEASE ?? "dossier-processing-v1";
  if (!/^[A-Za-z0-9_.:@/-]{1,160}$/.test(release)) throw new Error("PROCESSOR_RELEASE_INVALID");
  return release;
}

async function routeLegacyIntake(message: OpaqueJobMessage, env: ProcessingEnv) {
  const instanceId = `legacy-intake-${message.jobId}`;
  try {
    await env.DOCUMENT_PROCESSING_WORKFLOW.create({ id: instanceId, params: message });
  } catch {
    const existing = await env.DOCUMENT_PROCESSING_WORKFLOW.get(instanceId);
    const status = await existing.status();
    if (status.status === "unknown") throw new Error("LEGACY_WORKFLOW_UNAVAILABLE");
  }
}

function privateAiOperation(stage: DossierProcessingJob["stage"]) {
  if (stage === "extraction") return "extract-facts";
  if (stage === "classification") return "policy-classify";
  return null;
}

async function markFailure(input: {
  env: ProcessingEnv;
  message: QueueMessage;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  code: string;
  retryable: boolean;
}) {
  if (!input.retryable) {
    await requireManualDossierProcessing({
      db: input.env.DB,
      jobId: input.job.id,
      runId: input.runId,
      workerId: input.workerId,
      failureCode: input.code,
    });
    input.message.ack();
    return;
  }
  const released = await releaseDossierProcessingJob({
    db: input.env.DB,
    job: input.job,
    runId: input.runId,
    workerId: input.workerId,
    failureCode: input.code,
  });
  if (released.state === "retry" || released.state === "lost_lease") {
    input.message.retry({ delaySeconds: 60 });
  } else {
    input.message.ack();
  }
}

async function publishPrivateAiWithRevisionRetry(input: {
  env: ProcessingEnv;
  job: DossierProcessingJob;
  commandBody: Record<string, unknown>;
  resultDigest: string;
}) {
  let conflict: DossierError | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const dossier = await input.env.DB.prepare("SELECT revision, status FROM dossiers WHERE id = ?")
      .bind(input.job.dossier_id).first<{ revision: number; status: string }>();
    if (!dossier || dossier.status !== "active") {
      throw new DossierError("DOSSIER_LOCKED", "The dossier is not active.", 423);
    }
    const revision = Number(dossier.revision);
    const key = `ai_${input.resultDigest.slice(7, 39)}_r${revision}_${input.job.id.slice(-40)}`;
    try {
      return await publishPrivateAiExtraction({
        db: input.env.DB,
        requestId: `processing:${input.job.id}:${input.job.attempt_count}:r${revision}`,
        idempotencyKey: key,
        expectedRevision: revision,
        body: { ...input.commandBody, processingJobId: input.job.id },
      });
    } catch (error) {
      if (!(error instanceof DossierError)
        || error.code !== "PRECONDITION_FAILED"
        || error.options.retryable !== true) {
        throw error;
      }
      conflict = error;
    }
  }
  throw conflict ?? new DossierError(
    "PRECONDITION_FAILED",
    "The dossier changed concurrently.",
    412,
    { retryable: true },
  );
}

/**
 * Package-level analysis. Any terminal failure hands the package to a staff
 * reviewer with every page preserved; the applicant is never asked to sort
 * pages, even when the private runtime is unavailable.
 */
async function processDocumentPackageJob(input: {
  env: ProcessingEnv;
  message: QueueMessage;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
}) {
  const { env, message, job, runId, workerId } = input;
  const settle = async () => {
    if (!await completeDossierProcessingJob({ db: env.DB, jobId: job.id, runId, workerId })) {
      message.retry({ delaySeconds: 30 });
      return false;
    }
    message.ack();
    return true;
  };
  let runtimeAttemptId: string | null = null;
  try {
    if (await persistedDocumentPackageRun(env.DB, job.id)) {
      await settle();
      return;
    }
    const runtimeAttempt = await ensurePrivateAiRuntimeAttempt({
      db: env.DB, jobId: job.id, workerId,
    });
    runtimeAttemptId = runtimeAttempt.attemptId;
    const capability = await privateAiPreflight(env.PRIVATE_AI_SERVICE);
    const prepared = await prepareDocumentPackageAnalysis({
      db: env.DB,
      job,
      maximumCiphertextBytes: Math.min(capability.inputEncryption.maximumCiphertextBytes, 8_000_000),
    });
    const privateResult = await submitPrivateAiJob({
      service: env.PRIVATE_AI_SERVICE,
      jobId: job.id,
      attemptId: runtimeAttempt.attemptId,
      operation: "policy-classify",
      bundle: prepared.bundle,
      idempotencyKey: privateAiAttemptIdempotencyKey(runtimeAttempt.attemptId),
      capability,
    });
    if (privateResult.state === "pending") {
      const deferred = await deferDossierProcessingJob({
        db: env.DB, jobId: job.id, workerId, delaySeconds: PRIVATE_AI_POLL_SECONDS,
      });
      if (!deferred.deferred) {
        message.retry({ delaySeconds: 30 });
        return;
      }
      await env.DOCUMENT_PROCESSING_QUEUE.send(
        { schemaVersion: 1, jobId: job.id },
        { delaySeconds: PRIVATE_AI_POLL_SECONDS },
      );
      message.ack();
      return;
    }
    await publishDocumentPackageProposal({
      db: env.DB,
      job,
      prepared,
      result: privateResult.result,
      privateAiManifestDigest: `sha256:${privateResult.capability.manifestDigest}`,
      privateAiDeploymentDigest: `sha256:${privateResult.capability.deploymentDigest}`,
    });
    await acknowledgePrivateAiResult({
      service: env.PRIVATE_AI_SERVICE,
      jobId: job.id,
      attemptId: privateResult.result.attemptId,
      resultDigest: privateResult.result.resultDigest,
    });
    await settle();
  } catch (error) {
    const retryable = error instanceof PrivateAiServiceError
      ? error.retryable
      : error instanceof DossierError
        ? error.options.retryable === true
        : error instanceof Error && [
          "DOCUMENT_PACKAGE_DOSSIER_LOCKED",
          "DOCUMENT_PACKAGE_PERSISTENCE_CONFLICT",
          "PRIVATE_AI_ATTEMPT_LEASE_LOST",
        ].includes(error.message);
    if (runtimeAttemptId && error instanceof PrivateAiServiceError
      && error.retryable && error.runtimeAttemptTerminal && error.runtimeErrorCode
      && job.attempt_count < DOSSIER_PROCESSING_MAX_ATTEMPTS) {
      await rotatePrivateAiRuntimeAttempt({
        db: env.DB,
        jobId: job.id,
        workerId,
        previousAttemptId: runtimeAttemptId,
        failureCode: error.runtimeErrorCode,
      });
    }
    const code = error instanceof PrivateAiServiceError
      ? (error.runtimeErrorCode && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.runtimeErrorCode)
        ? error.runtimeErrorCode
        : error.code)
      : error instanceof Error && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.message)
        ? error.message
        : "PACKAGE_ANALYSIS_FAILED";
    if (retryable && job.attempt_count < DOSSIER_PROCESSING_MAX_ATTEMPTS) {
      await markFailure({ env, message, job, runId, workerId, code, retryable: true });
      return;
    }
    // Terminal: publish the manual-fallback package so the staff queue owns it.
    try {
      await fallbackDocumentPackage({ db: env.DB, job, failureCode: code });
    } catch {
      await markFailure({ env, message, job, runId, workerId, code, retryable: false });
      return;
    }
    await markFailure({ env, message, job, runId, workerId, code, retryable: false });
  }
}

export async function processCommentTranslationMessage(
  message: QueueMessage,
  payload: OpaqueJobMessage,
  env: ProcessingEnv,
) {
  const workerId = `translator:${crypto.randomUUID()}`;
  const claim = await claimCommentTranslation({ db: env.DB, jobId: payload.jobId, workerId });
  if (claim.state === "missing") throw new Error("MESSAGE_TRANSLATION_JOB_DISAPPEARED");
  if (claim.state === "terminal") {
    message.ack();
    return;
  }
  if (claim.state === "busy") {
    message.retry({ delaySeconds: claim.retryAfterSeconds });
    return;
  }
  try {
    const capability = await privateAiPreflight(env.PRIVATE_AI_SERVICE);
    const prepared = await prepareCommentTranslation({
      db: env.DB,
      translation: claim.translation,
      maximumCiphertextBytes: Math.min(capability.inputEncryption.maximumCiphertextBytes, 64_000),
    });
    const attemptId = `msgtr-${claim.translation.id}-${claim.translation.attempt_count}`;
    const privateResult = await submitPrivateAiJob({
      service: env.PRIVATE_AI_SERVICE,
      jobId: claim.translation.id,
      attemptId,
      operation: "translate",
      bundle: prepared.bundle,
      idempotencyKey: `translate:${attemptId}`,
      capability,
    });
    if (privateResult.state === "pending") {
      await releaseCommentTranslation({
        db: env.DB,
        jobId: claim.translation.id,
        workerId,
        failureCode: "TRANSLATION_PENDING",
        retryable: true,
      });
      await env.DOCUMENT_PROCESSING_QUEUE.send(
        { schemaVersion: 1, jobId: claim.translation.id },
        { delaySeconds: PRIVATE_AI_POLL_SECONDS },
      );
      message.ack();
      return;
    }
    await publishCommentTranslation({
      db: env.DB,
      prepared,
      workerId,
      text: translatedTextFromResult(prepared, privateResult.result),
      translatorRelease: `${privateResult.capability.manifestDigest.slice(0, 32)}`,
    });
    await acknowledgePrivateAiResult({
      service: env.PRIVATE_AI_SERVICE,
      jobId: claim.translation.id,
      attemptId: privateResult.result.attemptId,
      resultDigest: privateResult.result.resultDigest,
    });
    message.ack();
  } catch (error) {
    const retryable = error instanceof PrivateAiServiceError
      ? error.retryable
      : !(error instanceof Error && [
        "MESSAGE_TRANSLATION_SOURCE_UNAVAILABLE",
        "MESSAGE_TRANSLATION_RESULT_INVALID",
        "MESSAGE_TRANSLATION_UNGROUNDED",
      ].includes(error.message));
    const code = error instanceof PrivateAiServiceError
      ? error.code
      : error instanceof Error && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.message)
        ? error.message
        : "TRANSLATION_FAILED";
    // The original message stays visible and unchanged in every failure path.
    const released = await releaseCommentTranslation({
      db: env.DB, jobId: claim.translation.id, workerId, failureCode: code, retryable,
    });
    if (released.state === "retry") message.retry({ delaySeconds: 60 });
    else message.ack();
  }
}

async function processDossierMessage(
  message: QueueMessage,
  payload: OpaqueJobMessage,
  env: ProcessingEnv,
) {
  const current = await readDossierProcessingJobState(env.DB, payload.jobId);
  if (current?.stage === "isolation"
    && (current.status === "queued" || current.status === "partial")) {
    const preflight = await inspectDossierIsolationStage({ db: env.DB, jobId: payload.jobId });
    if (preflight.state === "pending") {
      message.retry({ delaySeconds: 60 });
      return;
    }
  }
  const workerId = `processor:${crypto.randomUUID()}`;
  const claim = await claimDossierProcessingJob({
    db: env.DB,
    jobId: payload.jobId,
    workerId,
    processorRelease: processorRelease(env),
  });
  if (claim.state === "missing") throw new Error("DOSSIER_JOB_DISAPPEARED");
  if (claim.state === "busy") {
    message.retry({ delaySeconds: claim.retryAfterSeconds });
    return;
  }
  if (claim.state === "terminal") {
    message.ack();
    return;
  }
  const { job, runId } = claim;
  if (job.stage === "isolation") {
    try {
      const isolated = await processDossierIsolationStage({
        db: env.DB,
        derivatives: env.DERIVATIVES,
        job,
        runId,
        workerId,
      });
      if (isolated.processingJobs.length) {
        await Promise.allSettled(isolated.processingJobs.map((jobId) => (
          env.DOCUMENT_PROCESSING_QUEUE.send({ schemaVersion: 1, jobId })
        )));
      }
      message.ack();
    } catch (error) {
      const failure = error instanceof DossierIsolationStageError
        ? error
        : new DossierIsolationStageError("ISOLATION_PROCESSOR_FAILED", true);
      await markFailure({
        env,
        message,
        job,
        runId,
        workerId,
        code: failure.code,
        retryable: failure.retryable,
      });
    }
    return;
  }
  if (job.stage === "normalized_pdf") {
    try {
      await processNormalizedPdfStage({
        db: env.DB,
        derivatives: env.DERIVATIVES,
        job,
        runId,
        workerId,
        processorRelease: processorRelease(env),
        largePdfAssembler: createLargeNormalizedPdfAssembler(env),
      });
      message.ack();
    } catch (error) {
      const failure = error instanceof NormalizedPdfStageError
        ? error
        : new NormalizedPdfStageError("NORMALIZED_PROCESSOR_FAILED", true);
      await markFailure({
        env,
        message,
        job,
        runId,
        workerId,
        code: failure.code,
        retryable: failure.retryable,
      });
    }
    return;
  }
  if (job.stage === "render") {
    try {
      await processDossierRenderStage({
        db: env.DB,
        images: env.IMAGES,
        derivatives: env.DERIVATIVES,
        job,
        runId,
        workerId,
        processorRelease: processorRelease(env),
      });
      message.ack();
    } catch (error) {
      const failure = error instanceof DossierRenderStageError
        ? error
        : new DossierRenderStageError("RENDER_PROCESSOR_FAILED", true);
      await markFailure({
        env,
        message,
        job,
        runId,
        workerId,
        code: failure.code,
        retryable: failure.retryable,
      });
    }
    return;
  }
  if (isDocumentPackageJob(job)) {
    await processDocumentPackageJob({ env, message, job, runId, workerId });
    return;
  }
  const assemblyJob = isDocumentAssemblyJob(job);
  const operation = privateAiOperation(job.stage);
  if (!operation) {
    await markFailure({
      env, message, job, runId, workerId,
      code: "STAGE_PROCESSOR_UNAVAILABLE",
      retryable: false,
    });
    return;
  }
  let runtimeAttemptId: string | null = null;
  try {
    const persisted = assemblyJob
      ? await persistedDocumentAssemblyResult(env.DB, job.id)
      : await persistedPrivateAiResult(env.DB, job.id);
    if (persisted) {
      await acknowledgePrivateAiResult({
        service: env.PRIVATE_AI_SERVICE,
        jobId: job.id,
        attemptId: persisted.attempt_id,
        resultDigest: persisted.result_digest,
      });
      if (!await completeDossierProcessingJob({
        db: env.DB, jobId: job.id, runId, workerId,
      })) {
        message.retry({ delaySeconds: 30 });
        return;
      }
      message.ack();
      return;
    }
    const runtimeAttempt = await ensurePrivateAiRuntimeAttempt({
      db: env.DB,
      jobId: job.id,
      workerId,
    });
    runtimeAttemptId = runtimeAttempt.attemptId;
    const capability = await privateAiPreflight(env.PRIVATE_AI_SERVICE);
    const maximumCiphertextBytes = Math.min(
      capability.inputEncryption.maximumCiphertextBytes,
      192_000_000,
    );
    const assemblyPrepared = assemblyJob
      ? await prepareDocumentAssemblyClassification({
          db: env.DB,
          job,
          maximumCiphertextBytes,
        })
      : null;
    const extractionPrepared = assemblyJob
      ? null
      : await preparePrivateAiExtraction({
          db: env.DB,
          job,
          maximumCiphertextBytes,
        });
    const privateResult = await submitPrivateAiJob({
      service: env.PRIVATE_AI_SERVICE,
      jobId: job.id,
      attemptId: runtimeAttempt.attemptId,
      operation,
      bundle: assemblyPrepared?.bundle ?? extractionPrepared!.bundle,
      idempotencyKey: privateAiAttemptIdempotencyKey(runtimeAttempt.attemptId),
      capability,
    });
    if (privateResult.state === "pending") {
      const deferred = await deferDossierProcessingJob({
        db: env.DB,
        jobId: job.id,
        workerId,
        delaySeconds: PRIVATE_AI_POLL_SECONDS,
      });
      if (!deferred.deferred) {
        message.retry({ delaySeconds: 30 });
        return;
      }
      await env.DOCUMENT_PROCESSING_QUEUE.send(
        { schemaVersion: 1, jobId: job.id },
        { delaySeconds: PRIVATE_AI_POLL_SECONDS },
      );
      message.ack();
      return;
    }
    if (assemblyPrepared) {
      await publishDocumentAssemblyClassification({
        db: env.DB,
        job,
        runId,
        workerId,
        prepared: assemblyPrepared,
        result: privateResult.result,
        privateAiManifestDigest: `sha256:${privateResult.capability.manifestDigest}`,
        privateAiDeploymentDigest: `sha256:${privateResult.capability.deploymentDigest}`,
      });
    } else if (extractionPrepared) {
      const commandBody = privateAiResultCommandBody({
        prepared: extractionPrepared,
        result: privateResult.result,
        privateAiManifestDigest: `sha256:${privateResult.capability.manifestDigest}`,
        privateAiDeploymentDigest: `sha256:${privateResult.capability.deploymentDigest}`,
      });
      await publishPrivateAiWithRevisionRetry({
        env,
        job,
        commandBody,
        resultDigest: privateResult.result.resultDigest,
      });
    } else {
      throw new Error("PRIVATE_AI_PREPARATION_MISSING");
    }
    await acknowledgePrivateAiResult({
      service: env.PRIVATE_AI_SERVICE,
      jobId: job.id,
      attemptId: privateResult.result.attemptId,
      resultDigest: privateResult.result.resultDigest,
    });
    if (!await completeDossierProcessingJob({
      db: env.DB, jobId: job.id, runId, workerId,
    })) {
      message.retry({ delaySeconds: 30 });
      return;
    }
    message.ack();
  } catch (error) {
    if (job.attempt_count < DOSSIER_PROCESSING_MAX_ATTEMPTS
      && runtimeAttemptId && error instanceof PrivateAiServiceError
      && error.retryable && error.runtimeAttemptTerminal && error.runtimeErrorCode) {
      await rotatePrivateAiRuntimeAttempt({
        db: env.DB,
        jobId: job.id,
        workerId,
        previousAttemptId: runtimeAttemptId,
        failureCode: error.runtimeErrorCode,
      });
    }
    const retryable = error instanceof PrivateAiServiceError
      ? error.retryable
      : error instanceof DossierError
        ? error.options.retryable === true
        : error instanceof Error && [
          "PRIVATE_AI_SOURCE_UNAVAILABLE",
          "PRIVATE_AI_GOVERNANCE_NOT_ACTIVE",
          "PRIVATE_AI_DOCUMENT_VERSION_REQUIRED",
          "PRIVATE_AI_ATTEMPT_LEASE_LOST",
          "DOCUMENT_ASSEMBLY_SOURCE_UNAVAILABLE",
          "DOCUMENT_ASSEMBLY_PERSISTENCE_CONFLICT",
        ].includes(error.message);
    const code = error instanceof PrivateAiServiceError
      ? (error.runtimeErrorCode && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.runtimeErrorCode)
        ? error.runtimeErrorCode
        : error.code)
      : retryable ? "PROCESSING_DEPENDENCY_UNAVAILABLE" : "PROCESSING_INVARIANT_REJECTED";
    await markFailure({ env, message, job, runId, workerId, code, retryable });
  }
}

function groundedDraftFailureCode(error: unknown, retryable: boolean) {
  if (error instanceof PrivateAiServiceError
    && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.runtimeErrorCode ?? error.code)) {
    return error.runtimeErrorCode ?? error.code;
  }
  return retryable
    ? "PROCESSING_DEPENDENCY_UNAVAILABLE"
    : "GROUNDED_DRAFT_INVARIANT_REJECTED";
}

async function failGroundedDraft(input: {
  env: ProcessingEnv;
  message: QueueMessage;
  job: GroundedDraftJob;
  runId: string;
  workerId: string;
  code: string;
  retryable: boolean;
}) {
  if (!input.retryable) {
    await manualGroundedDraftJob({
      db: input.env.DB,
      jobId: input.job.id,
      runId: input.runId,
      workerId: input.workerId,
      failureCode: input.code,
    });
    input.message.ack();
    return;
  }
  const result = await releaseGroundedDraftJob({
    db: input.env.DB,
    job: input.job,
    runId: input.runId,
    workerId: input.workerId,
    failureCode: input.code,
  });
  if (result === "retry" || result === "lost_lease") {
    input.message.retry({ delaySeconds: 60 });
  } else {
    input.message.ack();
  }
}

export async function processGroundedDraftMessage(
  message: QueueMessage,
  payload: OpaqueJobMessage,
  env: ProcessingEnv,
) {
  const workerId = `draft-processor:${crypto.randomUUID()}`;
  const claim = await claimGroundedDraftJob({
    db: env.DB,
    jobId: payload.jobId,
    workerId,
    processorRelease: processorRelease(env),
  });
  if (claim.state === "missing") throw new Error("GROUNDED_DRAFT_JOB_DISAPPEARED");
  if (claim.state === "busy") {
    message.retry({ delaySeconds: claim.retryAfterSeconds });
    return;
  }
  if (claim.state === "terminal") {
    message.ack();
    return;
  }
  const { job, runId } = claim;
  let runtimeAttemptId: string | null = null;
  try {
    await ensureGroundedDraftRequestAudit({ db: env.DB, job });
    const persisted = await persistedGroundedDraftResult(env.DB, job.id);
    if (persisted) {
      await ensureGroundedDraftAudit({
        db: env.DB,
        job,
        draftVersionId: persisted.draft_version_id,
      });
      await acknowledgePrivateAiResult({
        service: env.PRIVATE_AI_SERVICE,
        jobId: job.id,
        attemptId: persisted.attempt_id,
        resultDigest: persisted.result_digest,
      });
      if (!await completeGroundedDraftJob({
        db: env.DB,
        jobId: job.id,
        runId,
        workerId,
      })) {
        message.retry({ delaySeconds: 30 });
        return;
      }
      message.ack();
      return;
    }
    const runtimeAttempt = await ensureGroundedDraftRuntimeAttempt({
      db: env.DB,
      jobId: job.id,
      workerId,
    });
    runtimeAttemptId = runtimeAttempt.attemptId;
    const capability = await privateAiPreflight(env.PRIVATE_AI_SERVICE);
    const prepared = await prepareGroundedDraft({
      db: env.DB,
      job,
      maximumCiphertextBytes: Math.min(
        capability.inputEncryption.maximumCiphertextBytes,
        16_000_000,
      ),
    });
    const privateResult = await submitPrivateAiJob({
      service: env.PRIVATE_AI_SERVICE,
      jobId: job.id,
      attemptId: runtimeAttempt.attemptId,
      operation: "draft",
      bundle: prepared.bundle,
      idempotencyKey: privateAiAttemptIdempotencyKey(runtimeAttempt.attemptId),
      capability,
    });
    if (privateResult.state === "pending") {
      if (!await deferGroundedDraftJob({
        db: env.DB,
        jobId: job.id,
        workerId,
        delaySeconds: PRIVATE_AI_POLL_SECONDS,
      })) {
        message.retry({ delaySeconds: 30 });
        return;
      }
      await env.DOCUMENT_PROCESSING_QUEUE.send(
        { schemaVersion: 1, jobId: job.id },
        { delaySeconds: PRIVATE_AI_POLL_SECONDS },
      );
      message.ack();
      return;
    }
    await publishGroundedDraft({
      db: env.DB,
      prepared,
      result: privateResult.result,
      privateAiManifestDigest: `sha256:${privateResult.capability.manifestDigest}`,
      privateAiDeploymentDigest: `sha256:${privateResult.capability.deploymentDigest}`,
    });
    await acknowledgePrivateAiResult({
      service: env.PRIVATE_AI_SERVICE,
      jobId: job.id,
      attemptId: privateResult.result.attemptId,
      resultDigest: privateResult.result.resultDigest,
    });
    if (!await completeGroundedDraftJob({
      db: env.DB,
      jobId: job.id,
      runId,
      workerId,
    })) {
      message.retry({ delaySeconds: 30 });
      return;
    }
    message.ack();
  } catch (error) {
    const retryable = error instanceof PrivateAiServiceError
      ? error.retryable
      : error instanceof Error && [
        "PRIVATE_AI_GOVERNANCE_NOT_ACTIVE",
        "GROUNDED_DRAFT_ATTEMPT_LEASE_LOST",
        "GROUNDED_DRAFT_PERSISTENCE_CONFLICT",
      ].includes(error.message);
    if (job.attempt_count < GROUNDED_DRAFT_MAX_ATTEMPTS
      && runtimeAttemptId && error instanceof PrivateAiServiceError
      && error.retryable && error.runtimeAttemptTerminal && error.runtimeErrorCode
      && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.runtimeErrorCode)) {
      await rotateGroundedDraftRuntimeAttempt({
        db: env.DB,
        jobId: job.id,
        workerId,
        previousAttemptId: runtimeAttemptId,
        failureCode: error.runtimeErrorCode,
      });
    }
    await failGroundedDraft({
      env,
      message,
      job,
      runId,
      workerId,
      code: groundedDraftFailureCode(error, retryable),
      retryable,
    });
  }
}

export default {
  async fetch(request: Request, env: ProcessingEnv): Promise<Response> {
    return handleIntakeProcessingServiceRequest(request, env);
  },

  async queue(batch: MessageBatch<unknown>, env: ProcessingEnv): Promise<void> {
    for (const message of batch.messages) {
      try {
        const payload = parseOpaqueJobMessage(message.body);
        if (await commentTranslationExists(env.DB, payload.jobId)) {
          await processCommentTranslationMessage(message, payload, env);
        } else if (await groundedDraftJobExists(env.DB, payload.jobId)) {
          await processGroundedDraftMessage(message, payload, env);
        } else if (await dossierProcessingJobExists(env.DB, payload.jobId)) {
          await processDossierMessage(message, payload, env);
        } else {
          await routeLegacyIntake(payload, env);
          message.ack();
        }
        recordSafeTelemetry(env.PROCESSING_METRICS, {
          service: "processing", event: "queue", result: "ok",
        });
      } catch (error) {
        if (error instanceof Error && error.message === "INVALID_REQUEST") {
          message.ack();
          recordSafeTelemetry(env.PROCESSING_METRICS, {
            service: "processing", event: "queue", result: "rejected", errorCode: "invalid_request",
          });
        } else {
          message.retry({ delaySeconds: 30 });
          recordSafeTelemetry(env.PROCESSING_METRICS, {
            service: "processing", event: "queue", result: "retry", errorCode: "dependency",
          });
        }
      }
    }
  },

  async scheduled(_controller: ScheduledController, env: ProcessingEnv): Promise<void> {
    const [dossierJobIds, groundedDraftJobIds, translationJobIds] = await Promise.all([
      listRecoverableDossierJobs({ db: env.DB, limit: 100 }),
      listRecoverableGroundedDraftJobs({ db: env.DB, limit: 100 }),
      listRecoverableCommentTranslations({ db: env.DB, limit: 100 }),
    ]);
    const jobIds = [...dossierJobIds, ...groundedDraftJobIds, ...translationJobIds].slice(0, 300);
    const results = await Promise.allSettled(jobIds.map((jobId) => env.DOCUMENT_PROCESSING_QUEUE.send({
      schemaVersion: 1,
      jobId,
    })));
    const failed = results.some((result) => result.status === "rejected");
    recordSafeTelemetry(env.PROCESSING_METRICS, {
      service: "processing",
      event: "alarm",
      result: failed ? "retry" : "ok",
      errorCode: failed ? "dependency" : "none",
    });
  },
} satisfies ExportedHandler<ProcessingEnv, unknown>;

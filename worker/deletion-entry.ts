import {
  activeLegalHold,
  blockDeletionForLegalHold,
  claimDeletionExecution,
  claimDeletionItem,
  completeD1Anonymization,
  completeR2DeletionItem,
  d1DeletionItem,
  deletionRequestState,
  failR2DeletionItem,
  markDeletionManual,
  r2DeletionItems,
  recoverDeletionJobs,
  releaseDeletionForRetry,
  type ClaimedDeletion,
  type DeletionItem,
} from "../db/dossier/deletion-executor";
import { parseOpaqueJobMessage } from "../lib/infra/contracts";

type DeletionMessage = { schemaVersion: 1; jobId: string };
type DeletionEnv = {
  DB: D1Database;
  DOCUMENTS: R2Bucket;
  DERIVATIVES: R2Bucket;
  EXPORTS: R2Bucket;
  DOSSIER_DELETION_QUEUE: Queue<DeletionMessage>;
};

function missingR2Object(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const value = error as { status?: unknown; code?: unknown; name?: unknown };
  return value.status === 404
    || new Set(["404", "NOT_FOUND", "NO_SUCH_UPLOAD", "NOSUCHUPLOAD"])
      .has(String(value.code ?? value.name ?? "").toUpperCase());
}

function bucketFor(item: DeletionItem, env: DeletionEnv) {
  if (item.resourceKind === "r2_source") return env.DOCUMENTS;
  if (item.resourceKind === "r2_derivative") return env.DERIVATIVES;
  if (item.resourceKind === "r2_export") return env.EXPORTS;
  throw new Error("DELETION_RESOURCE_KIND_INVALID");
}

async function deleteR2Item(item: DeletionItem, env: DeletionEnv) {
  if (!item.storageKey) throw new Error("DELETION_INVENTORY_INVALID");
  const bucket = bucketFor(item, env);
  if (item.multipartUploadId) {
    try {
      await bucket.resumeMultipartUpload(item.storageKey, item.multipartUploadId).abort();
    } catch (error) {
      if (!missingR2Object(error)) throw new Error("DELETION_STORAGE_UNAVAILABLE");
    }
  }
  await bucket.delete(item.storageKey);
  if (await bucket.head(item.storageKey)) throw new Error("DELETION_STORAGE_VERIFY_FAILED");
}

async function retryOrManual(
  env: DeletionEnv,
  message: Message<unknown>,
  job: ClaimedDeletion,
  code: string,
  delaySeconds = 300,
) {
  const released = await releaseDeletionForRetry(env.DB, job, code, delaySeconds);
  if (released.exhausted || !released.changed) {
    message.ack();
    return;
  }
  message.retry({ delaySeconds });
}

async function processDeletion(message: Message<unknown>, env: DeletionEnv) {
  let payload: ReturnType<typeof parseOpaqueJobMessage>;
  try {
    payload = parseOpaqueJobMessage(message.body);
  } catch {
    message.ack();
    return;
  }
  const workerId = `deletion_${crypto.randomUUID()}`;
  const job = await claimDeletionExecution(env.DB, payload.jobId, workerId);
  if (!job) {
    const state = await deletionRequestState(env.DB, payload.jobId);
    if (state?.status === "executing" && state.execution_status === "queued"
      && state.next_attempt_at && Date.parse(state.next_attempt_at) > Date.now()) {
      message.retry({ delaySeconds: Math.max(30, Math.ceil((Date.parse(state.next_attempt_at) - Date.now()) / 1_000)) });
    } else {
      message.ack();
    }
    return;
  }
  if (await activeLegalHold(env.DB, job.dossierId)) {
    await blockDeletionForLegalHold(env.DB, job);
    message.ack();
    return;
  }

  const inventory = await r2DeletionItems(env.DB, job.id);
  for (const existing of inventory) {
    if (existing.status === "deleted") continue;
    if (existing.attemptCount >= 6) {
      await markDeletionManual(env.DB, job, "STORAGE_RETRY_EXHAUSTED");
      message.ack();
      return;
    }
    const itemLease = `${workerId}_${crypto.randomUUID()}`;
    const item = await claimDeletionItem(env.DB, job.id, existing.id, itemLease);
    if (!item) {
      await retryOrManual(env, message, job, "DELETION_ITEM_BUSY", 60);
      return;
    }
    try {
      await deleteR2Item(item, env);
      if (!await completeR2DeletionItem(env.DB, item.id, itemLease)) {
        await retryOrManual(env, message, job, "DELETION_ITEM_LEASE_LOST", 60);
        return;
      }
    } catch (error) {
      const invalidInventory = error instanceof Error && error.message === "DELETION_INVENTORY_INVALID";
      if (invalidInventory) {
        await markDeletionManual(env.DB, job, "DELETION_INVENTORY_INVALID");
        message.ack();
        return;
      }
      const exhausted = await failR2DeletionItem(env.DB, item, itemLease);
      if (exhausted) {
        await markDeletionManual(env.DB, job, "STORAGE_RETRY_EXHAUSTED");
        message.ack();
        return;
      }
      await retryOrManual(env, message, job, "STORAGE_UNAVAILABLE", 300);
      return;
    }
    if (await activeLegalHold(env.DB, job.dossierId)) {
      await blockDeletionForLegalHold(env.DB, job);
      message.ack();
      return;
    }
  }

  const remaining = (await r2DeletionItems(env.DB, job.id)).some((item) => item.status !== "deleted");
  if (remaining) {
    await retryOrManual(env, message, job, "R2_DELETION_INCOMPLETE", 300);
    return;
  }
  const d1Existing = await d1DeletionItem(env.DB, job.id);
  if (!d1Existing || d1Existing.status === "anonymized") {
    await markDeletionManual(env.DB, job, "D1_INVENTORY_INVALID");
    message.ack();
    return;
  }
  const d1 = await claimDeletionItem(env.DB, job.id, d1Existing.id, job.leaseOwner);
  if (!d1) {
    await retryOrManual(env, message, job, "D1_ITEM_BUSY", 60);
    return;
  }
  try {
    if (!await completeD1Anonymization(env.DB, job, d1, inventory.length + 1)) {
      await markDeletionManual(env.DB, job, "D1_COMPLETION_INVARIANT");
    }
    message.ack();
  } catch {
    await failR2DeletionItem(env.DB, d1, job.leaseOwner);
    await retryOrManual(env, message, job, "D1_TRANSACTION_UNAVAILABLE", 300);
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  },
  async queue(batch: MessageBatch<unknown>, env: DeletionEnv): Promise<void> {
    for (const message of batch.messages) await processDeletion(message, env);
  },
  async scheduled(_controller: ScheduledController, env: DeletionEnv): Promise<void> {
    const jobIds = await recoverDeletionJobs(env.DB);
    for (const jobId of jobIds) {
      try {
        await env.DOSSIER_DELETION_QUEUE.send({ schemaVersion: 1, jobId });
      } catch {
        // The durable D1 row remains eligible for the next scheduled recovery.
      }
    }
  },
} satisfies ExportedHandler<DeletionEnv, unknown>;

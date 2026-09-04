import { env } from "cloudflare:workers";

type ProcessingQueueMessage = {
  schemaVersion: 1;
  jobId: string;
};

type RuntimeEnv = {
  DOCUMENT_PROCESSING_QUEUE?: Queue<ProcessingQueueMessage>;
};

export type ProcessingDispatchState = {
  state: "queued" | "retry_required";
  retryable: boolean;
  queuedJobIds: string[];
  failedJobIds: string[];
};

export async function dispatchDossierProcessingJobs(
  jobIds: readonly string[],
  runtime: RuntimeEnv = env as unknown as RuntimeEnv,
): Promise<ProcessingDispatchState> {
  const uniqueJobIds = [...new Set(jobIds)];
  if (!uniqueJobIds.length) {
    return { state: "queued", retryable: false, queuedJobIds: [], failedJobIds: [] };
  }
  const queue = runtime.DOCUMENT_PROCESSING_QUEUE;
  if (!queue) {
    return {
      state: "retry_required",
      retryable: true,
      queuedJobIds: [],
      failedJobIds: uniqueJobIds,
    };
  }
  const outcomes = await Promise.allSettled(uniqueJobIds.map((jobId) => queue.send({
    schemaVersion: 1,
    jobId,
  })));
  const queuedJobIds: string[] = [];
  const failedJobIds: string[] = [];
  outcomes.forEach((outcome, index) => {
    (outcome.status === "fulfilled" ? queuedJobIds : failedJobIds).push(uniqueJobIds[index]);
  });
  return {
    state: failedJobIds.length ? "retry_required" : "queued",
    retryable: failedJobIds.length > 0,
    queuedJobIds,
    failedJobIds,
  };
}


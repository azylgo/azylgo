import { env } from "cloudflare:workers";

type DeletionQueueMessage = { schemaVersion: 1; jobId: string };
type RuntimeEnv = { DOSSIER_DELETION_QUEUE?: Queue<DeletionQueueMessage> };

export type DeletionDispatchState = {
  state: "queued" | "retry_required";
  retryable: boolean;
  jobId: string;
};

export async function dispatchDossierDeletion(
  jobId: string,
  runtime: RuntimeEnv = env as unknown as RuntimeEnv,
): Promise<DeletionDispatchState> {
  const queue = runtime.DOSSIER_DELETION_QUEUE;
  if (!queue) return { state: "retry_required", retryable: true, jobId };
  try {
    await queue.send({ schemaVersion: 1, jobId });
    return { state: "queued", retryable: false, jobId };
  } catch {
    return { state: "retry_required", retryable: true, jobId };
  }
}

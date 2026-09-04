import { env } from "cloudflare:workers";
import {
  DOSSIER_EXPORT_MESSAGE_VERSION,
  type DossierExportMessage,
} from "../../infra/export-contract";

type RuntimeEnv = {
  DOSSIER_EXPORT_QUEUE?: Queue<DossierExportMessage>;
};

export type ExportDispatchState = {
  state: "queued" | "retry_required";
  retryable: boolean;
  exportId: string;
};

export async function dispatchDossierExport(
  exportId: string,
  runtime: RuntimeEnv = env as unknown as RuntimeEnv,
): Promise<ExportDispatchState> {
  const queue = runtime.DOSSIER_EXPORT_QUEUE;
  if (!queue) return { state: "retry_required", retryable: true, exportId };
  try {
    await queue.send({ schemaVersion: DOSSIER_EXPORT_MESSAGE_VERSION, exportId });
    return { state: "queued", retryable: false, exportId };
  } catch {
    return { state: "retry_required", retryable: true, exportId };
  }
}

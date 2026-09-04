import { env } from "cloudflare:workers";
import { DossierError } from "@/db/dossier/errors";

type RuntimeEnv = { EXPORTS?: R2Bucket };

export function dossierExportBucket(runtime: RuntimeEnv = env as unknown as RuntimeEnv) {
  if (!runtime.EXPORTS) {
    throw new DossierError("STORAGE_UNAVAILABLE", "The export store is unavailable.", 503, { retryable: true });
  }
  return runtime.EXPORTS;
}


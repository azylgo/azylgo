import { env } from "cloudflare:workers";
import { DossierError } from "@/db/dossier/errors";

type RuntimeEnv = { DERIVATIVES?: R2Bucket };

export function dossierDerivativeBucket(runtime: RuntimeEnv = env as unknown as RuntimeEnv) {
  if (!runtime.DERIVATIVES) {
    throw new DossierError(
      "STORAGE_UNAVAILABLE",
      "The protected page store is unavailable.",
      503,
      { retryable: true },
    );
  }
  return runtime.DERIVATIVES;
}

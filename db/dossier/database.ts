import { env } from "cloudflare:workers";
import { DossierError } from "./errors";

type RuntimeEnv = { DB?: D1Database };

export function dossierDb(runtime: RuntimeEnv = env as unknown as RuntimeEnv): D1Database {
  const binding = runtime.DB;
  if (!binding) {
    throw new DossierError(
      "STORAGE_UNAVAILABLE",
      "The dossier data store is unavailable.",
      503,
      { retryable: true },
    );
  }
  return binding;
}

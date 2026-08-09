import { env } from "cloudflare:workers";
import type { PortalUser } from "./portal-auth";
import {
  AZYLGO_LOCALE_COOKIE,
  parseAcceptLanguage,
  resolveAzylGoLocalePreferences,
  verifyAzylGoLocaleCookie,
  type AzylGoLocale,
} from "./azylgo-locale";
import { authLocaleSigningSecret } from "./auth";
import { getUserLocalePreference } from "../db/user-preferences";
import {
  ensureIntakeProcessingJobForStoredDocument,
  ensureIntakeProcessingJobForTrustedSource,
  recordIntakeProcessingWake,
  type IntakeProcessingJob,
  type TrustedIntakeProcessingSource,
} from "../db/intake-processing";
import {
  INTAKE_PROCESSING_PROTOCOL_VERSION,
  isExactIntakeProcessingSchedulerArmPayload,
} from "./intake-processing";

type InternalFetcher = {
  fetch(input: Request): Promise<Response>;
};

function isInternalFetcher(value: unknown): value is InternalFetcher {
  return value !== null
    && typeof value === "object"
    && "fetch" in value
    && typeof (value as { fetch?: unknown }).fetch === "function";
}

function internalWakeBinding(runtime: unknown): InternalFetcher | null {
  if (!runtime || typeof runtime !== "object" || !("INTAKE_PROCESSING_SERVICE" in runtime)) {
    return null;
  }
  const binding = (runtime as { INTAKE_PROCESSING_SERVICE?: unknown }).INTAKE_PROCESSING_SERVICE;
  return isInternalFetcher(binding) ? binding : null;
}
function internalSchedulerBinding(runtime: unknown): InternalFetcher | null {
  if (!runtime || typeof runtime !== "object" || !("INTAKE_PROCESSING_SCHEDULER" in runtime)) {
    return null;
  }
  const binding = (runtime as {
    INTAKE_PROCESSING_SCHEDULER?: unknown;
  }).INTAKE_PROCESSING_SCHEDULER;
  return isInternalFetcher(binding) ? binding : null;
}

async function isExactArmedResponse(response: Response) {
  if (response.status !== 200 || !response.body) {
    if (response.body) await response.body.cancel();
    return false;
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 256) {
    await response.body.cancel();
    return false;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 256) {
      await reader.cancel();
      return false;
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
    return isExactIntakeProcessingSchedulerArmPayload(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    return false;
  }
}

async function armIntakeProcessingReconcileScheduler(runtime: unknown) {
  const scheduler = internalSchedulerBinding(runtime);
  if (!scheduler) return false;
  try {
    const response = await scheduler.fetch(new Request(
      "https://intake-processing-scheduler.internal/v1/reconcile/scheduler/arm",
      {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        body: JSON.stringify({
          protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION,
          command: "ARM_RECONCILE_SCHEDULER",
        }),
      },
    ));
    return await isExactArmedResponse(response);
  } catch {
    return false;
  }
}


function cookieValue(header: string | null, name: string) {
  for (const item of (header ?? "").split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(item.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export async function intakeProcessingLocaleForRequest(request: Request): Promise<AzylGoLocale> {
  const secret = authLocaleSigningSecret();
  if (secret) {
    const signed = cookieValue(request.headers.get("cookie"), AZYLGO_LOCALE_COOKIE);
    const saved = await verifyAzylGoLocaleCookie(signed, secret);
    if (saved) return saved;
  }
  return resolveAzylGoLocalePreferences(
    parseAcceptLanguage(request.headers.get("accept-language")),
  ).locale;
}

export async function wakeIntakeProcessingJob(
  job: IntakeProcessingJob,
  runtime: unknown = env,
) {
  if (["AUTO_COMPLETE", "AUTO_PARTIAL", "AUTO_FAILED", "MANUAL_REQUIRED", "CANCELLED"].includes(job.status)) {
    return { accepted: true, terminal: true } as const;
  }
  if (!await armIntakeProcessingReconcileScheduler(runtime)) {
    await recordIntakeProcessingWake(job.id, false);
    return { accepted: false, terminal: false } as const;
  }
  const service = internalWakeBinding(runtime);
  if (!service) {
    await recordIntakeProcessingWake(job.id, false);
    return { accepted: false, terminal: false } as const;
  }
  let response: Response;
  try {
    response = await service.fetch(new Request("https://intake-processing.internal/v1/jobs/wake", {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
      body: JSON.stringify({
        protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION,
        jobId: job.id,
      }),
    }));
  } catch {
    await recordIntakeProcessingWake(job.id, false);
    return { accepted: false, terminal: false } as const;
  }
  const accepted = response.status === 202 || response.status === 204;
  if (response.body) await response.body.cancel();
  await recordIntakeProcessingWake(job.id, accepted);
  return { accepted, terminal: false } as const;
}

export async function reconcileStoredIntakeDocumentProcessing(
  user: PortalUser,
  fileId: string,
  request: Request,
  runtime: unknown = env,
) {
  let locale: AzylGoLocale;
  try {
    locale = await getUserLocalePreference(user)
      ?? await intakeProcessingLocaleForRequest(request);
  } catch {
    console.error(JSON.stringify({
      event: "intake.processing_locale_preference_read_failed",
      code: "D1_READ_UNAVAILABLE",
    }));
    locale = await intakeProcessingLocaleForRequest(request);
  }
  const job = await ensureIntakeProcessingJobForStoredDocument(user, fileId, locale);
  await wakeIntakeProcessingJob(job, runtime);
  return job;
}

export async function reconcileIntakeProcessingSource(
  source: TrustedIntakeProcessingSource,
  runtime: unknown = env,
) {
  const job = await ensureIntakeProcessingJobForTrustedSource(source);
  await wakeIntakeProcessingJob(job, runtime);
  return job;
}

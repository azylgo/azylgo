import { DurableObject } from "cloudflare:workers";
import { INTAKE_PROCESSING_PROTOCOL_VERSION } from "../lib/intake-processing";

const SCHEDULER_HOST = "intake-processing-scheduler.internal";
const SCHEDULER_PATH = "/v1/reconcile/scheduler/arm";
const SCHEDULER_NAME = "intake-processing-reconcile-r1";
const RECONCILE_INTERVAL_MS = 60_000;
const RETRY_INTERVAL_MS = 15_000;
const MAX_ARM_BODY_BYTES = 256;

type InternalFetcher = { fetch(input: Request): Promise<Response> };
type EuSchedulerNamespace = {
  jurisdiction(name: "eu"): {
    getByName(name: string): InternalFetcher;
  };
};

type SchedulerEnv = {
  INTAKE_PROCESSING_SERVICE: InternalFetcher;
};

type SchedulerWorkerEnv = SchedulerEnv & {
  INTAKE_PROCESSING_RECONCILE_SCHEDULER: EuSchedulerNamespace;
};

const JSON_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
} as const;

function jsonResponse(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

async function readBoundedBody(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new Error("INVALID_REQUEST");
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_ARM_BODY_BYTES) {
    throw new Error("INVALID_REQUEST");
  }
  if (!request.body) throw new Error("INVALID_REQUEST");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ARM_BODY_BYTES) {
      await reader.cancel();
      throw new Error("INVALID_REQUEST");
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
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new Error("INVALID_REQUEST");
  }
}

async function isExactArmRequest(request: Request) {
  const input = await readBoundedBody(request);
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const record = input as Record<string, unknown>;
  return Object.keys(record).length === 2
    && record.protocolVersion === INTAKE_PROCESSING_PROTOCOL_VERSION
    && record.command === "ARM_RECONCILE_SCHEDULER";
}

function reconcileRequest() {
  return new Request("https://intake-processing.internal/v1/reconcile", {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    body: JSON.stringify({
      protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION,
      command: "RECONCILE",
    }),
  });
}

export class IntakeProcessingReconcileScheduler extends DurableObject<SchedulerEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname !== SCHEDULER_HOST || url.pathname !== SCHEDULER_PATH) {
      return jsonResponse({ code: "NOT_FOUND" }, 404);
    }
    if (request.method !== "POST") return jsonResponse({ code: "METHOD_NOT_ALLOWED" }, 405);
    try {
      if (!await isExactArmRequest(request)) return jsonResponse({ code: "INVALID_REQUEST" }, 400);
    } catch {
      return jsonResponse({ code: "INVALID_REQUEST" }, 400);
    }
    if (this.ctx.id.jurisdiction !== "eu") {
      return jsonResponse({ code: "EU_JURISDICTION_REQUIRED" }, 503);
    }
    await this.ctx.storage.put("schedule_version", INTAKE_PROCESSING_PROTOCOL_VERSION);
    if (await this.ctx.storage.getAlarm() === null) {
      await this.ctx.storage.setAlarm(Date.now() + RETRY_INTERVAL_MS);
    }
    return jsonResponse({ code: "ARMED", jurisdiction: "eu", alarmScheduled: true }, 200);
  }

  async alarm(): Promise<void> {
    if (this.ctx.id.jurisdiction !== "eu") throw new Error("EU_JURISDICTION_REQUIRED");
    let nextDelay = RETRY_INTERVAL_MS;
    try {
      const response = await this.env.INTAKE_PROCESSING_SERVICE.fetch(reconcileRequest());
      if (response.status === 202) nextDelay = RECONCILE_INTERVAL_MS;
      if (response.body) await response.body.cancel();
    } catch {
      // Keep the constant-only alarm retrying; no source or account identifier is stored here.
    }
    await this.ctx.storage.setAlarm(Date.now() + nextDelay);
  }
}

export default {
  async fetch(request: Request, runtime: SchedulerWorkerEnv): Promise<Response> {
    const scheduler = runtime.INTAKE_PROCESSING_RECONCILE_SCHEDULER
      .jurisdiction("eu")
      .getByName(SCHEDULER_NAME);
    return scheduler.fetch(request);
  },
} satisfies ExportedHandler<SchedulerWorkerEnv>;

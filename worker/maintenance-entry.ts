import { DurableObject } from "cloudflare:workers";
import { privateJson, readBoundedJson } from "../lib/infra/contracts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";
import { MaintenanceWorkflow, type MaintenanceParams } from "./maintenance-workflow";

export { MaintenanceWorkflow };

const HOST = "maintenance.internal";
const PATH = "/v1/scheduler/arm";
const NAME = "maintenance-eu-v1";
const NORMAL_INTERVAL_MS = 300_000;
const RETRY_INTERVAL_MS = 30_000;

type Metrics = { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };
type InternalFetcher = { fetch(request: Request): Promise<Response> };
type EuNamespace = { jurisdiction(name: "eu"): { getByName(name: string): InternalFetcher } };
type MaintenanceEnv = {
  MAINTENANCE_SCHEDULER: EuNamespace;
  MAINTENANCE_WORKFLOW: Workflow<MaintenanceParams>;
  MAINTENANCE_METRICS?: Metrics;
};

export class MaintenanceScheduler extends DurableObject<MaintenanceEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname !== HOST || url.pathname !== PATH) return privateJson("NOT_FOUND", 404);
    if (request.method !== "POST") return privateJson("METHOD_NOT_ALLOWED", 405);
    try {
      const input = await readBoundedJson(request, 256);
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("INVALID");
      const record = input as Record<string, unknown>;
      if (Object.keys(record).length !== 2 || record.schemaVersion !== 1 || record.command !== "ARM") {
        throw new Error("INVALID");
      }
      if (this.ctx.id.jurisdiction !== "eu") return privateJson("EU_JURISDICTION_REQUIRED", 503);
      await this.ctx.storage.put("schemaVersion", 1);
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 1_000);
      return privateJson("ARMED", 200, { jurisdiction: "eu" });
    } catch {
      return privateJson("INVALID_REQUEST", 400);
    }
  }

  async alarm(): Promise<void> {
    let delay = NORMAL_INTERVAL_MS;
    try {
      await this.env.MAINTENANCE_WORKFLOW.create({
        id: `maintenance-${Math.floor(Date.now() / NORMAL_INTERVAL_MS)}`,
        params: { schemaVersion: 1, command: "RECONCILE" },
      });
    } catch {
      delay = RETRY_INTERVAL_MS;
    }
    await this.ctx.storage.setAlarm(Date.now() + delay);
  }
}

export default {
  async fetch(request: Request, env: MaintenanceEnv): Promise<Response> {
    const response = await env.MAINTENANCE_SCHEDULER.jurisdiction("eu").getByName(NAME).fetch(request);
    recordSafeTelemetry(env.MAINTENANCE_METRICS, {
      service: "maintenance", event: "alarm", result: response.ok ? "ok" : "rejected",
    });
    return response;
  },
} satisfies ExportedHandler<MaintenanceEnv>;

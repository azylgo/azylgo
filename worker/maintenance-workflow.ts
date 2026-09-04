import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { cancelResponseBody } from "../lib/infra/contracts";
import { INTAKE_PROCESSING_PROTOCOL_VERSION } from "../lib/intake-processing";

type InternalFetcher = { fetch(request: Request): Promise<Response> };
type MaintenanceEnv = { PROCESSING_SERVICE: InternalFetcher };
export type MaintenanceParams = Readonly<{ schemaVersion: 1; command: "RECONCILE" }>;

export class MaintenanceWorkflow extends WorkflowEntrypoint<MaintenanceEnv, MaintenanceParams> {
  async run(event: WorkflowEvent<MaintenanceParams>, step: WorkflowStep): Promise<void> {
    if (event.payload.schemaVersion !== 1 || event.payload.command !== "RECONCILE") {
      throw new Error("MAINTENANCE_REQUEST_INVALID");
    }
    await step.do("reconcile-processing-and-retention", {
      retries: { limit: 5, delay: "30 seconds", backoff: "exponential" },
      timeout: "10 minutes",
    }, async () => {
      const response = await this.env.PROCESSING_SERVICE.fetch(new Request(
        "https://intake-processing.internal/v1/reconcile",
        {
          method: "POST",
          headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify({ protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION, command: "RECONCILE" }),
        },
      ));
      const accepted = response.status === 202;
      await cancelResponseBody(response);
      if (!accepted) throw new Error("RECONCILE_NOT_ACCEPTED");
    });
  }
}

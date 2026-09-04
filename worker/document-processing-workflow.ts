import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { IntakeProcessorContainer, ContainerProxy } from "../containers/intake-processing/container-class";
import { cancelResponseBody, parseOpaqueJobMessage, type OpaqueJobMessage } from "../lib/infra/contracts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";
import { INTAKE_PROCESSING_PROTOCOL_VERSION } from "../lib/intake-processing";
import { handleIntakeProcessingServiceRequest } from "./intake-processing-service";

export { IntakeProcessorContainer, ContainerProxy };

type Metrics = { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };
type ProcessingEnv = {
  DOCUMENT_PROCESSING_WORKFLOW: Workflow<OpaqueJobMessage>;
  PROCESSING_METRICS?: Metrics;
};

function wakeRequest(jobId: string) {
  return new Request("https://intake-processing.internal/v1/jobs/wake", {
    method: "POST",
    headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION, jobId }),
  });
}

export class DocumentProcessingWorkflow extends WorkflowEntrypoint<ProcessingEnv, OpaqueJobMessage> {
  async run(event: WorkflowEvent<OpaqueJobMessage>, step: WorkflowStep): Promise<void> {
    const message = parseOpaqueJobMessage(event.payload);
    await step.do("wake-isolated-processing", {
      retries: { limit: 5, delay: "10 seconds", backoff: "exponential" },
      timeout: "5 minutes",
    }, async () => {
      const response = await handleIntakeProcessingServiceRequest(wakeRequest(message.jobId), this.env);
      const accepted = response.status === 202 || response.status === 204;
      await cancelResponseBody(response);
      if (!accepted) throw new Error("PROCESSING_NOT_ACCEPTED");
    });
  }
}

export default {
  async fetch(request: Request, env: ProcessingEnv): Promise<Response> {
    return handleIntakeProcessingServiceRequest(request, env);
  },
  async queue(batch: MessageBatch<unknown>, env: ProcessingEnv): Promise<void> {
    for (const message of batch.messages) {
      try {
        const payload = parseOpaqueJobMessage(message.body);
        const instanceId = `document-${payload.jobId}`;
        try {
          await env.DOCUMENT_PROCESSING_WORKFLOW.create({ id: instanceId, params: payload });
        } catch {
          const existing = await env.DOCUMENT_PROCESSING_WORKFLOW.get(instanceId);
          const status = await existing.status();
          if (status.status === "unknown") throw new Error("WORKFLOW_UNAVAILABLE");
        }
        message.ack();
        recordSafeTelemetry(env.PROCESSING_METRICS, { service: "processing", event: "queue", result: "ok" });
      } catch (error) {
        if (error instanceof Error && error.message === "INVALID_REQUEST") {
          message.ack();
          recordSafeTelemetry(env.PROCESSING_METRICS, {
            service: "processing", event: "queue", result: "rejected", errorCode: "invalid_request",
          });
        } else {
          message.retry({ delaySeconds: 30 });
          recordSafeTelemetry(env.PROCESSING_METRICS, {
            service: "processing", event: "queue", result: "retry", errorCode: "dependency",
          });
        }
      }
    }
  },
} satisfies ExportedHandler<ProcessingEnv, unknown>;

import type { PrivateAiDocumentAnalysisPayload } from "./private-ai-document-analysis";

export type PrivateAiWorkflowBinding = {
  create(options: { id: string; params: PrivateAiDocumentAnalysisPayload }): Promise<unknown>;
  get(id: string): Promise<{ status(): Promise<{ status: unknown }> }>;
};

const ACTIVE_WORKFLOW_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "running",
  "paused",
  "waiting",
  "waitingForPause",
]);

const TERMINAL_WORKFLOW_STATUSES: ReadonlySet<string> = new Set([
  "failed",
  "errored",
  "terminated",
  "complete",
  "unknown",
]);

export type PrivateAiWorkflowDispatchOutcome =
  | { state: "created" }
  | { state: "active"; status: string }
  | { state: "terminal"; status: string }
  | { state: "unavailable" };

export async function ensurePrivateAiDocumentAnalysisWorkflow(
  workflow: PrivateAiWorkflowBinding,
  params: PrivateAiDocumentAnalysisPayload,
): Promise<PrivateAiWorkflowDispatchOutcome> {
  try {
    await workflow.create({ id: params.token, params });
    return { state: "created" };
  } catch {
    try {
      const existing = await workflow.get(params.token);
      const result = await existing.status();
      const status = typeof result?.status === "string" ? result.status : "";
      if (ACTIVE_WORKFLOW_STATUSES.has(status)) return { state: "active", status };
      if (TERMINAL_WORKFLOW_STATUSES.has(status)) return { state: "terminal", status };
      return { state: "unavailable" };
    } catch {
      return { state: "unavailable" };
    }
  }
}

export async function healTerminalPrivateAiWorkflowAdmission(
  outcome: PrivateAiWorkflowDispatchOutcome,
  closeAdmission: (code: string) => Promise<void>,
) {
  if (outcome.state !== "terminal") return false;
  await closeAdmission(`PRIVATE_AI_WORKFLOW_TERMINAL_${outcome.status.toUpperCase()}`);
  return true;
}

import { appendAudit } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { executeInternalCommand, internalRead } from "@/db/dossier/internal-commands";
import { requireStaffPrincipal } from "@/lib/server/authorization/principal";
import { dispatchDossierDeletion } from "@/lib/server/http/deletion-dispatch";
import {
  apiError,
  apiSuccess,
  boundedJson,
  parseIfMatch,
  requestId,
  requireIdempotencyKey,
  requireSameOrigin,
  resourcePath,
} from "@/lib/server/http/private-api";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ resource: string[] }> };

type InternalRouteDependencies = {
  appendAudit: typeof appendAudit;
  dispatchDossierDeletion: typeof dispatchDossierDeletion;
  dossierDb: typeof dossierDb;
  executeInternalCommand: typeof executeInternalCommand;
  internalRead: typeof internalRead;
  requireStaffPrincipal: typeof requireStaffPrincipal;
};

const defaultDependencies: InternalRouteDependencies = {
  appendAudit,
  dispatchDossierDeletion,
  dossierDb,
  executeInternalCommand,
  internalRead,
  requireStaffPrincipal,
};

export function createInternalResourceRouteHandlers(
  overrides: Partial<InternalRouteDependencies> = {},
) {
  const dependencies = { ...defaultDependencies, ...overrides };

  async function GET(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      const principal = await dependencies.requireStaffPrincipal();
      const db = dependencies.dossierDb();
      const path = resourcePath((await context.params).resource);
      const result = await dependencies.internalRead({
        db,
        principal,
        path,
        requestId: id,
        dossierId: new URL(request.url).searchParams.get("dossierId"),
      });
      await dependencies.appendAudit({
        db,
        principal,
        capability: result.capability,
        purposeKey: "internal_operations",
        action: `internal.${path.join(".")}.read`,
        targetKind: path.at(-1) ?? "internal",
        outcome: "allowed",
        requestId: id,
      });
      return apiSuccess(result.data, { requestId: id });
    } catch (error) {
      return apiError(error, id, "dossier.internal.read");
    }
  }

  async function POST(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      requireSameOrigin(request);
      const principal = await dependencies.requireStaffPrincipal();
      const result = await dependencies.executeInternalCommand({
        db: dependencies.dossierDb(),
        principal,
        requestId: id,
        idempotencyKey: requireIdempotencyKey(request),
        expectedRevision: parseIfMatch(request),
        path: resourcePath((await context.params).resource),
        body: await boundedJson(request, 512_000),
      });
      const commandData = result.data as Record<string, unknown> & { dossierRevision?: number };
      const deletionJobs = Array.isArray(commandData.deletionJobs)
        ? commandData.deletionJobs.filter((value): value is string => typeof value === "string")
        : [];
      const deletionDispatches = await Promise.all(
        deletionJobs.map((jobId) => dependencies.dispatchDossierDeletion(jobId)),
      );
      const data = deletionDispatches.length
        ? { ...commandData, deletionDispatches }
        : commandData;
      return apiSuccess(data, {
        requestId: id,
        ...(commandData.dossierRevision ? { version: Number(commandData.dossierRevision) } : {}),
      }, result.status);
    } catch (error) {
      return apiError(error, id, "dossier.internal.command");
    }
  }

  return { GET, POST };
}

const handlers = createInternalResourceRouteHandlers();

export const GET = handlers.GET;
export const POST = handlers.POST;

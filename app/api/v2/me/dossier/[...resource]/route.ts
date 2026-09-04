import { ensureApplicantDossier } from "@/db/dossier/adapter-intake-r1";
import { executeApplicantCommand } from "@/db/dossier/applicant-commands";
import { recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import { getDossierResource, listDossierResource } from "@/db/dossier/repository";
import { requireApplicantSession } from "@/lib/server/authorization/principal";
import {
  apiError,
  apiSuccess,
  boundedJson,
  optionalIfMatch,
  parseIfMatch,
  requestId,
  requireIdempotencyKey,
  requireSameOrigin,
  resourcePath,
} from "@/lib/server/http/private-api";
import { dispatchDossierProcessingJobs } from "@/lib/server/http/processing-dispatch";
import { dispatchDossierExport } from "@/lib/server/http/export-dispatch";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ resource: string[] }> };

type ApplicantResourceRouteDependencies = {
  ensureApplicantDossier: typeof ensureApplicantDossier;
  executeApplicantCommand: typeof executeApplicantCommand;
  recordContentAccess: typeof recordContentAccess;
  dossierDb: typeof dossierDb;
  getDossierResource: typeof getDossierResource;
  listDossierResource: typeof listDossierResource;
  requireApplicantSession: typeof requireApplicantSession;
  dispatchDossierProcessingJobs: typeof dispatchDossierProcessingJobs;
  dispatchDossierExport: typeof dispatchDossierExport;
};

const defaultDependencies: ApplicantResourceRouteDependencies = {
  ensureApplicantDossier,
  executeApplicantCommand,
  recordContentAccess,
  dossierDb,
  getDossierResource,
  listDossierResource,
  requireApplicantSession,
  dispatchDossierProcessingJobs,
  dispatchDossierExport,
};

function isInitialUploadSessionCreate(path: readonly string[], body: Record<string, unknown>) {
  return path.length === 1 && path[0] === "upload-sessions" && body.action === "create";
}

export function createApplicantResourceRouteHandlers(
  overrides: Partial<ApplicantResourceRouteDependencies> = {},
) {
  const dependencies = { ...defaultDependencies, ...overrides };

  async function GET(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      const path = resourcePath((await context.params).resource);
      const preferenceAlias = path.length === 2 && path[0] === "privacy" && path[1] === "preferences";
      const isCollection = path.length === 1 || preferenceAlias;
      const isDetail = path.length === 2 && !preferenceAlias;
      if (!isCollection && !isDetail) {
        throw new DossierError("NOT_FOUND", "The dossier resource was not found.", 404);
      }
      const resource = preferenceAlias ? "preferences" : path[0];
      const resourceId = isDetail ? path[1] : null;
      const session = await dependencies.requireApplicantSession();
      const db = dependencies.dossierDb();
      const dossier = await dependencies.ensureApplicantDossier({
        db,
        user: session.user,
        principal: session.principal,
        requestId: id,
      });
      const url = new URL(request.url);
      const listed = isCollection
        ? await dependencies.listDossierResource({
            db,
            dossier,
            resource,
            accountId: session.principal.id,
            cursor: url.searchParams.get("cursor"),
            uploadSessionId: resource === "pages" || resource === "assembly-suggestions"
              ? url.searchParams.get("uploadSessionId")
              : null,
          })
        : null;
      const item = resourceId
        ? await dependencies.getDossierResource({
            db,
            dossier,
            resource,
            resourceId,
            accountId: session.principal.id,
          })
        : null;
      await dependencies.recordContentAccess({
        db,
        principal: session.principal,
        dossierId: dossier.id,
        resourceKind: resource,
        resourceId: resourceId ?? "*",
        accessKind: resourceId || preferenceAlias ? "read" : "list",
        purposeKey: "self_service",
        requestId: id,
      });
      const data = resource === "preferences"
        ? { preferences: listed?.items[0] }
        : item ?? { items: listed?.items ?? [] };
      return apiSuccess(data, {
        requestId: id,
        version: dossier.revision,
        ...(listed?.nextCursor ? { nextCursor: listed.nextCursor } : {}),
      });
    } catch (error) {
      return apiError(error, id, "dossier.applicant.read");
    }
  }

  async function POST(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      requireSameOrigin(request);
      const path = resourcePath((await context.params).resource);
      const idempotencyKey = requireIdempotencyKey(request);
      const suppliedRevision = optionalIfMatch(request);
      const body = await boundedJson(request);
      const session = await dependencies.requireApplicantSession();
      const db = dependencies.dossierDb();
      const dossier = await dependencies.ensureApplicantDossier({
        db,
        user: session.user,
        principal: session.principal,
        requestId: id,
      });
      const expectedRevision = suppliedRevision
        ?? (isInitialUploadSessionCreate(path, body) ? dossier.revision : parseIfMatch(request));
      const result = await dependencies.executeApplicantCommand({
        db,
        user: session.user,
        principal: session.principal,
        dossier,
        requestId: id,
        idempotencyKey,
        expectedRevision,
        path,
        body,
      });
      const processingJobs = Array.isArray(result.data.processingJobs)
        ? result.data.processingJobs.filter((value): value is string => typeof value === "string")
        : [];
      const dispatch = processingJobs.length
        ? await dependencies.dispatchDossierProcessingJobs(processingJobs)
        : undefined;
      const exportJobs = Array.isArray(result.data.exportJobs)
        ? result.data.exportJobs.filter((value): value is string => typeof value === "string")
        : [];
      const exportDispatches = await Promise.all(
        exportJobs.map((exportId) => dependencies.dispatchDossierExport(exportId)),
      );
      const data = dispatch || exportDispatches.length
        ? { ...result.data, ...(dispatch ? { dispatch } : {}), ...(exportDispatches.length ? { exportDispatches } : {}) }
        : result.data;
      return apiSuccess(data, {
        requestId: id,
        version: Number(result.data.dossierRevision),
      }, result.status);
    } catch (error) {
      return apiError(error, id, "dossier.applicant.command");
    }
  }

  return { GET, POST };
}

const handlers = createApplicantResourceRouteHandlers();

export const GET = handlers.GET;
export const POST = handlers.POST;

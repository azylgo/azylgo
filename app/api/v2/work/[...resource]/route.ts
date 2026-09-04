import { appendAudit, recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import { dossierOverview, getDossierResource, listDossierResource } from "@/db/dossier/repository";
import {
  executeStaffCommand,
  staffAssignment,
  staffAssignments,
  staffReviewItem,
  staffReviewQueue,
} from "@/db/dossier/staff-commands";
import {
  DOSSIER_CAPABILITIES,
  requireStaffDossierAuthority,
} from "@/lib/server/authorization/dossier-authority";
import { requireWorkPrincipal } from "@/lib/server/authorization/principal";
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

const RESOURCE_KIND: Readonly<Record<string, string>> = {
  "upload-sessions": "upload_session",
  assets: "source_asset",
  documents: "document",
  observations: "observation",
  proceedings: "proceeding",
  deadlines: "deadline_candidate",
  tasks: "task",
  drafts: "draft",
  exports: "export",
  grants: "grant",
};

type WorkRouteDependencies = {
  appendAudit: typeof appendAudit;
  dossierDb: typeof dossierDb;
  dossierOverview: typeof dossierOverview;
  executeStaffCommand: typeof executeStaffCommand;
  getDossierResource: typeof getDossierResource;
  listDossierResource: typeof listDossierResource;
  recordContentAccess: typeof recordContentAccess;
  requireStaffDossierAuthority: typeof requireStaffDossierAuthority;
  requireWorkPrincipal: typeof requireWorkPrincipal;
  staffAssignment: typeof staffAssignment;
  staffAssignments: typeof staffAssignments;
  staffReviewItem: typeof staffReviewItem;
  staffReviewQueue: typeof staffReviewQueue;
};

const defaultDependencies: WorkRouteDependencies = {
  appendAudit,
  dossierDb,
  dossierOverview,
  executeStaffCommand,
  getDossierResource,
  listDossierResource,
  recordContentAccess,
  requireStaffDossierAuthority,
  requireWorkPrincipal,
  staffAssignment,
  staffAssignments,
  staffReviewItem,
  staffReviewQueue,
};

function reviewCapability(kind: unknown) {
  return kind === "deadline"
    ? DOSSIER_CAPABILITIES.deadlineConfirm
    : kind === "draft"
      ? DOSSIER_CAPABILITIES.draftReview
      : DOSSIER_CAPABILITIES.review;
}

export function createWorkResourceRouteHandlers(
  overrides: Partial<WorkRouteDependencies> = {},
) {
  const dependencies = { ...defaultDependencies, ...overrides };

  async function GET(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      const path = resourcePath((await context.params).resource);
      const principal = await dependencies.requireWorkPrincipal();
      const db = dependencies.dossierDb();
    if (path.length === 1 && path[0] === "assignments") {
      const items = await dependencies.staffAssignments(db, principal);
      await dependencies.appendAudit({
        db,
        principal,
        capability: DOSSIER_CAPABILITIES.read,
        purposeKey: "professional_workspace",
        action: "assignments.list",
        targetKind: "assignment",
        outcome: "allowed",
        requestId: id,
        metadata: { result_count: items.length },
      });
      return apiSuccess({ items }, { requestId: id });
    }
    if (path.length === 2 && path[0] === "assignments") {
      const assignment = await dependencies.staffAssignment(db, principal, path[1]);
      await dependencies.appendAudit({
        db,
        principal,
        capability: DOSSIER_CAPABILITIES.read,
        purposeKey: "professional_workspace",
        action: "assignments.read",
        targetKind: "assignment",
        targetId: path[1],
        outcome: "allowed",
        requestId: id,
      });
      return apiSuccess(assignment, {
        requestId: id,
        version: Number(assignment.dossierRevision),
      });
    }
    if (path.length === 1 && path[0] === "reviews") {
      const dossierId = new URL(request.url).searchParams.get("dossierId") ?? undefined;
      const items = await dependencies.staffReviewQueue(db, principal, { dossierId });
      await dependencies.appendAudit({
        db,
        principal,
        capability: principal.capabilities.has(DOSSIER_CAPABILITIES.review)
          ? DOSSIER_CAPABILITIES.review
          : principal.capabilities.has(DOSSIER_CAPABILITIES.deadlineConfirm)
            ? DOSSIER_CAPABILITIES.deadlineConfirm
            : DOSSIER_CAPABILITIES.draftReview,
        purposeKey: "professional_review",
        action: "reviews.list",
        targetKind: "review_item",
        outcome: "allowed",
        requestId: id,
        metadata: { result_count: items.length },
      });
      return apiSuccess({ items }, { requestId: id });
    }
    if (path.length === 2 && path[0] === "reviews") {
      const review = await dependencies.staffReviewItem(db, principal, path[1]);
      await dependencies.appendAudit({
        db,
        principal,
        capability: reviewCapability(review.kind),
        purposeKey: "professional_review",
        action: "reviews.read",
        targetKind: "review_item",
        targetId: path[1],
        targetVersion: Number(review.revision),
        outcome: "allowed",
        requestId: id,
      });
      return apiSuccess(review, {
        requestId: id,
        version: Number(review.dossierRevision),
      });
    }
    if (path[0] !== "dossiers" || !path[1] || path.length > 4) {
      throw new DossierError("NOT_FOUND", "The professional resource was not found.", 404);
    }
    const dossierId = path[1];
    const resource = path[2];
    const resourceId = path[3];
    if (resourceId && !resource) {
      throw new DossierError("NOT_FOUND", "The professional resource was not found.", 404);
    }
    if (resource && (!RESOURCE_KIND[resource] || resource === "notifications" || resource === "preferences")) {
      throw new DossierError("NOT_FOUND", "The professional resource was not found.", 404);
    }
    const authority = await dependencies.requireStaffDossierAuthority({
      db,
      principal,
      dossierId,
      capability: DOSSIER_CAPABILITIES.read,
      purposeKey: "professional_workspace",
      resourceKind: resource ? RESOURCE_KIND[resource] : "dossier",
      ...(resourceId ? { resourceId } : {}),
      action: "read",
    });
    if (!resource) {
      const data = await dependencies.dossierOverview(db, authority.dossier);
      await dependencies.recordContentAccess({
        db,
        principal,
        dossierId,
        resourceKind: "dossier",
        resourceId: dossierId,
        accessKind: "read",
        purposeKey: authority.purposeKey,
        requestId: id,
        capability: authority.capability,
        authority,
      });
      return apiSuccess(data, { requestId: id, version: authority.dossier.revision });
    }
    const result = resourceId
      ? await dependencies.getDossierResource({
          db,
          dossier: authority.dossier,
          resource,
          resourceId,
        })
      : await dependencies.listDossierResource({
          db,
          dossier: authority.dossier,
          resource,
          cursor: new URL(request.url).searchParams.get("cursor"),
        });
    await dependencies.recordContentAccess({
      db,
      principal,
      dossierId,
      resourceKind: RESOURCE_KIND[resource],
      resourceId: resourceId ?? "*",
      accessKind: resourceId ? "read" : "list",
      purposeKey: authority.purposeKey,
      requestId: id,
      capability: authority.capability,
      authority,
    });
    if (resourceId) {
      return apiSuccess(result, { requestId: id, version: authority.dossier.revision });
    }
    const listed = result as Awaited<ReturnType<typeof listDossierResource>>;
    return apiSuccess({ items: listed.items }, {
      requestId: id,
      version: authority.dossier.revision,
      ...(listed.nextCursor ? { nextCursor: listed.nextCursor } : {}),
    });
    } catch (error) {
      return apiError(error, id, "dossier.professional.read");
    }
  }

  async function POST(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      requireSameOrigin(request);
      const path = resourcePath((await context.params).resource);
      const principal = await dependencies.requireWorkPrincipal();
      const result = await dependencies.executeStaffCommand({
        db: dependencies.dossierDb(),
        principal,
        requestId: id,
        idempotencyKey: requireIdempotencyKey(request),
        expectedRevision: parseIfMatch(request),
        path,
        body: await boundedJson(request),
      });
      const data = result.data as Record<string, unknown> & { dossierRevision?: number };
      return apiSuccess(data, {
        requestId: id,
        ...(data.dossierRevision ? { version: Number(data.dossierRevision) } : {}),
      }, result.status);
    } catch (error) {
      return apiError(error, id, "dossier.professional.command");
    }
  }

  return { GET, POST };
}

const handlers = createWorkResourceRouteHandlers();

export const GET = handlers.GET;
export const POST = handlers.POST;

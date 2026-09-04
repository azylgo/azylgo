import { ensureApplicantDossier } from "@/db/dossier/adapter-intake-r1";
import { recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import { requireApplicantSession } from "@/lib/server/authorization/principal";
import { apiError, requestId } from "@/lib/server/http/private-api";
import { dossierDerivativeBucket } from "@/lib/server/storage/derivative-bucket";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ pageId: string }> };

type PreviewRow = {
  id: string;
  version: number;
  render_storage_key: string;
  render_sha256: string;
};

type Dependencies = {
  dossierDb: typeof dossierDb;
  requireApplicantSession: typeof requireApplicantSession;
  ensureApplicantDossier: typeof ensureApplicantDossier;
  recordContentAccess: typeof recordContentAccess;
  dossierDerivativeBucket: typeof dossierDerivativeBucket;
};

const PAGE_ID = /^[A-Za-z0-9:_-]{8,180}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_PREVIEW_BYTES = 20_000_000;

function contentType(value: string | undefined) {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

function safeStorageKey(value: string) {
  return value.length >= 20
    && value.length <= 500
    && !value.includes("..")
    && /^[A-Za-z0-9/_.:-]+$/.test(value)
    && (value.startsWith("intake-processing-renders/")
      || value.startsWith("dossier-page-renders/"));
}

export function createDossierPagePreviewRoute(overrides: Partial<Dependencies> = {}) {
  const dependencies: Dependencies = {
    dossierDb,
    requireApplicantSession,
    ensureApplicantDossier,
    recordContentAccess,
    dossierDerivativeBucket,
    ...overrides,
  };

  return async function GET(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      const pageId = (await context.params).pageId;
      if (!PAGE_ID.test(pageId)) throw new DossierError("NOT_FOUND", "The page was not found.", 404);
      const session = await dependencies.requireApplicantSession();
      const db = dependencies.dossierDb();
      const dossier = await dependencies.ensureApplicantDossier({
        db,
        user: session.user,
        principal: session.principal,
        requestId: id,
      });
      const requestedVersionId = new URL(request.url).searchParams.get("versionId");
      if (requestedVersionId !== null && !PAGE_ID.test(requestedVersionId)) {
        throw new DossierError("NOT_FOUND", "The page version was not found.", 404);
      }
      const row = await db.prepare(`SELECT version.id, version.version,
          version.render_storage_key, version.render_sha256
        FROM dossier_pages page
        JOIN dossier_page_versions version ON version.page_id = page.id
        WHERE page.id = ? AND page.dossier_id = ? AND page.status = 'active'
          AND ((? IS NOT NULL AND version.id = ?)
            OR (? IS NULL AND version.version = (SELECT MAX(latest.version)
              FROM dossier_page_versions latest WHERE latest.page_id = page.id)))`
      ).bind(
        pageId,
        dossier.id,
        requestedVersionId,
        requestedVersionId,
        requestedVersionId,
      ).first<PreviewRow>();
      if (!row) throw new DossierError("NOT_FOUND", "The ready page was not found.", 404);
      if (!safeStorageKey(row.render_storage_key) || !SHA256_HEX.test(row.render_sha256)) {
        throw new DossierError("INTEGRITY_CHECK_FAILED", "The page reference is invalid.", 503);
      }
      const object = await dependencies.dossierDerivativeBucket().get(row.render_storage_key);
      const mediaType = contentType(object?.httpMetadata?.contentType);
      const metadataSize = Number(object?.customMetadata?.sizeBytes ?? 0);
      if (!object?.body
        || !Number.isSafeInteger(object.size)
        || object.size < 1
        || object.size > MAX_PREVIEW_BYTES
        || metadataSize !== object.size
        || (mediaType !== "image/jpeg" && mediaType !== "image/png")
        || object.customMetadata?.sha256 !== row.render_sha256) {
        throw new DossierError(
          "INTEGRITY_CHECK_FAILED",
          "The protected page preview failed its integrity check.",
          503,
          { retryable: true },
        );
      }
      await dependencies.recordContentAccess({
        db,
        principal: session.principal,
        dossierId: dossier.id,
        resourceKind: "page",
        resourceId: pageId,
        accessKind: "read",
        purposeKey: "self_service",
        requestId: id,
      });
      return new Response(object.body, {
        headers: {
          "cache-control": "private, no-store, max-age=0",
          "content-disposition": "inline",
          "content-length": String(object.size),
          "content-type": mediaType,
          "cross-origin-resource-policy": "same-origin",
          etag: `"sha256-${row.render_sha256}"`,
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
          "x-request-id": id,
        },
      });
    } catch (error) {
      return apiError(error, id, "dossier.page.preview");
    }
  };
}

export const GET = createDossierPagePreviewRoute();

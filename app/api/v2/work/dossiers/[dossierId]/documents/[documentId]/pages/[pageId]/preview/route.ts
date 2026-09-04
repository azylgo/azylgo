import { recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import {
  DOSSIER_CAPABILITIES,
  requireStaffDossierAuthority,
} from "@/lib/server/authorization/dossier-authority";
import { requireWorkPrincipal } from "@/lib/server/authorization/principal";
import { apiError, requestId } from "@/lib/server/http/private-api";
import { dossierDerivativeBucket } from "@/lib/server/storage/derivative-bucket";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ dossierId: string; documentId: string; pageId: string }>;
};

type PreviewRow = {
  id: string;
  version: number;
  render_storage_key: string;
  render_sha256: string;
};

type Dependencies = {
  dossierDb: typeof dossierDb;
  requireWorkPrincipal: typeof requireWorkPrincipal;
  requireStaffDossierAuthority: typeof requireStaffDossierAuthority;
  recordContentAccess: typeof recordContentAccess;
  dossierDerivativeBucket: typeof dossierDerivativeBucket;
};

const OPAQUE_ID = /^[A-Za-z0-9:_-]{8,180}$/;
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

export function createProfessionalDocumentPagePreviewRoute(
  overrides: Partial<Dependencies> = {},
) {
  const dependencies: Dependencies = {
    dossierDb,
    requireWorkPrincipal,
    requireStaffDossierAuthority,
    recordContentAccess,
    dossierDerivativeBucket,
    ...overrides,
  };

  return async function GET(request: Request, context: RouteContext) {
    const id = requestId(request);
    try {
      const { dossierId, documentId, pageId } = await context.params;
      const versionId = new URL(request.url).searchParams.get("versionId") ?? "";
      if (![dossierId, documentId, pageId, versionId].every((value) => OPAQUE_ID.test(value))) {
        throw new DossierError("NOT_FOUND", "The document page was not found.", 404);
      }
      const principal = await dependencies.requireWorkPrincipal();
      const db = dependencies.dossierDb();
      const authority = await dependencies.requireStaffDossierAuthority({
        db,
        principal,
        dossierId,
        capability: DOSSIER_CAPABILITIES.read,
        purposeKey: "professional_workspace",
        resourceKind: "document",
        resourceId: documentId,
        action: "read",
      });
      const row = await db.prepare(`SELECT page_version.id, page_version.version,
          page_version.render_storage_key, page_version.render_sha256
        FROM dossier_documents document
        JOIN dossier_document_versions document_version
          ON document_version.document_id = document.id
        JOIN dossier_document_version_pages manifest_page
          ON manifest_page.document_version_id = document_version.id
        JOIN dossier_page_versions page_version
          ON page_version.id = manifest_page.page_version_id
        JOIN dossier_pages page ON page.id = page_version.page_id
        WHERE document.id = ? AND document.dossier_id = ? AND document.status <> 'removed'
          AND document_version.version = (SELECT MAX(latest.version)
            FROM dossier_document_versions latest WHERE latest.document_id = document.id)
          AND page.id = ? AND page.dossier_id = document.dossier_id
          AND page.status = 'active' AND page_version.id = ?`
      ).bind(documentId, dossierId, pageId, versionId).first<PreviewRow>();
      if (!row) throw new DossierError("NOT_FOUND", "The document page was not found.", 404);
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
        principal,
        dossierId,
        resourceKind: "page",
        resourceId: pageId,
        accessKind: "preview",
        purposeKey: authority.purposeKey,
        requestId: id,
        capability: authority.capability,
        authority,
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
      return apiError(error, id, "dossier.professional.page.preview");
    }
  };
}

export const GET = createProfessionalDocumentPagePreviewRoute();

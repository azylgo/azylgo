import { recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import {
  DOSSIER_CAPABILITIES,
  requireStaffDossierAuthority,
} from "@/lib/server/authorization/dossier-authority";
import { requireWorkPrincipal } from "@/lib/server/authorization/principal";
import { parseSingleByteRange } from "@/lib/server/http/export-download";
import { apiError, requestId } from "@/lib/server/http/private-api";
import { dossierDerivativeBucket } from "@/lib/server/storage/derivative-bucket";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ dossierId: string; documentId: string }> };

type DownloadRow = {
  document_version_id: string;
  manifest_sha256: string;
  normalized_pdf_key: string;
  normalized_pdf_sha256: string;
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
const MAX_PDF_BYTES = 512_000_000;
const OUTPUT_SCHEMA_VERSION = "normalized-pdf-v1";

function contentType(value: string | undefined) {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

export function createProfessionalDocumentDownloadRoute(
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
      const { dossierId, documentId } = await context.params;
      if (!OPAQUE_ID.test(dossierId) || !OPAQUE_ID.test(documentId)) {
        throw new DossierError("NOT_FOUND", "The document was not found.", 404);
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
      const row = await db.prepare(`SELECT version.id AS document_version_id,
          version.manifest_sha256, version.normalized_pdf_key,
          version.normalized_pdf_sha256
        FROM dossier_documents document
        JOIN dossier_document_versions version ON version.document_id = document.id
        WHERE document.id = ? AND document.dossier_id = ?
          AND document.status = 'confirmed'
          AND version.confirmation_status IN ('user_confirmed','reviewer_confirmed')
          AND version.normalized_pdf_key IS NOT NULL
          AND version.normalized_pdf_sha256 IS NOT NULL
          AND version.version = (SELECT MAX(latest.version)
            FROM dossier_document_versions latest WHERE latest.document_id = document.id)`
      ).bind(documentId, dossierId).first<DownloadRow>();
      if (!row) throw new DossierError("NOT_FOUND", "The ready document PDF was not found.", 404);
      const expectedPrefix = `normalized/${dossierId}/${row.document_version_id}/`;
      if (!OPAQUE_ID.test(row.document_version_id)
        || !SHA256_HEX.test(row.manifest_sha256)
        || !SHA256_HEX.test(row.normalized_pdf_sha256)
        || row.normalized_pdf_key.length > 500
        || !row.normalized_pdf_key.startsWith(expectedPrefix)
        || !row.normalized_pdf_key.endsWith(`/${row.normalized_pdf_sha256}.pdf`)
        || !/^[A-Za-z0-9/_.:-]+$/.test(row.normalized_pdf_key)) {
        throw new DossierError("INTEGRITY_CHECK_FAILED", "The document PDF reference is invalid.", 503);
      }
      const bucket = dependencies.dossierDerivativeBucket();
      const head = await bucket.head(row.normalized_pdf_key);
      const sizeBytes = Number(head?.customMetadata?.sizeBytes ?? 0);
      if (!head
        || !Number.isSafeInteger(sizeBytes)
        || sizeBytes < 1
        || sizeBytes > MAX_PDF_BYTES
        || head.size !== sizeBytes
        || contentType(head.httpMetadata?.contentType) !== "application/pdf"
        || head.customMetadata?.sha256 !== row.normalized_pdf_sha256
        || head.customMetadata?.schemaVersion !== OUTPUT_SCHEMA_VERSION
        || head.customMetadata?.documentVersionId !== row.document_version_id
        || head.customMetadata?.manifestSha256 !== row.manifest_sha256) {
        throw new DossierError(
          "INTEGRITY_CHECK_FAILED",
          "The protected document PDF failed its integrity check.",
          503,
          { retryable: true },
        );
      }
      const range = parseSingleByteRange(request.headers.get("range"), sizeBytes);
      const object = await bucket.get(row.normalized_pdf_key, range ? { range } : undefined);
      if (!object?.body
        || object.size !== sizeBytes
        || object.customMetadata?.sha256 !== row.normalized_pdf_sha256) {
        throw new DossierError(
          "STORAGE_UNAVAILABLE",
          "The protected document PDF is unavailable.",
          503,
          { retryable: true },
        );
      }
      await dependencies.recordContentAccess({
        db,
        principal,
        dossierId,
        resourceKind: "document",
        resourceId: documentId,
        accessKind: "download",
        purposeKey: authority.purposeKey,
        requestId: id,
        capability: authority.capability,
        authority,
      });
      const headers = new Headers({
        "accept-ranges": "bytes",
        "cache-control": "private, no-store, max-age=0",
        "content-disposition": "attachment; filename=\"azylgo-document.pdf\"",
        "content-length": String(range?.length ?? sizeBytes),
        "content-type": "application/pdf",
        "cross-origin-resource-policy": "same-origin",
        etag: `"sha256-${row.normalized_pdf_sha256}"`,
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "x-request-id": id,
      });
      if (range) {
        headers.set(
          "content-range",
          `bytes ${range.offset}-${range.offset + range.length - 1}/${sizeBytes}`,
        );
      }
      return new Response(object.body, { status: range ? 206 : 200, headers });
    } catch (error) {
      return apiError(error, id, "dossier.professional.document.download");
    }
  };
}

export const GET = createProfessionalDocumentDownloadRoute();

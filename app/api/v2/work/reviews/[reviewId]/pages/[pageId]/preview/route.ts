import { recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import { staffReviewItem } from "@/db/dossier/staff-commands";
import {
  DOSSIER_CAPABILITIES,
  requireStaffDossierAuthority,
} from "@/lib/server/authorization/dossier-authority";
import { requireWorkPrincipal } from "@/lib/server/authorization/principal";
import { apiError, requestId } from "@/lib/server/http/private-api";
import { dossierDerivativeBucket } from "@/lib/server/storage/derivative-bucket";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ reviewId: string; pageId: string }> };
type PreviewRow = { render_storage_key: string; render_sha256: string };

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

export async function GET(request: Request, context: RouteContext) {
  const id = requestId(request);
  try {
    const { reviewId, pageId } = await context.params;
    const versionId = new URL(request.url).searchParams.get("versionId") ?? "";
    if (![reviewId, pageId, versionId].every((value) => OPAQUE_ID.test(value))) {
      throw new DossierError("NOT_FOUND", "The package page was not found.", 404);
    }
    const principal = await requireWorkPrincipal();
    const db = dossierDb();
    const review = await staffReviewItem(db, principal, reviewId);
    if (review.targetKind !== "document_package") {
      throw new DossierError("NOT_FOUND", "The package page was not found.", 404);
    }
    const dossierId = String(review.dossierId);
    const packageId = String(review.targetId);
    const authority = await requireStaffDossierAuthority({
      db,
      principal,
      dossierId,
      capability: DOSSIER_CAPABILITIES.review,
      purposeKey: "professional_review",
      resourceKind: "document_package",
      resourceId: packageId,
      action: "review",
      qualificationLevel: String(review.requiredReviewLevel) as "R1" | "R2" | "R3",
    });
    const row = await db.prepare(`SELECT version.render_storage_key, version.render_sha256
      FROM dossier_document_package_pages package_page
      JOIN dossier_page_versions version ON version.id = package_page.page_version_id
      JOIN dossier_pages page ON page.id = version.page_id
      WHERE package_page.package_id = ? AND package_page.dossier_id = ?
        AND package_page.page_id = ? AND package_page.page_version_id = ?
        AND page.status = 'active'`
    ).bind(packageId, dossierId, pageId, versionId).first<PreviewRow>();
    if (!row || !safeStorageKey(row.render_storage_key) || !SHA256_HEX.test(row.render_sha256)) {
      throw new DossierError("NOT_FOUND", "The ready package page was not found.", 404);
    }
    const object = await dossierDerivativeBucket().get(row.render_storage_key);
    const mediaType = contentType(object?.httpMetadata?.contentType);
    const metadataSize = Number(object?.customMetadata?.sizeBytes ?? 0);
    if (!object?.body
      || !Number.isSafeInteger(object.size)
      || object.size < 1
      || object.size > MAX_PREVIEW_BYTES
      || metadataSize !== object.size
      || (mediaType !== "image/jpeg" && mediaType !== "image/png")
      || object.customMetadata?.sha256 !== row.render_sha256) {
      throw new DossierError("INTEGRITY_CHECK_FAILED", "The package page preview failed its integrity check.", 503, { retryable: true });
    }
    await recordContentAccess({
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
    return apiError(error, id, "dossier.professional.package.page.preview");
  }
}

import { ensureApplicantDossier } from "@/db/dossier/adapter-intake-r1";
import { recordContentAccess } from "@/db/dossier/audit";
import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import { requireApplicantSession } from "@/lib/server/authorization/principal";
import { exportDownloadName, parseSingleByteRange } from "@/lib/server/http/export-download";
import { apiError, requestId } from "@/lib/server/http/private-api";
import { dossierExportBucket } from "@/lib/server/storage/export-bucket";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ exportId: string }> };

type ExportDownloadRow = {
  id: string;
  export_kind: string;
  status: string;
  expires_at: string;
  storage_key: string;
  sha256: string;
  content_type: string;
  size_bytes: number;
};

const EXPORT_ID = /^export_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request, context: RouteContext) {
  const id = requestId(request);
  try {
    const exportId = (await context.params).exportId;
    if (!EXPORT_ID.test(exportId)) throw new DossierError("NOT_FOUND", "The export was not found.", 404);
    const session = await requireApplicantSession();
    const db = dossierDb();
    const dossier = await ensureApplicantDossier({
      db,
      user: session.user,
      principal: session.principal,
      requestId: id,
    });
    const row = await db.prepare(`SELECT export.id, export.export_kind, export.status,
        export.expires_at, file.storage_key, file.sha256, file.content_type, file.size_bytes
      FROM dossier_exports export JOIN dossier_export_files file ON file.export_id = export.id
      WHERE export.id = ? AND export.dossier_id = ? AND export.requested_by_kind = 'account'
        AND export.requested_by_id = ? AND export.status = 'ready'`
    ).bind(exportId, dossier.id, session.principal.id).first<ExportDownloadRow>();
    if (!row) throw new DossierError("NOT_FOUND", "The ready export was not found.", 404);
    if (Date.parse(row.expires_at) <= Date.now()) {
      throw new DossierError("NOT_FOUND", "The export has expired.", 410);
    }
    const expectedPrefix = `exports/${dossier.id}/${exportId}/`;
    if (!row.storage_key.startsWith(expectedPrefix) || !/^[A-Za-z0-9/_:.\-]{20,500}$/.test(row.storage_key)) {
      throw new DossierError("INTEGRITY_CHECK_FAILED", "The export storage reference is invalid.", 500);
    }
    const range = parseSingleByteRange(request.headers.get("range"), Number(row.size_bytes));
    const object = await dossierExportBucket().get(row.storage_key, range ? { range } : undefined);
    if (!object?.body || object.size !== Number(row.size_bytes)) {
      throw new DossierError("STORAGE_UNAVAILABLE", "The export artifact is unavailable.", 503, { retryable: true });
    }
    const storedSha = object.customMetadata?.sha256;
    if (storedSha !== row.sha256) {
      throw new DossierError("INTEGRITY_CHECK_FAILED", "The export integrity check failed.", 503, { retryable: true });
    }
    await recordContentAccess({
      db,
      principal: session.principal,
      dossierId: dossier.id,
      resourceKind: "export",
      resourceId: exportId,
      accessKind: "download",
      purposeKey: "self_service",
      requestId: id,
    });
    const headers = new Headers({
      "accept-ranges": "bytes",
      "cache-control": "private, no-store, max-age=0",
      "content-disposition": `attachment; filename="${exportDownloadName(row.export_kind)}"`,
      "content-length": String(range?.length ?? row.size_bytes),
      "content-type": row.content_type,
      "etag": `"sha256-${row.sha256}"`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-request-id": id,
    });
    if (range) {
      headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${row.size_bytes}`);
    }
    return new Response(object.body, { status: range ? 206 : 200, headers });
  } catch (error) {
    return apiError(error, id, "dossier.export.download");
  }
}

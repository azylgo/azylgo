import {
  IntakeDocumentError,
  requireIntakeDocumentOpaqueId,
} from "@/lib/intake-documents";
import {
  confirmIntakeDocumentDirectPart,
  INTAKE_DOCUMENT_PROXY_MAX_BYTES,
  putIntakeDocumentProxyPart,
} from "@/lib/intake-documents-storage";
import {
  boundedIntakeJson,
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeMutation,
} from "@/app/api/portal/intake/documents/_shared";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ uploadId: string; partNumber: string }> },
) {
  try {
    const user = await requireIntakeMutation(request);
    const params = await context.params;
    const uploadId = requireIntakeDocumentOpaqueId(params.uploadId, "upload id");
    const partNumber = Number(params.partNumber);
    if (!Number.isInteger(partNumber)) {
      throw new IntakeDocumentError("BAD_REQUEST", "Invalid part number.");
    }
    const body = await boundedIntakeJson(request);
    if (typeof body.etag !== "string") {
      throw new IntakeDocumentError("BAD_REQUEST", "Part ETag is required.");
    }
    const sizeBytes = typeof body.sizeBytes === "number"
      ? body.sizeBytes
      : Number(body.sizeBytes);
    return intakeApiSuccess({
      part: await confirmIntakeDocumentDirectPart({
        user,
        fileId: uploadId,
        partNumber,
        etag: body.etag,
        sizeBytes,
      }),
    });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.part_confirmation_failed");
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ uploadId: string; partNumber: string }> },
) {
  try {
    const user = await requireIntakeMutation(request);
    const params = await context.params;
    const uploadId = requireIntakeDocumentOpaqueId(params.uploadId, "upload id");
    const partNumber = Number(params.partNumber);
    const contentLength = Number(request.headers.get("content-length") ?? "");
    if (!Number.isSafeInteger(partNumber) || !Number.isSafeInteger(contentLength) || contentLength < 1) {
      throw new IntakeDocumentError("BAD_REQUEST", "Upload size or part number is invalid.");
    }
    if (contentLength > INTAKE_DOCUMENT_PROXY_MAX_BYTES) {
      throw new IntakeDocumentError("FILE_TOO_LARGE", "This release accepts files up to 10 MB.", 413);
    }
    const stored = await putIntakeDocumentProxyPart({
      user,
      fileId: uploadId,
      partNumber,
      body: request.body,
      contentLength,
      contentType: request.headers.get("content-type")?.trim().toLowerCase() ?? "",
    });
    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "private, no-store, max-age=0",
        etag: stored.etag,
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.proxy_part_upload_failed");
  }
}

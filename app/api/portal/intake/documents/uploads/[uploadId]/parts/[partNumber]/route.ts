import {
  IntakeDocumentError,
  requireIntakeDocumentOpaqueId,
} from "@/lib/intake-documents";
import { confirmIntakeDocumentDirectPart } from "@/lib/intake-documents-storage";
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
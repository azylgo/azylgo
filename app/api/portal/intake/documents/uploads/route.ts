import { getIntakeDocumentState } from "@/db/intake-documents";
import {
  requireIntakeDocumentOpaqueId,
  requireIntakeDocumentRequestId,
  validateIntakeDocumentUploadMetadata,
} from "@/lib/intake-documents";
import { createIntakeDocumentDirectUpload } from "@/lib/intake-documents-storage";
import {
  boundedIntakeJson,
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeMutation,
} from "@/app/api/portal/intake/documents/_shared";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const user = await requireIntakeMutation(request);
    const body = await boundedIntakeJson(request);
    const packageId = requireIntakeDocumentOpaqueId(body.packageId, "package id");
    const clientUploadId = requireIntakeDocumentRequestId(body.clientUploadId);
    const metadata = validateIntakeDocumentUploadMetadata({
      originalFilename: body.originalFilename,
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
    });
    const upload = await createIntakeDocumentDirectUpload({
      user,
      packageId,
      clientUploadId,
      metadata,
    });
    return intakeApiSuccess({
      upload,
      state: await getIntakeDocumentState(user),
    }, 201);
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.upload_create_failed");
  }
}

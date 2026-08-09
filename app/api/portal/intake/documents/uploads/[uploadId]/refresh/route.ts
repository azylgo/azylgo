import { requireIntakeDocumentOpaqueId } from "@/lib/intake-documents";
import { refreshIntakeDocumentDirectUpload } from "@/lib/intake-documents-storage";
import {
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeMutation,
} from "@/app/api/portal/intake/documents/_shared";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ uploadId: string }> },
) {
  try {
    const user = await requireIntakeMutation(request);
    const { uploadId: rawUploadId } = await context.params;
    const uploadId = requireIntakeDocumentOpaqueId(rawUploadId, "upload id");
    return intakeApiSuccess({
      upload: await refreshIntakeDocumentDirectUpload(user, uploadId),
    });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.upload_refresh_failed");
  }
}

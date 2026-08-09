import { getIntakeDocumentState } from "@/db/intake-documents";
import { requireIntakeDocumentOpaqueId } from "@/lib/intake-documents";
import { cancelIntakeDocumentUpload } from "@/lib/intake-documents-storage";
import {
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeMutation,
} from "@/app/api/portal/intake/documents/_shared";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ uploadId: string }> },
) {
  try {
    const user = await requireIntakeMutation(request);
    const { uploadId: rawUploadId } = await context.params;
    const uploadId = requireIntakeDocumentOpaqueId(rawUploadId, "upload id");
    await cancelIntakeDocumentUpload(user, uploadId);
    return intakeApiSuccess({ state: await getIntakeDocumentState(user) });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.upload_cancel_failed");
  }
}

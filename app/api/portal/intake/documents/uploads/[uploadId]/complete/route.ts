import { getIntakeDocumentState } from "@/db/intake-documents";
import { requireIntakeDocumentOpaqueId } from "@/lib/intake-documents";
import { completeIntakeDocumentDirectUpload } from "@/lib/intake-documents-storage";
import { reconcileStoredIntakeDocumentProcessing } from "@/lib/intake-processing-service";
import { isIntakeR1Enabled } from "@/lib/intake-r1-feature";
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
    const file = await completeIntakeDocumentDirectUpload(user, uploadId);
    if (isIntakeR1Enabled()) {
      await reconcileStoredIntakeDocumentProcessing(user, file.id, request);
    }
    return intakeApiSuccess({
      file: { id: file.id, status: file.uploadStatus, storedAt: file.storedAt },
      state: await getIntakeDocumentState(user),
    });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.upload_complete_failed");
  }
}

import { getIntakeDocumentState } from "@/db/intake-documents";
import { requireIntakeDocumentOpaqueId } from "@/lib/intake-documents";
import { deleteStoredIntakeDocument } from "@/lib/intake-documents-storage";
import {
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeMutation,
} from "@/app/api/portal/intake/documents/_shared";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ fileId: string }> },
) {
  try {
    const user = await requireIntakeMutation(request);
    const { fileId: rawFileId } = await context.params;
    const fileId = requireIntakeDocumentOpaqueId(rawFileId, "file id");
    await deleteStoredIntakeDocument(user, fileId);
    return intakeApiSuccess({ state: await getIntakeDocumentState(user) });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.file_delete_failed");
  }
}

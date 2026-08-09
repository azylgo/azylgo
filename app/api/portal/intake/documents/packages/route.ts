import {
  ensureIntakeDocumentDraft,
  getIntakeDocumentState,
} from "@/db/intake-documents";
import { requireIntakeDocumentRequestId } from "@/lib/intake-documents";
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
    const requestId = requireIntakeDocumentRequestId(body.requestId);
    await ensureIntakeDocumentDraft(user, requestId);
    return intakeApiSuccess({ state: await getIntakeDocumentState(user) }, 201);
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.package_create_failed");
  }
}

import {
  submitIntakeDocumentPackage,
} from "@/db/intake-documents";
import {
  IntakeDocumentError,
  requireIntakeDocumentOpaqueId,
  requireIntakeDocumentRequestId,
} from "@/lib/intake-documents";
import {
  boundedIntakeJson,
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeMutation,
} from "@/app/api/portal/intake/documents/_shared";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ packageId: string }> },
) {
  try {
    const user = await requireIntakeMutation(request);
    const { packageId: rawPackageId } = await context.params;
    const packageId = requireIntakeDocumentOpaqueId(rawPackageId, "package id");
    const body = await boundedIntakeJson(request);
    const requestId = requireIntakeDocumentRequestId(body.requestId);
    const expectedRevision = Number(body.expectedRevision);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new IntakeDocumentError("BAD_REQUEST", "Invalid package revision.");
    }
    return intakeApiSuccess({
      state: await submitIntakeDocumentPackage(user, {
        packageId,
        requestId,
        expectedRevision,
      }),
    });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.package_submit_failed");
  }
}

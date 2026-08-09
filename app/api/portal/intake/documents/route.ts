import { getIntakeDocumentState } from "@/db/intake-documents";
import {
  INTAKE_DOCUMENT_CONTENT_TYPES,
  INTAKE_DOCUMENT_MAX_BYTES,
  INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE,
  INTAKE_DOCUMENT_MAX_PACKAGE_BYTES,
  INTAKE_DOCUMENT_PART_BYTES,
  INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES,
} from "@/lib/intake-documents";
import {
  handleIntakeApiError,
  intakeApiSuccess,
  requireIntakeApiUser,
} from "./_shared";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireIntakeApiUser();
    return intakeApiSuccess({
      state: await getIntakeDocumentState(user),
      limits: {
        maxFileBytes: INTAKE_DOCUMENT_MAX_BYTES,
        maxFilesPerPackage: INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE,
        maxPackageBytes: INTAKE_DOCUMENT_MAX_PACKAGE_BYTES,
        singlePutMaxBytes: INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES,
        partBytes: INTAKE_DOCUMENT_PART_BYTES,
        acceptedContentTypes: INTAKE_DOCUMENT_CONTENT_TYPES,
        transport: "direct_r2",
      },
    });
  } catch (error) {
    return handleIntakeApiError(error, "intake.documents.state_failed");
  }
}

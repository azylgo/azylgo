import { dossierDb } from "@/db/dossier/database";
import { ensureApplicantDossier } from "@/db/dossier/adapter-intake-r1";
import { dossierOverview } from "@/db/dossier/repository";
import { recordContentAccess } from "@/db/dossier/audit";
import { requireApplicantSession } from "@/lib/server/authorization/principal";
import { apiError, apiSuccess, requestId } from "@/lib/server/http/private-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const session = await requireApplicantSession();
    const db = dossierDb();
    const dossier = await ensureApplicantDossier({
      db,
      user: session.user,
      principal: session.principal,
      requestId: id,
    });
    const data = await dossierOverview(db, dossier);
    await recordContentAccess({
      db,
      principal: session.principal,
      dossierId: dossier.id,
      resourceKind: "dossier",
      resourceId: dossier.id,
      accessKind: "read",
      purposeKey: "self_service",
      requestId: id,
    });
    return apiSuccess(data, { requestId: id, version: dossier.revision });
  } catch (error) {
    return apiError(error, id, "dossier.applicant.overview");
  }
}


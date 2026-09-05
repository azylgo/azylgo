import { ensureApplicantDossier } from "@/db/dossier/adapter-intake-r1";
import { dossierDb } from "@/db/dossier/database";
import { readSupport, supportCommand, supportQueue, supportStaffContext } from "@/db/dossier/support-conversation";
import { requireApplicantSession, requireStaffPrincipal } from "../authorization/principal";
import { apiError, apiSuccess, boundedJson, requestId, requireIdempotencyKey, requireSameOrigin, requireString } from "./private-api";

export function supportRoute(mode: "applicant" | "staff") {
  async function GET(request: Request) {
    const id = requestId(request);
    try {
      const db = dossierDb();
      const url = new URL(request.url);
      if (mode === "staff") {
        const principal = await requireStaffPrincipal();
        const dossierId = url.searchParams.get("dossierId");
        if (!dossierId) return apiSuccess({ items: await supportQueue(db, principal, id) }, { requestId: id });
        const context = await supportStaffContext(db, principal, dossierId, id);
        return apiSuccess(await readSupport(context, url.searchParams.get("before")), { requestId: id });
      }
      const session = await requireApplicantSession();
      const dossier = await ensureApplicantDossier({ db, ...session, requestId: id });
      return apiSuccess(await readSupport({ db, dossier, principal: session.principal, requestId: id }, url.searchParams.get("before")), { requestId: id });
    } catch (error) { return apiError(error, id, "dossier.support.read"); }
  }
  async function POST(request: Request) {
    const id = requestId(request);
    try {
      requireSameOrigin(request);
      const key = requireIdempotencyKey(request);
      const body = await boundedJson(request, 20_000);
      const db = dossierDb();
      if (mode === "staff") {
        const principal = await requireStaffPrincipal();
        const dossierId = requireString(body.dossierId, "dossierId", 160);
        const context = await supportStaffContext(db, principal, dossierId, id, body.action === "claim");
        const result = await supportCommand({ ...context, key, body });
        return apiSuccess(result.data, { requestId: id }, result.status);
      }
      const session = await requireApplicantSession();
      const dossier = await ensureApplicantDossier({ db, ...session, requestId: id });
      const result = await supportCommand({ db, dossier, principal: session.principal, requestId: id, key, body });
      return apiSuccess(result.data, { requestId: id }, result.status);
    } catch (error) { return apiError(error, id, "dossier.support.command"); }
  }
  return { GET, POST };
}

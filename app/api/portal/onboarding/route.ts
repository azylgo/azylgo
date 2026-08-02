import { NextResponse } from "next/server";
import { addSelfServiceRole, getDashboard, PortalActionError, type AccountRole } from "../../../../db/portal";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const SELF_SERVICE_ROLES = new Set<AccountRole>(["applicant", "helper", "volunteer", "lawyer"]);

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }

  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się, aby skonfigurować konto.", 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Nieprawidłowe dane formularza.", 400);
  }

  const role = typeof body === "object" && body !== null && "role" in body
    ? String((body as { role: unknown }).role)
    : "";
  if (!SELF_SERVICE_ROLES.has(role as AccountRole)) return jsonError("Wybierz prawidłowy sposób korzystania z AzylGo.", 400);

  try {
    await addSelfServiceRole(user, role as AccountRole);
    return NextResponse.json(await getDashboard(user), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error("portal.onboarding", error);
    return jsonError("Nie udało się skonfigurować konta. Spróbuj ponownie.", 503);
  }
}

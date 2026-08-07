import { NextResponse } from "next/server";
import {
  isV118DocumentSubjectType,
  listV118DocumentSubjects,
  setV118DocumentSubject,
} from "../../../../../db/v118-subjects";
import { PortalActionError } from "../../../../../db/portal";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../../lib/v118-feature";

export const dynamic = "force-dynamic";

function response(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0" } });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function text(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength)
    : "";
}

function id(value: unknown) {
  const normalized = text(value, 64);
  return /^[a-zA-Z0-9-]{8,64}$/.test(normalized) ? normalized : "";
}

export async function POST(request: Request) {
  if (!isV118Enabled()) return jsonError("Funkcja nie jest jeszcze włączona.", 404);
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 16_000) return jsonError("Żądanie jest zbyt duże.", 413);
  try {
    const payload: unknown = await request.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const record = payload as Record<string, unknown>;
    const action = text(record.action, 24);
    if (action === "list") {
      const profileId = id(record.profileId);
      if (!profileId) return jsonError("Nieprawidłowy profil.");
      return response(await listV118DocumentSubjects(user, profileId));
    }
    if (action === "set") {
      const documentId = id(record.documentId);
      const subjectType = text(record.subjectType, 24);
      if (!documentId || !isV118DocumentSubjectType(subjectType)) return jsonError("Nieprawidłowe dane dokumentu.");
      return response(await setV118DocumentSubject(user, documentId, subjectType, text(record.subjectName, 140)));
    }
    return jsonError("Nieznana operacja.", 404);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.document_subject_failed" }));
    return jsonError("Nie udało się zapisać, kogo dotyczy dokument. Spróbuj ponownie.", 503);
  }
}

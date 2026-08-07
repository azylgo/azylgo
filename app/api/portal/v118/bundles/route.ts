import { NextResponse } from "next/server";
import {
  createV118DocumentBundle,
  dissolveV118DocumentBundle,
  listV118DocumentBundles,
  reorderV118DocumentBundle,
} from "../../../../../db/v118-bundles";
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

function ids(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map(id).filter(Boolean).slice(0, 100);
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
  if (Number.isFinite(declared) && declared > 32_000) return jsonError("Żądanie jest zbyt duże.", 413);
  try {
    const payload: unknown = await request.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const record = payload as Record<string, unknown>;
    const action = text(record.action, 24);
    if (action === "list") {
      const profileId = id(record.profileId);
      if (!profileId) return jsonError("Nieprawidłowy profil.");
      return response(await listV118DocumentBundles(user, profileId));
    }
    if (action === "create") {
      const profileId = id(record.profileId);
      const documentIds = ids(record.documentIds);
      if (!profileId || documentIds.length < 2) return jsonError("Wybierz co najmniej dwie strony.");
      return response(await createV118DocumentBundle(user, profileId, documentIds, text(record.title, 180)));
    }
    if (action === "reorder") {
      const bundleId = id(record.bundleId);
      const documentIds = ids(record.documentIds);
      if (!bundleId || documentIds.length < 2) return jsonError("Nieprawidłowa kolejność stron.");
      return response(await reorderV118DocumentBundle(user, bundleId, documentIds));
    }
    if (action === "dissolve") {
      const bundleId = id(record.bundleId);
      if (!bundleId) return jsonError("Nieprawidłowy dokument.");
      return response(await dissolveV118DocumentBundle(user, bundleId));
    }
    return jsonError("Nieznana operacja.", 404);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.bundle_action_failed" }));
    return jsonError("Nie udało się uporządkować stron. Oryginalne pliki pozostały bez zmian.", 503);
  }
}

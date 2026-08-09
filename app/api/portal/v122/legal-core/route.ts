import { NextResponse } from "next/server";
import {
  getV122LegalCoreState,
  saveV122LegalCoreState,
} from "../../../../../db/v122-legal-core";
import { PortalActionError } from "../../../../../db/portal";
import {
  assertR1LegacyRouteAccess,
  getV118WorkspaceState,
} from "../../../../../db/v118";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../../lib/v118-feature";
import { parseV122LegalCoreAnswers } from "../../../../../lib/v122-legal-core";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 16_000;

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

async function boundedJson(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
    throw new PortalActionError("Żądanie jest zbyt duże.", 413);
  }
  if (!request.body) throw new PortalActionError("Brak danych.", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new PortalActionError("Żądanie jest zbyt duże.", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PortalActionError("Nieprawidłowe dane.", 400);
  }
  return parsed as Record<string, unknown>;
}

function enabled() {
  return isV118Enabled() ? null : jsonError("Funkcja nie jest jeszcze włączona.", 404);
}

export async function GET() {
  const gate = enabled();
  if (gate) return gate;
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    await assertR1LegacyRouteAccess(user);
    return response(await getV122LegalCoreState(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v122.legal_core_read_failed" }));
    return jsonError("Nie udało się odczytać mapy prawnej.", 503);
  }
}

export async function POST(request: Request) {
  const gate = enabled();
  if (gate) return gate;
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    await assertR1LegacyRouteAccess(user);
    const payload = await boundedJson(request);
    const action = typeof payload.action === "string" ? payload.action.trim() : "";
    if (action !== "save" && action !== "complete") return jsonError("Nieznana operacja.", 404);
    const workspace = await getV118WorkspaceState(user);
    if (!workspace.onboarding) throw new PortalActionError("Najpierw zakończ podstawowy onboarding.", 409);
    const answers = parseV122LegalCoreAnswers(payload.answers, workspace.onboarding);
    return response(await saveV122LegalCoreState(user, answers, action === "complete"));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof TypeError || error instanceof SyntaxError) return jsonError(error.message, 400);
    console.error(JSON.stringify({ message: "v122.legal_core_write_failed" }));
    return jsonError("Nie udało się zapisać mapy prawnej. Wcześniejsze dane pozostały bez zmian.", 503);
  }
}

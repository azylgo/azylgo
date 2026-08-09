import { NextResponse } from "next/server";
import {
  getV127LegalWorkspaceState,
  saveV127AddressDraft,
  submitV127DraftForReview,
} from "../../../../db/v127-legal-workspace";
import { PortalActionError } from "../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../db/v118";
import { getPortalUser } from "../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../lib/v118-feature";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 32_000;

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function disabled() {
  return isV118Enabled() ? null : jsonError("Funkcja nie jest jeszcze włączona.", 404);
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

function text(value: unknown, maxLength = 80) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export async function GET() {
  const gate = disabled();
  if (gate) return gate;
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    await assertR1LegacyRouteAccess(user);
    return response(await getV127LegalWorkspaceState(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v127.workspace_read_failed" }));
    return jsonError("Nie udało się odczytać planu działania.", 503);
  }
}

export async function POST(request: Request) {
  const gate = disabled();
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
    const action = text(payload.action, 48);
    if (action === "save_address_draft") {
      return response(await saveV127AddressDraft(user, payload.fields, text(payload.draftId, 64)));
    }
    if (action === "submit_draft_review") {
      return response(await submitV127DraftForReview(user, text(payload.draftId, 64)));
    }
    return jsonError("Nieznana operacja.", 404);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof SyntaxError) return jsonError("Nieprawidłowe dane.", 400);
    console.error(JSON.stringify({ message: "v127.workspace_write_failed" }));
    return jsonError("Nie udało się zapisać projektu. Wcześniejsze dane pozostały bez zmian.", 503);
  }
}

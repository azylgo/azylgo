import { NextResponse } from "next/server";
import {
  cancelManagedProfileHandoverInvitation,
  claimManagedProfileHandover,
  createManagedProfileHandoverInvitation,
  listManagedProfileHandoverInvitations,
  previewManagedProfileHandover,
} from "../../../../db/v120-handover";
import { PortalActionError } from "../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../db/v118";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 16_000;
const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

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

function text(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength)
    : "";
}

function validEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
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

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);

  try {
    await assertR1LegacyRouteAccess(user);
    const payload = await boundedJson(request);
    const action = text(payload.action, 32);

    if (action === "list") {
      return response({ invitations: await listManagedProfileHandoverInvitations(user) });
    }

    if (action === "create") {
      const profileId = text(payload.profileId, 64);
      const email = text(payload.email, 254).toLowerCase();
      if (!ID_PATTERN.test(profileId) || !validEmail(email)) {
        return jsonError("Wybierz profil i podaj poprawny adres e-mail.");
      }
      return response(await createManagedProfileHandoverInvitation(user, profileId, email));
    }

    if (action === "cancel") {
      const invitationId = text(payload.invitationId, 64);
      if (!ID_PATTERN.test(invitationId)) return jsonError("Nieprawidłowy link dostępu.");
      await cancelManagedProfileHandoverInvitation(user, invitationId);
      return response({ invitations: await listManagedProfileHandoverInvitations(user) });
    }

    if (action === "preview" || action === "claim") {
      const token = text(payload.token, 64);
      if (!TOKEN_PATTERN.test(token)) return jsonError("Link dostępu jest nieprawidłowy.");
      if (action === "preview") return response(await previewManagedProfileHandover(user, token));
      return response(await claimManagedProfileHandover(user, token));
    }

    return jsonError("Nieznana operacja.", 404);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof SyntaxError) return jsonError("Nie udało się odczytać danych.");
    console.error(JSON.stringify({ message: "profile_handover.action_failed" }));
    return jsonError("Nie udało się zmienić dostępu. Wcześniejsze dane pozostały bez zmian.", 503);
  }
}

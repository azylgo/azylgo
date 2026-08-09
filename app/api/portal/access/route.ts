import { NextResponse } from "next/server";
import {
  ensureAccount,
  getDashboard,
  PortalActionError,
  revokeAccess,
} from "../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../db/v118";
import {
  activateSelfRepresentativeByCode,
  lookupSelfRepresentativeByCode,
} from "../../../../db/v119-access";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 16_000;
const ACCOUNT_CODE_PATTERN = /^AG-R-(?:[2-9A-HJ-NP-Z]{5}-){4}[2-9A-HJ-NP-Z]{5}$/;
const ID_PATTERN = /^[a-zA-Z0-9-]{8,64}$/;

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function text(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength)
    : "";
}

async function boundedJson(request: Request) {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    throw new PortalActionError("Żądanie jest zbyt duże.", 413);
  }
  if (!request.body) throw new PortalActionError("Nie udało się odczytać danych.", 400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new PortalActionError("Żądanie jest zbyt duże.", 413);
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PortalActionError("Nie udało się odczytać danych.", 400);
  }
  return parsed as Record<string, unknown>;
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }

  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);

  try {
    await assertR1LegacyRouteAccess(user);
    const { account } = await ensureAccount(user);
    if (account.mode !== "self") {
      return jsonError("Dostęp do własnego profilu jest zarządzany z konta osoby.", 403);
    }

    const payload = await boundedJson(request);
    const action = text(payload.action, 32);
    const profileId = text(payload.profileId, 64);
    if (!ID_PATTERN.test(profileId)) return jsonError("Nieprawidłowy profil.");

    if (action === "lookup_representative") {
      const accountCode = text(payload.accountCode, 64).toUpperCase();
      if (!ACCOUNT_CODE_PATTERN.test(accountCode)) {
        return jsonError("Account Code ma nieprawidłowy format.");
      }
      return response({
        representative: await lookupSelfRepresentativeByCode(user, profileId, accountCode),
      });
    }

    if (action === "grant_representative") {
      const accountCode = text(payload.accountCode, 64).toUpperCase();
      if (!ACCOUNT_CODE_PATTERN.test(accountCode)) {
        return jsonError("Account Code ma nieprawidłowy format.");
      }
      await activateSelfRepresentativeByCode(user, profileId, accountCode);
      return response(await getDashboard(user));
    }

    if (action === "revoke_access") {
      const accessId = text(payload.accessId, 64);
      const accessType = text(payload.accessType, 16);
      if (!ID_PATTERN.test(accessId) || (accessType !== "email" && accessType !== "code")) {
        return jsonError("Nieprawidłowy dostęp.");
      }
      await revokeAccess(user, profileId, accessId, accessType);
      return response(await getDashboard(user));
    }

    return jsonError("Nieznana operacja.", 404);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof SyntaxError) return jsonError("Nie udało się odczytać danych.");
    console.error("portal.access", error);
    return jsonError("Nie udało się zmienić dostępu. Spróbuj ponownie później.", 503);
  }
}

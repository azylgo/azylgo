import { NextResponse } from "next/server";
import {
  configureV118Account,
  setV118PreferredLocale,
  type V118HelperKind,
  type V118RegistrationRole,
} from "../../../../db/v118-account-configuration";
import { PortalActionError } from "../../../../db/portal";
import { getPortalUser } from "../../../../lib/portal-auth";
import { isV118Locale } from "../../../../lib/v118-locale";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 16_000;
const ROLES = new Set<V118RegistrationRole>(["applicant", "helper", "lawyer"]);
const HELPER_KINDS = new Set<V118HelperKind>(["not_applicable", "helper", "representative", "lawyer"]);

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
}

function jsonError(message: string, status: number) {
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
    throw new PortalActionError("Nieprawidłowe dane formularza.", 400);
  }
  return parsed as Record<string, unknown>;
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się, aby skonfigurować konto.", 401);

  try {
    const body = await boundedJson(request);
    const action = text(body.action, 32) || "configure_account";
    const locale = text(body.locale, 8) || "pl";
    if (!isV118Locale(locale)) return jsonError("Wybierz prawidłowy język.", 400);

    if (action === "set_locale") {
      return response(await setV118PreferredLocale(user, locale));
    }
    if (action !== "configure_account") return jsonError("Nieznana operacja.", 404);

    const role = text(body.role, 24) as V118RegistrationRole;
    if (!ROLES.has(role)) return jsonError("Wybierz prawidłowy sposób korzystania z AzylGo.", 400);
    const fallbackKind: V118HelperKind = role === "applicant"
      ? "not_applicable"
      : role === "lawyer" ? "lawyer" : "helper";
    const helperKind = (text(body.helperKind, 32) || fallbackKind) as V118HelperKind;
    if (!HELPER_KINDS.has(helperKind)) return jsonError("Wybierz prawidłowy rodzaj pomocy.", 400);

    return response(await configureV118Account(user, role, helperKind, locale));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof SyntaxError) return jsonError("Nieprawidłowe dane formularza.", 400);
    console.error(JSON.stringify({ message: "portal.onboarding_failed" }));
    return jsonError("Nie udało się skonfigurować konta. Spróbuj ponownie.", 503);
  }
}

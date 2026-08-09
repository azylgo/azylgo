import { NextRequest, NextResponse } from "next/server";
import {
  AZYLGO_LOCALE_COOKIE,
  AZYLGO_LOCALE_COOKIE_MAX_AGE,
  isAzylGoLocale,
  signAzylGoLocaleCookie,
} from "../../../lib/azylgo-locale";
import { authLocaleSigningSecret } from "../../../lib/auth";
import { getPortalUser } from "../../../lib/portal-auth";
import { setUserLocalePreference } from "../../../db/user-preferences";
import {
  isStrictLocaleMutationOrigin,
  LOCALE_REQUEST_MAX_BODY_BYTES,
} from "./request-policy";

function successJson(payload: Record<string, unknown>, headers?: HeadersInit) {
  return NextResponse.json(payload, {
    status: 200,
    headers: { "cache-control": "no-store", ...headers },
  });
}

function problem(code: string, status: number) {
  return NextResponse.json(
    {
      type: "about:blank",
      title: "Request could not be completed.",
      status,
      code,
    },
    {
      status,
      headers: {
        "cache-control": "no-store",
        "content-type": "application/problem+json",
      },
    },
  );
}

function sameOrigin(request: NextRequest) {
  return isStrictLocaleMutationOrigin({
    origin: request.headers.get("origin"),
    requestOrigin: request.nextUrl.origin,
    fetchSite: request.headers.get("sec-fetch-site"),
  });
}

async function readBoundedText(request: NextRequest) {
  if (!request.body) return { ok: true as const, text: "" };
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > LOCALE_REQUEST_MAX_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The request is already rejected; cancellation is only resource cleanup.
        }
        return { ok: false as const, text: "" };
      }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true as const, text };
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return problem("FORBIDDEN", 403);
  const mediaType = request.headers.get("content-type")
    ?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") return problem("UNSUPPORTED_MEDIA_TYPE", 415);

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const normalized = declaredLength.trim();
    if (!/^\d+$/.test(normalized) || Number(normalized) > LOCALE_REQUEST_MAX_BODY_BYTES) {
      return problem("PAYLOAD_TOO_LARGE", 413);
    }
  }

  const body = await readBoundedText(request);
  if (!body.ok) return problem("PAYLOAD_TOO_LARGE", 413);

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    return problem("INVALID_JSON", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return problem("INVALID_LOCALE", 400);
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== "locale") {
    return problem("INVALID_LOCALE", 400);
  }
  const locale = (parsed as Record<string, unknown>).locale;
  if (!isAzylGoLocale(locale)) return problem("INVALID_LOCALE", 400);

  const secret = authLocaleSigningSecret();
  if (!secret) return problem("LOCALE_STORAGE_UNAVAILABLE", 503);

  let signedLocale: string;
  try {
    signedLocale = await signAzylGoLocaleCookie(locale, secret);
  } catch {
    console.error(JSON.stringify({
      event: "locale.cookie_sign_failed",
      code: "SIGNING_UNAVAILABLE",
    }));
    return problem("LOCALE_STORAGE_UNAVAILABLE", 503);
  }

  let accountStored = false;
  try {
    const user = await getPortalUser();
    if (user) accountStored = await setUserLocalePreference(user, locale);
  } catch {
    console.error(JSON.stringify({
      event: "locale.preference_write_failed",
      code: "D1_WRITE_UNAVAILABLE",
    }));
  }

  const response = successJson(
    { ok: true, accountStored },
    { "x-azylgo-account-locale-stored": accountStored ? "1" : "0" },
  );
  response.cookies.set({
    name: AZYLGO_LOCALE_COOKIE,
    value: signedLocale,
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: AZYLGO_LOCALE_COOKIE_MAX_AGE,
  });
  return response;
}

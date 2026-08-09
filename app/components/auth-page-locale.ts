import { headers } from "next/headers";
import {
  AZYLGO_LOCALE_COOKIE,
  parseAcceptLanguage,
  verifyAzylGoLocaleCookie,
} from "../../lib/azylgo-locale";
import { authLocaleSigningSecret } from "../../lib/auth";
import type { PortalUser } from "../../lib/portal-auth";
import { getUserLocalePreference } from "../../db/user-preferences";
import {
  resolveAuthPageLocaleSources,
  type AuthPageLocale,
} from "./auth-page-locale-resolution";

function cookieValue(header: string | null, name: string) {
  for (const item of (header ?? "").split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(item.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function safeAuthReturnTo(value: string | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/konto";
  return value.slice(0, 500);
}

export type { AuthPageLocale } from "./auth-page-locale-resolution";

export async function resolveAuthPageLocale(
  requested: string | undefined,
  knownUser?: PortalUser | null,
): Promise<AuthPageLocale> {
  if (requested !== undefined) return resolveAuthPageLocaleSources({ requested });

  const requestHeaders = await headers();
  const secret = authLocaleSigningSecret();
  let userPreference = null;
  if (knownUser?.emailVerified) {
    try {
      userPreference = await getUserLocalePreference(knownUser);
    } catch {
      console.error(JSON.stringify({
        event: "locale.preference_read_failed",
        code: "D1_READ_UNAVAILABLE",
      }));
    }
  }

  let savedCookie = null;
  if (secret) {
    savedCookie = await verifyAzylGoLocaleCookie(
      cookieValue(requestHeaders.get("cookie"), AZYLGO_LOCALE_COOKIE),
      secret,
    );
  }

  return resolveAuthPageLocaleSources({
    userPreference,
    savedCookie,
    devicePreferences: parseAcceptLanguage(requestHeaders.get("accept-language")),
  });
}

import { isV118Locale, type V118Locale } from "./v118-locale";

export const AZYLGO_LOCALE_VALUES = [
  "pl", "en", "uk", "ru", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am",
] as const;
export type AzylGoLocale = (typeof AZYLGO_LOCALE_VALUES)[number];
export type AzylGoTextDirection = "ltr" | "rtl";
export const AZYLGO_FALLBACK_LOCALE = "en" as const satisfies AzylGoLocale;
export const AZYLGO_LOCALE_COOKIE = "azylgo_locale";
export const AZYLGO_LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const AZYLGO_LOCALE_META: Record<AzylGoLocale, {
  label: string;
  englishLabel: string;
  selectorLabel: string;
  shortLabel: string;
  htmlLang: string;
  direction: AzylGoTextDirection;
}> = {
  pl: { label: "Polski", englishLabel: "Polish", selectorLabel: "Polski · Polish", shortLabel: "PL", htmlLang: "pl", direction: "ltr" },
  en: { label: "English", englishLabel: "English", selectorLabel: "English", shortLabel: "EN", htmlLang: "en", direction: "ltr" },
  uk: { label: "Українська", englishLabel: "Ukrainian", selectorLabel: "Українська · Ukrainian", shortLabel: "UK", htmlLang: "uk", direction: "ltr" },
  ru: { label: "Русский", englishLabel: "Russian", selectorLabel: "Русский · Russian", shortLabel: "RU", htmlLang: "ru", direction: "ltr" },
  be: { label: "Беларуская", englishLabel: "Belarusian", selectorLabel: "Беларуская · Belarusian", shortLabel: "BE", htmlLang: "be", direction: "ltr" },
  fr: { label: "Français", englishLabel: "French", selectorLabel: "Français · French", shortLabel: "FR", htmlLang: "fr", direction: "ltr" },
  ar: { label: "العربية", englishLabel: "Arabic", selectorLabel: "العربية · Arabic", shortLabel: "AR", htmlLang: "ar", direction: "rtl" },
  "fa-AF": { label: "دری", englishLabel: "Dari", selectorLabel: "دری · Dari", shortLabel: "FA-AF", htmlLang: "fa-AF", direction: "rtl" },
  "fa-IR": { label: "فارسی", englishLabel: "Persian (Farsi)", selectorLabel: "فارسی · Persian (Farsi)", shortLabel: "FA-IR", htmlLang: "fa-IR", direction: "rtl" },
  ps: { label: "پښتو", englishLabel: "Pashto", selectorLabel: "پښتو · Pashto", shortLabel: "PS", htmlLang: "ps", direction: "rtl" },
  ur: { label: "اردو", englishLabel: "Urdu", selectorLabel: "اردو · Urdu", shortLabel: "UR", htmlLang: "ur", direction: "rtl" },
  so: { label: "Soomaali", englishLabel: "Somali", selectorLabel: "Soomaali · Somali", shortLabel: "SO", htmlLang: "so", direction: "ltr" },
  am: { label: "አማርኛ", englishLabel: "Amharic", selectorLabel: "አማርኛ · Amharic", shortLabel: "AM", htmlLang: "am", direction: "ltr" },
};

export function isAzylGoLocale(value: unknown): value is AzylGoLocale {
  return typeof value === "string" && (AZYLGO_LOCALE_VALUES as readonly string[]).includes(value);
}

export function matchAzylGoLocale(value: unknown): AzylGoLocale | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/_/g, "-");
  if (!normalized) return null;
  const lower = normalized.toLowerCase();
  if (lower === "fa-af" || lower.startsWith("fa-af-")) return "fa-AF";
  if (lower === "fa-ir" || lower.startsWith("fa-ir-")) return "fa-IR";
  if (lower === "fa") return null;
  const exact = AZYLGO_LOCALE_VALUES.find((locale) => locale.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split("-")[0];
  return AZYLGO_LOCALE_VALUES.find((locale) => locale.toLowerCase() === base) ?? null;
}

export function resolveAzylGoLocale(value: unknown): AzylGoLocale {
  return matchAzylGoLocale(value) ?? AZYLGO_FALLBACK_LOCALE;
}

export type AzylGoLocaleResolution = { locale: AzylGoLocale; supported: boolean };

export function resolveAzylGoLocalePreferences(values: readonly unknown[]): AzylGoLocaleResolution {
  for (const value of values) {
    const locale = matchAzylGoLocale(value);
    if (locale) return { locale, supported: true };
  }
  return { locale: AZYLGO_FALLBACK_LOCALE, supported: false };
}

export function parseAcceptLanguage(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.split(",").map((part, index) => {
    const [language, ...parameters] = part.trim().split(";");
    const q = parameters.find((item) => item.trim().toLowerCase().startsWith("q="));
    const quality = q ? Number(q.trim().slice(2)) : 1;
    return { language: language.trim(), quality: Number.isFinite(quality) ? quality : 0, index };
  }).filter((item) => item.language && item.language !== "*" && item.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map((item) => item.language);
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function constantTimeEqual(left: string, right: string) {
  let mismatch = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    mismatch |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return mismatch === 0;
}

async function signature(payload: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`azylgo.locale.v1:${payload}`),
  );
  return base64Url(new Uint8Array(signed));
}

export async function signAzylGoLocaleCookie(locale: AzylGoLocale, secret: string) {
  const payload = `v1.${locale}`;
  return `${payload}.${await signature(payload, secret)}`;
}

export async function verifyAzylGoLocaleCookie(
  value: string | null | undefined,
  secret: string,
): Promise<AzylGoLocale | null> {
  if (!value || !secret) return null;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const locale = matchAzylGoLocale(parts[1]);
  if (!locale || locale !== parts[1]) return null;
  const expected = await signature(`v1.${locale}`, secret);
  return constantTimeEqual(parts[2], expected) ? locale : null;
}

export function legacyV118Locale(locale: AzylGoLocale): V118Locale {
  if (locale === "fa-AF" || locale === "fa-IR") return "fa";
  return isV118Locale(locale) ? locale : "pl";
}

export const V118_LOCALE_VALUES = ["pl", "ru", "uk", "ar", "fa", "ps", "ur"] as const;

export type V118Locale = (typeof V118_LOCALE_VALUES)[number];
export type V118TextDirection = "ltr" | "rtl";

export const V118_LOCALE_META: Record<V118Locale, {
  label: string;
  shortLabel: string;
  htmlLang: string;
  direction: V118TextDirection;
}> = {
  pl: { label: "Polski", shortLabel: "PL", htmlLang: "pl", direction: "ltr" },
  ru: { label: "Русский", shortLabel: "RU", htmlLang: "ru", direction: "ltr" },
  uk: { label: "Українська", shortLabel: "UK", htmlLang: "uk", direction: "ltr" },
  ar: { label: "العربية", shortLabel: "AR", htmlLang: "ar", direction: "rtl" },
  fa: { label: "دری / فارسی", shortLabel: "FA", htmlLang: "fa", direction: "rtl" },
  ps: { label: "پښتو", shortLabel: "PS", htmlLang: "ps", direction: "rtl" },
  ur: { label: "اردو", shortLabel: "UR", htmlLang: "ur", direction: "rtl" },
};

export function isV118Locale(value: unknown): value is V118Locale {
  return typeof value === "string" && (V118_LOCALE_VALUES as readonly string[]).includes(value);
}

export function resolveV118Locale(value: unknown): V118Locale {
  if (typeof value !== "string") return "pl";
  const normalized = value.trim().toLowerCase().replace("_", "-");
  if (isV118Locale(normalized)) return normalized;
  const base = normalized.split("-")[0];
  return isV118Locale(base) ? base : "pl";
}

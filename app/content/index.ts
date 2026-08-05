import { pl } from "./pl";
import { navigatorAr } from "./navigator-ar";
import { navigatorPl } from "./navigator-pl";

type DeepStrings<T> = {
  [Key in keyof T]: T[Key] extends string
    ? string
    : T[Key] extends readonly (infer Item)[]
      ? readonly DeepStrings<Item>[]
      : DeepStrings<T[Key]>;
};

export type MessageSchema = DeepStrings<typeof pl>;
export type TextDirection = "ltr" | "rtl";

export const navigatorLocaleRegistry = {
  pl: {
    label: "Polski",
    shortLabel: "PL",
    direction: "ltr",
    htmlLang: "pl",
    messages: navigatorPl,
  },
  ar: {
    label: "العربية",
    shortLabel: "AR",
    direction: "rtl",
    htmlLang: "ar",
    messages: navigatorAr,
  },
} as const;

export type NavigatorLocale = keyof typeof navigatorLocaleRegistry;
export const availableNavigatorLocales = Object.keys(navigatorLocaleRegistry) as NavigatorLocale[];

export function isNavigatorLocale(value: string | null | undefined): value is NavigatorLocale {
  return Boolean(value && value in navigatorLocaleRegistry);
}

export function getNavigatorLocale(locale: NavigatorLocale) {
  return navigatorLocaleRegistry[locale];
}

export const localeRegistry = {
  pl: {
    label: "Polski",
    shortLabel: "PL",
    direction: "ltr",
    htmlLang: "pl",
    messages: pl,
  },
} satisfies Record<string, {
  label: string;
  shortLabel: string;
  direction: TextDirection;
  htmlLang: string;
  messages: MessageSchema;
}>;

export type Locale = keyof typeof localeRegistry;
export const defaultLocale: Locale = "pl";
export const availableLocales = Object.keys(localeRegistry) as Locale[];

export function isLocale(value: string | null | undefined): value is Locale {
  return Boolean(value && value in localeRegistry);
}

export function resolveLocale(value: string | null | undefined): Locale {
  if (!value) return defaultLocale;
  const normalized = value.trim().toLowerCase();
  if (isLocale(normalized)) return normalized;
  const base = normalized.split("-")[0];
  return isLocale(base) ? base : defaultLocale;
}

export function getLocale(locale: Locale = defaultLocale) {
  return localeRegistry[locale];
}

export function getMessages(locale: Locale = defaultLocale): MessageSchema {
  return localeRegistry[locale].messages;
}

export function formatMessage(template: string, values: Record<string, string | number> = {}) {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}

type StringPath<T> = {
  [Key in keyof T & string]: T[Key] extends string
    ? Key
    : T[Key] extends readonly unknown[]
      ? never
      : T[Key] extends Record<string, unknown>
        ? `${Key}.${StringPath<T[Key]>}`
        : never;
}[keyof T & string];

export type MessageKey = StringPath<MessageSchema>;

export function translate(
  key: MessageKey,
  values: Record<string, string | number> = {},
  locale: Locale = defaultLocale,
) {
  let current: unknown = getMessages(locale);
  for (const part of key.split(".")) {
    if (!current || typeof current !== "object" || !(part in current)) {
      throw new Error(`Missing translation key: ${key}`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== "string") throw new Error(`Translation key is not a string: ${key}`);
  return formatMessage(current, values);
}

export function listMessageKeys(value: unknown = getMessages(defaultLocale), prefix = ""): string[] {
  if (!value || typeof value !== "object") return prefix ? [prefix] : [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => listMessageKeys(item, `${prefix}[${index}]`));
  }
  return Object.entries(value).flatMap(([key, child]) =>
    listMessageKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

export function localeParity(locale: Locale) {
  const baseline = new Set(listMessageKeys(getMessages(defaultLocale)));
  const candidate = new Set(listMessageKeys(getMessages(locale)));
  return {
    missing: [...baseline].filter((key) => !candidate.has(key)),
    extra: [...candidate].filter((key) => !baseline.has(key)),
  };
}

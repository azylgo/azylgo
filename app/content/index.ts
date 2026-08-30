import { pl } from "./pl";
import { navigatorAr } from "./navigator-ar";
import { navigatorPl } from "./navigator-pl";
import { AZYLGO_CAPABILITY_LOCALES } from "../../lib/i18n-capabilities";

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

export const legacyWorkspaceLocale = AZYLGO_CAPABILITY_LOCALES.legacyWorkspace[0];

export function getLegacyWorkspaceMessages(): MessageSchema {
  return pl;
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

export function translateLegacyWorkspace(
  key: MessageKey,
  values: Record<string, string | number> = {},
) {
  let current: unknown = getLegacyWorkspaceMessages();
  for (const part of key.split(".")) {
    if (!current || typeof current !== "object" || !(part in current)) {
      throw new Error(`Missing translation key: ${key}`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== "string") throw new Error(`Translation key is not a string: ${key}`);
  return formatMessage(current, values);
}

export function listMessageKeys(
  value: unknown = getLegacyWorkspaceMessages(),
  prefix = "",
): string[] {
  if (!value || typeof value !== "object") return prefix ? [prefix] : [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => listMessageKeys(item, `${prefix}[${index}]`));
  }
  return Object.entries(value).flatMap(([key, child]) =>
    listMessageKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

import {
  AZYLGO_FALLBACK_LOCALE,
  type AzylGoLocale,
} from "./azylgo-locale";

export type TranslationValues = Readonly<Record<string, string | number>>;

export type LocaleCatalog<Messages> = Readonly<
  Record<AzylGoLocale, Messages> & Record<typeof AZYLGO_FALLBACK_LOCALE, Messages>
>;

type StringPath<Value> = {
  [Key in keyof Value & string]: Value[Key] extends string
    ? Key
    : Value[Key] extends readonly unknown[]
      ? never
      : Value[Key] extends Readonly<Record<string, unknown>>
        ? `${Key}.${StringPath<Value[Key]>}`
        : never;
}[keyof Value & string];

export type TranslationKey<Messages> = StringPath<Messages>;

function valueAtPath(value: unknown, key: string): unknown {
  let current = value;
  for (const part of key.split(".")) {
    if (!current || typeof current !== "object" || !(part in current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function formatTranslation(
  template: string,
  values: TranslationValues = {},
): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : match,
  );
}

/**
 * Resolves a whole locale pack. Supported product locales are complete by CI
 * contract; the English branch is the runtime safety net for corrupt or stale
 * locale input, not a substitute for shipping translations.
 */
export function messagesWithEnglishFallback<
  const Registry extends Readonly<Record<AzylGoLocale, unknown>>,
>(
  registry: Registry,
  locale: unknown,
): Registry[AzylGoLocale] {
  if (typeof locale === "string" && Object.hasOwn(registry, locale)) {
    return registry[locale as AzylGoLocale];
  }
  return registry[AZYLGO_FALLBACK_LOCALE];
}

/**
 * Key-based access with a per-key English fallback. The release gate rejects a
 * missing localized key, but this keeps a deployed UI readable if a damaged
 * pack somehow reaches runtime.
 */
export function createTranslator<
  const Registry extends Readonly<Record<AzylGoLocale, unknown>>,
>(
  registry: Registry,
  locale: unknown,
) {
  const selected = messagesWithEnglishFallback(registry, locale);
  const fallback = registry[AZYLGO_FALLBACK_LOCALE];

  return (
    key: TranslationKey<Registry[typeof AZYLGO_FALLBACK_LOCALE]>,
    values: TranslationValues = {},
  ): string => {
    const selectedValue = valueAtPath(selected, key);
    const fallbackValue = valueAtPath(fallback, key);
    const template = typeof selectedValue === "string"
      ? selectedValue
      : fallbackValue;
    if (typeof template !== "string") {
      throw new Error(`Missing English translation key: ${String(key)}`);
    }
    return formatTranslation(template, values);
  };
}

import type { AzylGoLocale } from "./azylgo-locale";

/**
 * Capabilities listed here are fixed-language artifacts or dormant-generation
 * surfaces that never received a full translation pack, not the global
 * applicant/professional/internal cabinet, which must ship all
 * AZYLGO_LOCALE_VALUES. A reachable cabinet feature may not use this module
 * to hide an incomplete locale pack.
 */
export const AZYLGO_CAPABILITY_LOCALES = {
  lifeToLaw: ["pl", "en", "uk", "ru"],
  legacyWorkspace: ["pl"],
  fixedPolishLegal: ["pl"],
} as const satisfies Record<string, readonly AzylGoLocale[]>;

export type AzylGoCapability = keyof typeof AZYLGO_CAPABILITY_LOCALES;

export function supportsAzylGoCapability(
  capability: AzylGoCapability,
  locale: AzylGoLocale,
): boolean {
  return (AZYLGO_CAPABILITY_LOCALES[capability] as readonly AzylGoLocale[])
    .includes(locale);
}

import type { AzylGoLocale } from "./azylgo-locale";

export const AZYLGO_CAPABILITY_LOCALES = {
  lifeToLaw: ["pl", "en", "uk", "ru"],
  navigator: ["pl", "ar"],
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

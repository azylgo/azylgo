import {
  matchAzylGoLocale,
  resolveAzylGoLocalePreferences,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";

export type AuthPageLocale = {
  locale: AzylGoLocale;
  pickerRequired: boolean;
  detectDeviceLocale: boolean;
  persistInitialLocale: boolean;
};

export function resolveAuthPageLocaleSources(input: {
  requested?: unknown;
  userPreference?: AzylGoLocale | null;
  savedCookie?: AzylGoLocale | null;
  devicePreferences?: readonly unknown[];
}): AuthPageLocale {
  if (input.requested !== undefined) {
    const explicit = matchAzylGoLocale(input.requested);
    return explicit
      ? { locale: explicit, pickerRequired: false, detectDeviceLocale: false, persistInitialLocale: true }
      : { locale: "en", pickerRequired: true, detectDeviceLocale: false, persistInitialLocale: false };
  }
  if (input.userPreference) {
    return { locale: input.userPreference, pickerRequired: false, detectDeviceLocale: false, persistInitialLocale: false };
  }
  if (input.savedCookie) {
    return { locale: input.savedCookie, pickerRequired: false, detectDeviceLocale: false, persistInitialLocale: false };
  }
  const device = resolveAzylGoLocalePreferences(input.devicePreferences ?? []);
  return {
    locale: device.locale,
    pickerRequired: !device.supported,
    detectDeviceLocale: true,
    persistInitialLocale: false,
  };
}

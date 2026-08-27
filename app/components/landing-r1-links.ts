import type { AzylGoLocale } from "../../lib/azylgo-locale";

export type LandingR1Path = "/" | "/logowanie" | "/rejestracja";

export function landingR1Href(
  path: LandingR1Path,
  locale: AzylGoLocale,
  returnTo?: "/onboarding",
) {
  const params = new URLSearchParams({ lang: locale });
  if (returnTo) params.set("returnTo", returnTo);
  return path + "?" + params.toString();
}

export function shouldForceLandingLanguagePicker(value: unknown) {
  return value === "1";
}

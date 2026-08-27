export type AuthReturnFallback = "/konto" | "/onboarding";

export function safeAuthReturnTo(
  value: string | undefined,
  fallback: AuthReturnFallback = "/konto",
) {
  if (!value || value.length > 500 || /[\u0000-\u001f\\]/u.test(value)) return fallback;
  try {
    const base = "https://azylgo.invalid";
    const destination = new URL(value, base);
    if (destination.origin !== base || !destination.pathname.startsWith("/")) return fallback;
    // Auth handoffs carry only a route. Query strings and fragments may contain
    // private state and are never reflected into verification or OAuth URLs.
    return destination.pathname;
  } catch {
    return fallback;
  }
}

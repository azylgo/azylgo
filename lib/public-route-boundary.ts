const RETIRED_PUBLIC_SURFACE_PREFIXES = [
  "/admin",
  "/konto/review",
  "/api/portal/v118/review",
] as const;

function decodedPathname(pathname: string) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/**
 * Staff and reviewer tools live on the Access-protected staff application.
 * These historical apex paths must be rejected before the public App Router
 * runs, otherwise a dynamic cabinet catch-all can reveal them via an auth
 * redirect even when no page exists.
 */
export function isRetiredPublicSurfacePath(pathname: string) {
  const candidate = decodedPathname(pathname);
  return RETIRED_PUBLIC_SURFACE_PREFIXES.some(
    (prefix) => candidate === prefix || candidate.startsWith(`${prefix}/`),
  );
}

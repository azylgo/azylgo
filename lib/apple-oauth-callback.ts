export const APPLE_OAUTH_ORIGIN = "https://appleid.apple.com";

const CANONICAL_AUTH_ORIGIN = "https://azylgo.pl";
const APPLE_CALLBACK_PATH = "/api/auth/callback/apple";
const APPLE_STATE_COOKIE = "__Secure-azylgo.state";
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";
const CALLBACK_PARAMETERS = new Set([
  "code",
  "device_id",
  "error",
  "error_description",
  "state",
  "user",
]);

function hasSecureOAuthStateCookie(request: Request) {
  const header = request.headers.get("cookie") ?? "";
  if (!header || header.length > 8_192) return false;

  return header.split(";").some((part) => {
    const separator = part.indexOf("=");
    if (separator < 1) return false;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    return name === APPLE_STATE_COOKIE && value.length >= 16 && value.length <= 4_096;
  });
}

export function isTrustedAppleOAuthFormPost(request: Request) {
  if (request.method !== "POST") return false;

  const url = new URL(request.url);
  const fetchSite = request.headers.get("sec-fetch-site");
  const mediaType = (request.headers.get("content-type") ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();

  return url.origin === CANONICAL_AUTH_ORIGIN
    && url.pathname === APPLE_CALLBACK_PATH
    && !url.search
    && !url.hash
    && !url.username
    && !url.password
    && request.headers.get("origin") === APPLE_OAUTH_ORIGIN
    && (!fetchSite || fetchSite === "cross-site")
    && mediaType === FORM_CONTENT_TYPE
    && hasSecureOAuthStateCookie(request);
}

export function isExpectedAppleOAuthCallbackRedirect(
  request: Request,
  response: Response,
) {
  if (!isTrustedAppleOAuthFormPost(request) || response.status !== 302) return false;
  const location = response.headers.get("location") ?? "";
  if (!location || location.length > 8_192) return false;

  let redirect: URL;
  try {
    redirect = new URL(location, CANONICAL_AUTH_ORIGIN);
  } catch {
    return false;
  }

  const keys = [...redirect.searchParams.keys()];
  const states = redirect.searchParams.getAll("state");
  const codes = redirect.searchParams.getAll("code");
  const errors = redirect.searchParams.getAll("error");
  return redirect.origin === CANONICAL_AUTH_ORIGIN
    && redirect.pathname === APPLE_CALLBACK_PATH
    && !redirect.hash
    && !redirect.username
    && !redirect.password
    && keys.length >= 2
    && keys.every((key) => CALLBACK_PARAMETERS.has(key))
    && new Set(keys).size === keys.length
    && states.length === 1
    && states[0].length >= 16
    && states[0].length <= 256
    && ((codes.length === 1 && errors.length === 0) || (codes.length === 0 && errors.length === 1));
}

export function trustedAuthOrigins(request?: Request) {
  const origins = [
    CANONICAL_AUTH_ORIGIN,
    "http://localhost:*",
    "http://127.0.0.1:*",
  ];

  if (request && isTrustedAppleOAuthFormPost(request)) {
    origins.push(APPLE_OAUTH_ORIGIN);
  }
  return origins;
}

import { ensureAuthReady } from "../../../../lib/auth";
import {
  isExpectedAppleOAuthCallbackRedirect,
  isTrustedAppleOAuthFormPost,
} from "../../../../lib/apple-oauth-callback";
import { AZYLGO_RELEASE } from "../../../../lib/release";

export const dynamic = "force-dynamic";

const MAX_AUTH_ERROR_BYTES = 8_192;

const AUTH_PROBLEMS = {
  ACCOUNT_ALREADY_EXISTS: { status: 409, retryable: false },
  ACCOUNT_DELETION_DATABASE_UNAVAILABLE: { status: 503, retryable: true },
  ACCOUNT_DELETION_SCOPE_UNAVAILABLE: { status: 409, retryable: false },
  ACCOUNT_DELETION_STORAGE_UNAVAILABLE: { status: 503, retryable: true },
  AUTH_REQUEST_REJECTED: { status: 400, retryable: false },
  AUTH_REQUIRED: { status: 401, retryable: false },
  AUTH_UNAVAILABLE: { status: 503, retryable: true },
  CREDENTIAL_ACCOUNT_NOT_FOUND: { status: 400, retryable: false },
  EMAIL_NOT_VERIFIED: { status: 403, retryable: false },
  FORBIDDEN_ORIGIN: { status: 403, retryable: false },
  INVALID_CREDENTIALS: { status: 401, retryable: false },
  INVALID_EMAIL: { status: 400, retryable: false },
  INVALID_PASSWORD: { status: 400, retryable: false },
  INVALID_TOKEN: { status: 400, retryable: false },
  PASSWORD_TOO_LONG: { status: 400, retryable: false },
  PASSWORD_TOO_SHORT: { status: 400, retryable: false },
  RATE_LIMITED: { status: 429, retryable: true },
  SESSION_EXPIRED: { status: 401, retryable: false },
  SESSION_NOT_FRESH: { status: 403, retryable: false },
  TOKEN_EXPIRED: { status: 400, retryable: false },
} as const;

type AuthProblemCode = keyof typeof AUTH_PROBLEMS;

const BETTER_AUTH_CODE_MAP: Readonly<Record<string, AuthProblemCode>> = {
  ACCOUNT_DELETION_DATABASE_UNAVAILABLE: "ACCOUNT_DELETION_DATABASE_UNAVAILABLE",
  ACCOUNT_DELETION_SCOPE_UNAVAILABLE: "ACCOUNT_DELETION_SCOPE_UNAVAILABLE",
  ACCOUNT_DELETION_STORAGE_UNAVAILABLE: "ACCOUNT_DELETION_STORAGE_UNAVAILABLE",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "CREDENTIAL_ACCOUNT_NOT_FOUND",
  CROSS_SITE_NAVIGATION_LOGIN_BLOCKED: "FORBIDDEN_ORIGIN",
  EMAIL_NOT_VERIFIED: "EMAIL_NOT_VERIFIED",
  FAILED_TO_GET_SESSION: "AUTH_REQUIRED",
  INVALID_EMAIL: "INVALID_EMAIL",
  INVALID_EMAIL_OR_PASSWORD: "INVALID_CREDENTIALS",
  INVALID_ORIGIN: "FORBIDDEN_ORIGIN",
  INVALID_PASSWORD: "INVALID_PASSWORD",
  INVALID_TOKEN: "INVALID_TOKEN",
  MISSING_OR_NULL_ORIGIN: "FORBIDDEN_ORIGIN",
  PASSWORD_TOO_LONG: "PASSWORD_TOO_LONG",
  PASSWORD_TOO_SHORT: "PASSWORD_TOO_SHORT",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  SESSION_NOT_FRESH: "SESSION_NOT_FRESH",
  TOKEN_EXPIRED: "TOKEN_EXPIRED",
  USER_ALREADY_EXISTS: "ACCOUNT_ALREADY_EXISTS",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "ACCOUNT_ALREADY_EXISTS",
};

const PROBLEM_TITLES: Readonly<Record<number, string>> = {
  400: "Request rejected",
  401: "Authentication required",
  403: "Request forbidden",
  409: "Request conflict",
  429: "Too many requests",
  503: "Service unavailable",
};

function requestId(request: Request) {
  const ray = request.headers.get("cf-ray")?.split("-")[0] ?? "";
  return /^[A-Za-z0-9]{1,64}$/.test(ray) ? ray : crypto.randomUUID();
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin
    && (!fetchSite || fetchSite === "same-origin");
}

function safeResponseHeaders(source?: Headers) {
  const headers = new Headers({
    "cache-control": "private, no-store, max-age=0",
    "content-type": "application/problem+json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  if (!source) return headers;
  for (const cookie of source.getSetCookie()) headers.append("set-cookie", cookie);
  for (const name of [
    "allow",
    "retry-after",
    "vary",
    "www-authenticate",
    "x-retry-after",
  ]) {
    const value = source.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

function authProblem(code: AuthProblemCode, id: string, sourceHeaders?: Headers) {
  const meta = AUTH_PROBLEMS[code];
  const headers = safeResponseHeaders(sourceHeaders);
  headers.set("x-request-id", id);
  return new Response(JSON.stringify({
    type: "about:blank",
    title: PROBLEM_TITLES[meta.status] ?? "Request failed",
    status: meta.status,
    code,
    retryable: meta.retryable,
  }), { status: meta.status, headers });
}

async function boundedAuthErrorCode(response: Response) {
  if (!response.body) return null;
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_AUTH_ERROR_BYTES) {
    await response.body.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_AUTH_ERROR_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const payload = value as Record<string, unknown>;
    const nested = payload.error;
    const code = typeof payload.code === "string"
      ? payload.code
      : nested && typeof nested === "object" && !Array.isArray(nested)
        ? (nested as Record<string, unknown>).code
        : null;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}

function mappedAuthProblemCode(upstreamCode: string | null, status: number) {
  if (status === 429) return "RATE_LIMITED" satisfies AuthProblemCode;
  if (upstreamCode && BETTER_AUTH_CODE_MAP[upstreamCode]) {
    return BETTER_AUTH_CODE_MAP[upstreamCode];
  }
  if (status === 401) return "AUTH_REQUIRED" satisfies AuthProblemCode;
  if (status >= 500) return "AUTH_UNAVAILABLE" satisfies AuthProblemCode;
  return "AUTH_REQUEST_REJECTED" satisfies AuthProblemCode;
}

function withPrivateHeaders(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "private, no-store, max-age=0");
  headers.set("x-content-type-options", "nosniff");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handle(request: Request) {
  const id = requestId(request);
  const appleOAuthFormPost = isTrustedAppleOAuthFormPost(request);
  if (request.method === "POST" && !sameOrigin(request) && !appleOAuthFormPost) {
    return authProblem("FORBIDDEN_ORIGIN", id);
  }
  try {
    const auth = await ensureAuthReady();
    const result = await auth.handler(request);
    const expectedAppleRedirect = isExpectedAppleOAuthCallbackRedirect(request, result);
    if (!result.ok && !expectedAppleRedirect && (request.method === "POST" || result.status >= 400)) {
      const code = mappedAuthProblemCode(
        await boundedAuthErrorCode(result),
        result.status,
      );
      return authProblem(code, id, result.headers);
    }
    return withPrivateHeaders(result);
  } catch {
    console.error(JSON.stringify({
      event: "auth.handler.failure",
      code: "AUTH_UNAVAILABLE",
      requestId: id,
      release: AZYLGO_RELEASE,
    }));
    return authProblem("AUTH_UNAVAILABLE", id);
  }
}

export const GET = handle;
export const POST = handle;

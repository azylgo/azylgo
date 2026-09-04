import { DossierError, asDossierError } from "@/db/dossier/errors";

const SUCCESS_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

const ERROR_HEADERS = {
  ...SUCCESS_HEADERS,
  "content-type": "application/problem+json; charset=utf-8",
} as const;

export function requestId(request: Request) {
  const supplied = request.headers.get("x-request-id");
  return supplied && /^[A-Za-z0-9_.:-]{8,128}$/.test(supplied)
    ? supplied
    : crypto.randomUUID();
}

export function apiSuccess(
  data: unknown,
  meta: { requestId: string; version?: number; nextCursor?: string },
  status = 200,
) {
  const headers = new Headers(SUCCESS_HEADERS);
  headers.set("x-request-id", meta.requestId);
  if (meta.version) headers.set("etag", `"rev-${meta.version}"`);
  return new Response(JSON.stringify({ data, meta }), { status, headers });
}

export function apiError(error: unknown, id: string, event: string) {
  const problem = asDossierError(error);
  if (!(error instanceof DossierError)) {
    const safeEvent = /^dossier\.[a-z0-9_.-]{1,80}$/.test(event)
      ? event
      : "dossier.unexpected";
    console.error(JSON.stringify({ event: safeEvent, code: "UNEXPECTED", requestId: id }));
  }
  const retryable = problem.options.retryable ?? problem.status >= 500;
  const headers = new Headers(ERROR_HEADERS);
  headers.set("x-request-id", id);
  if (problem.options.currentVersion) {
    headers.set("etag", `"rev-${problem.options.currentVersion}"`);
  }
  return new Response(JSON.stringify({
    error: {
      code: problem.code,
      messageKey: `errors.${problem.code.toLowerCase()}`,
      retryable,
      requestId: id,
      ...(problem.options.currentVersion
        ? { currentVersion: problem.options.currentVersion }
        : {}),
      ...(problem.options.fieldErrors
        ? { fieldErrors: problem.options.fieldErrors }
        : {}),
    },
  }), { status: problem.status, headers });
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin !== new URL(request.url).origin || (fetchSite && fetchSite !== "same-origin")) {
    throw new DossierError("FORBIDDEN_ORIGIN", "Cross-origin mutation rejected.", 403);
  }
}

export async function boundedJson(
  request: Request,
  maxBytes = 64_000,
): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new DossierError("INVALID_CONTENT_TYPE", "An application/json body is required.", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new DossierError("BODY_TOO_LARGE", "The request body is too large.", 413);
  }
  if (!request.body) throw new DossierError("BAD_REQUEST", "The request body is missing.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new DossierError("BODY_TOO_LARGE", "The request body is too large.", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new DossierError("BAD_REQUEST", "The JSON body is malformed.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DossierError("BAD_REQUEST", "The JSON body must be an object.");
  }
  return parsed as Record<string, unknown>;
}

export function requireIdempotencyKey(request: Request) {
  const value = request.headers.get("idempotency-key")?.trim();
  if (!value || !/^[A-Za-z0-9_.:-]{8,128}$/.test(value)) {
    throw new DossierError(
      "IDEMPOTENCY_REQUIRED",
      "A valid Idempotency-Key header is required.",
      400,
    );
  }
  return value;
}

export function parseIfMatch(request: Request) {
  const value = request.headers.get("if-match");
  const match = value?.match(/^"rev-([1-9][0-9]*)"$/);
  if (!match) throw new DossierError("CAS_REQUIRED", "If-Match with a dossier revision is required.", 428);
  return Number(match[1]);
}

export function optionalIfMatch(request: Request) {
  return request.headers.has("if-match") ? parseIfMatch(request) : undefined;
}

export function resourcePath(value: string[] | undefined) {
  const path = value ?? [];
  if (path.some((segment) => !/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(segment))) {
    throw new DossierError("BAD_REQUEST", "The resource path is invalid.");
  }
  return path;
}

export function requireString(
  body: Record<string, unknown>,
  field: string,
  maxLength = 500,
) {
  const value = body[field];
  if (typeof value !== "string" || value.length < 1 || value.length > maxLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`, 400, {
      fieldErrors: { [field]: "invalid" },
    });
  }
  return value.normalize("NFC").trim();
}

export function optionalString(
  body: Record<string, unknown>,
  field: string,
  maxLength = 500,
) {
  if (body[field] === undefined || body[field] === null || body[field] === "") return undefined;
  return requireString(body, field, maxLength);
}

export function requirePositiveInteger(value: unknown, field: string, maximum = 1_000_000_000) {
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > maximum) {
    throw new DossierError("BAD_REQUEST", `${field} must be a positive integer.`, 400, {
      fieldErrors: { [field]: "invalid" },
    });
  }
  return Number(value);
}


import { getPortalUser, type PortalUser } from "../../../../../lib/portal-auth";
import {
  IntakeDocumentError,
  type IntakeDocumentErrorCode,
} from "../../../../../lib/intake-documents";
import { IntakeR1StorageError } from "../../../../../db/intake-r1";
import { PortalActionError } from "../../../../../db/portal";

const PRIVATE_SUCCESS_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
} as const;

const PRIVATE_PROBLEM_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/problem+json; charset=utf-8",
  "x-content-type-options": "nosniff",
} as const;

const DOCUMENT_PROBLEMS = {
  AUTH_REQUIRED: { status: 401, retryable: false },
  BAD_REQUEST: { status: 400, retryable: false },
  CONFLICT: { status: 409, retryable: false },
  EMAIL_NOT_VERIFIED: { status: 403, retryable: false },
  FILE_EMPTY: { status: 400, retryable: false },
  FILE_TOO_LARGE: { status: 413, retryable: false },
  FORBIDDEN_ORIGIN: { status: 403, retryable: false },
  INTAKE_NOT_READY: { status: 409, retryable: false },
  INTEGRITY_CHECK_FAILED: { status: 415, retryable: false },
  INTERNAL_ERROR: { status: 503, retryable: true },
  NOT_FOUND: { status: 404, retryable: false },
  PACKAGE_FILE_LIMIT: { status: 413, retryable: false },
  PACKAGE_SIZE_LIMIT: { status: 413, retryable: false },
  REQUEST_TOO_LARGE: { status: 413, retryable: false },
  STALE_STATE: { status: 409, retryable: true },
  STORAGE_UNAVAILABLE: { status: 503, retryable: true },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, retryable: false },
  UPLOAD_CONFIGURATION_UNAVAILABLE: { status: 503, retryable: true },
  UPLOAD_EXPIRED: { status: 409, retryable: true },
  UPLOAD_INCOMPLETE: { status: 409, retryable: true },
} as const satisfies Readonly<
  Record<IntakeDocumentErrorCode | "REQUEST_TOO_LARGE", {
    status: number;
    retryable: boolean;
  }>
>;

type IntakeDocumentProblemCode = keyof typeof DOCUMENT_PROBLEMS;

const PROBLEM_TITLES: Readonly<Record<number, string>> = {
  400: "Request rejected",
  401: "Authentication required",
  403: "Request forbidden",
  404: "Resource not found",
  409: "State conflict",
  413: "Request too large",
  415: "Unsupported media type",
  503: "Service unavailable",
};

function isDocumentProblemCode(code: string): code is IntakeDocumentProblemCode {
  return Object.prototype.hasOwnProperty.call(DOCUMENT_PROBLEMS, code);
}

function documentProblemCode(code: string, status: number) {
  if (code === "BAD_REQUEST" && status === 413) {
    return "REQUEST_TOO_LARGE" satisfies IntakeDocumentProblemCode;
  }
  if (isDocumentProblemCode(code)) return code;
  return status >= 500
    ? "INTERNAL_ERROR" satisfies IntakeDocumentProblemCode
    : "BAD_REQUEST" satisfies IntakeDocumentProblemCode;
}

export function intakeApiSuccess(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: PRIVATE_SUCCESS_HEADERS,
  });
}

export function intakeApiError(code: string, status = 500) {
  const safeCode = documentProblemCode(code, status);
  const meta = DOCUMENT_PROBLEMS[safeCode];
  return new Response(JSON.stringify({
    type: "about:blank",
    title: PROBLEM_TITLES[meta.status] ?? "Request failed",
    status: meta.status,
    code: safeCode,
    retryable: meta.retryable,
  }), {
    status: meta.status,
    headers: PRIVATE_PROBLEM_HEADERS,
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin
    && (!fetchSite || fetchSite === "same-origin");
}

async function authenticatedUser() {
  const user = await getPortalUser();
  if (!user) throw new IntakeDocumentError("AUTH_REQUIRED", "Authentication required.", 401);
  if (!user.emailVerified) {
    throw new IntakeDocumentError("EMAIL_NOT_VERIFIED", "Email verification required.", 403);
  }
  return user;
}

export async function requireIntakeApiUser(): Promise<PortalUser> {
  return authenticatedUser();
}

export async function requireIntakeMutation(request: Request): Promise<PortalUser> {
  if (!sameOrigin(request)) {
    throw new IntakeDocumentError("FORBIDDEN_ORIGIN", "Cross-origin request rejected.", 403);
  }
  return authenticatedUser();
}

export async function boundedIntakeJson(
  request: Request,
  maxBytes = 16_384,
): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new IntakeDocumentError("UNSUPPORTED_MEDIA_TYPE", "JSON body required.", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new IntakeDocumentError("BAD_REQUEST", "Request body too large.", 413);
  }
  if (!request.body) throw new IntakeDocumentError("BAD_REQUEST", "Request body missing.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new IntakeDocumentError("BAD_REQUEST", "Request body too large.", 413);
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
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new IntakeDocumentError("BAD_REQUEST", "Malformed JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IntakeDocumentError("BAD_REQUEST", "JSON object required.");
  }
  return parsed as Record<string, unknown>;
}

export function handleIntakeApiError(error: unknown, event: string) {
  if (error instanceof IntakeDocumentError) {
    return intakeApiError(error.code, error.status);
  }
  if (error instanceof IntakeR1StorageError) {
    if (error.code === "EMAIL_NOT_VERIFIED") {
      return intakeApiError("EMAIL_NOT_VERIFIED", error.status);
    }
    return error.status >= 500
      ? intakeApiError("INTERNAL_ERROR", error.status)
      : intakeApiError("INTAKE_NOT_READY", error.status);
  }
  if (error instanceof PortalActionError) {
    return error.status >= 500
      ? intakeApiError("INTERNAL_ERROR", error.status)
      : intakeApiError("INTAKE_NOT_READY", error.status);
  }
  const safeEvent = /^intake\.documents\.[a-z_]+$/.test(event)
    ? event
    : "intake.documents.failure";
  console.error(JSON.stringify({ event: safeEvent, code: "UNEXPECTED" }));
  return intakeApiError("INTERNAL_ERROR", 503);
}

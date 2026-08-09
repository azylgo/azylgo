import type { IntakeDocumentErrorCode } from "./intake-documents";

export type IntakeDocumentClientErrorCode =
  | IntakeDocumentErrorCode
  | "REQUEST_TOO_LARGE"
  | "BAD_RESPONSE";

export class IntakeDocumentClientError extends Error {
  readonly code: IntakeDocumentClientErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: IntakeDocumentClientErrorCode, status: number, retryable: boolean) {
    super(code);
    this.name = "IntakeDocumentClientError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

const MAX_CLIENT_RESPONSE_BYTES = 65_536;

const CLIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  "AUTH_REQUIRED",
  "BAD_REQUEST",
  "CONFLICT",
  "EMAIL_NOT_VERIFIED",
  "FILE_EMPTY",
  "FILE_TOO_LARGE",
  "FORBIDDEN_ORIGIN",
  "INTAKE_NOT_READY",
  "INTEGRITY_CHECK_FAILED",
  "INTERNAL_ERROR",
  "NOT_FOUND",
  "PACKAGE_FILE_LIMIT",
  "PACKAGE_SIZE_LIMIT",
  "REQUEST_TOO_LARGE",
  "STALE_STATE",
  "STORAGE_UNAVAILABLE",
  "UNSUPPORTED_MEDIA_TYPE",
  "UPLOAD_CONFIGURATION_UNAVAILABLE",
  "UPLOAD_EXPIRED",
  "UPLOAD_INCOMPLETE",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isClientErrorCode(value: unknown): value is IntakeDocumentClientErrorCode {
  return typeof value === "string" && CLIENT_ERROR_CODES.has(value);
}

function fallbackCode(status: number): IntakeDocumentClientErrorCode {
  if (status === 401) return "AUTH_REQUIRED";
  if (status === 413) return "FILE_TOO_LARGE";
  if (status === 415) return "UNSUPPORTED_MEDIA_TYPE";
  return "BAD_RESPONSE";
}

function throwClientError(
  code: unknown,
  status: number,
  retryable: unknown,
): never {
  throw new IntakeDocumentClientError(
    isClientErrorCode(code) ? code : fallbackCode(status),
    status,
    retryable === true || status === 408 || status === 429 || status >= 500,
  );
}

export function parseIntakeDocumentApiText<T>(text: string, status: number): T {
  if (
    text.length > MAX_CLIENT_RESPONSE_BYTES
    || new TextEncoder().encode(text).byteLength > MAX_CLIENT_RESPONSE_BYTES
  ) {
    throw new IntakeDocumentClientError("BAD_RESPONSE", status, true);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new IntakeDocumentClientError(
      fallbackCode(status),
      status,
      status === 408 || status === 429 || status >= 500,
    );
  }

  if (!isRecord(parsed)) {
    throw new IntakeDocumentClientError("BAD_RESPONSE", status, status >= 500);
  }

  if (parsed.ok === true) {
    if (status < 200 || status >= 300 || !("data" in parsed)) {
      throw new IntakeDocumentClientError("BAD_RESPONSE", status, status >= 500);
    }
    return parsed.data as T;
  }

  if (parsed.ok === false) {
    if (status >= 200 && status < 300 || !isRecord(parsed.error)) {
      throw new IntakeDocumentClientError("BAD_RESPONSE", status, status >= 500);
    }
    throwClientError(parsed.error.code, status, parsed.error.retryable);
  }

  if (status >= 200 && status < 300
    || parsed.status !== status
    || typeof parsed.retryable !== "boolean") {
    throw new IntakeDocumentClientError("BAD_RESPONSE", status, status >= 500);
  }
  throwClientError(parsed.code, status, parsed.retryable);
}

async function boundedResponseText(response: Response, maxBytes = MAX_CLIENT_RESPONSE_BYTES) {
  if (!response.body) return "";
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel();
    throw new IntakeDocumentClientError("BAD_RESPONSE", response.status, true);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new IntakeDocumentClientError("BAD_RESPONSE", response.status, true);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export async function readIntakeDocumentApiResponse<T>(response: Response): Promise<T> {
  return parseIntakeDocumentApiText<T>(await boundedResponseText(response), response.status);
}

export function parseIntakeDocumentXhrResponse<T>(
  xhr: Pick<XMLHttpRequest, "status" | "responseText">,
) {
  return parseIntakeDocumentApiText<T>(xhr.responseText, xhr.status);
}

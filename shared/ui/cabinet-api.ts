import type {
  CabinetClientError,
  CabinetCommandPayload,
  CabinetErrorBody,
  CabinetSuccess,
  CabinetVersion,
} from "../contracts/cabinet";

const API_PREFIX = "/api/v2/";
const MAX_ERROR_BODY_CHARS = 32_768;

export class CabinetApiError extends Error implements CabinetClientError {
  readonly status: number;
  readonly code: string;
  readonly messageKey: string;
  readonly retryable: boolean;
  readonly requestId: string | null;
  readonly currentVersion: CabinetVersion | null;
  readonly fieldErrors: CabinetClientError["fieldErrors"];

  constructor(error: CabinetClientError) {
    super(error.code);
    this.name = "CabinetApiError";
    this.status = error.status;
    this.code = error.code;
    this.messageKey = error.messageKey;
    this.retryable = error.retryable;
    this.requestId = error.requestId;
    this.currentVersion = error.currentVersion;
    this.fieldErrors = error.fieldErrors;
  }
}

export type CabinetResponse<T> = CabinetSuccess<T> & {
  etag: CabinetVersion | null;
};

function assertCabinetEndpoint(endpoint: string) {
  if (!endpoint.startsWith(API_PREFIX) || endpoint.startsWith("//")) {
    throw new Error("CABINET_ENDPOINT_NOT_ALLOWED");
  }
}

function isVersion(value: string | null): value is CabinetVersion {
  return typeof value === "string" && /^rev-\d+$/.test(value);
}

function responseVersion(response: Response, bodyVersion?: CabinetVersion) {
  const etag = response.headers.get("etag")?.replace(/^W\//, "").replaceAll('"', "") ?? null;
  if (isVersion(etag)) return etag;
  return bodyVersion && isVersion(bodyVersion) ? bodyVersion : null;
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > MAX_ERROR_BODY_CHARS && !response.ok) return null;
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isErrorBody(value: unknown): value is CabinetErrorBody {
  if (!value || typeof value !== "object" || !("error" in value)) return false;
  const error = (value as { error?: unknown }).error;
  return Boolean(error && typeof error === "object" && "code" in error && "messageKey" in error);
}

function apiError(response: Response, body: unknown) {
  const error = isErrorBody(body) ? body.error : null;
  return new CabinetApiError({
    status: response.status,
    code: error?.code ?? (response.status === 409 ? "VERSION_CONFLICT" : "REQUEST_FAILED"),
    messageKey: error?.messageKey ?? "cabinet.request.failed",
    retryable: error?.retryable ?? response.status >= 500,
    requestId: error?.requestId ?? response.headers.get("x-request-id"),
    currentVersion: error?.currentVersion && isVersion(error.currentVersion)
      ? error.currentVersion
      : null,
    fieldErrors: Array.isArray(error?.fieldErrors) ? error.fieldErrors : [],
  });
}

function isSuccess<T>(value: unknown): value is CabinetSuccess<T> {
  return Boolean(
    value
    && typeof value === "object"
    && "data" in value
    && "meta" in value
    && typeof (value as { meta?: unknown }).meta === "object",
  );
}

async function send<T>(endpoint: string, init: RequestInit): Promise<CabinetResponse<T>> {
  assertCabinetEndpoint(endpoint);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...init.headers,
      },
    });
  } catch {
    throw new CabinetApiError({
      status: 0,
      code: "NETWORK_UNAVAILABLE",
      messageKey: "cabinet.network.unavailable",
      retryable: true,
      requestId: null,
      currentVersion: null,
      fieldErrors: [],
    });
  }
  const body = await parseJson(response);
  if (!response.ok) throw apiError(response, body);
  if (!isSuccess<T>(body)) {
    throw new CabinetApiError({
      status: response.status,
      code: "INVALID_RESPONSE",
      messageKey: "cabinet.response.invalid",
      retryable: true,
      requestId: response.headers.get("x-request-id"),
      currentVersion: null,
      fieldErrors: [],
    });
  }
  return { ...body, etag: responseVersion(response, body.meta.version) };
}

export function cabinetGet<T>(endpoint: string, signal?: AbortSignal) {
  return send<T>(endpoint, { method: "GET", signal });
}

export function cabinetCommand<T>(
  endpoint: string,
  payload: CabinetCommandPayload,
  options: { version?: CabinetVersion | null; idempotencyKey?: string; signal?: AbortSignal } = {},
) {
  const idempotencyKey = options.idempotencyKey ?? crypto.randomUUID();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "Idempotency-Key": idempotencyKey,
  };
  if (options.version) headers["If-Match"] = `"${options.version}"`;
  return send<T>(endpoint, {
    method: "POST",
    signal: options.signal,
    headers,
    body: JSON.stringify(payload),
  });
}

export function cabinetPatch<T>(
  endpoint: string,
  payload: Record<string, unknown>,
  version: CabinetVersion,
  idempotencyKey = crypto.randomUUID(),
) {
  return send<T>(endpoint, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      "Idempotency-Key": idempotencyKey,
      "If-Match": `"${version}"`,
    },
    body: JSON.stringify(payload),
  });
}

export function cabinetDelete<T>(
  endpoint: string,
  version: CabinetVersion,
  idempotencyKey = crypto.randomUUID(),
) {
  return send<T>(endpoint, {
    method: "DELETE",
    headers: {
      "Idempotency-Key": idempotencyKey,
      "If-Match": `"${version}"`,
    },
  });
}

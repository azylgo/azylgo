import type { CabinetCommandPayload, CabinetVersion } from "../../shared/contracts/cabinet";
import {
  CabinetApiError,
  cabinetCommand,
  cabinetGet,
  type CabinetResponse,
} from "../../shared/ui/cabinet-api";

const STAFF_API_PREFIXES = ["/api/v2/internal/", "/api/v2/work/"] as const;

function assertStaffEndpoint(endpoint: string) {
  if (!STAFF_API_PREFIXES.some((prefix) => endpoint.startsWith(prefix)) || endpoint.startsWith("//")) {
    throw new Error("STAFF_ENDPOINT_NOT_ALLOWED");
  }
}

export type StaffSession = {
  staffId: string;
  capabilities: string[];
};

export function staffGet<T>(endpoint: string, signal?: AbortSignal): Promise<CabinetResponse<T>> {
  assertStaffEndpoint(endpoint);
  return cabinetGet<T>(endpoint, signal);
}

export function staffCommand<T>(
  endpoint: string,
  payload: CabinetCommandPayload,
  options: { version?: CabinetVersion | null; idempotencyKey?: string; signal?: AbortSignal } = {},
) {
  assertStaffEndpoint(endpoint);
  return cabinetCommand<T>(endpoint, payload, options);
}

export function staffError(error: unknown) {
  return error instanceof CabinetApiError
    ? error
    : new CabinetApiError({
      status: 0,
      code: "REQUEST_FAILED",
      messageKey: "staff.request.failed",
      retryable: true,
      requestId: null,
      currentVersion: null,
      fieldErrors: [],
    });
}

export function isStaffBlocked(error: CabinetApiError) {
  return error.status === 401 || error.status === 403;
}

export function isStaffEndpointUnavailable(error: CabinetApiError) {
  return error.status === 404 || error.code === "NOT_FOUND" || error.code === "UNSUPPORTED_OPERATION";
}

export { CabinetApiError };

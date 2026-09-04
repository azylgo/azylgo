export type DossierErrorCode =
  | "AUTH_REQUIRED"
  | "BAD_REQUEST"
  | "BODY_TOO_LARGE"
  | "CAS_REQUIRED"
  | "CONFLICT"
  | "DOSSIER_LOCKED"
  | "FORBIDDEN"
  | "FORBIDDEN_ORIGIN"
  | "IDEMPOTENCY_CONFLICT"
  | "IDEMPOTENCY_IN_PROGRESS"
  | "IDEMPOTENCY_REQUIRED"
  | "INTEGRITY_CHECK_FAILED"
  | "INVALID_CONTENT_TYPE"
  | "LEGAL_SOURCE_TOO_LARGE"
  | "LEGAL_SOURCE_INVALID"
  | "CONFIRMED_SOURCES_REQUIRED"
  | "SOURCE_SET_TOO_LARGE"
  | "APPROVED_LEGAL_SOURCES_REQUIRED"
  | "SOURCE_INTEGRITY_FAILED"
  | "LEGAL_SOURCE_INTEGRITY_FAILED"
  | "NOT_FOUND"
  | "PRECONDITION_FAILED"
  | "QUALIFICATION_REQUIRED"
  | "STORAGE_UNAVAILABLE"
  | "UNSUPPORTED_OPERATION";

export class DossierError extends Error {
  constructor(
    readonly code: DossierErrorCode,
    message: string,
    readonly status = 400,
    readonly options: {
      currentVersion?: number;
      fieldErrors?: Readonly<Record<string, string>>;
      retryable?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "DossierError";
  }
}

export function asDossierError(error: unknown): DossierError {
  if (error instanceof DossierError) return error;
  return new DossierError(
    "STORAGE_UNAVAILABLE",
    "The dossier service is temporarily unavailable.",
    503,
    { retryable: true },
  );
}

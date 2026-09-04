export type CabinetVersion = `rev-${number}`;

export const GROUNDED_DRAFT_ERROR_CODES = Object.freeze([
  "LEGAL_SOURCE_TOO_LARGE",
  "LEGAL_SOURCE_INVALID",
  "CONFIRMED_SOURCES_REQUIRED",
  "SOURCE_SET_TOO_LARGE",
  "APPROVED_LEGAL_SOURCES_REQUIRED",
  "SOURCE_INTEGRITY_FAILED",
  "LEGAL_SOURCE_INTEGRITY_FAILED",
] as const);

export type GroundedDraftErrorCode = typeof GROUNDED_DRAFT_ERROR_CODES[number];

export type CabinetMeta = {
  requestId: string;
  version?: CabinetVersion;
  nextCursor?: string;
};

export type CabinetSuccess<T> = {
  data: T;
  meta: CabinetMeta;
};

export type CabinetFieldError = {
  field: string;
  messageKey: string;
};

export type CabinetErrorBody = {
  error: {
    code: string;
    messageKey: string;
    retryable: boolean;
    requestId: string;
    currentVersion?: CabinetVersion;
    fieldErrors?: CabinetFieldError[];
  };
};

export type CabinetCollection<T extends CabinetItem = CabinetItem> = {
  items: T[];
};

export type CabinetItem = {
  id: string;
  title?: string;
  name?: string;
  label?: string;
  summary?: string;
  description?: string;
  status?: string;
  kind?: string;
  type?: string;
  createdAt?: string;
  updatedAt?: string;
  dueAt?: string;
  revision?: number;
};

export type ApplicantDossierSummary = {
  dossier: {
    id: string;
    status: string;
    revision: number;
    createdAt: string;
    updatedAt: string;
  };
  subjects: CabinetItem[];
  counts: Record<string, number>;
};

export type CabinetCommandPayload = Record<string, unknown> & {
  action: string;
};

export type CabinetRequestState<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T; meta: CabinetMeta; etag: CabinetVersion | null }
  | { kind: "empty"; meta: CabinetMeta; etag: CabinetVersion | null }
  | { kind: "blocked"; error: CabinetClientError }
  | { kind: "conflict"; error: CabinetClientError }
  | { kind: "error"; error: CabinetClientError };

export type CabinetClientError = {
  status: number;
  code: string;
  messageKey: string;
  retryable: boolean;
  requestId: string | null;
  currentVersion: CabinetVersion | null;
  fieldErrors: CabinetFieldError[];
};

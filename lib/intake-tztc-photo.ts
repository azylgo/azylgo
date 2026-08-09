import {
  intakeDocumentContentTypesMatch,
  sniffIntakeDocumentContentType,
  type IntakeDocumentContentType,
} from "./intake-documents";
import {
  validateIntakeR1,
  type IntakeR1State,
} from "./intake-r1";

export const INTAKE_TZTC_PHOTO_MAX_BYTES = 16 * 1024 * 1024;
export const INTAKE_TZTC_PHOTO_PRESIGN_SECONDS = 15 * 60;
export const INTAKE_TZTC_PHOTO_PURGE_GRACE_SECONDS = 60;
export const INTAKE_TZTC_PHOTO_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

export function intakeTztcPhotoPurgeDueAt(authorizationExpiresAt: string, now = new Date()) {
  const normalized = authorizationExpiresAt.includes("T")
    ? authorizationExpiresAt
    : authorizationExpiresAt.replace(" ", "T") + "Z";
  const expiresAt = Date.parse(normalized);
  if (!Number.isFinite(expiresAt) || !Number.isFinite(now.getTime())) {
    throw new IntakeTztcPhotoError("STORAGE_UNAVAILABLE", 503, true);
  }
  return new Date(
    Math.max(expiresAt, now.getTime()) + INTAKE_TZTC_PHOTO_PURGE_GRACE_SECONDS * 1000,
  ).toISOString();
}

export type IntakeTztcPhotoContentType = (typeof INTAKE_TZTC_PHOTO_CONTENT_TYPES)[number];
export type IntakeTztcPhotoStatus =
  | "RESERVED"
  | "UPLOADED"
  | "PROCESSING"
  | "CONFIRMED_PURGE_PENDING"
  | "CONFIRMED"
  | "CANCEL_PURGE_PENDING"
  | "CANCELLED"
  | "FAILED";
export type IntakeTztcPhotoPurgeStatus = "NONE" | "PENDING" | "PURGED";
export type IntakeTztcLegalField =
  | "givenNames"
  | "familyName"
  | "birthDate"
  | "tztcNumber"
  | "tztcIssuedAt"
  | "tztcExpiresAt";

export const INTAKE_TZTC_LEGAL_FIELDS: readonly IntakeTztcLegalField[] = [
  "givenNames",
  "familyName",
  "birthDate",
  "tztcNumber",
  "tztcIssuedAt",
  "tztcExpiresAt",
] as const;

const CONTENT_TYPE_SET = new Set<string>(INTAKE_TZTC_PHOTO_CONTENT_TYPES);
const SAFE_OPAQUE_ID = /^[A-Za-z0-9_-]{8,96}$/;

export class IntakeTztcPhotoError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
    readonly retryable = false,
    readonly current?: unknown,
  ) {
    super(code);
    this.name = "IntakeTztcPhotoError";
  }
}

export function requireIntakeTztcOpaqueId(value: unknown, label = "id") {
  if (typeof value !== "string" || !SAFE_OPAQUE_ID.test(value)) {
    throw new IntakeTztcPhotoError(`INVALID_${label.toUpperCase().replace(/\W+/g, "_")}`);
  }
  return value;
}

export function requireIntakeTztcVersion(value: unknown, label = "version") {
  if (!Number.isSafeInteger(value) || Number(value) < 1) {
    throw new IntakeTztcPhotoError(`INVALID_${label.toUpperCase().replace(/\W+/g, "_")}`);
  }
  return Number(value);
}

export function normalizeIntakeTztcPhotoContentType(value: unknown): IntakeTztcPhotoContentType {
  if (typeof value !== "string") throw new IntakeTztcPhotoError("UNSUPPORTED_PHOTO_TYPE", 415);
  const normalized = value.split(";", 1)[0].trim().toLowerCase();
  const canonical = normalized === "image/jpg" ? "image/jpeg" : normalized;
  if (!CONTENT_TYPE_SET.has(canonical)) {
    throw new IntakeTztcPhotoError("UNSUPPORTED_PHOTO_TYPE", 415);
  }
  return canonical as IntakeTztcPhotoContentType;
}

export function validateIntakeTztcPhotoUpload(value: {
  contentType: unknown;
  sizeBytes: unknown;
}) {
  const contentType = normalizeIntakeTztcPhotoContentType(value.contentType);
  if (!Number.isSafeInteger(value.sizeBytes) || Number(value.sizeBytes) < 1) {
    throw new IntakeTztcPhotoError("INVALID_PHOTO_SIZE");
  }
  const sizeBytes = Number(value.sizeBytes);
  if (sizeBytes > INTAKE_TZTC_PHOTO_MAX_BYTES) {
    throw new IntakeTztcPhotoError("PHOTO_TOO_LARGE", 413);
  }
  return { contentType, sizeBytes };
}

export function verifyIntakeTztcPhotoMagic(
  bytes: Uint8Array,
  expected: IntakeTztcPhotoContentType,
) {
  const detected = sniffIntakeDocumentContentType(bytes);
  if (
    !detected
    || !CONTENT_TYPE_SET.has(detected)
    || !intakeDocumentContentTypesMatch(expected, detected as IntakeDocumentContentType)
  ) {
    throw new IntakeTztcPhotoError("PHOTO_INTEGRITY_FAILED", 415);
  }
  return detected as IntakeTztcPhotoContentType;
}

export function assertIntakeTztcPhotoBranch(state: IntakeR1State, expectedVersion: number) {
  if (state.version !== expectedVersion) {
    throw new IntakeTztcPhotoError("VERSION_CONFLICT", 409, false, state);
  }
  if (state.status !== "draft") {
    throw new IntakeTztcPhotoError("INTAKE_ALREADY_SUBMITTED", 409, false, state);
  }
  if (state.input.location === "detention") {
    throw new IntakeTztcPhotoError("DETENTION_PHOTO_FORBIDDEN", 403, false, state);
  }
  if (state.input.location !== "liberty" || state.input.identityMethod !== "photo") {
    throw new IntakeTztcPhotoError("PHOTO_BRANCH_REQUIRED", 409, false, state);
  }
  return state;
}

type TztcCandidate = {
  value: string | null;
  confidenceBps: number | null;
  requiresReview: true;
};

export type IntakeTztcFieldCandidates = Record<IntakeTztcLegalField, TztcCandidate>;

function emptyCandidate(): TztcCandidate {
  return { value: null, confidenceBps: null, requiresReview: true };
}

function escapedLabels(labels: readonly string[]) {
  return labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
}

function labelledValue(text: string, labels: readonly string[], maxLength: number) {
  const pattern = escapedLabels(labels);
  const inline = new RegExp(
    `(?:^|\\n)[ \\t]*(?:${pattern})[ \\t]*(?:[:\\-]|\\.{2,})?[ \\t]*([^\\n]{1,${maxLength}})`,
    "iu",
  ).exec(text)?.[1];
  const following = new RegExp(
    `(?:^|\\n)[ \\t]*(?:${pattern})[ \\t]*(?:[:\\-]|\\.{2,})?[ \\t]*\\n[ \\t]*([^\\n]{1,${maxLength}})`,
    "iu",
  ).exec(text)?.[1];
  const value = (inline || following || "").replace(/\s+/g, " ").trim();
  return value && value.length <= maxLength ? value : null;
}

function normalizedDate(value: string | null) {
  if (!value) return null;
  const compact = value.trim();
  let year: number;
  let month: number;
  let day: number;
  const iso = /^(\d{4})[-/.](\d{2})[-/.](\d{2})$/.exec(compact);
  const european = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(compact);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (european) {
    year = Number(european[3]);
    month = Number(european[2]);
    day = Number(european[1]);
  } else {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900
    || year > 2200
    || date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function candidate(value: string | null, confidenceBps: number | null): TztcCandidate {
  return value
    ? { value, confidenceBps, requiresReview: true }
    : emptyCandidate();
}

export function extractIntakeTztcFieldCandidates(
  text: string,
  confidenceBps: number | null,
): IntakeTztcFieldCandidates {
  const normalized = text.replace(/\r\n?/g, "\n").normalize("NFC");
  const givenNames = labelledValue(normalized, [
    "IMIĘ / IMIONA", "IMIĘ", "IMIONA", "GIVEN NAMES", "GIVEN NAME", "FIRST NAMES", "FIRST NAME",
  ], 160);
  const familyName = labelledValue(normalized, [
    "NAZWISKO", "SURNAME", "FAMILY NAME", "LAST NAME",
  ], 160);
  const birthDate = normalizedDate(labelledValue(normalized, [
    "DATA URODZENIA", "DATE OF BIRTH", "DOB",
  ], 32));
  const tztcNumber = labelledValue(normalized, [
    "NUMER ZAŚWIADCZENIA", "NUMER DOKUMENTU", "NR ZAŚWIADCZENIA", "NR DOKUMENTU",
    "DOCUMENT NUMBER", "DOCUMENT NO", "CERTIFICATE NUMBER", "CERTIFICATE NO",
  ], 80);
  const tztcIssuedAt = normalizedDate(labelledValue(normalized, [
    "DATA WYDANIA", "DATE OF ISSUE", "ISSUED ON",
  ], 32));
  const tztcExpiresAt = normalizedDate(labelledValue(normalized, [
    "TERMIN WAŻNOŚCI", "WAŻNY DO", "DATE OF EXPIRY", "EXPIRY DATE", "VALID UNTIL",
  ], 32));

  return {
    givenNames: candidate(givenNames, confidenceBps),
    familyName: candidate(familyName, confidenceBps),
    birthDate: candidate(birthDate, confidenceBps),
    tztcNumber: candidate(tztcNumber, confidenceBps),
    tztcIssuedAt: candidate(tztcIssuedAt, confidenceBps),
    tztcExpiresAt: candidate(tztcExpiresAt, confidenceBps),
  };
}

export function emptyIntakeTztcFieldCandidates(): IntakeTztcFieldCandidates {
  return {
    givenNames: emptyCandidate(),
    familyName: emptyCandidate(),
    birthDate: emptyCandidate(),
    tztcNumber: emptyCandidate(),
    tztcIssuedAt: emptyCandidate(),
    tztcExpiresAt: emptyCandidate(),
  };
}

export function assertConfirmedIntakeTztcFields(state: IntakeR1State) {
  const legalIssues = new Set(INTAKE_TZTC_LEGAL_FIELDS);
  const incomplete = validateIntakeR1(state.input).issues.some((item) => (
    legalIssues.has(item.field as IntakeTztcLegalField)
  ));
  if (
    incomplete
    || INTAKE_TZTC_LEGAL_FIELDS.some((field) => !state.input[field].trim())
  ) {
    throw new IntakeTztcPhotoError("TZTC_FIELDS_NOT_CONFIRMED", 409, false, state);
  }
  return state;
}

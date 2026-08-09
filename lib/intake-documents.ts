export const INTAKE_DOCUMENT_MAX_BYTES = 128_000_000;
export const INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE = 100;
export const INTAKE_DOCUMENT_MAX_PACKAGE_BYTES = 2_000_000_000;
export const INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES = 16 * 1024 * 1024;
export const INTAKE_DOCUMENT_PART_BYTES = 8 * 1024 * 1024;
export const INTAKE_DOCUMENT_REVIEW_TARGET_HOURS = 24;
export const INTAKE_DOCUMENT_PRESIGN_SECONDS = 15 * 60;
export const INTAKE_DOCUMENT_RESERVATION_HOURS = 24;
export const INTAKE_DOCUMENT_MAX_PARTS = Math.ceil(
  INTAKE_DOCUMENT_MAX_BYTES / INTAKE_DOCUMENT_PART_BYTES,
);

export const INTAKE_DOCUMENT_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

export type IntakeDocumentContentType = (typeof INTAKE_DOCUMENT_CONTENT_TYPES)[number];
export type IntakeDocumentTransport = "direct_put" | "direct_multipart" | "worker_multipart";
export type IntakeDocumentUploadStatus =
  | "initializing"
  | "uploading"
  | "stored"
  | "failed"
  | "cancelled";
export type IntakeDocumentPackageStatus = "draft" | "submitted";
export type IntakeDocumentCaseStatus = "collecting" | "waiting";

export type IntakeDocumentErrorCode =
  | "BAD_REQUEST"
  | "FORBIDDEN_ORIGIN"
  | "AUTH_REQUIRED"
  | "EMAIL_NOT_VERIFIED"
  | "INTAKE_NOT_READY"
  | "NOT_FOUND"
  | "CONFLICT"
  | "STALE_STATE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "FILE_EMPTY"
  | "FILE_TOO_LARGE"
  | "PACKAGE_FILE_LIMIT"
  | "PACKAGE_SIZE_LIMIT"
  | "UPLOAD_EXPIRED"
  | "UPLOAD_INCOMPLETE"
  | "UPLOAD_CONFIGURATION_UNAVAILABLE"
  | "STORAGE_UNAVAILABLE"
  | "INTEGRITY_CHECK_FAILED"
  | "INTERNAL_ERROR";

export class IntakeDocumentError extends Error {
  readonly code: IntakeDocumentErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(
    code: IntakeDocumentErrorCode,
    message: string,
    status = 400,
    retryable = false,
  ) {
    super(message);
    this.name = "IntakeDocumentError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export type IntakeDocumentUploadMetadata = {
  originalFilename: string;
  contentType: IntakeDocumentContentType;
  sizeBytes: number;
};

const CONTENT_TYPE_SET = new Set<string>(INTAKE_DOCUMENT_CONTENT_TYPES);
const EXTENSION_CONTENT_TYPES: Readonly<Record<string, IntakeDocumentContentType>> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
};
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx"]);
const HEIF_BRANDS = new Set(["mif1", "msf1"]);

function extension(value: string) {
  const match = /\.[a-z0-9]{2,8}$/i.exec(value.trim());
  return match?.[0].toLowerCase() ?? "";
}

export function safeIntakeDocumentFilename(value: string) {
  const normalized = value
    .normalize("NFKC")
    .replace(/[\\/\u0000-\u001F\u007F]/g, "_")
    .trim()
    .slice(0, 160);
  return normalized || "dokument";
}

export function normalizeIntakeDocumentContentType(
  originalFilename: string,
  declaredContentType: string,
): IntakeDocumentContentType | null {
  const normalized = declaredContentType.trim().toLowerCase().split(";", 1)[0];
  if (normalized === "image/jpg") return "image/jpeg";
  if (CONTENT_TYPE_SET.has(normalized)) return normalized as IntakeDocumentContentType;
  if (!normalized || normalized === "application/octet-stream") {
    return EXTENSION_CONTENT_TYPES[extension(originalFilename)] ?? null;
  }
  return null;
}

export function validateIntakeDocumentUploadMetadata(input: {
  originalFilename: unknown;
  contentType: unknown;
  sizeBytes: unknown;
}): IntakeDocumentUploadMetadata {
  const originalFilename = typeof input.originalFilename === "string"
    ? safeIntakeDocumentFilename(input.originalFilename)
    : "";
  const declaredContentType = typeof input.contentType === "string" ? input.contentType : "";
  const sizeBytes = typeof input.sizeBytes === "number" ? input.sizeBytes : Number(input.sizeBytes);

  if (!originalFilename) {
    throw new IntakeDocumentError("BAD_REQUEST", "A file name is required.");
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new IntakeDocumentError("FILE_EMPTY", "Wybrany plik jest pusty.");
  }
  if (sizeBytes > INTAKE_DOCUMENT_MAX_BYTES) {
    throw new IntakeDocumentError(
      "FILE_TOO_LARGE",
      "A file may be at most 128 MB.",
      413,
    );
  }
  const contentType = normalizeIntakeDocumentContentType(originalFilename, declaredContentType);
  if (!contentType) {
    throw new IntakeDocumentError(
      "UNSUPPORTED_MEDIA_TYPE",
      "Only PDF, JPEG, PNG, WebP, HEIC, and HEIF files are supported.",
      415,
    );
  }
  return { originalFilename, contentType, sizeBytes };
}

export function intakeDocumentPartCount(sizeBytes: number, partBytes = INTAKE_DOCUMENT_PART_BYTES) {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > INTAKE_DOCUMENT_MAX_BYTES) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid file size.");
  }
  if (!Number.isSafeInteger(partBytes) || partBytes < 5 * 1024 * 1024) {
    throw new IntakeDocumentError("INTERNAL_ERROR", "Invalid upload part configuration.", 500);
  }
  return Math.ceil(sizeBytes / partBytes);
}

export function intakeDocumentPartSize(
  sizeBytes: number,
  partNumber: number,
  partBytes = INTAKE_DOCUMENT_PART_BYTES,
) {
  const count = intakeDocumentPartCount(sizeBytes, partBytes);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid upload part number.");
  }
  return partNumber === count ? sizeBytes - partBytes * (count - 1) : partBytes;
}

export function preferredIntakeDocumentTransport(
  sizeBytes: number,
  directUploadAvailable: boolean,
): IntakeDocumentTransport {
  if (!directUploadAvailable) return "worker_multipart";
  return sizeBytes <= INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES
    ? "direct_put"
    : "direct_multipart";
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
  if (bytes.byteLength < offset + length) return "";
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

export function sniffIntakeDocumentContentType(bytes: Uint8Array): IntakeDocumentContentType | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46])
    && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4).toLowerCase();
    if (HEIC_BRANDS.has(brand)) return "image/heic";
    if (HEIF_BRANDS.has(brand)) return "image/heif";
  }
  return null;
}

export function intakeDocumentContentTypesMatch(
  expected: IntakeDocumentContentType,
  detected: IntakeDocumentContentType,
) {
  if (expected === detected) return true;
  return (expected === "image/heic" || expected === "image/heif")
    && (detected === "image/heic" || detected === "image/heif");
}

export function normalizeIntakeDocumentEtag(value: string) {
  const normalized = value.trim().replace(/^W\//i, "").replace(/^"|"$/g, "");
  if (!/^[a-f0-9]{32}$/i.test(normalized)) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid upload part confirmation.");
  }
  return normalized.toLowerCase();
}

export function isIntakeDocumentOpaqueId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{8,96}$/.test(value);
}

export function requireIntakeDocumentOpaqueId(value: unknown, label = "identyfikator") {
  if (!isIntakeDocumentOpaqueId(value)) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid " + label + ".");
  }
  return value;
}

export function requireIntakeDocumentRequestId(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9-]{16,64}$/i.test(value)) {
    throw new IntakeDocumentError("BAD_REQUEST", "Invalid operation identifier.");
  }
  return value.toLowerCase();
}

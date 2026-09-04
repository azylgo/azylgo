import { isAzylGoLocale, type AzylGoLocale } from "./azylgo-locale";

export const INTAKE_PROCESSING_PROTOCOL_VERSION = 1;
export const INTAKE_PROCESSING_MAX_IMAGE_PIXELS = 200_000_000;
export const INTAKE_PROCESSING_MAX_PDF_PAGES = 2_000;
export const INTAKE_PROCESSING_LOW_CONFIDENCE_BPS = 7_000;
export const INTAKE_PROCESSING_MAX_RUNS = 3;
export const INTAKE_PROCESSING_RENDER_DPI = 300;
export const INTAKE_PROCESSING_MALWARE_PURGE_HOURS = 24;
export const INTAKE_PROCESSING_PAGE_TIMEOUT_SECONDS = 180;
export const INTAKE_PROCESSING_JOB_TIMEOUT_SECONDS = 45 * 60;
export const INTAKE_PROCESSING_MAX_PAGE_RESULT_BYTES = 512 * 1024;
export const INTAKE_PROCESSING_MAX_FINISH_BYTES = 4 * 1024;

export const INTAKE_PROCESSING_OCR_PACKS = [
  "pol", "eng", "ukr", "rus", "bel", "fra", "ara", "fas", "pus", "urd", "som", "amh",
] as const;

export type IntakeProcessingOcrPack = (typeof INTAKE_PROCESSING_OCR_PACKS)[number];
export type IntakeProcessingJobStatus =
  | "QUEUED"
  | "PROCESSING"
  | "AUTO_COMPLETE"
  | "AUTO_PARTIAL"
  | "AUTO_FAILED"
  | "MANUAL_REQUIRED"
  | "CANCELLED";
export type IntakeProcessingTerminalStatus = Extract<
  IntakeProcessingJobStatus,
  "AUTO_COMPLETE" | "AUTO_PARTIAL" | "AUTO_FAILED" | "MANUAL_REQUIRED" | "CANCELLED"
>;
export type IntakeProcessingRunStatus =
  | "STARTED"
  | "AUTO_COMPLETE"
  | "AUTO_PARTIAL"
  | "AUTO_FAILED"
  | "MANUAL_REQUIRED"
  | "CANCELLED";
export type IntakeProcessingPageStatus =
  | "EMBEDDED_TEXT"
  | "OCR_PRIMARY"
  | "OCR_LANGUAGE_RETRY"
  | "EMPTY"
  | "FAILED";
export type IntakeProcessingFailureCode =
  | "NONE"
  | "PASSWORD_PROTECTED"
  | "MALWARE_DETECTED"
  | "ARCHIVE_REJECTED"
  | "ACTIVE_PDF_CONTENT"
  | "IMAGE_PIXEL_LIMIT"
  | "PDF_PAGE_LIMIT"
  | "PAGE_TIMEOUT"
  | "JOB_TIMEOUT"
  | "SOURCE_WITHDRAWN"
  | "SOURCE_UNAVAILABLE"
  | "UNSUPPORTED_CONTENT"
  | "EMPTY_EXTRACTION"
  | "LOW_CONFIDENCE"
  | "ENCRYPTION_KEY_UNAVAILABLE"
  | "PROCESSOR_UNAVAILABLE"
  | "PROCESSOR_ERROR";

const OCR_PACK_SET = new Set<string>(INTAKE_PROCESSING_OCR_PACKS);
const TERMINAL_STATUS_SET = new Set<string>([
  "AUTO_COMPLETE", "AUTO_PARTIAL", "AUTO_FAILED", "MANUAL_REQUIRED", "CANCELLED",
]);
const PAGE_STATUS_SET = new Set<string>([
  "EMBEDDED_TEXT", "OCR_PRIMARY", "OCR_LANGUAGE_RETRY", "EMPTY", "FAILED",
]);
const FAILURE_CODE_SET = new Set<string>([
  "NONE", "PASSWORD_PROTECTED", "MALWARE_DETECTED", "ARCHIVE_REJECTED",
  "ACTIVE_PDF_CONTENT", "IMAGE_PIXEL_LIMIT", "PDF_PAGE_LIMIT", "PAGE_TIMEOUT",
  "JOB_TIMEOUT", "SOURCE_WITHDRAWN", "SOURCE_UNAVAILABLE", "UNSUPPORTED_CONTENT",
  "EMPTY_EXTRACTION", "LOW_CONFIDENCE", "ENCRYPTION_KEY_UNAVAILABLE",
  "PROCESSOR_UNAVAILABLE", "PROCESSOR_ERROR",
]);
const SAFE_ID = /^[A-Za-z0-9_-]{8,96}$/;
const SAFE_ENGINE = /^[A-Za-z0-9._+-]{1,64}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;

const OCR_PACK_BY_LOCALE: Readonly<Record<AzylGoLocale, IntakeProcessingOcrPack>> = {
  pl: "pol",
  en: "eng",
  uk: "ukr",
  ru: "rus",
  be: "bel",
  fr: "fra",
  ar: "ara",
  "fa-AF": "fas",
  "fa-IR": "fas",
  ps: "pus",
  ur: "urd",
  so: "som",
  am: "amh",
};

export class IntakeProcessingContractError extends Error {
  constructor(readonly code: "INVALID_REQUEST" | "PAYLOAD_TOO_LARGE" | "UNAUTHORIZED") {
    super(code);
    this.name = "IntakeProcessingContractError";
  }
}

export type IntakeProcessingPageCandidate = {
  jobId: string;
  runId: string;
  pageNumber: number;
  status: IntakeProcessingPageStatus;
  text: string;
  confidenceBps: number | null;
  language: IntakeProcessingOcrPack | null;
  engine: string;
  checksumSha256: string;
  boxes: Array<{ x: number; y: number; width: number; height: number; textOffset: number; textLength: number }>;
};

export type IntakeProcessingFinish = {
  jobId: string;
  runId: string;
  outcome: Exclude<IntakeProcessingTerminalStatus, "CANCELLED">;
  failureCode: IntakeProcessingFailureCode;
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]) {
  const allowedSet = new Set(allowed);
  if (Object.keys(value).some((key) => !allowedSet.has(key))) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
}

function opaqueId(value: unknown) {
  if (typeof value !== "string" || !SAFE_ID.test(value)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return value;
}

function finiteInteger(value: unknown, minimum: number, maximum: number) {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return value as number;
}

export function isIntakeProcessingTerminalStatus(
  value: string,
): value is IntakeProcessingTerminalStatus {
  return TERMINAL_STATUS_SET.has(value);
}

export function intakeProcessingOcrPlan(locale: unknown) {
  const safeLocale: AzylGoLocale = isAzylGoLocale(locale) ? locale : "en";
  const retryPack = OCR_PACK_BY_LOCALE[safeLocale];
  const retry = retryPack === "pol" || retryPack === "eng"
    ? (["pol", "eng"] as const)
    : (["pol", retryPack] as const);
  return {
    locale: safeLocale,
    primary: ["pol", "eng"] as const,
    retry,
  };
}

export function parseIntakeProcessingWake(value: unknown) {
  const input = record(value);
  exactKeys(input, ["protocolVersion", "jobId"]);
  if (input.protocolVersion !== INTAKE_PROCESSING_PROTOCOL_VERSION) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return { protocolVersion: INTAKE_PROCESSING_PROTOCOL_VERSION, jobId: opaqueId(input.jobId) };
}

export function intakeProcessingRenderStorageKey(jobId: string, runId: string, pageNumber: number) {
  if (!SAFE_ID.test(jobId) || !SAFE_ID.test(runId)
    || !Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > INTAKE_PROCESSING_MAX_PDF_PAGES) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return `intake-processing-renders/${jobId}/${runId}/page-${pageNumber}.render`;
}
export function isExactIntakeProcessingSchedulerArmPayload(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).length === 3
    && input.code === "ARMED"
    && input.jurisdiction === "eu"
    && input.alarmScheduled === true;
}


function parseBox(value: unknown) {
  const box = record(value);
  exactKeys(box, ["x", "y", "width", "height", "textOffset", "textLength"]);
  return {
    x: finiteInteger(box.x, 0, 1_000_000),
    y: finiteInteger(box.y, 0, 1_000_000),
    width: finiteInteger(box.width, 0, 1_000_000),
    height: finiteInteger(box.height, 0, 1_000_000),
    textOffset: finiteInteger(box.textOffset, 0, 256_000),
    textLength: finiteInteger(box.textLength, 0, 256_000),
  };
}

export function parseIntakeProcessingPageCandidate(
  value: unknown,
): IntakeProcessingPageCandidate {
  const input = record(value);
  exactKeys(input, [
    "jobId", "runId", "pageNumber", "status", "text", "confidenceBps",
    "language", "engine", "checksumSha256", "boxes",
  ]);
  if (typeof input.status !== "string" || !PAGE_STATUS_SET.has(input.status)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  const text = input.text;
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > 256_000) {
    throw new IntakeProcessingContractError("PAYLOAD_TOO_LARGE");
  }
  const confidenceBps = input.confidenceBps === null
    ? null
    : finiteInteger(input.confidenceBps, 0, 10_000);
  const language = input.language === null
    ? null
    : typeof input.language === "string" && OCR_PACK_SET.has(input.language)
      ? input.language as IntakeProcessingOcrPack
      : null;
  if (input.language !== null && language === null) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if (typeof input.engine !== "string" || !SAFE_ENGINE.test(input.engine)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if (typeof input.checksumSha256 !== "string" || !SHA256_HEX.test(input.checksumSha256)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if (!Array.isArray(input.boxes) || input.boxes.length > 10_000) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  const boxes = input.boxes.map(parseBox);
  if (boxes.some((box) => box.textOffset + box.textLength > text.length)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if ((input.status === "EMPTY" || input.status === "FAILED") && text !== "") {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return {
    jobId: opaqueId(input.jobId),
    runId: opaqueId(input.runId),
    pageNumber: finiteInteger(input.pageNumber, 1, INTAKE_PROCESSING_MAX_PDF_PAGES),
    status: input.status as IntakeProcessingPageStatus,
    text,
    confidenceBps,
    language,
    engine: input.engine,
    checksumSha256: input.checksumSha256,
    boxes,
  };
}

export function parseIntakeProcessingFinish(value: unknown): IntakeProcessingFinish {
  const input = record(value);
  exactKeys(input, ["jobId", "runId", "outcome", "failureCode"]);
  if (
    typeof input.outcome !== "string"
    || !isIntakeProcessingTerminalStatus(input.outcome)
    || input.outcome === "CANCELLED"
  ) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if (typeof input.failureCode !== "string" || !FAILURE_CODE_SET.has(input.failureCode)) {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if (input.outcome === "AUTO_COMPLETE" && input.failureCode !== "NONE") {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  if (input.outcome !== "AUTO_COMPLETE" && input.failureCode === "NONE") {
    throw new IntakeProcessingContractError("INVALID_REQUEST");
  }
  return {
    jobId: opaqueId(input.jobId),
    runId: opaqueId(input.runId),
    outcome: input.outcome,
    failureCode: input.failureCode as IntakeProcessingFailureCode,
  };
}

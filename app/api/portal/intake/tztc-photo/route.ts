import { IntakeProcessingStorageError } from "../../../../../db/intake-processing";
import { IntakeR1StorageError } from "../../../../../db/intake-r1";
import { intakeProcessingLocaleForRequest } from "../../../../../lib/intake-processing-service";
import {
  IntakeTztcPhotoError,
  INTAKE_TZTC_LEGAL_FIELDS,
  INTAKE_TZTC_PHOTO_CONTENT_TYPES,
  INTAKE_TZTC_PHOTO_MAX_BYTES,
} from "../../../../../lib/intake-tztc-photo";
import {
  cancelIntakeTztcPhotoCapture,
  completeIntakeTztcPhotoUpload,
  confirmIntakeTztcPhotoCapture,
  createIntakeTztcPhotoUpload,
  getIntakeTztcPhotoCapture,
  retryIntakeTztcPhotoProcessing,
} from "../../../../../lib/intake-tztc-photo-storage";
import { getPortalUser, type PortalUser } from "../../../../../lib/portal-auth";

export const dynamic = "force-dynamic";
const MAX_REQUEST_BYTES = 12_288;
const PRIVATE_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
} as const;
const PROBLEM_HEADERS = {
  ...PRIVATE_HEADERS,
  "content-type": "application/problem+json; charset=utf-8",
} as const;

function success(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: PRIVATE_HEADERS,
  });
}

function problem(code: string, status: number, retryable = false) {
  return new Response(JSON.stringify({
    type: "about:blank",
    title: status >= 500 ? "Service temporarily unavailable" : "Request could not be completed",
    status,
    code,
    retryable,
  }), { status, headers: PROBLEM_HEADERS });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin
    && (!fetchSite || fetchSite === "same-origin");
}

async function user(): Promise<PortalUser> {
  const current = await getPortalUser();
  if (!current) throw new IntakeTztcPhotoError("AUTH_REQUIRED", 401);
  if (!current.emailVerified) throw new IntakeTztcPhotoError("EMAIL_NOT_VERIFIED", 403);
  return current;
}

async function boundedJson(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new IntakeTztcPhotoError("JSON_REQUIRED", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
    throw new IntakeTztcPhotoError("REQUEST_TOO_LARGE", 413);
  }
  if (!request.body) throw new IntakeTztcPhotoError("INVALID_JSON");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new IntakeTztcPhotoError("REQUEST_TOO_LARGE", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new IntakeTztcPhotoError("INVALID_JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IntakeTztcPhotoError("INVALID_JSON");
  }
  return parsed as Record<string, unknown>;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function integer(value: unknown) {
  return Number.isSafeInteger(value) ? Number(value) : 0;
}

function handled(error: unknown) {
  if (error instanceof IntakeTztcPhotoError) {
    return problem(error.code, error.status, error.retryable);
  }
  if (error instanceof IntakeR1StorageError) {
    const status = error.status >= 400 && error.status < 600 ? error.status : 503;
    return problem(error.code === "VERSION_CONFLICT" ? error.code : "INTAKE_NOT_READY", status, status >= 500);
  }
  if (error instanceof IntakeProcessingStorageError) {
    const conflict = error.code === "SOURCE_CONFLICT";
    return problem(conflict ? "SOURCE_CONFLICT" : "PROCESSING_UNAVAILABLE", conflict ? 409 : 503, !conflict);
  }
  console.error(JSON.stringify({ event: "intake.tztc_photo.unexpected", code: "UNEXPECTED" }));
  return problem("TZTC_CAPTURE_UNAVAILABLE", 503, true);
}

export async function GET(request: Request) {
  try {
    const captureId = new URL(request.url).searchParams.get("captureId") ?? "";
    return success(await getIntakeTztcPhotoCapture(await user(), captureId));
  } catch (error) {
    return handled(error);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return problem("FORBIDDEN_ORIGIN", 403);
  try {
    const current = await user();
    const payload = await boundedJson(request);
    const action = text(payload.action);
    const expectedIntakeVersion = integer(payload.expectedIntakeVersion);
    if (action === "init") {
      return success(await createIntakeTztcPhotoUpload({
        user: current,
        expectedIntakeVersion,
        requestId: text(payload.requestId),
        contentType: payload.contentType,
        sizeBytes: payload.sizeBytes,
      }), 201);
    }
    const common = {
      user: current,
      captureId: text(payload.captureId),
      expectedCaptureVersion: integer(payload.expectedCaptureVersion),
      expectedIntakeVersion,
      mutationId: text(payload.mutationId),
    };
    if (action === "complete") {
      return success(await completeIntakeTztcPhotoUpload({
        ...common,
        preferredLocale: await intakeProcessingLocaleForRequest(request),
      }), 202);
    }
    if (action === "retry") {
      return success(await retryIntakeTztcPhotoProcessing({
        ...common,
        preferredLocale: await intakeProcessingLocaleForRequest(request),
      }), 202);
    }
    if (action === "confirm") {
      const reviewedFields = Array.isArray(payload.reviewedFields)
        ? payload.reviewedFields.filter((field): field is string => typeof field === "string")
        : [];
      return success(await confirmIntakeTztcPhotoCapture({
        ...common,
        reviewedFields,
      }), 202);
    }
    if (action === "cancel") {
      return success(await cancelIntakeTztcPhotoCapture(common), 202);
    }
    throw new IntakeTztcPhotoError("UNKNOWN_ACTION", 404);
  } catch (error) {
    return handled(error);
  }
}

export async function OPTIONS() {
  return problem("METHOD_NOT_ALLOWED", 405);
}

export const tztcPhotoCaptureContract = {
  acceptedContentTypes: INTAKE_TZTC_PHOTO_CONTENT_TYPES,
  maxBytes: INTAKE_TZTC_PHOTO_MAX_BYTES,
  reviewedFields: INTAKE_TZTC_LEGAL_FIELDS,
  transport: "direct_private_eu_r2",
} as const;

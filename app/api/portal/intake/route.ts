import { NextResponse } from "next/server";
import {
  correctIntakeR1Situation,
  getIntakeR1State,
  saveIntakeR1Draft,
  submitIntakeR1Draft,
  summarizeIntakeR1Draft,
  IntakeR1StorageError,
} from "../../../../db/intake-r1";
import {
  IntakeR1DomainError,
  isIntakeR1Step,
  parseIntakeR1Input,
  parseIntakeR1SituationCorrection,
  type IntakeR1State,
} from "../../../../lib/intake-r1";
import { getPortalUser, type PortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";
const MAX_REQUEST_BYTES = 64_000;

const INTAKE_PROBLEMS = {
  ACCOUNT_DELETION_IN_PROGRESS: { status: 410, retryable: false },
  AUTH_REQUIRED: { status: 401, retryable: false },
  CROSS_ORIGIN_REJECTED: { status: 403, retryable: false },
  DATABASE_UNAVAILABLE: { status: 503, retryable: true },
  DRAFT_INITIALIZATION_FAILED: { status: 503, retryable: true },
  DRAFT_NOT_FOUND: { status: 404, retryable: false },
  EMAIL_NOT_VERIFIED: { status: 403, retryable: false },
  INTAKE_ALREADY_SUBMITTED: { status: 409, retryable: false },
  INTAKE_INCOMPLETE: { status: 422, retryable: false },
  INTAKE_NOT_SUBMITTED: { status: 409, retryable: false },
  INTAKE_NOT_READY: { status: 409, retryable: false },
  INTAKE_UNAVAILABLE: { status: 503, retryable: true },
  INVALID_INPUT: { status: 400, retryable: false },
  INVALID_JSON: { status: 400, retryable: false },
  INVALID_STEP: { status: 400, retryable: false },
  INVALID_VERSION: { status: 400, retryable: false },
  IDEMPOTENCY_CONFLICT: { status: 409, retryable: false },
  JSON_REQUIRED: { status: 415, retryable: false },
  PII_DATA_UNAVAILABLE: { status: 503, retryable: false },
  PII_KEY_UNAVAILABLE: { status: 503, retryable: true },
  PII_MIGRATION_CONFLICT: { status: 409, retryable: true },
  REQUEST_TOO_LARGE: { status: 413, retryable: false },
  SELF_ACCOUNT_REQUIRED: { status: 403, retryable: false },
  UNKNOWN_ACTION: { status: 400, retryable: false },
  VERSION_CONFLICT: { status: 409, retryable: true },
} as const;

type IntakeProblemCode = keyof typeof INTAKE_PROBLEMS;

const PROBLEM_TITLES: Readonly<Record<number, string>> = {
  400: "Request rejected",
  401: "Authentication required",
  403: "Request forbidden",
  404: "Resource not found",
  409: "State conflict",
  410: "Resource unavailable",
  413: "Request too large",
  415: "Unsupported media type",
  422: "Request validation failed",
  503: "Service unavailable",
};

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "x-content-type-options": "nosniff",
    },
  });
}

function isIntakeProblemCode(code: string): code is IntakeProblemCode {
  return Object.prototype.hasOwnProperty.call(INTAKE_PROBLEMS, code);
}

function safeProblemState(state?: IntakeR1State) {
  if (!state) return undefined;
  return {
    schemaVersion: state.schemaVersion,
    version: state.version,
    status: state.status,
    currentStep: state.currentStep,
    updatedAt: state.updatedAt,
  };
}

function errorResponse(code: string, state?: IntakeR1State) {
  const safeCode = isIntakeProblemCode(code) ? code : "INTAKE_UNAVAILABLE";
  const meta = INTAKE_PROBLEMS[safeCode];
  const safeState = safeProblemState(state);
  return new Response(JSON.stringify({
    type: "about:blank",
    title: PROBLEM_TITLES[meta.status] ?? "Request failed",
    status: meta.status,
    code: safeCode,
    retryable: meta.retryable,
    ...(safeState ? { state: safeState } : {}),
  }), {
    status: meta.status,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "content-type": "application/problem+json; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin
    && (!fetchSite || fetchSite === "same-origin");
}

function jsonRequest(request: Request) {
  return request.headers
    .get("content-type")
    ?.toLowerCase()
    .startsWith("application/json") === true;
}

async function boundedJson(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
    throw new IntakeR1DomainError(
      "REQUEST_TOO_LARGE",
      "The request is too large.",
      413,
    );
  }
  if (!request.body) {
    throw new IntakeR1DomainError(
      "INVALID_JSON",
      "The request body is missing.",
    );
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new IntakeR1DomainError(
        "REQUEST_TOO_LARGE",
        "The request is too large.",
        413,
      );
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IntakeR1DomainError(
      "INVALID_JSON",
      "The request body must be an object.",
    );
  }
  return parsed as Record<string, unknown>;
}

function expectedVersion(value: unknown) {
  if (!Number.isInteger(value) || Number(value) < 1) {
    throw new IntakeR1DomainError(
      "INVALID_VERSION",
      "expectedVersion must be a positive integer.",
    );
  }
  return Number(value);
}

async function verifiedUser(): Promise<PortalUser> {
  const user = await getPortalUser();
  if (!user) {
    throw new IntakeR1StorageError(
      "AUTH_REQUIRED",
      "Sign in to continue.",
      401,
    );
  }
  if (!user.emailVerified) {
    throw new IntakeR1StorageError(
      "EMAIL_NOT_VERIFIED",
      "Verify the account email before onboarding.",
      403,
    );
  }
  return user;
}

function handledError(error: unknown) {
  if (error instanceof IntakeR1StorageError) {
    return errorResponse(error.code, error.state);
  }
  if (error instanceof IntakeR1DomainError) {
    return errorResponse(error.code);
  }
  if (error instanceof SyntaxError) {
    return errorResponse("INVALID_JSON");
  }
  console.error(JSON.stringify({
    event: "intake_r1.unexpected_error",
    code: "UNEXPECTED",
  }));
  return errorResponse("INTAKE_UNAVAILABLE");
}

export async function GET() {
  try {
    return response(await getIntakeR1State(await verifiedUser()));
  } catch (error) {
    return handledError(error);
  }
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) {
    return errorResponse("CROSS_ORIGIN_REJECTED");
  }
  if (!jsonRequest(request)) {
    return errorResponse("JSON_REQUIRED");
  }
  try {
    const user = await verifiedUser();
    const payload = await boundedJson(request);
    if (!isIntakeR1Step(payload.currentStep) || payload.currentStep === "documents") {
      throw new IntakeR1DomainError(
        "INVALID_STEP",
        "currentStep is not a draft step.",
      );
    }
    return response(await saveIntakeR1Draft(user, {
      expectedVersion: expectedVersion(payload.expectedVersion),
      currentStep: payload.currentStep,
      input: parseIntakeR1Input(payload.input),
    }));
  } catch (error) {
    return handledError(error);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return errorResponse("CROSS_ORIGIN_REJECTED");
  }
  if (!jsonRequest(request)) {
    return errorResponse("JSON_REQUIRED");
  }
  try {
    const user = await verifiedUser();
    const payload = await boundedJson(request);
    const version = expectedVersion(payload.expectedVersion);
    if (payload.action === "summary") {
      return response(await summarizeIntakeR1Draft(user, version));
    }
    if (payload.action === "submit") {
      return response(await submitIntakeR1Draft(user, version));
    }
    if (payload.action === "correct-situation") {
      return response(await correctIntakeR1Situation(user, {
        expectedVersion: version,
        ...parseIntakeR1SituationCorrection(payload),
      }));
    }
    throw new IntakeR1DomainError(
      "UNKNOWN_ACTION",
      "Use summary, submit, or correct-situation.",
    );
  } catch (error) {
    return handledError(error);
  }
}

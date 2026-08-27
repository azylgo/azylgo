import { NextResponse } from "next/server";
import {
  getLifeToLawState,
  LIFE_TO_LAW_STATUSES,
  LifeToLawStorageError,
  startLifeToLawSession,
  updateLifeToLawSession,
  type LifeToLawStatus,
} from "../../../../db/life-to-law";
import {
  LIFE_TO_LAW_PROCEDURE_IDS,
  type LifeToLawAnswers,
  type LifeToLawProcedureId,
} from "../../../../lib/life-to-law";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";
const MAX_REQUEST_BYTES = 64_000;
const MAX_EVENT_LENGTH = 4_000;
const MAX_ANSWER_LENGTH = 8_000;
const MUTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function response(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0", "x-content-type-options": "nosniff" } });
}

function problem(code: string, status: number, retryable = false) {
  return new Response(JSON.stringify({ type: "about:blank", title: "Life-to-Law request failed", status, code, retryable }), {
    status,
    headers: { "cache-control": "private, no-store, max-age=0", "content-type": "application/problem+json; charset=utf-8", "x-content-type-options": "nosniff" },
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

async function boundedJson(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new LifeToLawStorageError("JSON_REQUIRED", "JSON required.", 415);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) throw new LifeToLawStorageError("REQUEST_TOO_LARGE", "Request too large.", 413);
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) throw new LifeToLawStorageError("REQUEST_TOO_LARGE", "Request too large.", 413);
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LifeToLawStorageError("INVALID_JSON", "Object required.", 400);
  return value as Record<string, unknown>;
}

async function user() {
  const current = await getPortalUser();
  if (!current) throw new LifeToLawStorageError("AUTH_REQUIRED", "Sign in to continue.", 401);
  return current;
}

function procedureId(value: unknown): LifeToLawProcedureId {
  if (typeof value !== "string" || !(LIFE_TO_LAW_PROCEDURE_IDS as readonly string[]).includes(value)) throw new LifeToLawStorageError("INVALID_PROCEDURE", "Unknown procedure.", 400);
  return value as LifeToLawProcedureId;
}

function status(value: unknown): LifeToLawStatus {
  if (typeof value !== "string" || !(LIFE_TO_LAW_STATUSES as readonly string[]).includes(value)) throw new LifeToLawStorageError("INVALID_STATUS", "Unknown workflow status.", 400);
  return value as LifeToLawStatus;
}

function shortString(value: unknown, code: string, max: number, required = true) {
  if (typeof value !== "string" || (required && !value.trim()) || value.length > max) throw new LifeToLawStorageError(code, "Invalid text value.", 400);
  return value.trim();
}

function answers(value: unknown): LifeToLawAnswers {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LifeToLawStorageError("INVALID_ANSWERS", "Answers object required.", 400);
  const parsed: LifeToLawAnswers = {};
  for (const [key, answer] of Object.entries(value)) {
    if (!/^[a-z][A-Za-z0-9]{0,63}$/.test(key) || (answer !== null && typeof answer !== "string") || (typeof answer === "string" && answer.length > MAX_ANSWER_LENGTH)) throw new LifeToLawStorageError("INVALID_ANSWERS", "Answer value is invalid.", 400);
    parsed[key] = typeof answer === "string" ? answer.trim() : null;
  }
  return parsed;
}

function integer(value: unknown, code: string, minimum: number) {
  if (!Number.isInteger(value) || Number(value) < minimum) throw new LifeToLawStorageError(code, "Integer value is invalid.", 400);
  return Number(value);
}

function mutationId(value: unknown) {
  if (typeof value !== "string" || !MUTATION_ID.test(value)) {
    throw new LifeToLawStorageError("INVALID_MUTATION_ID", "mutationId must be a UUID.", 400);
  }
  return value;
}

function handled(error: unknown) {
  if (error instanceof LifeToLawStorageError) return problem(error.code, error.status, error.status >= 500 || error.code === "VERSION_CONFLICT");
  if (error instanceof SyntaxError) return problem("INVALID_JSON", 400);
  console.error(JSON.stringify({ event: "life_to_law.unexpected_error", code: "UNEXPECTED" }));
  return problem("LIFE_TO_LAW_UNAVAILABLE", 503, true);
}

export async function GET() {
  try {
    return response(await getLifeToLawState(await user()));
  } catch (error) {
    return handled(error);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return problem("CROSS_ORIGIN_REJECTED", 403);
  try {
    const payload = await boundedJson(request);
    return response(await startLifeToLawSession(await user(), {
      mutationId: mutationId(payload.mutationId),
      procedureId: procedureId(payload.procedureId),
      eventText: shortString(payload.eventText, "INVALID_EVENT", MAX_EVENT_LENGTH),
    }), 201);
  } catch (error) {
    return handled(error);
  }
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return problem("CROSS_ORIGIN_REJECTED", 403);
  try {
    const payload = await boundedJson(request);
    return response(await updateLifeToLawSession(await user(), {
      mutationId: mutationId(payload.mutationId),
      id: shortString(payload.id, "INVALID_SESSION", 100),
      expectedVersion: integer(payload.expectedVersion, "INVALID_VERSION", 1),
      status: status(payload.status),
      answers: answers(payload.answers),
      currentQuestion: integer(payload.currentQuestion, "INVALID_QUESTION", 0),
    }));
  } catch (error) {
    return handled(error);
  }
}

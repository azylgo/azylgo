import type { LifeToLawSession, LifeToLawState, LifeToLawStatus } from "../db/life-to-law";
import type { LifeToLawAnswers, LifeToLawProcedureId } from "./life-to-law";

const ENDPOINT = "/api/portal/life-to-law";

export type LifeToLawMutationRequest =
  | Readonly<{
    method: "POST";
    payload: Readonly<{
      mutationId: string;
      procedureId: LifeToLawProcedureId;
      eventText: string;
    }>;
  }>
  | Readonly<{
    method: "PUT";
    payload: Readonly<{
      mutationId: string;
      id: string;
      expectedVersion: number;
      status: LifeToLawStatus;
      answers: LifeToLawAnswers;
      currentQuestion: number;
    }>;
  }>;

export type LifeToLawMutationResult = Readonly<{
  session: LifeToLawSession;
  state: LifeToLawState | null;
  recovered: boolean;
}>;

export class LifeToLawMutationClientError extends Error {
  constructor(
    readonly code: "VERSION_CONFLICT" | "UNKNOWN_OUTCOME" | "REQUEST_FAILED",
    readonly state: LifeToLawState | null,
  ) {
    super(code);
    this.name = "LifeToLawMutationClientError";
  }
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isSession(value: unknown): value is LifeToLawSession {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const session = value as Partial<LifeToLawSession>;
  return typeof session.id === "string"
    && Number.isInteger(session.version)
    && (typeof session.lastMutationId === "string" || session.lastMutationId === null);
}

function isState(value: unknown): value is LifeToLawState {
  return Boolean(
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && Array.isArray((value as Partial<LifeToLawState>).sessions)
    && (value as Partial<LifeToLawState>).sessions?.every(isSession),
  );
}

async function authoritativeState(fetcher: FetchLike) {
  const result = await fetcher(ENDPOINT, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (!result.ok) throw new Error("AUTHORITATIVE_STATE_UNAVAILABLE");
  const value: unknown = await result.json();
  if (!isState(value)) throw new Error("INVALID_AUTHORITATIVE_STATE");
  return value;
}

function canonicalAnswers(value: LifeToLawAnswers) {
  return JSON.stringify(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function matchesMutation(request: LifeToLawMutationRequest, session: LifeToLawSession) {
  if (session.lastMutationId !== request.payload.mutationId) return false;
  if (request.method === "POST") {
    return session.procedureId === request.payload.procedureId
      && session.eventText === request.payload.eventText.trim();
  }
  return session.id === request.payload.id
    && session.version === request.payload.expectedVersion + 1
    && session.status === request.payload.status
    && session.currentQuestion === request.payload.currentQuestion
    && canonicalAnswers(session.answers) === canonicalAnswers(request.payload.answers);
}

async function recoverMutation(
  fetcher: FetchLike,
  request: LifeToLawMutationRequest,
  code: "VERSION_CONFLICT" | "UNKNOWN_OUTCOME",
): Promise<LifeToLawMutationResult> {
  let state: LifeToLawState | null = null;
  try {
    state = await authoritativeState(fetcher);
  } catch {
    throw new LifeToLawMutationClientError(code, null);
  }
  const session = state.sessions.find((item) => matchesMutation(request, item));
  if (session) return { session, state, recovered: true };
  throw new LifeToLawMutationClientError(code, state);
}

export async function performLifeToLawMutation(
  request: LifeToLawMutationRequest,
  fetcher: FetchLike = fetch,
): Promise<LifeToLawMutationResult> {
  let result: Response;
  try {
    result = await fetcher(ENDPOINT, {
      method: request.method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(request.payload),
    });
  } catch {
    return recoverMutation(fetcher, request, "UNKNOWN_OUTCOME");
  }

  if (result.ok) {
    try {
      const session: unknown = await result.json();
      if (!isSession(session)) throw new Error("INVALID_MUTATION_RESPONSE");
      return { session, state: null, recovered: false };
    } catch {
      return recoverMutation(fetcher, request, "UNKNOWN_OUTCOME");
    }
  }
  if (result.status === 409) {
    return recoverMutation(fetcher, request, "VERSION_CONFLICT");
  }
  if (result.status >= 500) {
    return recoverMutation(fetcher, request, "UNKNOWN_OUTCOME");
  }
  throw new LifeToLawMutationClientError("REQUEST_FAILED", null);
}

import type { PortalUser } from "../lib/portal-auth";
import {
  decryptIntakePiiJson,
  decryptIntakePiiText,
  encryptIntakePiiJson,
  encryptIntakePiiText,
  loadIntakePiiKeyring,
} from "../lib/intake-pii-crypto";
import {
  LIFE_TO_LAW_PROCEDURE_IDS,
  LIFE_TO_LAW_PROCEDURES,
  isLifeToLawQuestionVisible,
  type LifeToLawAnswers,
  type LifeToLawProcedureId,
} from "../lib/life-to-law";
import { getPostOnboardingState } from "../lib/post-onboarding-hierarchy";
import { getIntakeR1State } from "./intake-r1";
import { ensureAccount, portalDb, type PortalAccount } from "./portal";

export const LIFE_TO_LAW_STATUSES = [
  "questions",
  "review",
  "ready_to_sign",
  "ready_to_send",
  "sent",
  "waiting",
  "complete",
] as const;

export type LifeToLawStatus = typeof LIFE_TO_LAW_STATUSES[number];
export type LifeToLawAnswerSource = "intake" | "user";
export type LifeToLawAnswerSources = Readonly<Record<string, LifeToLawAnswerSource>>;
export type LifeToLawSession = Readonly<{
  id: string;
  version: number;
  lastMutationId: string | null;
  procedureId: LifeToLawProcedureId;
  status: LifeToLawStatus;
  eventText: string;
  answers: LifeToLawAnswers;
  answerSources: LifeToLawAnswerSources;
  currentQuestion: number;
  createdAt: string;
  updatedAt: string;
}>;
export type LifeToLawState = Readonly<{ sessions: readonly LifeToLawSession[] }>;

type SessionRow = {
  id: string;
  version: number;
  last_mutation_id: string | null;
  procedure_id: LifeToLawProcedureId;
  status: LifeToLawStatus;
  event_text: string;
  answers_json: string;
  answer_sources_json: string;
  current_question: number;
  created_at: string;
  updated_at: string;
};

type MutationRevisionRow = {
  session_id: string;
  version: number;
  account_id: string;
  mutation_id: string;
  status: LifeToLawStatus;
  answers_json: string;
  current_question: number;
};

let preparedDatabase: D1Database | null = null;
let preparation: Promise<void> | null = null;

export class LifeToLawStorageError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
    this.name = "LifeToLawStorageError";
  }
}

function validProcedureId(value: string): value is LifeToLawProcedureId {
  return (LIFE_TO_LAW_PROCEDURE_IDS as readonly string[]).includes(value);
}

function validStatus(value: string): value is LifeToLawStatus {
  return (LIFE_TO_LAW_STATUSES as readonly string[]).includes(value);
}

function eventContext(sessionId: string) {
  return `life-to-law:${sessionId}:event`;
}

function answersContext(sessionId: string, version: number) {
  return `life-to-law:${sessionId}:answers:${version}`;
}

function answerSourcesContext(sessionId: string, version: number) {
  return `life-to-law:${sessionId}:answer-sources:${version}`;
}

function intakeSeed(procedureId: LifeToLawProcedureId, input: Awaited<ReturnType<typeof getIntakeR1State>>["input"]) {
  const fullName = [input.givenNames, input.familyName].filter(Boolean).join(" ");
  const available: LifeToLawAnswers = {
    fullName,
    givenNames: input.givenNames,
    familyName: input.familyName,
    birthDate: input.birthDate,
    phone: input.phone,
    previousTztc: input.tztcNumber,
    previousIssueDate: input.tztcIssuedAt,
    previousExpiryDate: input.tztcExpiresAt,
  };
  const fields = new Set(LIFE_TO_LAW_PROCEDURES[procedureId].questions.map((question) => question.id));
  const answers: LifeToLawAnswers = {};
  const sources: Record<string, LifeToLawAnswerSource> = {};
  for (const [field, answer] of Object.entries(available)) {
    if (!fields.has(field) || !answer) continue;
    answers[field] = answer;
    sources[field] = "intake";
  }
  return { answers, sources };
}

function firstUnansweredQuestion(procedureId: LifeToLawProcedureId, answers: LifeToLawAnswers) {
  const questions = LIFE_TO_LAW_PROCEDURES[procedureId].questions;
  const index = questions.findIndex((question) => isLifeToLawQuestionVisible(question, answers) && !answers[question.id]);
  return index < 0 ? Math.max(0, questions.length - 1) : index;
}

function validateWorkflowUpdate(
  existing: LifeToLawSession,
  input: Readonly<{ status: LifeToLawStatus; answers: LifeToLawAnswers; currentQuestion: number }>,
) {
  const procedure = LIFE_TO_LAW_PROCEDURES[existing.procedureId];
  if (input.currentQuestion >= procedure.questions.length) {
    throw new LifeToLawStorageError("INVALID_QUESTION", "Question index is outside this procedure.", 400);
  }
  const questions = new Map(procedure.questions.map((question) => [question.id, question]));
  for (const [field, answer] of Object.entries(input.answers)) {
    if (field === "submissionProof") continue;
    const question = questions.get(field);
    if (!question || (answer === "__UNKNOWN__" && !question.allowUnknown)) {
      throw new LifeToLawStorageError("INVALID_ANSWERS", "Answer does not belong to this procedure.", 400);
    }
  }
  if (input.status !== "questions") {
    const incomplete = procedure.questions.some((question) => {
      if (!question.required || !isLifeToLawQuestionVisible(question, input.answers)) return false;
      const answer = input.answers[question.id];
      return !answer || (answer === "__UNKNOWN__" && !question.allowUnknown);
    });
    if (incomplete) throw new LifeToLawStorageError("INCOMPLETE_ANSWERS", "Required answers are missing.", 409);
  }
  const allowed: Record<LifeToLawStatus, readonly LifeToLawStatus[]> = {
    questions: ["questions", "review"],
    review: ["review", "questions", "ready_to_sign"],
    ready_to_sign: ["ready_to_sign", "questions", "ready_to_send"],
    ready_to_send: ["ready_to_send", "questions", "sent"],
    sent: ["sent", "waiting"],
    waiting: ["waiting", "complete"],
    complete: ["complete"],
  };
  if (!allowed[existing.status].includes(input.status)) {
    throw new LifeToLawStorageError("INVALID_TRANSITION", "Workflow status transition is not allowed.", 409);
  }
  if (
    existing.status === "sent"
    && input.status === "waiting"
    && !/^[a-zA-Z0-9_-]{8,96}$/.test(input.answers.submissionProof ?? "")
  ) {
    throw new LifeToLawStorageError("SUBMISSION_PROOF_REQUIRED", "Choose a stored proof file before waiting.", 409);
  }
}

async function ensureSchema(db: D1Database) {
  if (preparedDatabase === db && preparation) return preparation;
  preparedDatabase = db;
  preparation = db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS life_to_law_sessions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      last_mutation_id TEXT,
      procedure_id TEXT NOT NULL CHECK (procedure_id IN ('IP-SOC-001','IP-DOC-001','IP-EDU-001','IP-EDU-002','IP-WORK-001','IP-PROC-001','IP-PROC-002','IP-PROC-003','IP-DATA-001','IP-DATA-002')),
      status TEXT NOT NULL CHECK (status IN ('questions','review','ready_to_sign','ready_to_send','sent','waiting','complete')),
      event_text TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      answer_sources_json TEXT NOT NULL,
      current_question INTEGER NOT NULL DEFAULT 0 CHECK (current_question >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS life_to_law_account_idx ON life_to_law_sessions(account_id, updated_at DESC)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS life_to_law_revisions (
      session_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      status TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      answer_sources_json TEXT NOT NULL,
      current_question INTEGER,
      mutation_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (session_id, version),
      FOREIGN KEY (session_id) REFERENCES life_to_law_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    )`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS life_to_law_revision_mutation_unique
      ON life_to_law_revisions(account_id, mutation_id) WHERE mutation_id IS NOT NULL`),
  ]).then(() => undefined).catch((error) => {
    if (preparedDatabase === db) {
      preparedDatabase = null;
      preparation = null;
    }
    throw error;
  });
  return preparation;
}

async function selfAccount(user: PortalUser, preparedAccount?: PortalAccount) {
  const account = preparedAccount ?? (await ensureAccount(user)).account;
  if (account.mode !== "self") {
    throw new LifeToLawStorageError("SELF_ACCOUNT_REQUIRED", "A self account is required.", 403);
  }
  return account;
}

async function requireCompletedOnboarding(user: PortalUser, account: PortalAccount) {
  const intake = await getIntakeR1State(user, account);
  if (intake.status !== "documents" || !getPostOnboardingState(intake.input)) {
    throw new LifeToLawStorageError(
      "ONBOARDING_REQUIRED",
      "Complete and submit the location and protection-procedure questions first.",
      409,
    );
  }
  return intake;
}

async function decodeRow(row: SessionRow): Promise<LifeToLawSession> {
  if (!validProcedureId(row.procedure_id) || !validStatus(row.status)) {
    throw new LifeToLawStorageError("INVALID_STORED_STATE", "Stored workflow state is invalid.", 503);
  }
  const keyring = await loadIntakePiiKeyring();
  const [eventText, answers, answerSources] = await Promise.all([
    decryptIntakePiiText(row.event_text, eventContext(row.id), keyring),
    decryptIntakePiiJson<LifeToLawAnswers>(row.answers_json, answersContext(row.id, row.version), keyring),
    decryptIntakePiiJson<Record<string, LifeToLawAnswerSource>>(row.answer_sources_json, answerSourcesContext(row.id, row.version), keyring),
  ]);
  return {
    id: row.id,
    version: row.version,
    lastMutationId: row.last_mutation_id,
    procedureId: row.procedure_id,
    status: row.status,
    eventText,
    answers,
    answerSources,
    currentQuestion: row.current_question,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const MUTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireMutationId(value: string) {
  if (!MUTATION_ID.test(value)) {
    throw new LifeToLawStorageError("INVALID_MUTATION_ID", "mutationId must be a UUID.", 400);
  }
}

function idempotencyConflict() {
  return new LifeToLawStorageError(
    "IDEMPOTENCY_CONFLICT",
    "This Life-to-Law request identifier was already used.",
    409,
  );
}

function canonicalAnswers(value: LifeToLawAnswers) {
  return JSON.stringify(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  );
}

async function readSessionRow(db: D1Database, accountId: string, sessionId: string) {
  return db.prepare(`SELECT id, version, last_mutation_id, procedure_id, status, event_text,
    answers_json, answer_sources_json, current_question, created_at, updated_at
    FROM life_to_law_sessions WHERE id = ? AND account_id = ?`)
    .bind(sessionId, accountId).first<SessionRow>();
}

async function existingMutation(db: D1Database, accountId: string, mutationId: string) {
  return db.prepare(`SELECT session_id, version, account_id, mutation_id, status,
    answers_json, current_question FROM life_to_law_revisions
    WHERE account_id = ? AND mutation_id = ? LIMIT 1`)
    .bind(accountId, mutationId).first<MutationRevisionRow>();
}

async function replayedStart(
  db: D1Database,
  accountId: string,
  mutationId: string,
  input: Readonly<{ procedureId: LifeToLawProcedureId; eventText: string }>,
) {
  const revision = await existingMutation(db, accountId, mutationId);
  if (!revision) return null;
  if (revision.version !== 1) throw idempotencyConflict();
  const row = await readSessionRow(db, accountId, revision.session_id);
  if (!row) throw new LifeToLawStorageError("INVALID_STORED_STATE", "Stored workflow state is invalid.", 503);
  const session = await decodeRow(row);
  if (session.procedureId !== input.procedureId || session.eventText !== input.eventText) {
    throw idempotencyConflict();
  }
  return session;
}

async function replayedUpdate(
  db: D1Database,
  accountId: string,
  mutationId: string,
  input: Readonly<{
    id: string;
    expectedVersion: number;
    status: LifeToLawStatus;
    answers: LifeToLawAnswers;
    currentQuestion: number;
  }>,
) {
  const revision = await existingMutation(db, accountId, mutationId);
  if (!revision) return null;
  if (
    revision.session_id !== input.id
    || revision.version !== input.expectedVersion + 1
    || revision.status !== input.status
    || revision.current_question !== input.currentQuestion
  ) {
    throw idempotencyConflict();
  }
  const keyring = await loadIntakePiiKeyring();
  const revisionAnswers = await decryptIntakePiiJson<LifeToLawAnswers>(
    revision.answers_json,
    answersContext(revision.session_id, revision.version),
    keyring,
  );
  if (canonicalAnswers(revisionAnswers) !== canonicalAnswers(input.answers)) {
    throw idempotencyConflict();
  }
  const row = await readSessionRow(db, accountId, revision.session_id);
  if (!row) throw new LifeToLawStorageError("INVALID_STORED_STATE", "Stored workflow state is invalid.", 503);
  return decodeRow(row);
}

export async function getLifeToLawState(
  user: PortalUser,
  preparedAccount?: PortalAccount,
): Promise<LifeToLawState> {
  const account = await selfAccount(user, preparedAccount);
  await requireCompletedOnboarding(user, account);
  const db = portalDb();
  await ensureSchema(db);
  const rows = await db.prepare(`SELECT id, version, last_mutation_id, procedure_id, status, event_text,
    answers_json, answer_sources_json, current_question, created_at, updated_at
    FROM life_to_law_sessions WHERE account_id = ? ORDER BY updated_at DESC, id DESC`)
    .bind(account.id).all<SessionRow>();
  return { sessions: await Promise.all(rows.results.map(decodeRow)) };
}

export async function startLifeToLawSession(
  user: PortalUser,
  input: Readonly<{ mutationId: string; procedureId: LifeToLawProcedureId; eventText: string }>,
): Promise<LifeToLawSession> {
  if (!validProcedureId(input.procedureId) || !input.eventText.trim()) {
    throw new LifeToLawStorageError("INVALID_INPUT", "Procedure and event text are required.", 400);
  }
  requireMutationId(input.mutationId);
  const account = await selfAccount(user);
  const intake = await requireCompletedOnboarding(user, account);
  const db = portalDb();
  await ensureSchema(db);
  const normalizedInput = { procedureId: input.procedureId, eventText: input.eventText.trim() };
  const replay = await replayedStart(db, account.id, input.mutationId, normalizedInput);
  if (replay) return replay;
  const id = crypto.randomUUID();
  const seed = intakeSeed(input.procedureId, intake.input);
  const currentQuestion = firstUnansweredQuestion(input.procedureId, seed.answers);
  const keyring = await loadIntakePiiKeyring();
  const [eventText, answers, answerSources] = await Promise.all([
    encryptIntakePiiText(normalizedInput.eventText, eventContext(id), keyring),
    encryptIntakePiiJson(seed.answers, answersContext(id, 1), keyring),
    encryptIntakePiiJson(seed.sources, answerSourcesContext(id, 1), keyring),
  ]);
  try {
    await db.batch([
      db.prepare(`INSERT INTO life_to_law_sessions
        (id, account_id, version, last_mutation_id, procedure_id, status, event_text,
          answers_json, answer_sources_json, current_question)
        VALUES (?, ?, 1, ?, ?, 'questions', ?, ?, ?, ?)`)
        .bind(id, account.id, input.mutationId, normalizedInput.procedureId, eventText, answers, answerSources, currentQuestion),
      db.prepare(`INSERT INTO life_to_law_revisions
        (session_id, version, account_id, status, answers_json, answer_sources_json,
          current_question, mutation_id)
        VALUES (?, 1, ?, 'questions', ?, ?, ?, ?)`)
        .bind(id, account.id, answers, answerSources, currentQuestion, input.mutationId),
    ]);
  } catch (error) {
    const concurrentReplay = await replayedStart(db, account.id, input.mutationId, normalizedInput);
    if (concurrentReplay) return concurrentReplay;
    throw error;
  }
  const row = await readSessionRow(db, account.id, id);
  if (!row) throw new LifeToLawStorageError("CREATE_FAILED", "The workflow could not be created.", 503);
  return decodeRow(row);
}

export async function updateLifeToLawSession(
  user: PortalUser,
  input: Readonly<{
    mutationId: string;
    id: string;
    expectedVersion: number;
    status: LifeToLawStatus;
    answers: LifeToLawAnswers;
    currentQuestion: number;
  }>,
): Promise<LifeToLawSession> {
  if (!input.id || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1 || !validStatus(input.status) || !Number.isInteger(input.currentQuestion) || input.currentQuestion < 0) {
    throw new LifeToLawStorageError("INVALID_INPUT", "Workflow update is invalid.", 400);
  }
  requireMutationId(input.mutationId);
  const account = await selfAccount(user);
  await requireCompletedOnboarding(user, account);
  const db = portalDb();
  await ensureSchema(db);
  const replay = await replayedUpdate(db, account.id, input.mutationId, input);
  if (replay) return replay;
  const nextVersion = input.expectedVersion + 1;
  const existingRow = await readSessionRow(db, account.id, input.id);
  if (!existingRow) throw new LifeToLawStorageError("NOT_FOUND", "Workflow not found.", 404);
  if (existingRow.version !== input.expectedVersion) throw new LifeToLawStorageError("VERSION_CONFLICT", "The workflow changed in another tab.", 409);
  const existing = await decodeRow(existingRow);
  validateWorkflowUpdate(existing, input);
  if (existing.status === "sent" && input.status === "waiting") {
    const proofFileId = input.answers.submissionProof ?? "";
    const proof = await db.prepare(`SELECT id FROM intake_document_files
      WHERE id = ? AND account_id = ? AND upload_status = 'stored' AND deleted = 0`)
      .bind(proofFileId, account.id).first<{ id: string }>();
    if (!proof) {
      throw new LifeToLawStorageError("SUBMISSION_PROOF_REQUIRED", "The selected proof file is not stored in this account.", 409);
    }
  }
  const nextSources: Record<string, LifeToLawAnswerSource> = {};
  for (const [field, answer] of Object.entries(input.answers)) {
    if (answer === null || answer === "") continue;
    nextSources[field] = existing.answers[field] === answer && existing.answerSources[field]
      ? existing.answerSources[field]
      : "user";
  }
  const keyring = await loadIntakePiiKeyring();
  const [answers, answerSources] = await Promise.all([
    encryptIntakePiiJson(input.answers, answersContext(input.id, nextVersion), keyring),
    encryptIntakePiiJson(nextSources, answerSourcesContext(input.id, nextVersion), keyring),
  ]);
  let results: D1Result[];
  try {
    results = await db.batch([
      db.prepare(`UPDATE life_to_law_sessions SET
        version = ?, last_mutation_id = ?, status = ?, answers_json = ?,
        answer_sources_json = ?, current_question = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND account_id = ? AND version = ?`)
        .bind(
          nextVersion,
          input.mutationId,
          input.status,
          answers,
          answerSources,
          input.currentQuestion,
          input.id,
          account.id,
          input.expectedVersion,
        ),
      db.prepare(`INSERT INTO life_to_law_revisions
        (session_id, version, account_id, status, answers_json, answer_sources_json,
          current_question, mutation_id)
        SELECT id, version, account_id, status, answers_json, answer_sources_json,
          current_question, last_mutation_id
        FROM life_to_law_sessions
        WHERE id = ? AND account_id = ? AND version = ? AND last_mutation_id = ?`)
        .bind(input.id, account.id, nextVersion, input.mutationId),
    ]);
  } catch (error) {
    const concurrentReplay = await replayedUpdate(db, account.id, input.mutationId, input);
    if (concurrentReplay) return concurrentReplay;
    throw error;
  }
  if ((results[0]?.meta.changes ?? 0) !== 1) {
    const concurrentReplay = await replayedUpdate(db, account.id, input.mutationId, input);
    if (concurrentReplay) return concurrentReplay;
    const exists = await db.prepare("SELECT version FROM life_to_law_sessions WHERE id = ? AND account_id = ?")
      .bind(input.id, account.id).first<{ version: number }>();
    throw new LifeToLawStorageError(exists ? "VERSION_CONFLICT" : "NOT_FOUND", exists ? "The workflow changed in another tab." : "Workflow not found.", exists ? 409 : 404);
  }
  const row = await readSessionRow(db, account.id, input.id);
  if (!row) throw new LifeToLawStorageError("NOT_FOUND", "Workflow not found.", 404);
  return decodeRow(row);
}

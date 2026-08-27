import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  getLifeToLawState,
  LifeToLawStorageError,
  startLifeToLawSession,
  updateLifeToLawSession,
} from "../db/life-to-law.ts";
import {
  getIntakeR1State,
  saveIntakeR1Draft,
  submitIntakeR1Draft,
} from "../db/intake-r1.ts";
import { configureV118Registration } from "../db/v118-representative-onboarding.ts";
import {
  LifeToLawMutationClientError,
  performLifeToLawMutation,
} from "../lib/life-to-law-mutation-client.ts";

const completeIntake = {
  location: "liberty",
  housing: "private_accommodation",
  protectionAccepted: "yes",
  returnDecision: "unknown",
  identityMethod: "manual",
  givenNames: "Amina",
  familyName: "Rahimi",
  birthDate: "1990-01-15",
  tztcNumber: "TZTC-123",
  tztcIssuedAt: "2025-01-01",
  tztcExpiresAt: "2026-12-31",
  citizenships: ["AF"],
  stateless: false,
  phone: "+48123123123",
};

const user = {
  authUserId: "life-to-law-user",
  authSessionId: "life-to-law-session",
  displayName: "life-to-law@example.test",
  email: "life-to-law@example.test",
  emailVerified: true,
  fullName: null,
};

async function applySql(db, path) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  for (const statement of source.split(/--> statement-breakpoint\s*/).map((item) => item.trim()).filter(Boolean)) {
    db.exec(statement);
  }
}

test("mutation identity is carried from the UI through the API into the atomic revision", async () => {
  const [ui, client, route, storage] = await Promise.all([
    readFile(new URL("../app/konto/LifeToLaw.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/life-to-law-mutation-client.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/life-to-law/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/life-to-law.ts", import.meta.url), "utf8"),
  ]);
  assert.match(ui, /performLifeToLawMutation/);
  assert.ok((ui.match(/mutationId: crypto\.randomUUID\(\)/g) ?? []).length >= 2);
  assert.match(client, /body: JSON\.stringify\(request\.payload\)/);
  assert.ok((route.match(/mutationId: mutationId\(payload\.mutationId\)/g) ?? []).length >= 2);
  assert.match(storage, /results = await db\.batch\(\[/);
  assert.match(storage, /current_question, last_mutation_id/);
  assert.match(storage, /life_to_law_revision_mutation_unique/);
  assert.match(storage, /intake\.status !== "documents"/);
});

test("0024 additively preserves Life-to-Law rows and enforces per-account mutation identity", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE accounts(id TEXT PRIMARY KEY)");
  await applySql(db, "../drizzle/0022_life_to_law.sql");
  db.exec(`
    INSERT INTO accounts(id) VALUES ('account-1');
    INSERT INTO life_to_law_sessions(
      id,account_id,version,procedure_id,status,event_text,answers_json,
      answer_sources_json,current_question
    ) VALUES (
      'session-1','account-1',1,'IP-PROC-001','questions','encrypted-event',
      'encrypted-answers','encrypted-sources',0
    );
    INSERT INTO life_to_law_revisions(
      session_id,version,account_id,status,answers_json,answer_sources_json
    ) VALUES (
      'session-1',1,'account-1','questions','encrypted-answers','encrypted-sources'
    );
  `);

  await applySql(db, "../drizzle/0024_life_to_law_idempotency.sql");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM life_to_law_sessions").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM life_to_law_revisions").get().count, 1);
  assert.deepEqual(
    db.prepare("PRAGMA table_info(life_to_law_sessions)").all()
      .filter((column) => column.name === "last_mutation_id")
      .map((column) => column.name),
    ["last_mutation_id"],
  );
  assert.deepEqual(
    db.prepare("PRAGMA table_info(life_to_law_revisions)").all()
      .filter((column) => ["current_question", "mutation_id"].includes(column.name))
      .map((column) => column.name),
    ["current_question", "mutation_id"],
  );
  db.exec("UPDATE life_to_law_revisions SET mutation_id = '00000000-0000-4000-8000-000000000001'");
  assert.throws(() => db.exec(`INSERT INTO life_to_law_revisions(
    session_id,version,account_id,status,answers_json,answer_sources_json,mutation_id
  ) VALUES (
    'session-1',2,'account-1','questions','a','s','00000000-0000-4000-8000-000000000001'
  )`), /UNIQUE/i);
});

test("D1 mutations are idempotent and a revision failure rolls back the session head", async (t) => {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-22",
    d1Databases: ["DB"],
  });
  const bindings = await mf.getBindings();
  globalThis.__AZYLGO_TEST_ENV__ = {
    ...bindings,
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: { get: async () => "base64:" + "A".repeat(43) },
  };
  t.after(async () => {
    delete globalThis.__AZYLGO_TEST_ENV__;
    await mf.dispose();
  });
  const { DB } = bindings;

  await configureV118Registration(user, "applicant", "not_applicable", "pl");
  const initial = await getIntakeR1State(user);
  const saved = await saveIntakeR1Draft(user, {
    expectedVersion: initial.version,
    currentStep: "summary",
    input: completeIntake,
  });
  const beforeSubmission = [
    () => getLifeToLawState(user),
    () => startLifeToLawSession(user, {
      mutationId: "00000000-0000-4000-8000-000000000100",
      procedureId: "IP-PROC-001",
      eventText: "I moved to a new address",
    }),
    () => updateLifeToLawSession(user, {
      mutationId: "00000000-0000-4000-8000-000000000199",
      id: "not-yet-available",
      expectedVersion: 1,
      status: "questions",
      answers: {},
      currentQuestion: 0,
    }),
  ];
  for (const operation of beforeSubmission) {
    await assert.rejects(
      operation,
      (error) => error instanceof LifeToLawStorageError && error.code === "ONBOARDING_REQUIRED",
    );
  }
  assert.equal(Number((await DB.prepare(`SELECT COUNT(*) AS count FROM sqlite_master
    WHERE type = 'table' AND name = 'life_to_law_sessions'`).first()).count), 0);
  await submitIntakeR1Draft(user, saved.version);

  const startCommand = {
    mutationId: "00000000-0000-4000-8000-000000000101",
    procedureId: "IP-PROC-001",
    eventText: "I moved to a new address",
  };
  const created = await startLifeToLawSession(user, startCommand);
  const repeatedStart = await startLifeToLawSession(user, startCommand);
  assert.equal(repeatedStart.id, created.id);
  assert.equal(repeatedStart.version, 1);
  assert.equal(repeatedStart.lastMutationId, startCommand.mutationId);
  assert.equal(Number((await DB.prepare("SELECT COUNT(*) AS count FROM life_to_law_sessions").first()).count), 1);
  assert.equal(Number((await DB.prepare("SELECT COUNT(*) AS count FROM life_to_law_revisions").first()).count), 1);
  await assert.rejects(
    () => startLifeToLawSession(user, { ...startCommand, eventText: "A different event" }),
    (error) => error instanceof LifeToLawStorageError && error.code === "IDEMPOTENCY_CONFLICT",
  );

  const updateCommand = {
    mutationId: "00000000-0000-4000-8000-000000000102",
    id: created.id,
    expectedVersion: created.version,
    status: "questions",
    answers: { ...created.answers, oldAddress: "Previous address" },
    currentQuestion: created.currentQuestion,
  };
  await updateLifeToLawSession(user, updateCommand); // The response may be lost by the caller.
  const recoveredRetry = await updateLifeToLawSession(user, updateCommand);
  assert.equal(recoveredRetry.version, 2);
  assert.equal(recoveredRetry.lastMutationId, updateCommand.mutationId);
  assert.equal(Number((await DB.prepare("SELECT COUNT(*) AS count FROM life_to_law_revisions").first()).count), 2);

  await DB.prepare(`INSERT INTO life_to_law_revisions(
    session_id,version,account_id,status,answers_json,answer_sources_json,current_question
  ) SELECT id,3,account_id,status,answers_json,answer_sources_json,current_question
    FROM life_to_law_sessions WHERE id = ?`).bind(created.id).run();
  const atomicCommand = {
    ...updateCommand,
    mutationId: "00000000-0000-4000-8000-000000000103",
    expectedVersion: 2,
    answers: { ...recoveredRetry.answers, oldAddress: "Another previous address" },
  };
  await assert.rejects(() => updateLifeToLawSession(user, atomicCommand));
  const afterFailedRevision = (await getLifeToLawState(user)).sessions.find((item) => item.id === created.id);
  assert.equal(afterFailedRevision.version, 2);
  assert.equal(afterFailedRevision.lastMutationId, updateCommand.mutationId);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM life_to_law_revisions WHERE mutation_id = ?")
      .bind(atomicCommand.mutationId).first()).count),
    0,
  );
  await DB.prepare("DELETE FROM life_to_law_revisions WHERE session_id = ? AND version = 3 AND mutation_id IS NULL")
    .bind(created.id).run();
  const afterRetry = await updateLifeToLawSession(user, atomicCommand);
  assert.equal(afterRetry.version, 3);
  assert.equal(afterRetry.lastMutationId, atomicCommand.mutationId);
});

function session(lastMutationId, overrides = {}) {
  return {
    id: "session-1",
    version: 2,
    lastMutationId,
    procedureId: "IP-PROC-001",
    status: "questions",
    eventText: "I moved",
    answers: {},
    answerSources: {},
    currentQuestion: 0,
    createdAt: "2026-08-27T00:00:00.000Z",
    updatedAt: "2026-08-27T00:00:01.000Z",
    ...overrides,
  };
}

test("client recovers a committed mutation after its response is lost", async () => {
  const mutationId = "00000000-0000-4000-8000-000000000201";
  const authoritative = { sessions: [session(mutationId)] };
  const requests = [];
  const fetcher = async (_input, init = {}) => {
    requests.push(init.method);
    if (init.method === "PUT") throw new TypeError("response lost");
    return Response.json(authoritative);
  };
  const result = await performLifeToLawMutation({
    method: "PUT",
    payload: {
      mutationId,
      id: "session-1",
      expectedVersion: 1,
      status: "questions",
      answers: {},
      currentQuestion: 0,
    },
  }, fetcher);
  assert.deepEqual(requests, ["PUT", "GET"]);
  assert.equal(result.recovered, true);
  assert.equal(result.session.lastMutationId, mutationId);
  assert.deepEqual(result.state, authoritative);
});

test("client refreshes authoritative state on 409 without treating another mutation as success", async () => {
  const authoritative = { sessions: [session("00000000-0000-4000-8000-000000000299")] };
  const fetcher = async (_input, init = {}) => init.method === "PUT"
    ? Response.json({ code: "VERSION_CONFLICT" }, { status: 409 })
    : Response.json(authoritative);
  await assert.rejects(
    () => performLifeToLawMutation({
      method: "PUT",
      payload: {
        mutationId: "00000000-0000-4000-8000-000000000202",
        id: "session-1",
        expectedVersion: 1,
        status: "questions",
        answers: {},
        currentQuestion: 0,
      },
    }, fetcher),
    (error) => {
      assert.ok(error instanceof LifeToLawMutationClientError);
      assert.equal(error.code, "VERSION_CONFLICT");
      assert.deepEqual(error.state, authoritative);
      return true;
    },
  );
});

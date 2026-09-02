import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  PortalActionError,
  claimCaseDocumentAnalysisAttempt,
} from "../db/portal.ts";
import { claimV118DocumentAnalysisAttempt } from "../db/v118.ts";
import {
  ensurePrivateAiDocumentAnalysisWorkflow,
  healTerminalPrivateAiWorkflowAdmission,
} from "../lib/private-ai-workflow-dispatch.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const terminalCaseRow = () => ({ status: "failed", provider: "private-ai:pending:pai_00000000000000000000000000000000", requester: "old-account" });
const terminalV118Row = () => ({ status: "failed", provider: "private-ai:pending:pai_00000000000000000000000000000000", requester: "old-account" });

class AdmissionDatabase {
  constructor(kind, row = null) {
    this.kind = kind;
    this.row = row;
    this.claimRuns = 0;
    this.raceWinner = null;
  }

  prepare(sql) {
    // The fake D1 statement methods deliberately share the mutable database state.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const database = this;
    return {
      bind(...bindings) {
        return {
          async first() {
            if (database.kind === "case" && sql.includes("FROM case_document_analyses")) {
              return database.row ? {
                status: database.row.status,
                provider: database.row.provider,
                requested_by_account_id: database.row.requester,
              } : null;
            }
            if (database.kind === "v118" && sql.includes("FROM v118_profile_documents")) {
              return database.row ? {
                analysis_status: database.row.status,
                analysis_provider: database.row.provider,
                analysis_requested_by_account_id: database.row.requester,
              } : null;
            }
            throw new Error(`Unexpected admission SELECT: ${sql}`);
          },
          async run() {
            const isCaseClaim = database.kind === "case" && sql.includes("INSERT INTO case_document_analyses");
            const isV118Claim = database.kind === "v118" && sql.includes("UPDATE v118_profile_documents SET");
            if (!isCaseClaim && !isV118Claim) throw new Error(`Unexpected admission mutation: ${sql}`);
            database.claimRuns += 1;
            if (database.raceWinner) {
              database.row = database.raceWinner;
              database.raceWinner = null;
              return { meta: { changes: 0 } };
            }
            const restartable = database.kind === "case"
              ? new Set(["pending", "ready", "needs_review", "failed", "unavailable"])
              : new Set(["not_started", "needs_review", "failed", "unavailable"]);
            if (database.row && !restartable.has(database.row.status)) return { meta: { changes: 0 } };
            database.row = database.kind === "case"
              ? { status: "processing", provider: bindings[3], requester: bindings[4] }
              : { status: "processing", provider: bindings[0], requester: bindings[1] };
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  }
}

test("case admission returns the same active operation on a lost-response retry without a second claim", async () => {
  const db = new AdmissionDatabase("case");
  const first = await claimCaseDocumentAnalysisAttempt(db, "document-12345678", "case-12345678", "account-original");
  assert.equal(first.state, "started");
  assert.match(first.token, /^pai_[0-9a-f]{32}$/);
  assert.equal(first.requestedByAccountId, "account-original");

  const retry = await claimCaseDocumentAnalysisAttempt(db, "document-12345678", "case-12345678", "account-retry");
  assert.deepEqual(retry, { ...first, state: "existing" });
  assert.equal(db.claimRuns, 1);
});

test("case admission loses a CAS race safely and returns the winner's exact operation", async () => {
  const db = new AdmissionDatabase("case", terminalCaseRow());
  const winnerToken = `pai_${"a".repeat(32)}`;
  db.raceWinner = {
    status: "processing",
    provider: `private-ai:ocr:${winnerToken}`,
    requester: "account-winner",
  };
  const result = await claimCaseDocumentAnalysisAttempt(db, "document-12345678", "case-12345678", "account-loser");
  assert.deepEqual(result, {
    state: "existing",
    token: winnerToken,
    provider: `private-ai:ocr:${winnerToken}`,
    requestedByAccountId: "account-winner",
  });
  assert.equal(db.claimRuns, 1);
});

test("V118 admission persists the authorized requester and reuses the operation on retry", async () => {
  const db = new AdmissionDatabase("v118", { ...terminalV118Row(), status: "not_started" });
  const first = await claimV118DocumentAnalysisAttempt(db, "document-12345678", "helper-account");
  assert.equal(first.state, "started");
  assert.equal(first.requestedByAccountId, "helper-account");
  assert.equal(db.row.requester, "helper-account");

  const retry = await claimV118DocumentAnalysisAttempt(db, "document-12345678", "different-helper");
  assert.deepEqual(retry, { ...first, state: "existing" });
  assert.equal(db.claimRuns, 1);
});

test("V118 admission returns a concurrent winner and fails closed on malformed active ownership", async () => {
  const db = new AdmissionDatabase("v118", terminalV118Row());
  const winnerToken = `pai_${"b".repeat(32)}`;
  db.raceWinner = {
    status: "processing",
    provider: `private-ai:publishing:${winnerToken}`,
    requester: "account-winner",
  };
  const result = await claimV118DocumentAnalysisAttempt(db, "document-12345678", "account-loser");
  assert.equal(result.token, winnerToken);
  assert.equal(result.requestedByAccountId, "account-winner");
  assert.equal(db.claimRuns, 1);

  const malformed = new AdmissionDatabase("v118", {
    status: "processing",
    provider: "external-provider",
    requester: "account-existing",
  });
  await assert.rejects(
    claimV118DocumentAnalysisAttempt(malformed, "document-12345678", "account-new"),
    (error) => error instanceof PortalActionError && error.status === 409,
  );
  assert.equal(malformed.claimRuns, 0);
});

test("a crash after the D1 claim is healed by exact-ID Workflow verification without a second operation", async () => {
  const token = `pai_${"c".repeat(32)}`;
  const params = { kind: "case", documentId: "document-12345678", token };
  const calls = [];
  const workflow = {
    async create(options) {
      calls.push(["create", options]);
      throw new Error("instance already exists");
    },
    async get(id) {
      calls.push(["get", id]);
      return { async status() { calls.push(["status", id]); return { status: "running" }; } };
    },
  };
  assert.deepEqual(await ensurePrivateAiDocumentAnalysisWorkflow(workflow, params), {
    state: "active",
    status: "running",
  });
  assert.deepEqual(calls, [
    ["create", { id: token, params }],
    ["get", token],
    ["status", token],
  ]);
  assert.deepEqual(await ensurePrivateAiDocumentAnalysisWorkflow({
    async create() { throw new Error("dispatch unavailable"); },
    async get() { throw new Error("not found"); },
  }, params), { state: "unavailable" });
});

test("terminal Workflow states close the exact admission and a failed close can never become 202", async () => {
  const params = { kind: "v118", documentId: "document-12345678", token: `pai_${"d".repeat(32)}` };
  for (const status of ["failed", "errored", "terminated", "complete", "unknown"]) {
    const outcome = await ensurePrivateAiDocumentAnalysisWorkflow({
      async create() { throw new Error("instance already exists"); },
      async get() { return { async status() { return { status }; } }; },
    }, params);
    assert.deepEqual(outcome, { state: "terminal", status });
    const closed = [];
    assert.equal(await healTerminalPrivateAiWorkflowAdmission(outcome, async (code) => closed.push(code)), true);
    assert.deepEqual(closed, [`PRIVATE_AI_WORKFLOW_TERMINAL_${status.toUpperCase()}`]);
  }

  const terminal = { state: "terminal", status: "errored" };
  await assert.rejects(
    healTerminalPrivateAiWorkflowAdmission(terminal, async () => {
      throw new Error("D1 close unavailable");
    }),
    /D1 close unavailable/,
  );
});

test("POST routes heal an existing claim through same-ID dispatch and compensate only new attempts", async () => {
  const [portalDb, v118Db, caseRoute, v118Route] = await Promise.all([
    read("../db/portal.ts"),
    read("../db/v118.ts"),
    read("../app/api/portal/case/document/analysis/route.ts"),
    read("../app/api/portal/v118/documents/analysis/route.ts"),
  ]);
  assert.match(portalDb, /ON CONFLICT\(document_id\)[\s\S]*WHERE case_document_analyses\.status IN \('pending', 'ready', 'needs_review', 'failed', 'unavailable'\)/);
  assert.match(v118Db, /analysis_requested_by_account_id = \?[\s\S]*analysis_status IN \('not_started', 'needs_review', 'failed', 'unavailable'\)/);
  assert.equal((v118Db.match(/analysis_requested_by_account_id TEXT,/g) ?? []).length, 1);

  for (const route of [caseRoute, v118Route]) {
    assert.match(route, /ensurePrivateAiDocumentAnalysisWorkflow\(workflow/);
    assert.match(route, /healTerminalPrivateAiWorkflowAdmission/);
    assert.match(route, /dispatch\.state === "unavailable"/);
    assert.match(route, /operationId: token/);
    assert.match(route, /admission\.state === "existing" \? "PRIVATE_AI_ANALYSIS_IN_PROGRESS"/);
    assert.doesNotMatch(route, /}, 409\);/);
    assert.match(route, /if \(attemptStarted && documentId && provider\)/);
    assert.match(route, /if \(attemptStarted\) await closePendingAnalysis/);
  }
});

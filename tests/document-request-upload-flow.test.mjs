import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { executeApplicantCommand } from "../db/dossier/applicant-commands.ts";

class Statement {
  constructor(statement) {
    this.statement = statement;
    this.values = [];
  }
  bind(...values) {
    this.values = values;
    return this;
  }
  async run() {
    const result = this.statement.run(...this.values);
    return { meta: { changes: Number(result.changes ?? 0) } };
  }
  async first() {
    return this.statement.get(...this.values) ?? null;
  }
  async all() {
    return { results: this.statement.all(...this.values) };
  }
}

class D1Fixture {
  constructor(sqlite) {
    this.sqlite = sqlite;
  }
  prepare(sql) {
    return new Statement(this.sqlite.prepare(sql));
  }
  async batch(statements) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

async function database(requestKind = "document") {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../drizzle/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  for (const name of names) {
    const source = await readFile(new URL(name, directory), "utf8");
    for (const statement of source.split(/--> statement-breakpoint\s*/).map((value) => value.trim()).filter(Boolean)) {
      sqlite.exec(statement);
    }
  }
  sqlite.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('owner-request-flow','owner@example.test','Owner'),
      ('staff-request-flow-account','staff@example.test','Staff');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake-request-flow','owner-request-flow','intake-request-flow-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,status,revision,last_mutation_id)
      VALUES ('dossier-request-flow','owner-request-flow','intake-request-flow','active',1,'dossier-request-flow-mutation');
    INSERT INTO staff_identities(id,account_id,access_subject,status)
      VALUES ('staff-request-flow','staff-request-flow-account','staff-request-flow-subject','active');
    INSERT INTO dossier_upload_sessions(
      id,dossier_id,created_by_account_id,client_request_id,status,
      expected_file_count,expected_total_bytes,expires_at
    ) VALUES (
      'session-request-flow','dossier-request-flow','owner-request-flow','client-request-flow',
      'open',1,10,'2099-01-01T00:00:00.000Z'
    );
    INSERT INTO source_assets(
      id,dossier_id,upload_session_id,origin,storage_key,sha256,
      original_filename_encrypted,declared_content_type,verified_content_type,
      size_bytes,storage_version,status,last_mutation_id,uploaded_by_account_id,stored_at
    ) VALUES (
      'asset-request-flow','dossier-request-flow','session-request-flow','intake_r1',
      'objects/request-flow','${"a".repeat(64)}','ag1.key.iv.filename','application/pdf',
      'application/pdf',10,'r2-version','stored','asset-request-flow-mutation',
      'owner-request-flow',CURRENT_TIMESTAMP
    );
    INSERT INTO legacy_entity_links(
      id,dossier_id,source_system,source_kind,source_id,target_kind,target_id,import_state
    ) VALUES (
      'link-request-flow','dossier-request-flow','intake_documents','file','intake-file-request-flow',
      'source_asset','asset-request-flow','verified'
    );
    INSERT INTO dossier_tasks(
      id,dossier_id,task_kind,title_encrypted,assignee_kind,assignee_id,status,
      created_by_kind,created_by_id,completed_at
    ) VALUES (
      'support_dossier-request-flow','dossier-request-flow','support_conversation',
      'ag1.key.iv.title','queue','applicant_support','completed','staff','staff-request-flow',
      CURRENT_TIMESTAMP
    );
    INSERT INTO dossier_information_requests(
      id,dossier_id,requested_by_staff_id,request_encrypted,request_kind,status
    ) VALUES (
      'supportreq_request_flow','dossier-request-flow','staff-request-flow',
      'ag1.key.iv.request','${requestKind}','open'
    );
  `);
  return new D1Fixture(sqlite);
}

function context(db, idempotencyKey = "request-flow-idempotency") {
  return {
    db,
    user: {
      authUserId: "auth-owner-request-flow",
      authSessionId: "session-owner-request-flow",
      displayName: "Owner",
      email: "owner@example.test",
      emailVerified: true,
      fullName: null,
    },
    principal: {
      kind: "account",
      id: "owner-request-flow",
      authUserId: "auth-owner-request-flow",
      emailVerified: true,
    },
    dossier: {
      id: "dossier-request-flow",
      owner_account_id: "owner-request-flow",
      intake_id: "intake-request-flow",
      status: "active",
      revision: 1,
      last_mutation_id: "dossier-request-flow-mutation",
      created_at: "2026-09-05 00:00:00",
      updated_at: "2026-09-05 00:00:00",
    },
    requestId: "request-flow-http-id",
    idempotencyKey,
    expectedRevision: 1,
    path: ["upload-sessions", "session-request-flow"],
    body: {
      action: "complete",
      intakeFileIds: ["intake-file-request-flow"],
      answerRequestId: "supportreq_request_flow",
    },
  };
}

test("a requested document upload returns the request to staff review atomically", async (t) => {
  const db = await database();
  t.after(() => db.sqlite.close());

  const first = await executeApplicantCommand(context(db));
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.request, {
    id: "supportreq_request_flow",
    status: "answered_pending_review",
    responseUploadSessionId: "session-request-flow",
  });
  assert.deepEqual(
    { ...db.sqlite.prepare(`SELECT status, response_upload_session_id FROM dossier_information_requests
      WHERE id = 'supportreq_request_flow'`).get() },
    { status: "answered_pending_review", response_upload_session_id: "session-request-flow" },
  );
  assert.deepEqual(
    { ...db.sqlite.prepare(`SELECT status, assignee_kind, assignee_id FROM dossier_tasks
      WHERE id = 'support_dossier-request-flow'`).get() },
    { status: "open", assignee_kind: "queue", assignee_id: "applicant_support" },
  );
  assert.equal(
    db.sqlite.prepare("SELECT status FROM dossier_upload_sessions WHERE id = 'session-request-flow'").get().status,
    "completed",
  );
  assert.equal(db.sqlite.prepare("SELECT revision FROM dossiers WHERE id = 'dossier-request-flow'").get().revision, 2);

  const replay = await executeApplicantCommand(context(db));
  assert.deepEqual(replay, first);
});

test("an upload cannot be attached to a question request", async (t) => {
  const db = await database("question");
  t.after(() => db.sqlite.close());

  await assert.rejects(
    executeApplicantCommand(context(db, "request-flow-question-idempotency")),
    (error) => error?.code === "NOT_FOUND" && error?.status === 404,
  );
  assert.equal(db.sqlite.prepare("SELECT status FROM dossier_upload_sessions WHERE id = 'session-request-flow'").get().status, "open");
  assert.equal(db.sqlite.prepare("SELECT revision FROM dossiers WHERE id = 'dossier-request-flow'").get().revision, 1);
});

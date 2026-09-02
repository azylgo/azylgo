import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  commitV118ProfileDocumentDeletion,
  drainV118ObjectDeletionQueue,
} from "../db/v118-document-delete.ts";
import { reconcileExpiredV118Uploads } from "../db/v118-cleanup.ts";

class SqliteD1Statement {
  constructor(statement, bindings = []) {
    this.statement = statement;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new SqliteD1Statement(this.statement, bindings);
  }

  async run() {
    const result = this.statement.run(...this.bindings);
    return { success: true, meta: { changes: Number(result.changes) } };
  }

  async all() {
    return { success: true, results: this.statement.all(...this.bindings) };
  }

  async first() {
    return this.statement.get(...this.bindings) ?? null;
  }
}

class SqliteD1Database {
  constructor(database) {
    this.database = database;
  }

  prepare(sql) {
    return new SqliteD1Statement(this.database.prepare(sql));
  }

  async batch(statements) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

function deletionDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE v118_profile_documents (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, object_key TEXT NOT NULL,
      extracted_object_key TEXT, size_bytes INTEGER NOT NULL, session_id TEXT NOT NULL,
      upload_status TEXT NOT NULL, deleted_at TEXT, analysis_status TEXT NOT NULL,
      analysis_provider TEXT NOT NULL, failure_reason TEXT NOT NULL DEFAULT '', digest TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
    );
    CREATE TABLE v118_upload_sessions (
      id TEXT PRIMARY KEY, profile_id TEXT DEFAULT 'profile-12345678', account_id TEXT DEFAULT 'account-12345678',
      status TEXT DEFAULT 'active', file_count INTEGER, total_bytes INTEGER,
      expires_at TEXT DEFAULT '2999-01-01 00:00:00', created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
    );
    CREATE TABLE v118_profile_observations (
      profile_id TEXT, observation_key TEXT DEFAULT '', source_id TEXT, superseded_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE v118_proceeding_candidates (profile_id TEXT, source_id TEXT, status TEXT, updated_at TEXT);
    CREATE TABLE v118_review_items (
      profile_id TEXT, source_key TEXT, kind TEXT, status TEXT, review_level TEXT DEFAULT 'R1',
      decision_note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
    );
    CREATE TABLE v118_document_bundles (id TEXT PRIMARY KEY, profile_id TEXT, status TEXT, deleted_at TEXT, updated_at TEXT);
    CREATE TABLE v118_document_bundle_items (bundle_id TEXT, document_id TEXT);
    CREATE TABLE v118_audit_events (id TEXT PRIMARY KEY, account_id TEXT, profile_id TEXT, action TEXT, object_id TEXT, metadata_json TEXT);
    CREATE TABLE v118_object_deletion_queue (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, profile_id TEXT NOT NULL,
      object_key TEXT NOT NULL UNIQUE, attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE private_ai_analysis_receipts (
      id TEXT PRIMARY KEY, kind TEXT, document_id TEXT, extracted_object_key TEXT
    );
    CREATE TABLE private_ai_r2_cleanup_outbox (
      id TEXT PRIMARY KEY, object_key TEXT UNIQUE, kind TEXT, document_id TEXT,
      workflow_token TEXT, reason TEXT, status TEXT, attempts INTEGER DEFAULT 0,
      last_error TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP, completed_at TEXT
    );
  `);
  return { sqlite, d1: new SqliteD1Database(sqlite) };
}

test("deleting a profile document invalidates every derived dossier artifact", async () => {
  const persistence = await readFile(new URL("../db/v118-document-delete.ts", import.meta.url), "utf8");
  assert.match(persistence, /superseded_at = CURRENT_TIMESTAMP/);
  assert.match(persistence, /v118_proceeding_candidates SET status = 'superseded'/);
  assert.match(persistence, /v118_review_items SET status = 'rejected'/);
  assert.match(persistence, /v118_document_bundles SET status = 'dissolved'/);
  assert.match(persistence, /DELETE FROM v118_document_bundle_items/);
  assert.match(persistence, /v118\.document_deleted/);
});

test("private object deletion is queued and retried instead of becoming an orphan", async () => {
  const persistence = await readFile(new URL("../db/v118-document-delete.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/route.ts", import.meta.url), "utf8");
  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(persistence, /v118_object_deletion_queue/);
  assert.match(persistence, /bindings\.bucket\.delete/);
  assert.match(persistence, /attempts = attempts \+ 1/);
  assert.match(persistence, /last_error/);
  assert.match(route, /deleteV118ProfileDocumentSafely/);
  assert.match(route, /retryV118ObjectDeletionQueue/);
  assert.match(worker, /drainV118ObjectDeletionQueue/);
  assert.doesNotMatch(route, /deleteV118ProfileDocument\(/);
});

test("delete and private-AI publication serialize without losing any durable R2 key", async () => {
  const { sqlite, d1 } = deletionDatabase();
  sqlite.prepare(`INSERT INTO v118_profile_documents
    (id, profile_id, object_key, extracted_object_key, size_bytes, session_id, upload_status,
     analysis_status, analysis_provider)
    VALUES (?, ?, ?, ?, ?, ?, 'stored', 'processing', ?)`)
    .run("document-12345678", "profile-12345678", "original.png", "previous.md", 100, "session-12345678", "private-ai:ocr:token");
  sqlite.prepare("INSERT INTO v118_upload_sessions (id, file_count, total_bytes) VALUES (?, 1, 100)")
    .run("session-12345678");
  sqlite.prepare("INSERT INTO private_ai_analysis_receipts VALUES (?, 'v118', ?, ?)")
    .run("receipt-before", "document-12345678", "receipt-before.md");
  sqlite.prepare(`INSERT INTO private_ai_r2_cleanup_outbox
    (id, object_key, kind, document_id, workflow_token, reason, status)
    VALUES (?, ?, 'v118', ?, 'token', ?, 'pending')`)
    .run("cleanup-before", "cleanup-before.md", "document-12345678", "replaced-ocr");
  sqlite.prepare(`INSERT INTO private_ai_r2_cleanup_outbox
    (id, object_key, kind, document_id, workflow_token, reason, status)
    VALUES (?, ?, 'v118', ?, 'token-late', 'staging-ocr', 'pending')`)
    .run("cleanup-staging", "staging-late.md", "document-12345678");

  await commitV118ProfileDocumentDeletion(d1, {
    id: "document-12345678",
    profile_id: "profile-12345678",
    object_key: "original.png",
    extracted_object_key: "previous.md",
    size_bytes: 100,
    session_id: "session-12345678",
  }, "account-12345678");

  assert.deepEqual(
    sqlite.prepare("SELECT object_key FROM v118_object_deletion_queue ORDER BY object_key").all().map((row) => row.object_key),
    ["cleanup-before.md", "original.png", "previous.md", "receipt-before.md"],
  );
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM private_ai_analysis_receipts").get().count, 0);
  assert.deepEqual(
    sqlite.prepare("SELECT object_key FROM private_ai_r2_cleanup_outbox").all().map((row) => row.object_key),
    ["staging-late.md"],
  );

  const latePublish = sqlite.prepare(`INSERT INTO private_ai_analysis_receipts
    (id, kind, document_id, extracted_object_key)
    SELECT 'receipt-late', 'v118', ?, 'late.md'
    WHERE EXISTS (SELECT 1 FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL)`)
    .run("document-12345678", "document-12345678");
  assert.equal(Number(latePublish.changes), 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM private_ai_analysis_receipts").get().count, 0);

  let failOnce = true;
  const deleted = [];
  const firstDrain = await drainV118ObjectDeletionQueue({
    db: d1,
    bucket: { async delete(key) {
      if (failOnce) {
        failOnce = false;
        throw new Error("transient");
      }
      deleted.push(key);
    } },
  }, { limit: 100 });
  assert.deepEqual(firstDrain, { deleted: 3, pending: 1 });
  assert.equal(sqlite.prepare("SELECT attempts FROM v118_object_deletion_queue").get().attempts, 1);
  assert.deepEqual(await drainV118ObjectDeletionQueue({
    db: d1,
    bucket: { async delete(key) { deleted.push(key); } },
  }, { limit: 100 }), { deleted: 1, pending: 0 });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM v118_object_deletion_queue").get().count, 0);
  assert.equal(deleted.length, 4);
  sqlite.close();
});

test("expired-session reconciliation uses the same atomic queue and survives transient R2 failure", async () => {
  const { sqlite, d1 } = deletionDatabase();
  sqlite.prepare(`INSERT INTO v118_upload_sessions
    (id, profile_id, account_id, status, file_count, total_bytes, expires_at)
    VALUES (?, ?, ?, 'active', 1, 100, '2000-01-01 00:00:00')`)
    .run("session-expired", "profile-12345678", "account-12345678");
  sqlite.prepare(`INSERT INTO v118_profile_documents
    (id, profile_id, object_key, extracted_object_key, size_bytes, session_id, upload_status,
     analysis_status, analysis_provider, digest)
    VALUES (?, ?, ?, ?, 100, ?, 'stored', 'processing', ?, ?)`)
    .run(
      "document-expired", "profile-12345678", "expired-original.png", "expired-current.md",
      "session-expired", "private-ai:ocr:expired-token", "f".repeat(64),
    );
  sqlite.prepare("INSERT INTO private_ai_analysis_receipts VALUES (?, 'v118', ?, ?)")
    .run("expired-receipt", "document-expired", "expired-receipt.md");

  assert.deepEqual(await reconcileExpiredV118Uploads(d1, {
    accountId: "account-12345678",
    sessionLimit: 5,
    documentLimit: 10,
  }), { expiredSessions: 1, deletedDocuments: 1, pendingRetryDocuments: 0 });
  assert.equal(sqlite.prepare("SELECT status FROM v118_upload_sessions WHERE id = ?").get("session-expired").status, "expired");
  assert.deepEqual(
    sqlite.prepare("SELECT object_key FROM v118_object_deletion_queue ORDER BY object_key").all().map((row) => row.object_key),
    ["expired-current.md", "expired-original.png", "expired-receipt.md"],
  );

  const latePublish = sqlite.prepare(`INSERT INTO private_ai_analysis_receipts
    (id, kind, document_id, extracted_object_key)
    SELECT 'expired-late', 'v118', ?, 'expired-late.md'
    WHERE EXISTS (SELECT 1 FROM v118_profile_documents WHERE id = ? AND deleted_at IS NULL)`)
    .run("document-expired", "document-expired");
  assert.equal(Number(latePublish.changes), 0);

  const failedDrain = await drainV118ObjectDeletionQueue({
    db: d1,
    bucket: { async delete() { throw new Error("transient R2 failure"); } },
  }, { limit: 25 });
  assert.deepEqual(failedDrain, { deleted: 0, pending: 3 });
  assert.equal(sqlite.prepare("SELECT MIN(attempts) AS attempts FROM v118_object_deletion_queue").get().attempts, 1);
  const deleted = [];
  assert.deepEqual(await drainV118ObjectDeletionQueue({
    db: d1,
    bucket: { async delete(key) { deleted.push(key); } },
  }, { limit: 25 }), { deleted: 3, pending: 0 });
  assert.equal(deleted.length, 3);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM v118_object_deletion_queue").get().count, 0);
  sqlite.close();
});

test("Drizzle and the ordered migration chain include all durable v1.18 tables", async () => {
  const config = await readFile(new URL("../drizzle.config.ts", import.meta.url), "utf8");
  const index = await readFile(new URL("../db/index.ts", import.meta.url), "utf8");
  const journal = await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
  assert.match(config, /v118-subject-schema/);
  assert.match(config, /v118-deletion-schema/);
  assert.match(index, /v118SubjectSchema/);
  assert.match(index, /v118DeletionSchema/);
  assert.match(journal, /0015_v118_document_subjects/);
  assert.match(journal, /0016_v118_object_deletion_queue/);
});

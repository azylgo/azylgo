import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { executeApplicantCommand } from "../db/dossier/applicant-commands.ts";
import { getDossierResource } from "../db/dossier/repository.ts";

function d1Adapter(database) {
  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      let values = [];
      const prepared = {
        bind(...nextValues) {
          values = nextValues;
          return prepared;
        },
        async all() {
          return { results: statement.all(...values), meta: { changes: 0 } };
        },
        async first() {
          return statement.get(...values) ?? null;
        },
        async run() {
          const result = statement.run(...values);
          return { meta: { changes: Number(result.changes ?? 0) } };
        },
      };
      return prepared;
    },
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function migratedDatabase() {
  const directory = new URL("../drizzle/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const name of names) {
    const source = await readFile(new URL(`../drizzle/${name}`, import.meta.url), "utf8");
    for (const statement of source.split(/--> statement-breakpoint\s*/).map((value) => value.trim()).filter(Boolean)) {
      database.exec(statement);
    }
  }
  return database;
}

test("document confirmation creates one bounded AI job per page plus one normalized PDF job", async (t) => {
  const database = await migratedDatabase();
  t.after(() => database.close());
  globalThis.__AZYLGO_TEST_ENV__ = {
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: { get: async () => `base64:${"A".repeat(43)}` },
  };
  t.after(() => delete globalThis.__AZYLGO_TEST_ENV__);
  const digest = "a".repeat(64);
  database.exec(`
    INSERT INTO accounts(id,email,display_name)
      VALUES ('account_owner_1234567890','owner@example.test','Owner');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake_1234567890123456','account_owner_1234567890','intake-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,revision,last_mutation_id)
      VALUES (
        'dossier_1234567890123456','account_owner_1234567890',
        'intake_1234567890123456',7,'dossier-mutation'
      );
    INSERT INTO source_assets(
      id,dossier_id,origin,storage_key,sha256,original_filename_encrypted,
      declared_content_type,verified_content_type,size_bytes,storage_version,
      status,last_mutation_id,uploaded_by_account_id,stored_at,verified_at
    ) VALUES (
      'asset_123456789012345678','dossier_1234567890123456','dossier_v2',
      'objects/source-asset','${digest}','ag1.test.iv.filename','image/jpeg','image/jpeg',
      1000,'asset-v1','verified','asset-mutation','account_owner_1234567890',
      CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
    );
    INSERT INTO dossier_pages(
      id,dossier_id,source_asset_id,source_page_number,status
    ) VALUES
      ('page_first_1234567890123','dossier_1234567890123456','asset_123456789012345678',1,'active'),
      ('page_second_123456789012','dossier_1234567890123456','asset_123456789012345678',2,'active');
    INSERT INTO dossier_page_versions(
      id,page_id,version,render_storage_key,render_sha256,width_px,height_px,
      transform_manifest_json,quality_status,created_by_account_id
    ) VALUES
      ('pagev_first_123456789012','page_first_1234567890123',1,
       'renders/first.jpg','${digest}',1200,1800,'{}','good','account_owner_1234567890'),
      ('pagev_second_12345678901','page_second_123456789012',1,
       'renders/second.jpg','${digest}',1200,1800,'{}','good','account_owner_1234567890');
  `);
  const db = d1Adapter(database);
  const principal = Object.freeze({
    kind: "account",
    id: "account_owner_1234567890",
    authUserId: "auth_owner_1234567890",
    emailVerified: true,
  });
  const user = Object.freeze({ id: "auth_owner_1234567890", email: "owner@example.test" });
  const dossier = database.prepare("SELECT * FROM dossiers WHERE id = ?")
    .get("dossier_1234567890123456");

  const created = await executeApplicantCommand({
    db,
    user,
    principal,
    dossier,
    requestId: "request_document_create_123",
    idempotencyKey: "document-create-123",
    expectedRevision: 7,
    path: ["documents"],
    body: {
      action: "create",
      title: "Decision and attachments",
      classificationKey: "unknown",
      pageVersionIds: ["pagev_first_123456789012", "pagev_second_12345678901"],
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.dossierRevision, 8);
  const documentId = created.data.document.id;
  const currentDossier = database.prepare("SELECT * FROM dossiers WHERE id = ?")
    .get("dossier_1234567890123456");

  const confirmed = await executeApplicantCommand({
    db,
    user,
    principal,
    dossier: currentDossier,
    requestId: "request_document_confirm_123",
    idempotencyKey: "document-confirm-123",
    expectedRevision: 8,
    path: ["documents", documentId],
    body: { action: "confirm" },
  });

  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.dossierRevision, 9);
  assert.equal(confirmed.data.document.status, "confirmed");
  const confirmedVersionId = confirmed.data.document.latestVersion.id;
  const jobs = database.prepare(`SELECT id, source_asset_id, stage, input_version
    FROM dossier_processing_jobs ORDER BY stage, id`).all();
  assert.equal(jobs.length, 5);
  assert.equal(jobs.filter((job) => job.stage === "classification").length, 2);
  assert.equal(jobs.filter((job) => job.stage === "extraction").length, 2);
  assert.equal(jobs.filter((job) => job.stage === "normalized_pdf").length, 1);
  assert.deepEqual(new Set(confirmed.data.processingJobs), new Set(jobs.map((job) => job.id)));

  const expectedPages = new Set(["pagev_first_123456789012", "pagev_second_12345678901"]);
  for (const job of jobs.filter((row) => row.stage !== "normalized_pdf")) {
    const input = JSON.parse(job.input_version);
    assert.equal(input.documentVersionId, confirmedVersionId);
    assert.equal(input.operation, job.stage);
    assert.equal(input.pageVersionIds.length, 1);
    assert.equal(expectedPages.has(input.pageVersionIds[0]), true);
    assert.equal(job.source_asset_id, "asset_123456789012345678");
  }
  assert.deepEqual(
    new Set(jobs.filter((job) => job.stage === "classification")
      .map((job) => JSON.parse(job.input_version).pageVersionIds[0])),
    expectedPages,
  );
  assert.deepEqual(
    new Set(jobs.filter((job) => job.stage === "extraction")
      .map((job) => JSON.parse(job.input_version).pageVersionIds[0])),
    expectedPages,
  );
  const normalized = JSON.parse(jobs.find((job) => job.stage === "normalized_pdf").input_version);
  assert.equal(normalized.documentVersionId, confirmedVersionId);
  assert.deepEqual(normalized.pageVersionIds, [...expectedPages]);
  assert.equal(database.prepare("SELECT revision FROM dossiers").get().revision, 9);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM dossier_document_versions WHERE document_id = ?")
    .get(documentId).count, 2);
  const detail = await getDossierResource({
    db,
    dossier: database.prepare("SELECT * FROM dossiers WHERE id = ?")
      .get("dossier_1234567890123456"),
    resource: "documents",
    resourceId: documentId,
    accountId: principal.id,
  });
  assert.equal(detail.status, "confirmed");
  assert.equal(detail.latestVersion.id, confirmedVersionId);
  assert.equal(detail.latestVersion.normalizedPdfReady, false);
  assert.deepEqual(
    detail.pages.map((page) => page.pageVersionId),
    ["pagev_first_123456789012", "pagev_second_12345678901"],
  );
});

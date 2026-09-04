import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { inspectIntakeProcessingImport } from "../db/intake-processing.ts";
import { processDossierIsolationStage } from "../db/dossier/intake-processing-bridge.ts";
import {
  createIntakePiiKeyring,
  encryptIntakePiiJson,
} from "../lib/intake-pii-crypto.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

class Statement {
  constructor(statement) {
    this.statement = statement;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async first() {
    return this.statement.get(...this.values) ?? null;
  }

  async run() {
    const result = this.statement.run(...this.values);
    return { meta: { changes: Number(result.changes) } };
  }

  async all() {
    return { results: this.statement.all(...this.values) };
  }
}

class D1Fixture {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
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

function fixture(status = "AUTO_COMPLETE") {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE processing_jobs (
      id TEXT PRIMARY KEY, source_kind TEXT, source_ref_id TEXT, account_id TEXT,
      status TEXT, failure_code TEXT, current_run_id TEXT
    );
    CREATE TABLE processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT, status TEXT, failure_code TEXT,
      processor_version TEXT
    );
    CREATE TABLE document_pages (
      id TEXT PRIMARY KEY, job_id TEXT, run_id TEXT, page_number INTEGER,
      status TEXT
    );
    CREATE TABLE machine_extractions (
      id TEXT PRIMARY KEY, job_id TEXT, run_id TEXT, page_id TEXT,
      candidate_kind TEXT
    );
    INSERT INTO processing_jobs VALUES (
      'intake_job_12345678','INTAKE_DOCUMENT','source_file_12345678',
      'account_12345678','${status}','${status === "AUTO_COMPLETE" ? "NONE" : "NONE"}',
      'intake_run_12345678'
    );
    INSERT INTO processing_runs VALUES (
      'intake_run_12345678','intake_job_12345678',
      '${status === "AUTO_COMPLETE" ? "AUTO_COMPLETE" : "STARTED"}',
      'NONE','intake-r1'
    );
    INSERT INTO document_pages VALUES (
      'legacy_page_12345678','intake_job_12345678','intake_run_12345678',1,
      'OCR_PRIMARY'
    );
    INSERT INTO machine_extractions VALUES (
      'legacy_ocr_12345678','intake_job_12345678','intake_run_12345678',
      'legacy_page_12345678','MACHINE_TEXT'
    );
  `);
  return db;
}

test("intake import inspection exposes only a complete automatic run", async () => {
  const ready = await inspectIntakeProcessingImport({
    db: fixture("AUTO_COMPLETE"),
    sourceRefId: "source_file_12345678",
    accountId: "account_12345678",
  });
  assert.deepEqual(ready, {
    state: "ready",
    jobId: "intake_job_12345678",
    runId: "intake_run_12345678",
    processorVersion: "intake-r1",
    pageCount: 1,
  });

  const pending = await inspectIntakeProcessingImport({
    db: fixture("PROCESSING"),
    sourceRefId: "source_file_12345678",
    accountId: "account_12345678",
  });
  assert.deepEqual(pending, { state: "pending" });
});

test("dossier isolation imports bounded OCR windows and exact R2 render evidence", async () => {
  const [bridge, storage, worker] = await Promise.all([
    read("../db/dossier/intake-processing-bridge.ts"),
    read("../db/intake-processing.ts"),
    read("../worker/dossier-processing-entry.ts"),
  ]);
  assert.match(storage, /limit = Math\.min\(25/);
  assert.match(storage, /extractionCount !== pageCount/);
  assert.match(storage, /run\.status = 'AUTO_COMPLETE'/);
  assert.match(bridge, /derivatives\.head\(storageKey\)/);
  assert.match(bridge, /schemaVersion !== "intake-page-render-v1"/);
  assert.match(bridge, /sha256 !== page\.checksumSha256/);
  assert.match(bridge, /encryptDossierText\(page\.text/);
  assert.match(bridge, /encryptDossierJson\(page\.boxes/);
  assert.match(bridge, /IMPORT_PAGE_WINDOW = 10/);
  assert.match(bridge, /renewDossierProcessingLease/);
  assert.match(bridge, /status = 'completed'/);
  assert.match(worker, /current\?\.stage === "isolation"/);
  assert.match(worker, /const preflight = await inspectDossierIsolationStage[\s\S]*const workerId[\s\S]*const claim = await claimDossierProcessingJob/);
  assert.match(worker, /processDossierIsolationStage/);
});

function secret(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => (seed + index) % 256);
  return `base64:${Buffer.from(bytes).toString("base64")}`;
}

test("isolation stage atomically publishes page render and encrypted OCR provenance", async (t) => {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE dossiers (
      id TEXT PRIMARY KEY, status TEXT, revision INTEGER, last_mutation_id TEXT,
      updated_at TEXT
    );
    CREATE TABLE source_assets (
      id TEXT PRIMARY KEY, dossier_id TEXT, uploaded_by_account_id TEXT, status TEXT,
      revision INTEGER, last_mutation_id TEXT, verified_at TEXT, updated_at TEXT,
      upload_session_id TEXT
    );
    CREATE TABLE legacy_entity_links (
      id TEXT PRIMARY KEY, dossier_id TEXT, source_system TEXT, source_kind TEXT,
      source_id TEXT, target_kind TEXT, target_id TEXT, import_state TEXT,
      source_checksum TEXT, updated_at TEXT
    );
    CREATE TABLE processing_jobs (
      id TEXT PRIMARY KEY, source_kind TEXT, source_ref_id TEXT, account_id TEXT,
      status TEXT, failure_code TEXT, current_run_id TEXT
    );
    CREATE TABLE processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT, status TEXT, failure_code TEXT,
      processor_version TEXT
    );
    CREATE TABLE document_pages (
      id TEXT PRIMARY KEY, job_id TEXT, run_id TEXT, page_number INTEGER,
      status TEXT, confidence_bps INTEGER, language TEXT, engine TEXT
    );
    CREATE TABLE machine_extractions (
      id TEXT PRIMARY KEY, job_id TEXT, run_id TEXT, page_id TEXT,
      candidate_kind TEXT, encrypted_candidate TEXT, crypto_context TEXT
    );
    CREATE TABLE dossier_processing_jobs (
      id TEXT PRIMARY KEY, dossier_id TEXT, source_asset_id TEXT, stage TEXT,
      status TEXT, attempt_count INTEGER, lease_owner TEXT, lease_expires_at TEXT,
      failure_code TEXT, input_version TEXT, revision INTEGER,
      updated_at TEXT, completed_at TEXT
    );
    CREATE TABLE dossier_processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT, attempt_number INTEGER,
      processor_release TEXT, status TEXT, failure_code TEXT,
      started_at TEXT, finished_at TEXT
    );
    CREATE TABLE dossier_pages (
      id TEXT PRIMARY KEY, dossier_id TEXT, source_asset_id TEXT,
      source_page_number INTEGER, status TEXT, UNIQUE(source_asset_id, source_page_number)
    );
    CREATE TABLE dossier_page_versions (
      id TEXT PRIMARY KEY, page_id TEXT, version INTEGER, render_storage_key TEXT,
      render_sha256 TEXT, width_px INTEGER, height_px INTEGER,
      transform_manifest_json TEXT, quality_status TEXT, created_by_account_id TEXT,
      UNIQUE(page_id, version), UNIQUE(render_storage_key)
    );
    CREATE TABLE dossier_processing_artifacts (
      id TEXT PRIMARY KEY, dossier_id TEXT, run_id TEXT, page_version_id TEXT,
      document_version_id TEXT, artifact_kind TEXT, storage_key TEXT, sha256 TEXT,
      schema_version TEXT, manifest_json TEXT, status TEXT DEFAULT 'ready'
    );
    CREATE TABLE dossier_ocr_artifacts (
      id TEXT PRIMARY KEY, processing_artifact_id TEXT, page_version_id TEXT,
      language_tag TEXT, confidence_bps INTEGER, text_encrypted TEXT,
      boxes_encrypted TEXT, engine_release TEXT
    );
    INSERT INTO dossiers VALUES (
      'dossier_12345678901234567890','active',7,'upload:complete','2026-08-31T00:00:00Z'
    );
    INSERT INTO source_assets VALUES (
      'asset_12345678901234567890','dossier_12345678901234567890',
      'account_12345678','stored',1,'asset:stored',NULL,'2026-08-31T00:00:00Z',NULL
    );
    INSERT INTO legacy_entity_links VALUES (
      'link_12345678','dossier_12345678901234567890','intake_documents','file',
      'source_file_12345678','source_asset','asset_12345678901234567890',
      'hash_pending',NULL,'2026-08-31T00:00:00Z'
    );
    INSERT INTO processing_jobs VALUES (
      'intake_job_12345678','INTAKE_DOCUMENT','source_file_12345678',
      'account_12345678','AUTO_COMPLETE','NONE','intake_run_12345678'
    );
    INSERT INTO processing_runs VALUES (
      'intake_run_12345678','intake_job_12345678','AUTO_COMPLETE','NONE','intake-r1'
    );
    INSERT INTO document_pages VALUES (
      'legacy_page_12345678','intake_job_12345678','intake_run_12345678',1,
      'OCR_PRIMARY',9000,'pol','tesseract-5'
    );
    INSERT INTO dossier_processing_jobs VALUES (
      'job_12345678901234567890','dossier_12345678901234567890',
      'asset_12345678901234567890','isolation','processing',1,
      'processor:test-worker','2099-01-01T00:00:00Z','',
      'source-version',1,'2026-08-31T00:00:00Z',NULL
    );
    INSERT INTO dossier_processing_runs VALUES (
      'run_12345678901234567890','job_12345678901234567890',1,
      'dossier-processing-v1','started','','2026-08-31T00:00:00Z',NULL
    );
  `);
  const keySource = secret(21);
  const keyring = await createIntakePiiKeyring({
    current: { id: "test-current", secret: keySource },
  });
  const checksum = "a".repeat(64);
  const cryptoContext = "processing:intake_job_12345678:run:intake_run_12345678:page:1:machine";
  const encrypted = await encryptIntakePiiJson({
    text: "Urząd do Spraw Cudzoziemców",
    boxes: [],
    checksumSha256: checksum,
  }, cryptoContext, keyring);
  db.sqlite.prepare(`INSERT INTO machine_extractions VALUES (?,?,?,?,?,?,?)`).run(
    "legacy_ocr_12345678",
    "intake_job_12345678",
    "intake_run_12345678",
    "legacy_page_12345678",
    "MACHINE_TEXT",
    encrypted,
    cryptoContext,
  );
  globalThis.__AZYLGO_TEST_ENV__ = {
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: { get: async () => keySource },
  };
  t.after(() => delete globalThis.__AZYLGO_TEST_ENV__);
  const derivatives = {
    async head(key) {
      assert.equal(key, "intake-processing-renders/intake_job_12345678/intake_run_12345678/page-1.render");
      return {
        size: 3,
        httpMetadata: { contentType: "image/png" },
        customMetadata: {
          sha256: checksum,
          sizeBytes: "3",
          widthPx: "100",
          heightPx: "200",
          schemaVersion: "intake-page-render-v1",
        },
      };
    },
  };
  const result = await processDossierIsolationStage({
    db,
    derivatives,
    runId: "run_12345678901234567890",
    workerId: "processor:test-worker",
    job: {
      id: "job_12345678901234567890",
      dossier_id: "dossier_12345678901234567890",
      source_asset_id: "asset_12345678901234567890",
      stage: "isolation",
      status: "processing",
      priority: 50,
      attempt_count: 1,
      lease_owner: "processor:test-worker",
      lease_expires_at: "2099-01-01T00:00:00Z",
      failure_code: "",
      input_version: "source-version",
      revision: 1,
      dossier_revision: 7,
      dossier_status: "active",
      storage_key: "private/source",
      source_sha256: null,
      declared_content_type: "application/pdf",
      verified_content_type: "application/pdf",
      size_bytes: 100,
      source_status: "stored",
    },
  });
  assert.equal(result.pageCount, 1);
  assert.equal(db.sqlite.prepare("SELECT revision FROM dossiers").get().revision, 8);
  assert.equal(db.sqlite.prepare("SELECT status FROM source_assets").get().status, "verified");
  assert.equal(db.sqlite.prepare("SELECT status FROM dossier_processing_jobs").get().status, "completed");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_pages").get().count, 1);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_page_versions").get().count, 1);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_processing_artifacts").get().count, 2);
  const ocr = db.sqlite.prepare("SELECT text_encrypted, boxes_encrypted FROM dossier_ocr_artifacts").get();
  assert.match(ocr.text_encrypted, /^ag1\./);
  assert.match(ocr.boxes_encrypted, /^ag1\./);
});

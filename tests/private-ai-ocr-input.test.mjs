import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  preparePrivateAiExtraction,
  privateAiResultCommandBody,
} from "../db/dossier/private-ai-input.ts";
import {
  createIntakePiiKeyring,
  encryptIntakePiiText,
} from "../lib/intake-pii-crypto.ts";
import { sha256Hex } from "../lib/server/crypto/dossier-envelope.ts";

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
}

function secret(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => (seed + index) % 256);
  return `base64:${Buffer.from(bytes).toString("base64")}`;
}

test("private reasoning receives bounded OCR text with language and RTL metadata, never page base64", async (t) => {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE ai_model_releases (id TEXT PRIMARY KEY, status TEXT, risk_tier TEXT);
    CREATE TABLE ai_prompt_releases (
      id TEXT PRIMARY KEY, status TEXT, version INTEGER,
      template_encrypted TEXT, template_sha256 TEXT
    );
    CREATE TABLE extraction_schema_releases (
      id TEXT PRIMARY KEY, status TEXT, schema_key TEXT,
      schema_json TEXT, schema_sha256 TEXT
    );
    CREATE TABLE ai_evaluation_runs (
      id TEXT PRIMARY KEY, model_release_id TEXT, prompt_release_id TEXT,
      schema_release_id TEXT, decision TEXT, created_at TEXT
    );
    CREATE TABLE dossier_documents (id TEXT PRIMARY KEY, dossier_id TEXT, status TEXT);
    CREATE TABLE dossier_document_versions (
      id TEXT PRIMARY KEY, document_id TEXT, created_at TEXT, version INTEGER
    );
    CREATE TABLE dossier_document_version_pages (
      document_version_id TEXT, page_version_id TEXT, position INTEGER
    );
    CREATE TABLE dossier_page_versions (id TEXT PRIMARY KEY, page_id TEXT);
    CREATE TABLE dossier_pages (
      id TEXT PRIMARY KEY, source_asset_id TEXT, status TEXT
    );
    CREATE TABLE dossier_processing_artifacts (
      id TEXT PRIMARY KEY, page_version_id TEXT, artifact_kind TEXT,
      status TEXT, created_at TEXT
    );
    CREATE TABLE dossier_ocr_artifacts (
      id TEXT PRIMARY KEY, processing_artifact_id TEXT, page_version_id TEXT,
      text_encrypted TEXT, language_tag TEXT
    );
    INSERT INTO ai_model_releases VALUES ('model-release','active','high');
    INSERT INTO ai_evaluation_runs VALUES (
      'evaluation-run','model-release','prompt-release','schema-release','pass',
      '2026-08-31T00:00:00Z'
    );
    INSERT INTO dossier_documents VALUES (
      'document_12345678','dossier_12345678','confirmed'
    );
    INSERT INTO dossier_document_versions VALUES (
      'document_version_12345678','document_12345678','2026-08-31T00:00:00Z',1
    );
    INSERT INTO dossier_document_version_pages VALUES (
      'document_version_12345678','page_version_12345678',0
    );
    INSERT INTO dossier_page_versions VALUES ('page_version_12345678','page_12345678');
    INSERT INTO dossier_pages VALUES ('page_12345678','asset_12345678','active');
    INSERT INTO dossier_processing_artifacts VALUES (
      'ocr_artifact_12345678','page_version_12345678','ocr','ready',
      '2026-08-31T00:00:00Z'
    );
  `);
  const keySource = secret(31);
  const keyring = await createIntakePiiKeyring({
    current: { id: "test-current", secret: keySource },
  });
  const promptTemplate = "Extract delivery dates exactly as written and return source offsets.";
  const promptEncrypted = await encryptIntakePiiText(
    promptTemplate,
    "dossier:governance:ai-prompt:prompt-release:v1",
    keyring,
  );
  const schemaJson = '{"type":"object"}';
  db.sqlite.prepare("INSERT INTO ai_prompt_releases VALUES (?,?,?,?,?)").run(
    "prompt-release",
    "active",
    1,
    promptEncrypted,
    await sha256Hex(promptTemplate),
  );
  db.sqlite.prepare("INSERT INTO extraction_schema_releases VALUES (?,?,?,?,?)").run(
    "schema-release",
    "active",
    "asylum.document.facts",
    schemaJson,
    await sha256Hex(schemaJson),
  );
  const ocrText = "تاريخ تسليم القرار ٣١ أغسطس ٢٠٢٦";
  const encrypted = await encryptIntakePiiText(
    ocrText,
    "dossier:dossier_12345678:ocr-text:ocr_12345678:v1",
    keyring,
  );
  db.sqlite.prepare("INSERT INTO dossier_ocr_artifacts VALUES (?,?,?,?,?)").run(
    "ocr_12345678",
    "ocr_artifact_12345678",
    "page_version_12345678",
    encrypted,
    "ar",
  );
  globalThis.__AZYLGO_TEST_ENV__ = {
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: { get: async () => keySource },
  };
  t.after(() => delete globalThis.__AZYLGO_TEST_ENV__);
  const prepared = await preparePrivateAiExtraction({
    db,
    maximumCiphertextBytes: 1_000_000,
    job: {
      id: "job_12345678901234567890",
      dossier_id: "dossier_12345678",
      source_asset_id: "asset_12345678",
      stage: "extraction",
      status: "processing",
      priority: 70,
      attempt_count: 1,
      lease_owner: "processor:test",
      lease_expires_at: "2099-01-01T00:00:00Z",
      failure_code: "",
      input_version: JSON.stringify({
        documentVersionId: "document_version_12345678",
        operation: "extraction",
        pageVersionIds: ["page_version_12345678"],
      }),
      revision: 1,
      dossier_revision: 1,
      dossier_status: "active",
      storage_key: "unused",
      source_sha256: null,
      declared_content_type: "image/png",
      verified_content_type: "image/png",
      size_bytes: 3,
      source_status: "verified",
    },
  });
  assert.equal(prepared.bundle.sources.length, 1);
  assert.equal(prepared.bundle.sources[0].text, ocrText);
  assert.equal(prepared.bundle.sources[0].language, "ar");
  assert.equal(prepared.bundle.sources[0].direction, "rtl");
  assert.equal(Object.hasOwn(prepared.bundle.sources[0], "bytesBase64"), false);
  const governedTask = JSON.parse(prepared.bundle.task.query);
  assert.equal(governedTask.promptTemplate, promptTemplate);
  assert.deepEqual(governedTask.extractionSchema, { type: "object" });
  assert.equal(governedTask.releases.promptReleaseId, "prompt-release");
  const source = prepared.bundle.sources[0];
  const body = privateAiResultCommandBody({
    prepared,
    privateAiManifestDigest: `sha256:${"b".repeat(64)}`,
    privateAiDeploymentDigest: `sha256:${"c".repeat(64)}`,
    result: {
      schemaVersion: "azylgo.private-ai.result.v1",
      jobId: "job_12345678901234567890",
      attemptId: "runtime_attempt_12345678901234567890",
      manifestId: "manifest-v1",
      inputDigest: `sha256:${"d".repeat(64)}`,
      resultDigest: `sha256:${"e".repeat(64)}`,
      claims: [{
        claimId: "document.delivery_date",
        value: "2026-08-31",
        certainty: "observed",
        sourceAnchors: [{
          documentVersionId: source.documentVersionId,
          page: source.page,
          sourceDigest: source.sourceDigest,
          textStart: 0,
          textEnd: 4,
        }],
      }],
      unknowns: [],
    },
  });
  assert.equal(body.privateAiAttemptId, "runtime_attempt_12345678901234567890");
  assert.equal(body.candidates[0].anchors[0].excerpt, ocrText.slice(0, 4));
});

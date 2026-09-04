import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  DossierRenderStageError,
  processDossierRenderStage,
} from "../db/dossier/render-stage.ts";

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

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function arrayBuffer(bytes) {
  const copy = Uint8Array.from(bytes);
  return copy.buffer;
}

function stream(bytes) {
  const copy = Uint8Array.from(bytes);
  return new ReadableStream({
    start(controller) {
      controller.enqueue(copy);
      controller.close();
    },
  });
}

async function collect(readable) {
  const parts = [];
  let total = 0;
  for await (const part of readable) {
    parts.push(part);
    total += part.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

class R2Fixture {
  objects = new Map();

  seed(key, bytes, contentType, customMetadata = {}) {
    const body = Uint8Array.from(bytes);
    this.objects.set(key, {
      bytes: body,
      contentType,
      customMetadata,
      checksum: arrayBuffer(createHash("sha256").update(body).digest()),
    });
  }

  object(key, includeBody) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return {
      key,
      size: stored.bytes.byteLength,
      httpMetadata: { contentType: stored.contentType },
      customMetadata: stored.customMetadata,
      checksums: { sha256: stored.checksum },
      ...(includeBody ? { body: stream(stored.bytes) } : {}),
    };
  }

  async get(key) {
    return this.object(key, true);
  }

  async head(key) {
    return this.object(key, false);
  }

  async put(key, value, options) {
    if (this.objects.has(key) && options?.onlyIf?.etagDoesNotMatch === "*") return null;
    const bytes = value instanceof Uint8Array ? Uint8Array.from(value) : await collect(value);
    this.objects.set(key, {
      bytes,
      contentType: options.httpMetadata.contentType,
      customMetadata: options.customMetadata,
      checksum: arrayBuffer(options.sha256),
    });
    return this.object(key, false);
  }
}

function fixture() {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE dossiers (
      id TEXT PRIMARY KEY, status TEXT, revision INTEGER, last_mutation_id TEXT,
      updated_at TEXT
    );
    CREATE TABLE source_assets (
      id TEXT PRIMARY KEY, dossier_id TEXT, storage_version TEXT, revision INTEGER,
      status TEXT
    );
    CREATE TABLE dossier_pages (
      id TEXT PRIMARY KEY, dossier_id TEXT, source_asset_id TEXT,
      source_page_number INTEGER, status TEXT, revision INTEGER, updated_at TEXT
    );
    CREATE TABLE dossier_page_versions (
      id TEXT PRIMARY KEY, page_id TEXT, version INTEGER, parent_version_id TEXT,
      render_storage_key TEXT UNIQUE, render_sha256 TEXT, width_px INTEGER,
      height_px INTEGER, transform_manifest_json TEXT, quality_status TEXT,
      created_by_account_id TEXT, UNIQUE(page_id, version)
    );
    CREATE TABLE dossier_processing_jobs (
      id TEXT PRIMARY KEY, dossier_id TEXT, source_asset_id TEXT, stage TEXT,
      status TEXT, priority INTEGER, attempt_count INTEGER, lease_owner TEXT,
      lease_expires_at TEXT, failure_code TEXT, input_version TEXT, revision INTEGER,
      updated_at TEXT, completed_at TEXT
    );
    CREATE TABLE dossier_processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT, attempt_number INTEGER,
      processor_release TEXT, status TEXT, failure_code TEXT,
      started_at TEXT, finished_at TEXT
    );
    CREATE TABLE dossier_processing_artifacts (
      id TEXT PRIMARY KEY, dossier_id TEXT, run_id TEXT, page_version_id TEXT,
      document_version_id TEXT, artifact_kind TEXT, storage_key TEXT, sha256 TEXT,
      schema_version TEXT, manifest_json TEXT, status TEXT DEFAULT 'ready'
    );
    CREATE TABLE dossier_artifact_manifests (
      id TEXT PRIMARY KEY, dossier_id TEXT, artifact_kind TEXT, artifact_id TEXT,
      manifest_json TEXT, manifest_sha256 TEXT
    );
    INSERT INTO dossiers VALUES (
      'dossier_12345678901234567890','active',7,'page:rotate-request',
      '2026-09-01T00:00:00.000Z'
    );
    INSERT INTO source_assets VALUES (
      'asset_12345678901234567890','dossier_12345678901234567890',
      'asset-v1',2,'verified'
    );
    INSERT INTO dossier_pages VALUES (
      'page_12345678901234567890','dossier_12345678901234567890',
      'asset_12345678901234567890',1,'active',1,'2026-09-01T00:00:00.000Z'
    );
    INSERT INTO dossier_page_versions VALUES (
      'pagev_parent_123456789012345','page_12345678901234567890',1,NULL,
      'renders/parent.png','SOURCE_DIGEST',100,200,'{}','good',
      'account_12345678901234567890'
    );
    INSERT INTO dossier_processing_jobs VALUES (
      'job_12345678901234567890','dossier_12345678901234567890',
      'asset_12345678901234567890','render','processing',75,1,
      'processor:test-worker','2099-01-01T00:00:00.000Z','',
      '{"assetVersion":"asset-v1","degrees":90,"operation":"rotate","pageId":"page_12345678901234567890","parentPageVersionId":"pagev_parent_123456789012345"}',
      2,'2026-09-01T00:00:00.000Z',NULL
    );
    INSERT INTO dossier_processing_runs VALUES (
      'run_12345678901234567890','job_12345678901234567890',1,
      'dossier-processing-v1','started','','2026-09-01T00:00:00.000Z',NULL
    );
  `);
  const source = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const sourceDigest = digest(source);
  db.sqlite.prepare("UPDATE dossier_page_versions SET render_sha256=? WHERE version=1")
    .run(sourceDigest);
  const r2 = new R2Fixture();
  r2.seed("renders/parent.png", source, "image/png", { sha256: sourceDigest });
  const output = Uint8Array.from([255, 216, 255, 224, 1, 2, 3, 4, 255, 217]);
  const calls = { rotations: [], inputs: 0, info: 0 };
  const images = {
    input(inputStream) {
      calls.inputs += 1;
      return {
        transform(options) {
          calls.rotations.push(options.rotate);
          return {
            async output(options) {
              assert.equal(options.format, "image/jpeg");
              assert.equal(options.quality, 90);
              assert.deepEqual(await collect(inputStream), source);
              return {
                contentType: () => "image/jpeg",
                image: () => stream(output),
              };
            },
          };
        },
      };
    },
    async info(outputStream) {
      calls.info += 1;
      const bytes = await collect(outputStream);
      assert.deepEqual(bytes, output);
      return { format: "image/jpeg", fileSize: bytes.byteLength, width: 200, height: 100 };
    },
  };
  const job = {
    id: "job_12345678901234567890",
    dossier_id: "dossier_12345678901234567890",
    source_asset_id: "asset_12345678901234567890",
    stage: "render",
    status: "processing",
    priority: 75,
    attempt_count: 1,
    lease_owner: "processor:test-worker",
    lease_expires_at: "2099-01-01T00:00:00.000Z",
    failure_code: "",
    input_version: '{"assetVersion":"asset-v1","degrees":90,"operation":"rotate","pageId":"page_12345678901234567890","parentPageVersionId":"pagev_parent_123456789012345"}',
    revision: 2,
    dossier_revision: 7,
    dossier_status: "active",
    storage_key: "source/original",
    source_sha256: sourceDigest,
    declared_content_type: "image/png",
    verified_content_type: "image/png",
    size_bytes: source.byteLength,
    source_status: "verified",
  };
  return { db, r2, images, calls, job };
}

function stageInput(state) {
  return {
    db: state.db,
    images: state.images,
    derivatives: state.r2,
    job: state.job,
    runId: "run_12345678901234567890",
    workerId: "processor:test-worker",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-09-01T01:00:00.000Z"),
  };
}

test("render stage rotates an integrity-checked page and publishes one immutable version", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  const result = await processDossierRenderStage(stageInput(state));

  assert.equal(result.state, "completed");
  assert.equal(result.version, 2);
  assert.deepEqual(state.calls.rotations, [90]);
  assert.equal(state.calls.inputs, 1);
  assert.equal(state.calls.info, 1);
  assert.equal(state.db.sqlite.prepare("SELECT revision FROM dossiers").get().revision, 8);
  assert.equal(state.db.sqlite.prepare("SELECT revision FROM dossier_pages").get().revision, 2);
  assert.equal(state.db.sqlite.prepare("SELECT status FROM dossier_processing_jobs").get().status, "completed");
  assert.equal(state.db.sqlite.prepare("SELECT status FROM dossier_processing_runs").get().status, "completed");
  const page = state.db.sqlite.prepare(`SELECT version, parent_version_id, render_storage_key,
      render_sha256, width_px, height_px, quality_status
    FROM dossier_page_versions WHERE version=2`).get();
  assert.equal(page.parent_version_id, "pagev_parent_123456789012345");
  assert.equal(page.render_storage_key, "dossier-page-renders/job_12345678901234567890.jpg");
  assert.equal(page.width_px, 200);
  assert.equal(page.height_px, 100);
  assert.equal(page.quality_status, "good");
  assert.match(page.render_sha256, /^[0-9a-f]{64}$/);
  assert.equal(state.db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_processing_artifacts").get().count, 1);
  assert.equal(state.db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_artifact_manifests").get().count, 1);
  const stored = await state.r2.head(page.render_storage_key);
  assert.equal(stored.customMetadata.sha256, page.render_sha256);
  assert.equal(stored.customMetadata.schemaVersion, "dossier-page-rotate-v1");
});

test("render stage fails closed before transformation when the source digest differs", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  state.r2.objects.get("renders/parent.png").customMetadata.sha256 = "f".repeat(64);
  await assert.rejects(
    processDossierRenderStage(stageInput(state)),
    (error) => error instanceof DossierRenderStageError
      && error.code === "RENDER_SOURCE_DIGEST_MISMATCH"
      && error.retryable === false,
  );
  assert.equal(state.calls.inputs, 0);
  assert.equal(state.db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_page_versions").get().count, 1);
});

test("processing topology binds Images and routes render jobs to the real stage", async () => {
  const [configSource, worker, applicant] = await Promise.all([
    readFile(new URL("../infra/cloudflare/processing.wrangler.jsonc", import.meta.url), "utf8"),
    readFile(new URL("../worker/dossier-processing-entry.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/dossier/applicant-commands.ts", import.meta.url), "utf8"),
  ]);
  const config = JSON.parse(configSource);
  assert.deepEqual(config.images, { binding: "IMAGES" });
  assert.match(worker, /job\.stage === "render"[\s\S]*processDossierRenderStage/);
  assert.match(worker, /IMAGES: ImagesBinding/);
  assert.match(applicant, /transformOperation !== "rotate"/);
  assert.doesNotMatch(applicant, /\["render", "rotate"\]/);
  const stage = await readFile(new URL("../db/dossier/render-stage.ts", import.meta.url), "utf8");
  assert.match(stage, /MAX_OUTPUT_BYTES = 19_500_000/);
  assert.match(stage, /OUTPUT_QUALITIES = \[90, 82, 74\]/);
});

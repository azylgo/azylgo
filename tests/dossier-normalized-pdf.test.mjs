import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { createDeterministicNormalizedPdf } from "../lib/infra/normalized-pdf.ts";
import {
  NormalizedPdfStageError,
  processNormalizedPdfStage,
} from "../db/dossier/normalized-pdf-stage.ts";

const NOW = new Date("2026-08-31T10:00:00.000Z");
const LEASE = "2026-08-31T10:05:00.000Z";

function concat(parts) {
  const length = parts.reduce((total, part) => total + part.byteLength, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let state = value;
  for (let bit = 0; bit < 8; bit += 1) state = (state >>> 1) ^ ((state & 1) ? 0xedb88320 : 0);
  return state >>> 0;
});

function crc32(bytes) {
  let state = 0xffffffff;
  for (const byte of bytes) state = CRC_TABLE[(state ^ byte) & 0xff] ^ (state >>> 8);
  return (state ^ 0xffffffff) >>> 0;
}

function be32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, false);
  return bytes;
}

function pngChunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  return concat([be32(data.byteLength), typeBytes, data, be32(crc32(concat([typeBytes, data])))]);
}

function png(width, height, [red, green, blue]) {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array(height * ((width * 3) + 1));
  for (let row = 0; row < height; row += 1) {
    const start = row * ((width * 3) + 1);
    raw[start] = 0;
    for (let column = 0; column < width; column += 1) {
      raw.set([red, green, blue], start + 1 + (column * 3));
    }
  }
  return concat([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", new Uint8Array()),
  ]);
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function streamBytes(stream) {
  const reader = stream.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) return concat(chunks);
    chunks.push(value);
  }
}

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
    return { meta: { changes: Number(result.changes) } };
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

function metadata(key, record) {
  return {
    key,
    size: record.reportedSize ?? record.bytes.byteLength,
    etag: record.etag ?? digest(record.bytes).slice(0, 32),
    httpEtag: `"${record.etag ?? digest(record.bytes).slice(0, 32)}"`,
    httpMetadata: record.httpMetadata,
    customMetadata: record.customMetadata,
    checksums: { sha256: record.checksum.slice().buffer },
  };
}

class R2Fixture {
  constructor() {
    this.objects = new Map();
    this.putCount = 0;
    this.getCount = 0;
    this.afterPut = undefined;
  }
  seed(key, bytes, contentType, customMetadata = {}) {
    this.objects.set(key, {
      bytes: bytes.slice(),
      httpMetadata: { contentType },
      customMetadata,
      checksum: createHash("sha256").update(bytes).digest(),
    });
  }
  async head(key) {
    const record = this.objects.get(key);
    return record ? metadata(key, record) : null;
  }
  async get(key) {
    const record = this.objects.get(key);
    if (!record) return null;
    this.getCount += 1;
    const copy = record.bytes.slice();
    return {
      ...metadata(key, record),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(copy);
          controller.close();
        },
      }),
    };
  }
  async put(key, value, options) {
    if (options?.onlyIf?.etagDoesNotMatch === "*" && this.objects.has(key)) return null;
    const bytes = value instanceof ReadableStream ? await streamBytes(value) : new Uint8Array(value);
    const checksum = createHash("sha256").update(bytes).digest();
    assert.deepEqual(checksum, Buffer.from(options.sha256));
    this.putCount += 1;
    this.objects.set(key, {
      bytes: bytes.slice(),
      httpMetadata: options.httpMetadata,
      customMetadata: options.customMetadata,
      checksum,
    });
    await this.afterPut?.();
    return metadata(key, this.objects.get(key));
  }
  async delete(key) {
    this.objects.delete(key);
  }
}

function fixture() {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE dossiers (id TEXT PRIMARY KEY, status TEXT NOT NULL, revision INTEGER NOT NULL);
    CREATE TABLE source_assets (id TEXT PRIMARY KEY);
    CREATE TABLE dossier_processing_jobs (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, source_asset_id TEXT NOT NULL,
      stage TEXT NOT NULL, status TEXT NOT NULL, priority INTEGER NOT NULL,
      attempt_count INTEGER NOT NULL, lease_owner TEXT, lease_expires_at TEXT,
      failure_code TEXT NOT NULL, input_version TEXT NOT NULL, revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
    );
    CREATE TABLE dossier_processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL, attempt_number INTEGER NOT NULL,
      processor_release TEXT NOT NULL, status TEXT NOT NULL, failure_code TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL, finished_at TEXT
    );
    CREATE TABLE dossier_documents (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, status TEXT NOT NULL
    );
    CREATE TABLE dossier_document_versions (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, manifest_json TEXT NOT NULL,
      manifest_sha256 TEXT NOT NULL, normalized_pdf_key TEXT, normalized_pdf_sha256 TEXT,
      confirmation_status TEXT NOT NULL
    );
    CREATE TABLE dossier_pages (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, source_asset_id TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE dossier_page_versions (
      id TEXT PRIMARY KEY, page_id TEXT NOT NULL, render_storage_key TEXT NOT NULL,
      render_sha256 TEXT NOT NULL, width_px INTEGER NOT NULL, height_px INTEGER NOT NULL,
      quality_status TEXT NOT NULL
    );
    CREATE TABLE dossier_document_version_pages (
      document_version_id TEXT NOT NULL, page_version_id TEXT NOT NULL, position INTEGER NOT NULL
    );
    CREATE TABLE dossier_processing_artifacts (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, run_id TEXT NOT NULL,
      page_version_id TEXT, document_version_id TEXT, artifact_kind TEXT NOT NULL,
      storage_key TEXT, sha256 TEXT, schema_version TEXT NOT NULL,
      manifest_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ready',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE dossier_artifact_manifests (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, artifact_kind TEXT NOT NULL,
      artifact_id TEXT NOT NULL, manifest_json TEXT NOT NULL, manifest_sha256 TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(artifact_kind, artifact_id)
    );
  `);
  const pages = [
    { id: "pagev_12345678901234567890", page: "page_12345678901234567890", asset: "asset_12345678901234567890", width: 10, height: 20, bytes: png(10, 20, [210, 25, 40]) },
    { id: "pagev_22345678901234567890", page: "page_22345678901234567890", asset: "asset_22345678901234567890", width: 20, height: 10, bytes: png(20, 10, [20, 70, 210]) },
  ];
  const documentVersionId = "docv_12345678901234567890";
  const pageVersionIds = pages.map((page) => page.id);
  const manifestJson = JSON.stringify({ pageVersionIds });
  const inputVersion = JSON.stringify({ documentVersionId, pageVersionIds });
  db.sqlite.exec(`
    INSERT INTO dossiers VALUES ('dossier_12345678901234567890','active',9);
    INSERT INTO source_assets VALUES ('asset_12345678901234567890'),('asset_22345678901234567890');
    INSERT INTO dossier_documents VALUES ('doc_12345678901234567890','dossier_12345678901234567890','confirmed');
    INSERT INTO dossier_document_versions VALUES (
      '${documentVersionId}','doc_12345678901234567890',
      '${manifestJson.replaceAll("'", "''")}','${digest(manifestJson)}',NULL,NULL,'user_confirmed'
    );
    INSERT INTO dossier_processing_jobs VALUES (
      'job_12345678901234567890','dossier_12345678901234567890','asset_12345678901234567890',
      'normalized_pdf','processing',80,1,'processor:worker-one','${LEASE}','',
      '${inputVersion.replaceAll("'", "''")}',1,'2026-08-31T09:00:00.000Z','2026-08-31T09:00:00.000Z',NULL
    );
    INSERT INTO dossier_processing_runs VALUES (
      'run_12345678901234567890','job_12345678901234567890',1,
      'dossier-processing-v1','started','','2026-08-31T09:59:00.000Z',NULL
    );
  `);
  for (const [position, page] of pages.entries()) {
    db.sqlite.prepare("INSERT INTO dossier_pages VALUES (?,?,?,?)")
      .run(page.page, "dossier_12345678901234567890", page.asset, "active");
    db.sqlite.prepare("INSERT INTO dossier_page_versions VALUES (?,?,?,?,?,?,?)")
      .run(page.id, page.page, `renders/${page.id}.png`, digest(page.bytes), page.width, page.height, "good");
    db.sqlite.prepare("INSERT INTO dossier_document_version_pages VALUES (?,?,?)")
      .run(documentVersionId, page.id, position);
  }
  const r2 = new R2Fixture();
  for (const page of pages) r2.seed(`renders/${page.id}.png`, page.bytes, "image/png");
  const job = {
    id: "job_12345678901234567890",
    dossier_id: "dossier_12345678901234567890",
    source_asset_id: "asset_12345678901234567890",
    stage: "normalized_pdf",
    status: "processing",
    priority: 80,
    attempt_count: 1,
    lease_owner: "processor:worker-one",
    lease_expires_at: LEASE,
    failure_code: "",
    input_version: inputVersion,
    revision: 1,
    dossier_revision: 9,
    dossier_status: "active",
    storage_key: "unused",
    source_sha256: null,
    declared_content_type: "application/pdf",
    verified_content_type: "application/pdf",
    size_bytes: 1,
    source_status: "verified",
  };
  return { db, r2, job, pages, documentVersionId };
}

function stageInput(state, overrides = {}) {
  return {
    db: state.db,
    derivatives: state.r2,
    job: state.job,
    runId: "run_12345678901234567890",
    workerId: "processor:worker-one",
    processorRelease: "dossier-processing-v1",
    now: NOW,
    ...overrides,
  };
}

function extendToFourPages(state) {
  for (const [suffix, color] of [["3", [30, 150, 80]], ["4", [180, 120, 20]]]) {
    const page = {
      id: `pagev_${suffix}2345678901234567890`,
      page: `page_${suffix}2345678901234567890`,
      asset: `asset_${suffix}2345678901234567890`,
      width: 10,
      height: 20,
      bytes: png(10, 20, color),
    };
    const position = state.pages.length;
    state.pages.push(page);
    state.db.sqlite.prepare("INSERT INTO source_assets VALUES (?)").run(page.asset);
    state.db.sqlite.prepare("INSERT INTO dossier_pages VALUES (?,?,?,?)")
      .run(page.page, state.job.dossier_id, page.asset, "active");
    state.db.sqlite.prepare("INSERT INTO dossier_page_versions VALUES (?,?,?,?,?,?,?)")
      .run(page.id, page.page, `renders/${page.id}.png`, digest(page.bytes), page.width, page.height, "good");
    state.db.sqlite.prepare("INSERT INTO dossier_document_version_pages VALUES (?,?,?)")
      .run(state.documentVersionId, page.id, position);
    state.r2.seed(`renders/${page.id}.png`, page.bytes, "image/png");
  }
  const pageVersionIds = state.pages.map((page) => page.id);
  const manifestJson = JSON.stringify({ pageVersionIds });
  const inputVersion = JSON.stringify({ documentVersionId: state.documentVersionId, pageVersionIds });
  state.db.sqlite.prepare(`UPDATE dossier_document_versions
    SET manifest_json = ?, manifest_sha256 = ? WHERE id = ?`
  ).run(manifestJson, digest(manifestJson), state.documentVersionId);
  state.db.sqlite.prepare("UPDATE dossier_processing_jobs SET input_version = ? WHERE id = ?")
    .run(inputVersion, state.job.id);
  state.job.input_version = inputVersion;
}

test("deterministic normalized PDF preserves explicit multi-page order", async () => {
  const pages = [
    { pageVersionId: "pagev_first", bytes: png(10, 20, [210, 25, 40]), contentType: "image/png", widthPx: 10, heightPx: 20 },
    { pageVersionId: "pagev_second", bytes: png(20, 10, [20, 70, 210]), contentType: "image/png", widthPx: 20, heightPx: 10 },
  ];
  const first = await createDeterministicNormalizedPdf(pages.map((page) => ({ ...page, bytes: page.bytes.slice() })));
  const second = await createDeterministicNormalizedPdf(pages.map((page) => ({ ...page, bytes: page.bytes.slice() })));
  const [firstBytes, secondBytes] = await Promise.all([streamBytes(first.stream()), streamBytes(second.stream())]);
  assert.equal(first.sha256, second.sha256);
  assert.deepEqual(firstBytes, secondBytes);
  const document = await PDFDocument.load(firstBytes, { updateMetadata: false });
  assert.equal(document.getPageCount(), 2);
  assert.deepEqual(document.getPages().map((page) => [page.getWidth(), page.getHeight()]), [
    [595.28, 841.89],
    [841.89, 595.28],
  ]);
  first.dispose();
  second.dispose();
});

test("normalized stage verifies sources, stores a real PDF, and is idempotent on recovery", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  const first = await processNormalizedPdfStage(stageInput(state));
  assert.deepEqual(first, { state: "completed" });
  assert.equal(state.r2.putCount, 1);
  const version = state.db.sqlite.prepare(`SELECT normalized_pdf_key, normalized_pdf_sha256
    FROM dossier_document_versions WHERE id = ?`).get(state.documentVersionId);
  assert.match(version.normalized_pdf_key, /^normalized\//);
  assert.match(version.normalized_pdf_sha256, /^[0-9a-f]{64}$/);
  const stored = state.r2.objects.get(version.normalized_pdf_key).bytes;
  assert.equal((await PDFDocument.load(stored, { updateMetadata: false })).getPageCount(), 2);
  assert.equal(state.db.sqlite.prepare("SELECT status FROM dossier_processing_jobs").get().status, "completed");
  assert.equal(state.db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_processing_artifacts").get().count, 1);

  state.db.sqlite.exec(`
    UPDATE dossier_processing_jobs SET status='processing', lease_owner='processor:worker-one',
      lease_expires_at='${LEASE}', completed_at=NULL, attempt_count=2;
    INSERT INTO dossier_processing_runs VALUES (
      'run_22345678901234567890','job_12345678901234567890',2,
      'dossier-processing-v1','started','','2026-08-31T09:59:30.000Z',NULL
    );
  `);
  const recovered = await processNormalizedPdfStage(stageInput(state, {
    runId: "run_22345678901234567890",
  }));
  assert.deepEqual(recovered, { state: "idempotent" });
  assert.equal(state.r2.putCount, 1);
  assert.equal(state.db.sqlite.prepare("SELECT status FROM dossier_processing_jobs").get().status, "completed");
});

test("normalized stage fails closed on render integrity mismatch", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  state.db.sqlite.exec(`UPDATE dossier_page_versions SET render_sha256='${"f".repeat(64)}'
    WHERE id='pagev_12345678901234567890'`);
  await assert.rejects(
    processNormalizedPdfStage(stageInput(state)),
    (error) => error instanceof NormalizedPdfStageError
      && error.code === "NORMALIZED_SOURCE_DIGEST_MISMATCH"
      && error.retryable === false,
  );
  const version = state.db.sqlite.prepare("SELECT normalized_pdf_key FROM dossier_document_versions").get();
  assert.equal(version.normalized_pdf_key, null);
  assert.equal(state.r2.putCount, 0);
});

test("normalized stage treats missing render as retryable and never fakes completion", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  state.r2.objects.delete("renders/pagev_12345678901234567890.png");
  await assert.rejects(
    processNormalizedPdfStage(stageInput(state)),
    (error) => error instanceof NormalizedPdfStageError
      && error.code === "NORMALIZED_SOURCE_UNAVAILABLE"
      && error.retryable === true,
  );
  assert.equal(state.db.sqlite.prepare("SELECT status FROM dossier_processing_jobs").get().status, "processing");
  assert.equal(state.db.sqlite.prepare("SELECT normalized_pdf_key FROM dossier_document_versions").get().normalized_pdf_key, null);
});

test("normalized stage refuses to persist after lease loss", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  state.r2.afterPut = async () => {
    state.db.sqlite.exec("UPDATE dossier_processing_jobs SET lease_owner='processor:other-worker'");
  };
  await assert.rejects(
    processNormalizedPdfStage(stageInput(state)),
    (error) => error instanceof NormalizedPdfStageError
      && error.code === "NORMALIZED_LEASE_LOST"
      && error.retryable === true,
  );
  assert.equal(state.db.sqlite.prepare("SELECT normalized_pdf_key FROM dossier_document_versions").get().normalized_pdf_key, null);
  assert.equal(state.db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_processing_artifacts").get().count, 0);
  assert.equal([...state.r2.objects.keys()].some((key) => key.startsWith("normalized/")), false);
});

test("normalized stage routes a legitimate aggregate above 72 MB to the bounded container assembler", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  extendToFourPages(state);
  for (const page of state.pages) {
    state.r2.objects.get(`renders/${page.id}.png`).reportedSize = 20_000_000;
  }
  const outputSha = "c".repeat(64);
  const multipartEtag = `${"d".repeat(32)}-2`;
  const result = await processNormalizedPdfStage(stageInput(state, {
    largePdfAssembler: async (input) => {
      assert.deepEqual(input.pages.map((page) => page.sizeBytes), [20_000_000, 20_000_000, 20_000_000, 20_000_000]);
      const key = `normalized/${state.job.dossier_id}/${state.documentVersionId}/${state.job.id}/run_12345678901234567890/${outputSha}.pdf`;
      state.r2.objects.set(key, {
        bytes: Uint8Array.of(1),
        reportedSize: 100_000_000,
        etag: multipartEtag,
        httpMetadata: { contentType: "application/pdf" },
        customMetadata: {
          sha256: outputSha,
          sizeBytes: "100000000",
          schemaVersion: "normalized-pdf-v1",
          documentVersionId: state.documentVersionId,
          manifestSha256: digest(JSON.stringify({ pageVersionIds: state.pages.map((page) => page.id) })),
          jobId: state.job.id,
          runId: "run_12345678901234567890",
          integrityProtocol: "r2-multipart-etag-v1",
          multipartEtag,
        },
        checksum: createHash("sha256").update(Uint8Array.of(1)).digest(),
      });
      return { key, sha256: outputSha, sizeBytes: 100_000_000 };
    },
  }));
  assert.deepEqual(result, { state: "completed" });
  assert.equal(state.r2.getCount, 0, "the Worker must not buffer large source pages");
  assert.equal(state.db.sqlite.prepare("SELECT status FROM dossier_processing_jobs").get().status, "completed");
});

test("missing large-PDF container capability is retryable instead of manual-required", async (t) => {
  const state = fixture();
  t.after(() => state.db.sqlite.close());
  extendToFourPages(state);
  for (const page of state.pages) {
    state.r2.objects.get(`renders/${page.id}.png`).reportedSize = 20_000_000;
  }
  await assert.rejects(
    processNormalizedPdfStage(stageInput(state)),
    (error) => error instanceof NormalizedPdfStageError
      && error.code === "NORMALIZED_LARGE_ASSEMBLER_UNAVAILABLE"
      && error.retryable === true,
  );
  assert.equal(state.db.sqlite.prepare("SELECT normalized_pdf_key FROM dossier_document_versions").get().normalized_pdf_key, null);
});

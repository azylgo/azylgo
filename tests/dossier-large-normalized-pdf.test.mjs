import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createLargeNormalizedPdfAssembler,
  createNormalizedPdfCallbackToken,
  handleLargeNormalizedPdfContainerOutbound,
} from "../worker/large-normalized-pdf.ts";

const SECRET = `base64:${Buffer.alloc(32, 73).toString("base64url")}`;
const JOB_ID = "job_12345678901234567890";
const RUN_ID = "run_12345678901234567890";
const WORKER_ID = "processor:worker-one";
const DOCUMENT_VERSION_ID = "docv_12345678901234567890";
const PAGE_VERSION_ID = "pagev_12345678901234567890";
const MANIFEST_SHA256 = "a".repeat(64);

function digest(bytes, algorithm = "sha256") {
  return createHash(algorithm).update(bytes).digest("hex");
}

function concat(parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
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
  async first() {
    return this.statement.get(...this.values) ?? null;
  }
  async run() {
    const result = this.statement.run(...this.values);
    return { meta: { changes: Number(result.changes) } };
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

function sourceFixture() {
  const db = new D1Fixture();
  db.sqlite.exec(`
    CREATE TABLE dossier_processing_jobs (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, stage TEXT NOT NULL,
      status TEXT NOT NULL, lease_owner TEXT, lease_expires_at TEXT,
      input_version TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE dossier_processing_runs (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL, status TEXT NOT NULL
    );
    CREATE TABLE dossier_documents (
      id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL, status TEXT NOT NULL
    );
    CREATE TABLE dossier_document_versions (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, manifest_sha256 TEXT NOT NULL,
      confirmation_status TEXT NOT NULL
    );
    CREATE TABLE dossier_document_version_pages (
      document_version_id TEXT NOT NULL, page_version_id TEXT NOT NULL, position INTEGER NOT NULL
    );
    CREATE TABLE dossier_page_versions (
      id TEXT PRIMARY KEY, page_id TEXT NOT NULL, render_storage_key TEXT NOT NULL,
      render_sha256 TEXT NOT NULL, width_px INTEGER NOT NULL, height_px INTEGER NOT NULL,
      quality_status TEXT NOT NULL
    );
    CREATE TABLE dossier_pages (
      id TEXT PRIMARY KEY, status TEXT NOT NULL
    );
  `);
  const inputVersion = JSON.stringify({
    documentVersionId: DOCUMENT_VERSION_ID,
    pageVersionIds: [PAGE_VERSION_ID],
  });
  db.sqlite.prepare("INSERT INTO dossier_processing_jobs VALUES (?,?,?,?,?,?,?,?,?)").run(
    JOB_ID, "dossier_12345678901234567890", "normalized_pdf", "processing",
    WORKER_ID, "2099-01-01T00:00:00.000Z", inputVersion, 1, "2026-09-01T00:00:00.000Z",
  );
  db.sqlite.prepare("INSERT INTO dossier_processing_runs VALUES (?,?,?)").run(RUN_ID, JOB_ID, "started");
  db.sqlite.prepare("INSERT INTO dossier_documents VALUES (?,?,?)").run(
    "doc_12345678901234567890", "dossier_12345678901234567890", "confirmed",
  );
  db.sqlite.prepare("INSERT INTO dossier_document_versions VALUES (?,?,?,?)").run(
    DOCUMENT_VERSION_ID, "doc_12345678901234567890", MANIFEST_SHA256, "user_confirmed",
  );
  db.sqlite.prepare("INSERT INTO dossier_pages VALUES (?,?)").run("page_12345678901234567890", "active");
  const bytes = new TextEncoder().encode("private-render-bytes");
  const sha = digest(bytes);
  db.sqlite.prepare("INSERT INTO dossier_page_versions VALUES (?,?,?,?,?,?,?)").run(
    PAGE_VERSION_ID, "page_12345678901234567890", "renders/private.jpg", sha, 1200, 1800, "good",
  );
  db.sqlite.prepare("INSERT INTO dossier_document_version_pages VALUES (?,?,?)").run(
    DOCUMENT_VERSION_ID, PAGE_VERSION_ID, 0,
  );
  const bucket = {
    async get(key) {
      assert.equal(key, "renders/private.jpg");
      return {
        key,
        size: bytes.byteLength,
        etag: "source-etag",
        checksums: {},
        httpMetadata: { contentType: "image/jpeg" },
        customMetadata: { sha256: sha },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    },
  };
  return { db, bucket, bytes };
}

test("large PDF source callback is HMAC-, run-, lease-, version-, and page-bound", async (t) => {
  const state = sourceFixture();
  t.after(() => state.db.sqlite.close());
  const context = {
    jobId: JOB_ID,
    runId: RUN_ID,
    workerId: WORKER_ID,
    documentVersionId: DOCUMENT_VERSION_ID,
    manifestSha256: MANIFEST_SHA256,
  };
  const token = await createNormalizedPdfCallbackToken({ get: async () => SECRET }, context);
  const url = `http://normalized-pdf-source.internal/v1/jobs/${JOB_ID}/runs/${RUN_ID}/pages/${PAGE_VERSION_ID}`;
  const outbound = (credential) => handleLargeNormalizedPdfContainerOutbound(new Request(url, {
    headers: { "x-azylgo-callback-token": credential, "x-azylgo-run-id": RUN_ID },
  }), {
    DB: state.db,
    DERIVATIVES: state.bucket,
    NORMALIZED_PDF_CALLBACK_HMAC: { get: async () => SECRET },
  });
  const response = await outbound(token);
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), state.bytes);
  assert.equal(response.headers.get("x-azylgo-source-sha256"), digest(state.bytes));

  const tamperedToken = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
  const replay = await outbound(tamperedToken);
  assert.equal(replay.status, 401);

  state.db.sqlite.prepare("UPDATE dossier_processing_jobs SET lease_expires_at = ? WHERE id = ?")
    .run("2000-01-01T00:00:00.000Z", JOB_ID);
  assert.equal((await outbound(token)).status, 401);

  state.db.sqlite.prepare("UPDATE dossier_processing_jobs SET lease_expires_at = ?, lease_owner = ? WHERE id = ?")
    .run("2099-01-01T00:00:00.000Z", "processor:replacement", JOB_ID);
  assert.equal((await outbound(token)).status, 401);

  state.db.sqlite.prepare("UPDATE dossier_processing_jobs SET lease_owner = ?, input_version = ? WHERE id = ?")
    .run(WORKER_ID, JSON.stringify({ documentVersionId: DOCUMENT_VERSION_ID, pageVersionIds: [] }), JOB_ID);
  assert.equal((await outbound(token)).status, 401);

  state.db.sqlite.prepare("UPDATE dossier_processing_jobs SET input_version = ? WHERE id = ?")
    .run(JSON.stringify({ documentVersionId: DOCUMENT_VERSION_ID, pageVersionIds: [PAGE_VERSION_ID] }), JOB_ID);
  state.db.sqlite.prepare("UPDATE dossier_document_versions SET manifest_sha256 = ? WHERE id = ?")
    .run("c".repeat(64), DOCUMENT_VERSION_ID);
  assert.equal((await outbound(token)).status, 401);
});

class MultipartBucket {
  constructor() {
    this.objects = new Map();
    this.uploadedPartCount = 0;
    this.abortCount = 0;
  }
  async head(key) {
    return this.objects.get(key) ?? null;
  }
  async createMultipartUpload(key, options) {
    const parts = new Map();
    return {
      key,
      uploadId: "upload-1",
      uploadPart: async (partNumber, bytes) => {
        const copy = new Uint8Array(bytes);
        parts.set(partNumber, copy);
        this.uploadedPartCount += 1;
        return { partNumber, etag: digest(copy, "md5") };
      },
      abort: async () => {
        this.abortCount += 1;
      },
      complete: async (uploadedParts) => {
        const ordered = uploadedParts.map((part) => parts.get(part.partNumber));
        const bytes = concat(ordered);
        const binaryPartDigests = ordered.map((part) => createHash("md5").update(part).digest());
        const etag = `${digest(Buffer.concat(binaryPartDigests), "md5")}-${ordered.length}`;
        const object = {
          key,
          size: bytes.byteLength,
          etag,
          httpEtag: `"${etag}"`,
          checksums: {},
          httpMetadata: options.httpMetadata,
          customMetadata: options.customMetadata,
        };
        this.objects.set(key, object);
        return object;
      },
    };
  }
}

test("container PDF response streams through verified fixed R2 multipart parts", async () => {
  const bytes = new Uint8Array((8 * 1024 * 1024) + 257);
  for (let index = 0; index < bytes.byteLength; index += 1) bytes[index] = index % 251;
  const sha = digest(bytes);
  const firstPart = bytes.subarray(0, 8 * 1024 * 1024);
  const lastPart = bytes.subarray(8 * 1024 * 1024);
  const multipartEtag = `${digest(Buffer.concat([
    createHash("md5").update(firstPart).digest(),
    createHash("md5").update(lastPart).digest(),
  ]), "md5")}-2`;
  const bucket = new MultipartBucket();
  let dispatchedPayload;
  const container = {
    async startAndWaitForPorts() {},
    async fetch(request) {
      dispatchedPayload = await request.json();
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(bytes.byteLength),
          "x-azylgo-protocol-version": "1",
          "x-azylgo-output-sha256": sha,
          "x-azylgo-r2-multipart-etag": multipartEtag,
          "x-azylgo-source-manifest-sha256": MANIFEST_SHA256,
        },
      });
    },
  };
  const db = {
    prepare() {
      return { bind() { return this; }, async run() { return { meta: { changes: 1 } }; } };
    },
  };
  const assembler = createLargeNormalizedPdfAssembler({
    DB: db,
    DERIVATIVES: bucket,
    NORMALIZED_PDF_CALLBACK_HMAC: SECRET,
    INTAKE_PROCESSOR: { getByName: (name) => (assert.equal(name, JOB_ID), container) },
  });
  const output = await assembler({
    db,
    derivatives: bucket,
    job: { id: JOB_ID, dossier_id: "dossier_12345678901234567890" },
    runId: RUN_ID,
    workerId: WORKER_ID,
    documentVersionId: DOCUMENT_VERSION_ID,
    manifestSha256: MANIFEST_SHA256,
    pages: Array.from({ length: 3 }, (_, position) => ({
      pageVersionId: `${PAGE_VERSION_ID}_${position}`,
      position,
      storageKey: `renders/private-${position}.jpg`,
      sha256: String(position + 1).repeat(64),
      sizeBytes: 25_000_000,
      contentType: "image/jpeg",
      widthPx: 4000,
      heightPx: 6000,
    })),
  });
  assert.equal(output.sha256, sha);
  assert.equal(output.sizeBytes, bytes.byteLength);
  assert.equal(bucket.uploadedPartCount, 2);
  assert.equal(bucket.abortCount, 0);
  assert.equal(bucket.objects.get(output.key).etag, multipartEtag);
  assert.equal(bucket.objects.get(output.key).customMetadata.integrityProtocol, "r2-multipart-etag-v1");
  assert.equal(dispatchedPayload.pages.length, 3);
  assert.equal(dispatchedPayload.pages[0].sourceSizeBytes, 25_000_000);
  assert.match(dispatchedPayload.callbackToken, /^[A-Za-z0-9_-]{43}$/);
});

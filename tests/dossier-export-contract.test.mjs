import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createDossierExportManifest,
  parseDossierExportMessage,
} from "../lib/infra/export-contract.ts";
import { dispatchDossierExport } from "../lib/server/http/export-dispatch.ts";

const exportId = "export_9ec6cb0f-0787-4ba1-88dd-c5492641ba97";

const [exportWorkerSource, exportConfig, exportMigration] = await Promise.all([
  readFile(new URL("../worker/export-entry.ts", import.meta.url), "utf8"),
  readFile(new URL("../infra/cloudflare/export.wrangler.jsonc", import.meta.url), "utf8")
    .then((source) => JSON.parse(source)),
  readFile(new URL("../drizzle/0036_dossier_admin_exports_and_delivery.sql", import.meta.url), "utf8"),
]);

test("export queue messages are opaque, bounded, and versioned", () => {
  assert.deepEqual(parseDossierExportMessage({ schemaVersion: 1, exportId }), {
    schemaVersion: 1,
    exportId,
  });
  assert.throws(
    () => parseDossierExportMessage({ schemaVersion: 1, exportId, dossierId: "secret" }),
    /INVALID_EXPORT_MESSAGE/,
  );
  assert.throws(() => parseDossierExportMessage({ schemaVersion: 2, exportId }), /INVALID_EXPORT_MESSAGE/);
});

test("export manifests sort files and reject archive traversal", () => {
  const manifest = createDossierExportManifest({
    exportId,
    dossierId: "dossier_12345678",
    exportKind: "case_bundle",
    sourceRevision: 7,
    createdAt: "2026-08-31T12:00:00.000Z",
    files: [
      {
        path: "documents/z.pdf",
        contentType: "application/pdf",
        sizeBytes: 10,
        sha256: "b".repeat(64),
        sourceKind: "document_version",
        sourceId: "docver_12345678",
        sourceRevision: 2,
      },
      {
        path: "case.json",
        contentType: "application/json",
        sizeBytes: 20,
        sha256: "a".repeat(64),
        sourceKind: "generated",
        sourceId: "snapshot_12345678",
        sourceRevision: 7,
      },
    ],
  });
  assert.deepEqual(manifest.files.map((file) => file.path), ["case.json", "documents/z.pdf"]);
  assert.throws(
    () => createDossierExportManifest({
      ...manifest,
      files: [{ ...manifest.files[0], path: "../escape.json" }],
    }),
    /INVALID_EXPORT_FILE/,
  );
});

test("export dispatch is explicit when the queue is missing or unavailable", async () => {
  assert.deepEqual(await dispatchDossierExport(exportId, {}), {
    state: "retry_required",
    retryable: true,
    exportId,
  });
  const sent = [];
  assert.deepEqual(await dispatchDossierExport(exportId, {
    DOSSIER_EXPORT_QUEUE: {
      async send(message) {
        sent.push(message);
      },
    },
  }), {
    state: "queued",
    retryable: false,
    exportId,
  });
  assert.deepEqual(sent, [{ schemaVersion: 1, exportId }]);
});

test("ready exports use a durable notification outbox and an opaque queue message", () => {
  assert.deepEqual(exportConfig.queues.producers, [
    { binding: "NOTIFICATION_QUEUE", queue: "azylgo-notifications-eu" },
  ]);
  assert.match(exportMigration, /CREATE TABLE IF NOT EXISTS dossier_notification_delivery_jobs/);
  assert.match(exportMigration, /UNIQUE \(notification_id\)/);
  assert.match(exportWorkerSource, /INSERT INTO dossier_notification_delivery_jobs/);
  assert.match(exportWorkerSource, /NOTIFICATION_QUEUE\.send\(\{ schemaVersion: 1, jobId \}\)/);
  assert.match(exportWorkerSource, /retryReadyNotification/);
  assert.doesNotMatch(exportWorkerSource, /NOTIFICATION_QUEUE\.send\([^)]*dossier/i);
});

test("streamed export staging is capped and removed on every exit path", () => {
  assert.match(exportWorkerSource, /const MAX_EXPORT_BYTES = 512 \* 1024 \* 1024/);
  assert.match(exportWorkerSource, /receivedBytes > maxBytes/);
  assert.match(
    exportWorkerSource,
    /const stagingKey = `exports-staging[\s\S]*try \{[\s\S]*\} finally \{\s*await env\.EXPORTS\.delete\(stagingKey\)/,
  );
});

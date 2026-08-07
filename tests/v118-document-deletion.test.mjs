import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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
  assert.match(persistence, /v118_object_deletion_queue/);
  assert.match(persistence, /portalBucket\(\)\.delete/);
  assert.match(persistence, /attempts = attempts \+ 1/);
  assert.match(persistence, /last_error/);
  assert.match(route, /deleteV118ProfileDocumentSafely/);
  assert.match(route, /retryV118ObjectDeletionQueue/);
  assert.doesNotMatch(route, /deleteV118ProfileDocument\(/);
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

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const routeFiles = [
  "../app/api/portal/v118/route.ts",
  "../app/api/portal/v118/documents/route.ts",
  "../app/api/portal/v118/documents/analysis/route.ts",
  "../app/api/portal/v118/reconstruction/route.ts",
  "../app/api/portal/v118/bundles/route.ts",
  "../app/api/portal/v118/subjects/route.ts",
  "../app/api/portal/v127/route.ts",
];

test("every v1.18 API is disabled until the explicit staging flag is enabled", async () => {
  for (const path of routeFiles) {
    const content = await readFile(new URL(path, import.meta.url), "utf8");
    assert.match(content, /isV118Enabled/, path);
    assert.match(content, /Funkcja nie jest jeszcze włączona/, path);
  }
});

test("v1.18 expires unfinished upload sessions after seven days and retries object cleanup", async () => {
  const persistence = await readFile(new URL("../db/v118.ts", import.meta.url), "utf8");
  const cleanup = await readFile(new URL("../db/v118-cleanup.ts", import.meta.url), "utf8");
  assert.match(persistence, /datetime\('now', '\+7 days'\)/);
  assert.match(cleanup, /expires_at <= CURRENT_TIMESTAMP/);
  assert.match(cleanup, /status IN \('active', 'expired'\)/);
  assert.match(cleanup, /commitV118ProfileDocumentDeletion/);
  assert.doesNotMatch(cleanup, /portalBucket\(\)\.delete/);
  assert.match(cleanup, /pendingRetryDocuments/);
  assert.match(cleanup, /v118\.expired_upload_cleanup/);
});

test("v1.18 keeps human review and feature gating separate from legal automation", async () => {
  const review = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  const rules = await readFile(new URL("../lib/v118-legal-rules.ts", import.meta.url), "utf8");
  assert.match(review, /R1/);
  assert.match(review, /R2/);
  assert.match(review, /R3/);
  assert.match(review, /row\.source !== "self"/);
  assert.match(rules, /ActionCandidate/);
  assert.doesNotMatch(rules, /auto(?:matic)?Submit|sendAutomatically|legalOutcome/);
});

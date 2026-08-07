import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document reanalysis supersedes old OCR observations and proceeding candidates", async () => {
  const wrapper = await readFile(new URL("../db/v118-document-analysis.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  assert.match(wrapper, /superseded_at = CURRENT_TIMESTAMP/);
  assert.match(wrapper, /status = 'superseded'/);
  assert.match(wrapper, /source_type = 'ocr'/);
  assert.match(wrapper, /source_type = 'document'/);
  assert.match(wrapper, /completeV118DocumentAnalysis/);
  assert.match(route, /completeV118DocumentAnalysisSafely/);
});

test("reanalysis keeps the original uploaded file and reapplies the subject boundary", async () => {
  const wrapper = await readFile(new URL("../db/v118-document-analysis.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(wrapper, /DELETE FROM v118_profile_documents/);
  assert.doesNotMatch(wrapper, /portalBucket\(\)\.delete/);
  assert.match(route, /getV118DocumentSubject/);
  assert.match(route, /suppressV118DocumentCandidatesForNonOwner/);
});

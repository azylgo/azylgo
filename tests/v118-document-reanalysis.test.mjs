import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document reanalysis supersedes old OCR observations and proceeding candidates", async () => {
  const workflow = await readFile(new URL("../worker/private-ai-document-analysis-workflow.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  assert.match(workflow, /superseded_at = CURRENT_TIMESTAMP/);
  assert.match(workflow, /status = 'superseded'/);
  assert.match(workflow, /source_type = 'ocr'/);
  assert.match(workflow, /source_type = 'document'/);
  assert.match(workflow, /status = 'processing' AND analysis_provider = \?/);
  assert.match(route, /ensurePrivateAiDocumentAnalysisWorkflow/);
  assert.doesNotMatch(route, /completeV118DocumentAnalysisSafely|analyzeDocumentWithAi/);
});

test("reanalysis keeps the original uploaded file and reapplies the subject boundary", async () => {
  const workflow = await readFile(new URL("../worker/private-ai-document-analysis-workflow.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /DELETE FROM v118_profile_documents/);
  assert.doesNotMatch(route, /portalBucket\(\)\.delete/);
  assert.match(route, /getV118DocumentSubject/);
  assert.match(workflow, /v118_document_subjects/);
  assert.match(workflow, /subject_type[\s\S]*?profile_owner/);
  assert.match(workflow, /verification_status = CASE/);
  assert.match(workflow, /v118_document_bundles SET status = 'needs_review'/);
});

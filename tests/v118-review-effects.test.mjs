import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document review affects only candidates and OCR observations from that document", async () => {
  const effects = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  assert.match(effects, /source_type = 'document' AND source_id = \?/);
  assert.match(effects, /source_type = 'ocr' AND source_id = \?/);
  assert.match(effects, /documentIdFromSource/);
});

test("supplemental R3 review is limited to the explicit detention, return and non-registration candidates", async () => {
  const effects = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  assert.match(effects, /detention:reported_details/);
  assert.match(effects, /return_or_transfer:reported_decision/);
  assert.match(effects, /protection_intent_not_registered:details_reported/);
  assert.match(effects, /supplemental_reconstruction/);
});

test("bundle review confirms grouping without modifying or deleting original files", async () => {
  const effects = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  const section = effects.slice(effects.indexOf('review.kind === "document_bundle"'));
  assert.match(section, /v118_document_bundles/);
  assert.doesNotMatch(section, /v118_profile_documents/);
  assert.doesNotMatch(section, /portalBucket/);
});

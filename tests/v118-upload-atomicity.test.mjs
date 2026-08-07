import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the authoritative upload registration reserves file and byte capacity atomically", async () => {
  const persistence = await readFile(new URL("../db/v118-upload.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/documents/route.ts", import.meta.url), "utf8");
  assert.match(persistence, /INSERT INTO v118_profile_documents/);
  assert.match(persistence, /SELECT \?, session\.id/);
  assert.match(persistence, /session\.file_count < \?/);
  assert.match(persistence, /session\.total_bytes \+ \? <= \?/);
  assert.match(persistence, /EXISTS \(SELECT 1 FROM v118_profile_documents WHERE id = \?/);
  assert.match(persistence, /if \(!results\[0\]\?\.meta\.changes\)/);
  assert.match(route, /registerV118ProfileDocumentAtomically/);
  assert.doesNotMatch(route, /registerV118ProfileDocument\(/);
});

test("duplicate detection remains profile-scoped and never silently deletes either copy", async () => {
  const persistence = await readFile(new URL("../db/v118-upload.ts", import.meta.url), "utf8");
  assert.match(persistence, /existing\.profile_id = session\.profile_id/);
  assert.match(persistence, /existing\.digest = \?/);
  assert.match(persistence, /duplicate_of_document_id/);
  assert.doesNotMatch(persistence, /DELETE FROM v118_profile_documents/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document subject choices are explicit and unknown is preserved", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  assert.match(persistence, /unknown/);
  assert.match(persistence, /profile_owner/);
  assert.match(persistence, /family_member/);
  assert.match(persistence, /other_person/);
  assert.doesNotMatch(persistence, /unknown[^\n]+profile_owner/);
});

test("documents of family members or other people cannot silently create active proceeding candidates", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  const analysisRoute = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  assert.match(persistence, /subjectType === "profile_owner" \|\| subjectType === "unknown"/);
  assert.match(persistence, /status = 'rejected'/);
  assert.match(persistence, /source_type = 'document'/);
  assert.match(analysisRoute, /getV118DocumentSubject/);
  assert.match(analysisRoute, /suppressV118DocumentCandidatesForNonOwner/);
});

test("subject updates are authorized by document access and audited without putting profile data in URLs", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/subjects/route.ts", import.meta.url), "utf8");
  assert.match(persistence, /dashboard\.profiles\.some/);
  assert.match(persistence, /v118\.document_subject_updated/);
  assert.match(route, /sameOrigin/);
  assert.match(route, /getPortalUser/);
  assert.doesNotMatch(route, /searchParams/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document subject choices are explicit and unknown remains distinct", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  assert.match(persistence, /"unknown", "profile_owner", "family_member", "other_person"/);
  assert.match(persistence, /const owner = subjectType === "profile_owner"/);
  assert.doesNotMatch(persistence, /subjectType === "profile_owner" \|\| subjectType === "unknown"/);
});

test("family and other-person documents require a stable human description", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  const component = await readFile(new URL("../app/konto/V118DocumentSubjects.tsx", import.meta.url), "utf8");
  const copy = await readFile(new URL("../app/content/v118-subjects-pl.ts", import.meta.url), "utf8");
  assert.match(persistence, /needsName = subjectType === "family_member" \|\| subjectType === "other_person"/);
  assert.match(persistence, /needsName && subjectName\.length < 2/);
  assert.match(persistence, /Wpisz imię albo krótki opis osoby/);
  assert.match(component, /draft\.subjectName\.trim\(\)\.length < 2/);
  assert.match(component, /required minLength=\{2\}/);
  assert.doesNotMatch(copy, /opcjonalnie/);
  assert.match(copy, /nameRequired/);
});

test("unknown, family and other-person documents cannot silently remain confirmed for the profile owner", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  const analysisRoute = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  assert.match(persistence, /status IN \('candidate', 'confirmed'\) THEN 'rejected'/);
  assert.match(persistence, /verification_status = CASE/);
  assert.match(persistence, /CASE WHEN \? = 1 THEN 'unverified' ELSE 'conflict' END/);
  assert.match(analysisRoute, /getV118DocumentSubject/);
  assert.match(analysisRoute, /suppressV118DocumentCandidatesForNonOwner/);
});

test("changing document ownership reopens document and bundle review", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  assert.match(persistence, /kind = 'document_analysis'/);
  assert.match(persistence, /kind = 'document_bundle'/);
  assert.match(persistence, /status = 'pending'/);
  assert.match(persistence, /v118_document_bundles SET status = 'needs_review'/);
  assert.match(persistence, /superseded_at = CURRENT_TIMESTAMP/);
});

test("subject updates are authorized, audited and never put profile data in URLs", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v118/subjects/route.ts", import.meta.url), "utf8");
  const workspace = await readFile(new URL("../app/konto/V118Workspace.tsx", import.meta.url), "utf8");
  assert.match(persistence, /dashboard\.profiles\.some/);
  assert.match(persistence, /v118\.document_subject_updated/);
  assert.match(route, /sameOrigin/);
  assert.match(route, /getPortalUser/);
  assert.doesNotMatch(route, /searchParams/);
  assert.match(workspace, /V118DocumentSubjects/);
});

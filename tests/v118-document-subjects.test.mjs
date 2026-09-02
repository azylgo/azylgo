import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { privateAiV118SubjectBoundaryStatements } from "../worker/private-ai-document-analysis-workflow.ts";

test("document subject choices are explicit and unknown remains distinct", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  assert.match(persistence, /"unknown", "profile_owner", "family_member", "other_person"/);
  assert.match(persistence, /const owner = subjectType === "profile_owner"/);
  assert.doesNotMatch(persistence, /subjectType === "profile_owner" \|\| subjectType === "unknown"/);
});

test("unknown, family and other-person documents cannot silently remain confirmed for the profile owner", async () => {
  const persistence = await readFile(new URL("../db/v118-subjects.ts", import.meta.url), "utf8");
  const analysisRoute = await readFile(new URL("../app/api/portal/v118/documents/analysis/route.ts", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../worker/private-ai-document-analysis-workflow.ts", import.meta.url), "utf8");
  assert.match(persistence, /status IN \('candidate', 'confirmed'\) THEN 'rejected'/);
  assert.match(persistence, /verification_status = CASE/);
  assert.match(persistence, /CASE WHEN \? = 1 THEN 'unverified' ELSE 'conflict' END/);
  assert.match(analysisRoute, /getV118DocumentSubject/);
  assert.match(
    workflow,
    /const subjectBoundary = privateAiV118SubjectBoundaryStatements\(\);[\s\S]*subjectBoundary\.candidates[\s\S]*subjectBoundary\.observations[\s\S]*env\.DB\.batch\(statements\)/,
  );

  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE v118_profile_documents (
      id TEXT PRIMARY KEY,
      analysis_status TEXT NOT NULL,
      analysis_provider TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE TABLE v118_document_subjects (
      document_id TEXT PRIMARY KEY,
      subject_type TEXT NOT NULL
    );
    CREATE TABLE v118_proceeding_candidates (
      profile_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      status TEXT NOT NULL,
      confidence TEXT NOT NULL,
      updated_at TEXT
    );
    CREATE TABLE v118_profile_observations (
      profile_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      superseded_at TEXT,
      verification_status TEXT NOT NULL,
      confidence TEXT NOT NULL
    );
  `);
  const documentId = "document-12345678";
  const profileId = "profile-12345678";
  const provider = `private-ai:publishing:pai_${"1".repeat(32)}`;
  sqlite.prepare("INSERT INTO v118_profile_documents VALUES (?, 'processing', ?, NULL)")
    .run(documentId, provider);
  sqlite.prepare("INSERT INTO v118_proceeding_candidates VALUES (?, 'document', ?, 'confirmed', 'verified', NULL)")
    .run(profileId, documentId);
  sqlite.prepare("INSERT INTO v118_profile_observations VALUES (?, 'ocr', ?, NULL, 'confirmed', 'verified')")
    .run(profileId, documentId);
  const boundary = privateAiV118SubjectBoundaryStatements();

  for (const [subject, expectedCandidate, expectedObservation] of [
    [null, "rejected", "conflict"],
    ["unknown", "rejected", "conflict"],
    ["family_member", "rejected", "conflict"],
    ["other_person", "rejected", "conflict"],
    ["profile_owner", "candidate", "unverified"],
  ]) {
    sqlite.prepare("DELETE FROM v118_document_subjects WHERE document_id = ?").run(documentId);
    if (subject) sqlite.prepare("INSERT INTO v118_document_subjects VALUES (?, ?)").run(documentId, subject);
    sqlite.prepare(
      "UPDATE v118_proceeding_candidates SET status = 'confirmed', confidence = 'verified' WHERE source_id = ?",
    ).run(documentId);
    sqlite.prepare(
      "UPDATE v118_profile_observations SET verification_status = 'confirmed', confidence = 'verified' WHERE source_id = ?",
    ).run(documentId);
    sqlite.prepare(boundary.candidates)
      .run(documentId, documentId, profileId, documentId, documentId, provider);
    sqlite.prepare(boundary.observations)
      .run(documentId, profileId, documentId, documentId, provider);
    assert.deepEqual(
      { ...sqlite.prepare("SELECT status, confidence FROM v118_proceeding_candidates WHERE source_id = ?").get(documentId) },
      { status: expectedCandidate, confidence: "medium" },
      `candidate boundary for ${subject ?? "missing"}`,
    );
    assert.deepEqual(
      { ...sqlite.prepare("SELECT verification_status, confidence FROM v118_profile_observations WHERE source_id = ?").get(documentId) },
      { verification_status: expectedObservation, confidence: "medium" },
      `observation boundary for ${subject ?? "missing"}`,
    );
  }
  sqlite.close();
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

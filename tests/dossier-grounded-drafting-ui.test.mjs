import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { GROUNDED_DRAFT_ERROR_CODES } from "../shared/contracts/cabinet.ts";
import { cabinetMessages } from "../shared/i18n/cabinet.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("grounded draft UI has explicit create, wait, read, review, and export states without authority submission", async () => {
  const [routes, creation, workbench, css] = await Promise.all([
    read("../app/konto/CabinetRoute.tsx"),
    read("../app/konto/drafts/DraftCreationScreen.tsx"),
    read("../app/konto/drafts/DraftWorkbenchScreen.tsx"),
    read("../app/konto/drafts/DraftWorkbench.module.css"),
  ]);
  assert.match(routes, /first === "pisma" && second === "nowe"/);
  assert.match(routes, /<DraftCreationScreen locale=\{locale\}/);
  assert.match(routes, /<DraftWorkbenchScreen locale=\{locale\} draftId=\{spec\.draft\}/);
  assert.match(creation, /<label id="draft-kind-label" htmlFor="draft-kind">/);
  assert.match(creation, /<select[\s\S]*?id="draft-kind"/);
  assert.match(creation, /aria-busy=\{busy\}/);
  assert.match(creation, /action: "generate"/);
  assert.match(creation, /GROUNDED_DRAFT_ERROR_CODES/);
  assert.match(workbench, /setTimeout\(\(\) => setAttempt[\s\S]*?2_000\)/);
  assert.match(workbench, /role="status" aria-live="polite" aria-busy="true"/);
  assert.match(workbench, /role="alert"/);
  assert.match(workbench, /aria-labelledby="draft-body-title"/);
  assert.match(workbench, /aria-labelledby="draft-sources-title"/);
  assert.match(workbench, /action: "request-review"/);
  assert.match(workbench, /exportKind: "draft_pdf"/);
  assert.match(workbench, /copy\.drafting\.notSubmitted/);
  assert.match(workbench, /target="_blank" rel="noreferrer"/);
  assert.doesNotMatch(creation + workbench, /submit(?:ted)?ToAuthority|authority\.submit|submission-record/i);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(max-width: 34rem\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /inline-size|margin-inline|padding-inline|border-inline/);
});

test("all 13 locales expose the exact grounded draft keyspace and named safe error contract", () => {
  assert.equal(AZYLGO_LOCALE_VALUES.length, 13);
  const english = cabinetMessages("en").drafting;
  const englishKeys = Object.keys(english).sort();
  const errorCodes = [...GROUNDED_DRAFT_ERROR_CODES].sort();
  assert.deepEqual(Object.keys(english.errors).sort(), errorCodes);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const drafting = cabinetMessages(locale).drafting;
    assert.deepEqual(Object.keys(drafting).sort(), englishKeys, `${locale} drafting keyspace`);
    assert.deepEqual(Object.keys(drafting.errors).sort(), errorCodes, `${locale} drafting errors`);
    assert.ok(Object.values(drafting).every((value) => (
      typeof value === "object" || (typeof value === "string" && value.trim().length > 0)
    )));
  }
  assert.equal(cabinetMessages("not-a-locale").drafting.createDraft, english.createDraft);
});

test("worker uses the durable grounded job before the exact private draft attempt and ACKs only after persistence", async () => {
  const [worker, migration, repository] = await Promise.all([
    read("../worker/dossier-processing-entry.ts"),
    read("../drizzle/0038_dossier_grounded_drafting.sql"),
    read("../db/dossier/repository.ts"),
  ]);
  const flow = worker.slice(
    worker.indexOf("export async function processGroundedDraftMessage"),
    worker.indexOf("export default", worker.indexOf("export async function processGroundedDraftMessage")),
  );
  assert.match(flow, /claimGroundedDraftJob/);
  assert.match(flow, /ensureGroundedDraftRuntimeAttempt/);
  assert.match(flow, /operation: "draft"/);
  assert.match(flow, /privateAiAttemptIdempotencyKey\(runtimeAttempt\.attemptId\)/);
  const successFlow = flow.slice(flow.indexOf("await publishGroundedDraft"));
  assert.ok(successFlow.indexOf("publishGroundedDraft") < successFlow.indexOf("acknowledgePrivateAiResult"));
  assert.ok(successFlow.indexOf("acknowledgePrivateAiResult") < successFlow.indexOf("completeGroundedDraftJob"));
  assert.match(flow, /persistedGroundedDraftResult/);
  assert.match(flow, /ensureGroundedDraftAudit/);
  for (const table of [
    "dossier_grounded_draft_jobs",
    "dossier_grounded_draft_runs",
    "dossier_grounded_draft_observation_sources",
    "dossier_grounded_draft_legal_sources",
    "dossier_grounded_draft_outputs",
    "dossier_grounded_draft_citations",
  ]) assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  assert.match(repository, /decryptDossierText\(String\(row\.body_encrypted\)/);
  assert.match(repository, /dossier_grounded_draft_citations/);
  assert.match(repository, /legal\.canonical_url/);
});

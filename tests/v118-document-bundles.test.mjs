import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document bundles require two to one hundred existing files from one profile", async () => {
  const persistence = await readFile(new URL("../db/v118-bundles.ts", import.meta.url), "utf8");
  assert.match(persistence, /ids\.length < 2 \|\| ids\.length > 100/);
  assert.match(persistence, /row\.profile_id !== profileId/);
  assert.match(persistence, /LEFT JOIN v118_document_bundle_items/);
  assert.match(persistence, /jest już częścią dokumentu/);
});

test("bundle creation requires a known, identical person on every page", async () => {
  const persistence = await readFile(new URL("../db/v118-bundles.ts", import.meta.url), "utf8");
  assert.match(persistence, /LEFT JOIN v118_document_subjects/);
  assert.match(persistence, /row\.subject_type === "unknown"/);
  assert.match(persistence, /subjectKeys\.size !== 1/);
  assert.match(persistence, /Nie można połączyć w jeden dokument stron dotyczących różnych osób/);
});

test("dissolving a bundle never deletes original profile files", async () => {
  const persistence = await readFile(new URL("../db/v118-bundles.ts", import.meta.url), "utf8");
  const dissolveStart = persistence.indexOf("export async function dissolveV118DocumentBundle");
  assert.ok(dissolveStart > 0);
  const dissolveBody = persistence.slice(dissolveStart);
  assert.match(dissolveBody, /DELETE FROM v118_document_bundle_items/);
  assert.doesNotMatch(dissolveBody, /DELETE FROM v118_profile_documents/);
  assert.doesNotMatch(dissolveBody, /portalBucket/);
});

test("bundle ordering is explicit, audited and reopens review", async () => {
  const persistence = await readFile(new URL("../db/v118-bundles.ts", import.meta.url), "utf8");
  assert.match(persistence, /Kolejność nie zawiera dokładnie tych samych stron/);
  assert.match(persistence, /index \+ 1001/);
  assert.match(persistence, /v118\.bundle_reordered/);
  assert.match(persistence, /kind = 'document_bundle'/);
  assert.match(persistence, /reviewed_by_account_id = NULL/);
  assert.match(persistence, /payload_json = \?/);
});

test("the bundle API is private and the workspace exposes the grouping control", async () => {
  const route = await readFile(new URL("../app/api/portal/v118/bundles/route.ts", import.meta.url), "utf8");
  const workspace = await readFile(new URL("../app/konto/V118Workspace.tsx", import.meta.url), "utf8");
  assert.match(route, /sameOrigin/);
  assert.match(route, /getPortalUser/);
  assert.doesNotMatch(route, /searchParams/);
  assert.match(route, /content-length/);
  assert.match(workspace, /V118DocumentBundles/);
});

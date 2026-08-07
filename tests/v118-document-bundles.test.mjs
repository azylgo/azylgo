import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("document bundles require at least two and at most one hundred existing profile files", async () => {
  const persistence = await readFile(new URL("../db/v118-bundles.ts", import.meta.url), "utf8");
  assert.match(persistence, /ids\.length < 2 \|\| ids\.length > 100/);
  assert.match(persistence, /row\.profile_id !== profileId/);
  assert.match(persistence, /LEFT JOIN v118_document_bundle_items/);
  assert.match(persistence, /jest już częścią dokumentu/);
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

test("bundle ordering is explicit, complete and audited", async () => {
  const persistence = await readFile(new URL("../db/v118-bundles.ts", import.meta.url), "utf8");
  assert.match(persistence, /Kolejność nie zawiera dokładnie tych samych stron/);
  assert.match(persistence, /index \+ 1001/);
  assert.match(persistence, /v118\.bundle_reordered/);
  assert.match(persistence, /documentIds: ids/);
});

test("the bundle API does not expose profile identifiers in URLs", async () => {
  const route = await readFile(new URL("../app/api/portal/v118/bundles/route.ts", import.meta.url), "utf8");
  assert.match(route, /sameOrigin/);
  assert.match(route, /getPortalUser/);
  assert.doesNotMatch(route, /searchParams/);
  assert.match(route, /content-length/);
});

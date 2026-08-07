import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function sources() {
  return Promise.all([
    readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/v118/review/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/review/page.tsx", import.meta.url), "utf8"),
  ]);
}

test("all public review entrypoints use the verified policy wrapper", async () => {
  const [effects, route, page] = await sources();
  assert.match(route, /decideV118ReviewWithEffects/);
  assert.match(route, /listV118ReviewQueueWithPolicy/);
  assert.match(page, /listV118ReviewQueueWithPolicy/);
  assert.match(effects, /SELECT role, source FROM account_roles/);
  assert.match(effects, /row\.source !== "self"/);
});

test("self-declared lawyer status does not unlock R2 or R3 review", async () => {
  const [effects] = await sources();
  assert.match(effects, /R2:\s*admin \|\| verified\("lawyer"\) \|\| verified\("organization_staff"\)/);
  assert.match(effects, /R3:\s*admin \|\| verified\("lawyer"\)/);
  assert.match(effects, /Ta rola nie została zweryfikowana dla tego poziomu sprawdzenia/);
});

test("document review requires explicit profile-owner attribution", async () => {
  const [effects] = await sources();
  assert.match(effects, /subject\?\.subject_type !== "profile_owner"/);
  assert.match(effects, /Najpierw wskaż, kogo dotyczy dokument/);
  assert.match(effects, /documentIdFromReview/);
  assert.match(effects, /source_type = 'document'/);
  assert.match(effects, /source_type = 'ocr'/);
});

test("bundle confirmation requires one known person and keeps originals untouched", async () => {
  const [effects] = await sources();
  const section = effects.slice(effects.indexOf("async function requireSingleBundleSubject"));
  assert.match(section, /subject_type === "unknown"/);
  assert.match(section, /keys\.size !== 1/);
  assert.match(section, /v118_document_bundles/);
  assert.doesNotMatch(section, /DELETE FROM v118_profile_documents/);
  assert.doesNotMatch(section, /portalBucket/);
});

test("supplemental R3 review is limited to explicit detention, return and non-registration candidates", async () => {
  const [effects] = await sources();
  assert.match(effects, /detention:reported_details/);
  assert.match(effects, /return_or_transfer:reported_decision/);
  assert.match(effects, /protection_intent_not_registered:details_reported/);
  assert.match(effects, /supplemental_reconstruction/);
});

test("a rejected review requires a correction note", async () => {
  const [effects] = await sources();
  assert.match(effects, /decision === "rejected" && normalizedNote\.length < 3/);
  assert.match(effects, /Przy odrzuceniu krótko wyjaśnij/);
});

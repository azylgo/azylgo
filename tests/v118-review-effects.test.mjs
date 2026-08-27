import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const file = (path) => new URL(path, import.meta.url);
const read = (path) => readFile(file(path), "utf8");

test("v1 exposes no public review entrypoint", async () => {
  for (const path of [
    "../db/v118-review-policy.ts",
    "../app/api/portal/v118/review/route.ts",
    "../app/konto/review/page.tsx",
    "../app/konto/V118ReviewQueue.tsx",
    "../app/konto/V118Review.module.css",
  ]) {
    await assert.rejects(() => access(file(path)), { code: "ENOENT" });
  }

  const [effects, account] = await Promise.all([
    read("../db/v118-review-effects.ts"),
    read("../app/konto/page.tsx"),
  ]);
  assert.match(effects, /SELECT role, source FROM account_roles/);
  assert.doesNotMatch(account, /\/konto\/review|canOpenV118Review|V118ReviewQueue/);
});

test("historical review effects reject self-declared authorization", async () => {
  const effects = await read("../db/v118-review-effects.ts");
  assert.match(effects, /row\.source !== "self"/);
  assert.match(effects, /R2:\s*admin \|\| verified\("lawyer"\) \|\| verified\("organization_staff"\)/);
  assert.match(effects, /R3:\s*admin \|\| verified\("lawyer"\)/);
  assert.match(effects, /Ta rola nie została zweryfikowana dla tego poziomu sprawdzenia/);
});

test("document review requires explicit profile-owner attribution", async () => {
  const effects = await read("../db/v118-review-effects.ts");
  assert.match(effects, /subject\?\.subject_type !== "profile_owner"/);
  assert.match(effects, /Najpierw wskaż, kogo dotyczy dokument/);
  assert.match(effects, /documentIdFromReview/);
  assert.match(effects, /source_type = 'document'/);
  assert.match(effects, /source_type = 'ocr'/);
});

test("bundle confirmation requires one known person and keeps originals untouched", async () => {
  const effects = await read("../db/v118-review-effects.ts");
  const section = effects.slice(effects.indexOf("async function requireSingleBundleSubject"));
  assert.match(section, /subject_type === "unknown"/);
  assert.match(section, /keys\.size !== 1/);
  assert.match(section, /v118_document_bundles/);
  assert.doesNotMatch(section, /DELETE FROM v118_profile_documents/);
  assert.doesNotMatch(section, /portalBucket/);
});

test("supplemental R3 review is limited to explicit detention, return and non-registration candidates", async () => {
  const effects = await read("../db/v118-review-effects.ts");
  assert.match(effects, /detention:reported_details/);
  assert.match(effects, /return_or_transfer:reported_decision/);
  assert.match(effects, /protection_intent_not_registered:details_reported/);
  assert.match(effects, /supplemental_reconstruction/);
});

test("a rejected review requires a correction note", async () => {
  const effects = await read("../db/v118-review-effects.ts");
  assert.match(effects, /decision === "rejected" && normalizedNote\.length < 3/);
  assert.match(effects, /Przy odrzuceniu krótko wyjaśnij/);
});

test("review effects and the final decision share a pending-state compare-and-set", async () => {
  const effects = await read("../db/v118-review-effects.ts");
  assert.match(effects, /gate\.id = \? AND gate\.status = 'pending'/);
  assert.match(effects, /WHERE id = \? AND status = 'pending'/);
  assert.match(effects, /results\[results\.length - 1\]\?\.meta\.changes/);
  assert.match(effects, /została już sprawdzona przez inną osobę/);
  const decisionIndex = effects.lastIndexOf("UPDATE v118_review_items SET status = ?");
  const batchIndex = effects.lastIndexOf("await db.batch(statements)");
  assert.ok(decisionIndex > 0 && decisionIndex < batchIndex);
});

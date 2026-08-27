import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const file = (path) => new URL(path, import.meta.url);
const read = (path) => readFile(file(path), "utf8");

test("v1 ships no public admin or reviewer implementation", async () => {
  for (const path of [
    "../app/admin/layout.tsx",
    "../app/admin/page.tsx",
    "../app/admin/tasks/[jobId]/page.tsx",
    "../lib/admin-feature.ts",
    "../lib/admin-host.ts",
    "../db/admin-processing.ts",
    "../app/konto/review/page.tsx",
    "../app/api/portal/v118/review/route.ts",
    "../app/konto/V118ReviewQueue.tsx",
    "../app/konto/V118Review.module.css",
    "../db/v118-review-policy.ts",
  ]) {
    await assert.rejects(() => access(file(path)), { code: "ENOENT" });
  }

  const [home, account, auth, config] = await Promise.all([
    read("../app/page.tsx"),
    read("../app/konto/page.tsx"),
    read("../lib/auth.ts"),
    read("../wrangler.jsonc"),
  ]);
  assert.doesNotMatch(home, /admin\.azylgo\.pl|returnTo=\/admin|["']\/admin["']/);
  assert.doesNotMatch(home, /next\/headers|next\/navigation/);
  assert.doesNotMatch(account, /\/konto\/review|canOpenV118Review|V118ReviewQueue/);
  assert.match(auth, /"https:\/\/azylgo\.pl"/);
  assert.doesNotMatch(auth, /"https:\/\/(?:app|www|admin)\.azylgo\.pl"/);
  assert.match(config, /"AZYLGO_INTAKE_R1_ENABLED": "true"/);
  assert.match(config, /"AZYLGO_ADMIN_UI_ENABLED": "false"/);
  assert.match(config, /"AZYLGO_REVIEW_UI_ENABLED": "false"/);
  assert.match(config, /"AZYLGO_POST_REVIEW_UNLOCK_ENABLED": "false"/);
});

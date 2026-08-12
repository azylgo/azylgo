import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("admin routes fail closed and repeat authorization in data access", async () => {
  const [home, layout, page, task, access, queue, feature, host, auth, config] = await Promise.all([
    read("../app/page.tsx"),
    read("../app/admin/layout.tsx"), read("../app/admin/page.tsx"),
    read("../app/admin/tasks/[jobId]/page.tsx"), read("../db/admin-access.ts"),
    read("../db/admin-processing.ts"), read("../lib/admin-feature.ts"),
    read("../lib/admin-host.ts"), read("../lib/auth.ts"), read("../config/wrangler.intake-r1.jsonc"),
  ]);
  assert.match(home, /host === "admin\.azylgo\.pl"/);
  assert.match(home, /redirect\(user \? "\/admin" : "\/logowanie\?returnTo=\/admin&lang=pl"\)/);
  assert.match(layout, /getPortalUser\(\)/);
  assert.match(layout, /redirect\("\/logowanie\?returnTo=\/admin&lang=pl"\)/);
  assert.match(layout, /isAdminUiEnabled\(\)/);
  assert.match(layout, /requireSystemAdmin\(user\)/);
  assert.match(page, /isAdminUiEnabled\(\)/);
  assert.match(task, /isAdminUiEnabled\(\)/);
  assert.match(queue, /await requireSystemAdmin\(user\)/);
  assert.match(access, /role = 'system_admin' AND source = 'admin'/);
  assert.match(queue, /await requireAdminRequestHost\(\)/);
  assert.match(feature, /AZYLGO_ADMIN_UI_ENABLED/);
  assert.match(host, /admin\.azylgo\.pl/);
  assert.match(auth, /"https:\/\/admin\.azylgo\.pl"/);
  assert.match(config, /"AZYLGO_ADMIN_UI_ENABLED": "true"/);
});

test("admin queue selects only manual-required mechanical metadata", async () => {
  const queue = await read("../db/admin-processing.ts");
  assert.match(queue, /j\.status = 'MANUAL_REQUIRED'/);
  assert.match(queue, /ORDER BY j\.created_at ASC/);
  assert.match(queue, /LIMIT \?/);
  const select = queue.match(/const SAFE_MANUAL_JOB_SELECT = `([\s\S]*?)`;/)?.[1] ?? "";
  for (const forbidden of ["account_id", "source_object_key", "source_ref_id", "file_id", "case_id", "original_filename", "encrypted_candidate", "crypto_context", "machine_extractions"]) {
    assert.doesNotMatch(select, new RegExp(forbidden));
  }
});

test("admin UI is Polish, read-only and keyboard-visible", async () => {
  const [copy, page, task, styles] = await Promise.all([
    read("../app/content/admin-pl.ts"), read("../app/admin/page.tsx"),
    read("../app/admin/tasks/[jobId]/page.tsx"), read("../app/konto/V118Review.module.css"),
  ]);
  assert.match(copy, /Pliki wymagające decyzji człowieka/);
  assert.match(copy, /bez treści dokumentu/);
  assert.match(page, /adminPl\.queue\.open/);
  assert.doesNotMatch(page + task, /fetch\s*\(|<button|POST|PATCH|DELETE/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /min-block-size: 44px/);
});

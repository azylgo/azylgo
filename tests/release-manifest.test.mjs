import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { verifyRelease } from "../scripts/verify-release.mjs";

test("the v1 release manifest, packages, migration journal and compile-time metadata agree", async () => {
  const summary = await verifyRelease();

  assert.deepEqual(summary, {
    productVersion: "v1",
    packageVersion: "1.0.0",
    releaseDate: "2026-08-27",
    schemaVersion: "0026",
    latestMigration: "0026_private_ai_analysis_receipts",
    minimumRollbackCommit: "b3c18dc70192d5788d922162c9bed5f485823a33",
  });
});

test("release verification is local and has no network or command execution path", async () => {
  const source = await readFile(new URL("../scripts/verify-release.mjs", import.meta.url), "utf8");

  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /node:(?:http|https|net|tls|child_process)/);
  assert.doesNotMatch(source, /\bexec(?:File|Sync)?\s*\(/);
  assert.doesNotMatch(source, /\bspawn(?:Sync)?\s*\(/);
});

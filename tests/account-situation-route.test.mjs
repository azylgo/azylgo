import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("completed situation card opens the canonical two-axis correction route", async () => {
  const [home, workspace, route] = await Promise.all([
    read("../app/konto/AccountHomeR2.tsx"),
    read("../app/konto/AccountWorkspaceR2.tsx"),
    read("../app/konto/sytuacja/page.tsx"),
  ]);

  assert.match(home, /onClick=\{onOpenSituation\}/);
  assert.ok(workspace.includes('onOpenSituation={() => window.location.assign("/konto/sytuacja")}'));
  assert.ok(!workspace.includes('setView("situation")'));
  assert.ok(!workspace.includes('view === "situation"'));
  assert.ok(!workspace.includes('import IntakeR1 from "./IntakeR1"'));
  assert.ok(!workspace.includes("<IntakeR1"));
  assert.match(route, /<IntakeR1SituationCorrection/);
});

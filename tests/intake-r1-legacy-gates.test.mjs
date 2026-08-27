import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self-service applicants cannot open legacy v118 services", async () => {
  const source = await read("../db/v118.ts");
  assert.match(source, /function assertLegacyV118Account/);
  assert.match(source, /dashboard\.account\.mode === "self"/);
  assert.match(source, /export async function assertR1LegacyRouteAccess/);
  assert.ok((source.match(/assertLegacyV118Account\(dashboard\)/g) ?? []).length >= 12);
});

test("legal-map and address APIs reject Intake R1 self accounts server-side", async () => {
  const [legalMap, legalDrafts, v122Route, v127Route] = await Promise.all([
    read("../db/v122-legal-core.ts"),
    read("../db/v127-legal-workspace.ts"),
    read("../app/api/portal/v122/legal-core/route.ts"),
    read("../app/api/portal/v127/route.ts"),
  ]);
  assert.match(legalMap, /getV118WorkspaceState\(user, dashboard\)/);
  assert.match(legalDrafts, /assertR1LegacyRouteAccess\(user\)/);
  assert.ok((v122Route.match(/assertR1LegacyRouteAccess\(user\)/g) ?? []).length >= 2);
  assert.ok((v127Route.match(/assertR1LegacyRouteAccess\(user\)/g) ?? []).length >= 2);
});

test("direct legacy applicant pages redirect self accounts to the Intake R1 account", async () => {
  const pages = await Promise.all([
    read("../app/konto/mapa-prawna/page.tsx"),
    read("../app/konto/rekonstrukcja/page.tsx"),
    read("../app/konto/sprawa/[caseId]/page.tsx"),
  ]);
  for (const source of pages) {
    assert.match(source, /dashboard\.account\.mode === "self"/);
    assert.match(source, /redirect\("\/konto"\)/);
  }
});

test("the situation bookmark now opens only the two-axis Intake R1 correction", async () => {
  const source = await read("../app/konto/sytuacja/page.tsx");
  assert.match(source, /getIntakeR1State/);
  assert.match(source, /initialState\.status !== "documents"/);
  assert.match(source, /<IntakeR1SituationCorrection/);
  assert.doesNotMatch(source, /V118Onboarding|getV118WorkspaceState/);
});

test("the former guest Navigator has no public fallback", async () => {
  const source = await read("../app/navigator/layout.tsx");
  assert.match(source, /redirect\("\/rejestracja"\)/);
  assert.doesNotMatch(source, /children/i);
});

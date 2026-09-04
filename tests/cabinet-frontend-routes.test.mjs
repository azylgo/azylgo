import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const file = (path) => new URL(path, import.meta.url);
const read = (path) => readFile(file(path), "utf8");

test("applicant cabinet exposes the complete information architecture", async () => {
  await Promise.all([
    access(file("../app/konto/layout.tsx")),
    access(file("../app/konto/page.tsx")),
    access(file("../app/konto/[...section]/page.tsx")),
  ]);
  const routes = await read("../app/konto/CabinetRoute.tsx");
  for (const path of [
    "sytuacja", "postepowania", "fakty", "konflikty", "chronologia", "dokumenty", "studio",
    "terminy", "zadania", "pisma", "eksporty", "wspolpraca", "powiadomienia", "aktywnosc",
    "ustawienia", "prywatnosc",
  ]) assert.match(routes, new RegExp(`"${path}"`));
  for (const resource of [
    "proceedings", "observations", "conflicts", "timeline", "documents", "deadlines", "tasks",
    "drafts", "exports", "grants", "notifications", "activity", "privacy",
  ]) assert.match(routes, new RegExp(`/api/v2/me/dossier/${resource}`));
  assert.doesNotMatch(routes, /accountId|ownerId/);
});

test("invited professionals use a separate assignment-scoped route tree", async () => {
  await Promise.all([
    access(file("../app/profesjonalista/layout.tsx")),
    access(file("../app/profesjonalista/page.tsx")),
    access(file("../app/profesjonalista/[...section]/page.tsx")),
  ]);
  const [layout, routes, principal] = await Promise.all([
    read("../app/profesjonalista/layout.tsx"),
    read("../app/profesjonalista/ProfessionalRoute.tsx"),
    read("../lib/server/authorization/principal.ts"),
  ]);
  assert.match(routes, /\/api\/v2\/work\/assignments/);
  assert.match(routes, /\/api\/v2\/work\/dossiers\/\$\{safeId\(second\)\}/);
  assert.match(layout, /EXTERNAL_PROFESSIONAL_ROLES\.has\(role\)/);
  assert.match(principal, /EXTERNAL_PROFESSIONAL_ROLES[\s\S]*?helper[\s\S]*?volunteer[\s\S]*?lawyer[\s\S]*?organization_staff/);
  assert.doesNotMatch(layout + routes, /\/api\/v2\/internal|\/admin/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function source(path) {
  return readFile(new URL(`../${path}`, import.meta.url), "utf8");
}

test("an authenticated profile owner can activate a representative without weakening the paper-authorisation path", async () => {
  const [digital, portal] = await Promise.all([
    source("db/v119-access.ts"),
    source("db/portal.ts"),
  ]);

  assert.match(digital, /account\.mode !== "self"/);
  assert.match(digital, /canManageProfile/);
  assert.match(digital, /code_lookup_attempts/);
  assert.match(digital, /SET status = 'active'/);
  assert.match(digital, /access\.code_activated_digital/);
  assert.match(digital, /authenticated_profile_owner/);
  assert.doesNotMatch(digital, /authorization_documents/);
  assert.doesNotMatch(digital, /account_code.*metadataJson/);

  assert.match(portal, /export async function addRepresentativeByCode/);
  assert.match(portal, /status = 'pending_document'/);
  assert.match(portal, /access\.code_pending/);
  assert.match(portal, /export async function activateGrantWithDocument/);
});

test("the direct-access endpoint is authenticated, same-origin, bounded and owner-only", async () => {
  const route = await source("app/api/portal/access/route.ts");

  assert.match(route, /isSameOrigin/);
  assert.match(route, /getPortalUser/);
  assert.match(route, /account\.mode !== "self"/);
  assert.match(route, /MAX_REQUEST_BYTES/);
  assert.match(route, /lookupSelfRepresentativeByCode/);
  assert.match(route, /activateSelfRepresentativeByCode/);
  assert.match(route, /revokeAccess/);
  assert.match(route, /private, no-store, max-age=0/);
  assert.doesNotMatch(route, /console\.log\(.*accountCode/);
});

test("the v1.18 person workspace exposes a separate two-step access-management screen", async () => {
  const [accountPage, accessPage, manager, copy] = await Promise.all([
    source("app/konto/page.tsx"),
    source("app/konto/dostep/page.tsx"),
    source("app/konto/dostep/AccessManager.tsx"),
    source("app/content/access-pl.ts"),
  ]);

  assert.match(accountPage, /showAccess/);
  assert.match(accountPage, /href="\/konto\/dostep"/);
  assert.match(accessPage, /getPortalUser/);
  assert.match(accessPage, /getDashboard/);
  assert.match(accessPage, /dashboard\.account\.mode !== "self"/);
  assert.match(accessPage, /AccessManager/);
  assert.match(manager, /lookup_representative/);
  assert.match(manager, /grant_representative/);
  assert.match(manager, /window\.confirm/);
  assert.match(copy, /Najpierw pokażemy nazwę konta/);
  assert.match(copy, /nie oznacza automatycznie prawa do podpisania ani wysłania dokumentu/);
});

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
  assert.doesNotMatch(route, /assertR1LegacyRouteAccess/);
  assert.doesNotMatch(route, /console\.log\(.*accountCode/);
});

test("a self owner can look up, grant and revoke direct access while another self account cannot", async (t) => {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-22",
    d1Databases: ["DB"],
  });
  t.after(async () => {
    delete globalThis.__AZYLGO_TEST_ENV__;
    await mf.dispose();
  });

  const { DB } = await mf.getBindings();
  globalThis.__AZYLGO_TEST_ENV__ = { DB };
  const [{
    addSelfServiceRole,
    createPersonProfile,
    ensureAccount,
    revokeAccess,
  }, {
    activateSelfRepresentativeByCode,
    lookupSelfRepresentativeByCode,
  }] = await Promise.all([
    import("../db/portal.ts"),
    import("../db/v119-access.ts"),
  ]);

  const owner = {
    authUserId: "auth-owner-direct-access",
    authSessionId: "session-owner-direct-access",
    displayName: "Owner Account",
    email: "owner-direct-access@example.org",
    emailVerified: true,
    fullName: null,
  };
  const helper = {
    authUserId: "auth-helper-direct-access",
    authSessionId: "session-helper-direct-access",
    displayName: "Verified Helper",
    email: "helper-direct-access@example.org",
    emailVerified: true,
    fullName: null,
  };
  const intruder = {
    authUserId: "auth-intruder-direct-access",
    authSessionId: "session-intruder-direct-access",
    displayName: "Other Owner",
    email: "intruder-direct-access@example.org",
    emailVerified: true,
    fullName: null,
  };

  await addSelfServiceRole(owner, "applicant");
  const ownerContext = await ensureAccount(owner);
  assert.equal(ownerContext.account.mode, "self");
  const profileId = await createPersonProfile(owner, {
    fullName: "Profile Owner",
    birthDate: "1990-01-01",
    nationality: "Syrian",
    identifierKind: "NONE",
    identifierValue: "",
    currentLocation: "at_liberty",
    protectionStatus: "in_procedure",
  });

  await addSelfServiceRole(helper, "helper");
  const helperContext = await ensureAccount(helper);
  assert.equal(helperContext.account.mode, "helper");
  const helperCode = helperContext.representative.account_code;

  const candidate = await lookupSelfRepresentativeByCode(owner, profileId, helperCode);
  assert.equal(candidate.displayName, helper.displayName);
  assert.equal(candidate.codeSuffix, helperCode.slice(-5));

  const grant = await activateSelfRepresentativeByCode(owner, profileId, helperCode);
  assert.equal(grant.status, "active");
  const active = await DB.prepare(
    "SELECT status, profile_id, granted_by_account_id FROM profile_access_grants WHERE id = ?",
  ).bind(grant.grantId).first();
  assert.deepEqual(active, {
    status: "active",
    profile_id: profileId,
    granted_by_account_id: ownerContext.account.id,
  });

  await revokeAccess(owner, profileId, grant.grantId, "code");
  const revoked = await DB.prepare(
    "SELECT status FROM profile_access_grants WHERE id = ?",
  ).bind(grant.grantId).first();
  assert.equal(revoked.status, "revoked");

  await addSelfServiceRole(intruder, "applicant");
  for (const operation of [
    () => lookupSelfRepresentativeByCode(intruder, profileId, helperCode),
    () => activateSelfRepresentativeByCode(intruder, profileId, helperCode),
    () => revokeAccess(intruder, profileId, grant.grantId, "code"),
  ]) {
    await assert.rejects(operation, (error) => error?.name === "PortalActionError" && error.status === 403);
  }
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
  assert.match(accountPage, /function SelfHeader[\s\S]*href="\/konto\/dostep"/);
  assert.match(accessPage, /getPortalUser/);
  assert.match(accessPage, /getDashboard/);
  assert.match(accessPage, /dashboard\.account\.mode !== "self"/);
  assert.doesNotMatch(accessPage, /dashboard\.account\.mode === "self"\) redirect/);
  assert.match(accessPage, /AccessManager/);
  assert.match(manager, /lookup_representative/);
  assert.match(manager, /grant_representative/);
  assert.match(manager, /window\.confirm/);
  assert.match(copy, /Najpierw pokażemy nazwę konta/);
  assert.match(copy, /nie oznacza automatycznie prawa do podpisania ani wysłania dokumentu/);
});

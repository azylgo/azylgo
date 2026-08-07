import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("handover invitations use one-time hashed capability tokens", async () => {
  const [source, migration] = await Promise.all([
    read("../db/v120-handover.ts"),
    read("../drizzle/0017_v120_profile_handover.sql"),
  ]);

  assert.match(source, /const TOKEN_BYTES = 32/);
  assert.match(source, /crypto\.getRandomValues/);
  assert.match(source, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(source, /token_hash TEXT NOT NULL UNIQUE/);
  assert.match(source, /claimPath: `\/konto\/przejmij#\$\{token\}`/);
  assert.doesNotMatch(migration, /raw_token|token_value|claim_token/iu);
  assert.match(migration, /`token_hash` text NOT NULL/);
  assert.match(source, /status = 'claiming'/);
  assert.match(source, /status = 'claimed'/);
  assert.match(source, /status = 'cancelled'/);
  assert.match(source, /INVITATION_LIFETIME_DAYS = 7/);
  assert.match(source, /datetime\('now', '\+\$\{INVITATION_LIFETIME_DAYS\} days'\)/);
  assert.match(source, /MAX_INVITATIONS_PER_HOUR = 10/);
});

test("only one pending or in-flight handover can exist for a profile", async () => {
  const [source, schema, migration] = await Promise.all([
    read("../db/v120-handover.ts"),
    read("../db/v120-handover-schema.ts"),
    read("../drizzle/0017_v120_profile_handover.sql"),
  ]);

  assert.match(source, /profile_handover_active_profile_unique/);
  assert.match(schema, /profile_handover_active_profile_unique/);
  assert.match(schema, /where\(sql`\$\{table\.status\} IN \('pending', 'claiming'\)`\)/);
  assert.match(migration, /CREATE UNIQUE INDEX `profile_handover_active_profile_unique`/);
  assert.match(migration, /WHERE `status` IN \('pending', 'claiming'\)/);
  assert.match(source, /status = 'claiming'[\s\S]*Nie twórz nowego linku/);
  assert.match(source, /WHERE profile_id = \? AND invited_by_account_id = \? AND status = 'pending'/);
});

test("an in-flight claim cannot be cancelled or replaced by the helper", async () => {
  const source = await read("../db/v120-handover.ts");
  const createStart = source.indexOf("export async function createManagedProfileHandoverInvitation");
  const claimStart = source.indexOf("export async function claimManagedProfileHandover");
  const helperMutations = source.slice(createStart, claimStart);

  assert.ok(createStart >= 0 && claimStart > createStart);
  assert.match(helperMutations, /WHERE profile_id = \? AND invited_by_account_id = \? AND status = 'pending'/);
  assert.match(helperMutations, /WHERE id = \? AND invited_by_account_id = \? AND status = 'pending'/);
  assert.doesNotMatch(helperMutations, /UPDATE profile_handover_invitations[\s\S]{0,240}status IN \('pending', 'claiming'\)/);
  assert.match(source, /invitation\.status IN \('claiming', 'claimed'\)/);
  assert.match(source, /profile\.created_by_account_id = invitation\.invited_by_account_id/);
});

test("an interrupted reserved claim can be resumed by the same account", async () => {
  const source = await read("../db/v120-handover.ts");

  assert.match(source, /SET status = 'claiming', claimed_by_account_id = \?/);
  assert.match(source, /invitation\.status = 'claiming'[\s\S]*invitation\.claimed_by_account_id = \?/);
  assert.match(source, /invitation\.status = 'claimed'[\s\S]*invitation\.claimed_by_account_id = \?/);
  assert.match(source, /claimed_by_account_id IS NULL[\s\S]*updated_at <= datetime\('now', '-5 minutes'\)/);
  assert.match(source, /current_owner_account_id === account\.id/);
  assert.match(source, /recoveredInterruptedClaim: String\(!ownershipChangedThisAttempt\)/);
  assert.match(source, /status IN \('claiming', 'claimed'\) AND claimed_by_account_id = \?/);
  assert.doesNotMatch(source, /SET status = 'pending'[\s\S]{0,220}claimed_by_account_id = \?/);
});

test("organization access must be removed before ownership can move", async () => {
  const source = await read("../db/v120-handover.ts");

  assert.match(source, /async function assertNoOrganizationAccess/);
  assert.match(source, /FROM organization_profile_access[\s\S]*status = 'active'/);
  assert.match(source, /Najpierw odłącz go od zespołu/);
  assert.match(source, /await assertNoOrganizationAccess\(db, profile\.id\)/);
  assert.match(source, /await assertNoOrganizationAccess\(db, invitation\.profile_id\)/);
  assert.match(source, /NOT EXISTS \([\s\S]*organization_profile_access access[\s\S]*access\.status = 'active'/);
  assert.match(source, /organizationAccessAtClaim: "none"/);
});

test("profile handover transfers ownership while preserving explicit helper access", async () => {
  const source = await read("../db/v120-handover.ts");

  assert.match(source, /UPDATE person_profiles[\s\S]*SET created_by_account_id = \?/);
  assert.match(source, /NOT EXISTS \([\s\S]*existing\.created_by_account_id = \?/);
  assert.match(source, /if \(!ownerUpdate\.meta\.changes\)/);
  assert.match(source, /INSERT INTO profile_access_grants/);
  assert.match(source, /status = 'active'/);
  assert.match(source, /granted_by_account_id = excluded\.granted_by_account_id/);
  assert.match(source, /helperAccessContinues: "true"/);
  assert.match(source, /profile\.owner_transferred/);
  assert.match(source, /access\.handover_claimed/);
  assert.match(source, /UPDATE v118_profile_onboardings[\s\S]*SET account_id = \?/);
  assert.match(source, /if \(ownershipChangedThisAttempt\)[\s\S]*SET created_by_account_id = \?/);
  assert.doesNotMatch(source, /DELETE FROM person_profiles/);
});

test("handover is owner-safe and never performs an automatic profile merge", async () => {
  const [source, copy] = await Promise.all([
    read("../db/v120-handover.ts"),
    read("../app/content/handover-pl.ts"),
  ]);

  assert.match(source, /account\.mode !== "self"/);
  assert.match(source, /invitation\.email = \? COLLATE NOCASE/);
  assert.match(source, /created_by_account_id = \? AND deleted_at IS NULL AND id != \?/);
  assert.match(source, /AzylGo nie łączy profili automatycznie/);
  assert.match(copy, /nie scala ani nie nadpisuje danych automatycznie/);
  assert.match(copy, /Profil, dokumenty, sprawy i historia pozostają te same/);
});

test("the handover API is authenticated, same-origin, bounded and no-store", async () => {
  const source = await read("../app/api/portal/handover/route.ts");

  assert.match(source, /getPortalUser/);
  assert.match(source, /if \(!user\) return jsonError\("Zaloguj się do AzylGo\."/);
  assert.match(source, /sameOrigin\(request\)/);
  assert.match(source, /MAX_REQUEST_BYTES = 16_000/);
  assert.match(source, /request\.body\.getReader\(\)/);
  assert.match(source, /cache-control": "private, no-store, max-age=0"/);
  assert.match(source, /action === "preview" \|\| action === "claim"/);
  assert.doesNotMatch(source, /console\.(?:log|error)\([^\n]*(?:token|email|profileId)/iu);
});

test("the browser keeps the capability out of request URLs and preserves the claim through authentication", async () => {
  const [claim, authForm, registration] = await Promise.all([
    read("../app/konto/przejmij/ProfileHandoverClaim.tsx"),
    read("../app/components/AuthForm.tsx"),
    read("../app/rejestracja/page.tsx"),
  ]);

  assert.match(claim, /window\.location\.hash/);
  assert.match(claim, /window\.sessionStorage\.setItem/);
  assert.match(claim, /window\.history\.replaceState/);
  assert.match(claim, /window\.sessionStorage\.removeItem/);
  assert.match(claim, /const returnTo = encodeURIComponent\("\/konto\/przejmij"\)/);
  assert.doesNotMatch(claim, /searchParams.*token|[?&]token=/u);
  assert.match(authForm, /callbackURL: returnTo/);
  assert.match(authForm, /encodeURIComponent\(returnTo\)/);
  assert.match(authForm, /fixedRole \?\? \(registrationPath/);
  assert.match(registration, /isProfileHandover = returnTo === "\/konto\/przejmij"/);
  assert.match(registration, /fixedRole=\{isProfileHandover \? "applicant" : undefined\}/);
});

test("the helper sees a separate, explicit and revocable handover workflow", async () => {
  const [component, page] = await Promise.all([
    read("../app/konto/ProfileHandoverManager.tsx"),
    read("../app/konto/page.tsx"),
  ]);

  assert.match(component, /profile\.accessRole === "creator"/);
  assert.match(component, /action: "create"/);
  assert.match(component, /action: "cancel"/);
  assert.match(component, /Kopiuj|copyLink/);
  assert.match(component, /mailto:/);
  assert.match(page, /ProfileHandoverManager/);
  assert.match(page, /dashboard\.account\.mode === "helper"/);
  assert.match(page, /href="\/konto#profile-handover"/);
  assert.match(page, /id="profile-handover"/);
});

test("the durable schema and migration chain include v1.20 handover invitations", async () => {
  const [schema, migration, journal, config, database] = await Promise.all([
    read("../db/v120-handover-schema.ts"),
    read("../drizzle/0017_v120_profile_handover.sql"),
    read("../drizzle/meta/_journal.json"),
    read("../drizzle.config.ts"),
    read("../db/index.ts"),
  ]);

  assert.match(schema, /profileHandoverInvitations/);
  assert.match(schema, /profile_handover_status_check/);
  assert.match(migration, /CREATE TABLE `profile_handover_invitations`/);
  assert.match(journal, /0017_v120_profile_handover/);
  assert.match(config, /v120-handover-schema\.ts/);
  assert.match(database, /v120HandoverSchema/);
});

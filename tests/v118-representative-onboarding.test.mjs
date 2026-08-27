import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("registration preserves ordinary helper, authorised representative and lawyer as distinct self-declared kinds", async () => {
  const form = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/onboarding/route.ts", import.meta.url), "utf8");
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../drizzle/0018_v118_onboarding_drafts.sql", import.meta.url), "utf8");

  assert.doesNotMatch(form, /configure_account|registrationPath|helpingKind/);
  assert.match(route, /configureV118Registration/);
  assert.match(route, /HELPER_KINDS/);
  assert.match(persistence, /ordinary_helper/);
  assert.match(persistence, /authorized_representative/);
  assert.match(persistence, /SELECT \?, \?, 'self_declared'/);
  assert.match(migration, /v118_representative_configurations/);
});

test("representative onboarding never creates a person profile or grants person access", async () => {
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  assert.doesNotMatch(persistence, /INSERT INTO person_profiles/);
  assert.doesNotMatch(persistence, /INSERT INTO profile_access_grants/);
  assert.doesNotMatch(persistence, /INSERT INTO organization_profile_access/);
  assert.doesNotMatch(persistence, /addSelfServiceRole/);
  assert.match(persistence, /INSERT OR IGNORE INTO account_roles/);
  assert.match(persistence, /WHERE NOT EXISTS[\s\S]*existing_role/);
  assert.match(persistence, /verification_status TEXT NOT NULL DEFAULT 'self_declared'/);
});

test("verification and suspension cannot be downgraded by repeating self-service onboarding", async () => {
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  assert.match(persistence, /ON CONFLICT\(account_id\) DO NOTHING/);
  assert.doesNotMatch(persistence, /verification_status\s*=|profile_kind\s*=\s*excluded/);
  assert.match(persistence, /configuration\?\.profile_kind === kind/);
});

test("unauthenticated and cross-origin representative configuration stop before D1", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("v118-representative-onboarding", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  let touchedDatabase = false;
  const database = {
    prepare() {
      touchedDatabase = true;
      throw new Error("D1 must not be touched before authentication");
    },
  };
  const assets = { fetch: async () => new Response("Not found", { status: 404 }) };

  const unauthenticated = await worker.fetch(new Request("https://azylgo.pl/api/portal/onboarding", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://azylgo.pl" },
    body: JSON.stringify({ action: "configure_account", role: "helper", helperKind: "representative", locale: "pl" }),
  }), { ASSETS: assets, DB: database }, ctx);
  assert.equal(unauthenticated.status, 401);
  assert.equal(touchedDatabase, false);

  const crossOrigin = await worker.fetch(new Request("https://azylgo.pl/api/portal/onboarding", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify({ action: "configure_account", role: "helper", helperKind: "representative", locale: "pl" }),
  }), { ASSETS: assets, DB: database }, ctx);
  assert.equal(crossOrigin.status, 403);
  assert.equal(touchedDatabase, false);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("registration preserves ordinary helper, authorised representative and lawyer as distinct self-declared kinds", async () => {
  const form = await readFile(new URL("../app/components/AuthForm.tsx", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/onboarding/route.ts", import.meta.url), "utf8");
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../drizzle/0018_v118_onboarding_drafts.sql", import.meta.url), "utf8");

  assert.match(form, /helperKind: helperKindForRequest/);
  assert.match(form, /role === "applicant"/);
  assert.match(form, /role === "lawyer"/);
  assert.match(route, /configureV118Registration/);
  assert.match(route, /HELPER_KINDS/);
  assert.match(persistence, /ordinary_helper/);
  assert.match(persistence, /authorized_representative/);
  assert.match(persistence, /verification_status.*self_declared/s);
  assert.match(migration, /v118_representative_configurations/);
});

test("representative onboarding never creates a person profile or grants person access", async () => {
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  assert.doesNotMatch(persistence, /INSERT INTO person_profiles/);
  assert.doesNotMatch(persistence, /INSERT INTO profile_access_grants/);
  assert.doesNotMatch(persistence, /INSERT INTO organization_profile_access/);
  assert.doesNotMatch(persistence, /verification_status\s*=\s*'verified'/);
  assert.match(persistence, /addSelfServiceRole/);
});

test("verification and suspension cannot be downgraded by repeating self-service onboarding", async () => {
  const persistence = await readFile(new URL("../db/v118-representative-onboarding.ts", import.meta.url), "utf8");
  assert.match(persistence, /verification_status = CASE/);
  assert.match(persistence, /verification_status = 'verified'/);
  assert.match(persistence, /THEN 'verified'/);
  assert.match(persistence, /verification_status = 'suspended'/);
  assert.match(persistence, /THEN 'suspended'/);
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

  const unauthenticated = await worker.fetch(new Request("https://app.azylgo.pl/api/portal/onboarding", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://app.azylgo.pl" },
    body: JSON.stringify({ role: "helper", helperKind: "representative" }),
  }), { ASSETS: assets, DB: database }, ctx);
  assert.equal(unauthenticated.status, 401);
  assert.equal(touchedDatabase, false);

  const crossOrigin = await worker.fetch(new Request("https://app.azylgo.pl/api/portal/onboarding", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify({ role: "helper", helperKind: "representative" }),
  }), { ASSETS: assets, DB: database }, ctx);
  assert.equal(crossOrigin.status, 403);
  assert.equal(touchedDatabase, false);
});

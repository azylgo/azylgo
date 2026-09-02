import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  createReleaseSmokeIdentity,
  sealReleaseSmokeAction,
} from "../lib/release-smoke-protocol.ts";
import {
  LIVE_AUTH_CALLBACK,
  LIVE_AUTH_CHECKS,
  LIVE_AUTH_EVIDENCE_KIND,
  LIVE_AUTH_ORIGIN,
  LIVE_AUTH_STATE_KIND,
  assertProductionLiveAuthCleanupEvidence,
  assertProductionLiveAuthEvidence,
  assertOAuthStateCookie,
  assertSyntheticSession,
  cleanupProductionLiveAuthSmoke,
  normalizeD1RestQuery,
  normalizeRunnerIp,
  r2ChildEnvironment,
  r2ObjectIsMissing,
  verifyProductionLiveAuthFlow,
} from "../scripts/verify-production-live-auth-flow.mjs";

const buildSha = "a".repeat(40);
const secret = "release-smoke-secret-for-tests-" + "s".repeat(32);

test("production session handoff stays only in runner-private state", async () => {
  const source = await readFile(new URL("../scripts/verify-production-live-auth-flow.mjs", import.meta.url), "utf8");
  assert.match(source, /privateState\.state\.sessionCookie = cookie;/);
  assert.doesNotMatch(source, /add-mask::\$\{cookie\}|stdout\.write\(`[^`]*\$\{cookie\}/);
});

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function redirect(location, { status = 307, cookie } = {}) {
  return new Response(null, {
    status,
    headers: {
      location,
      ...(cookie ? { "set-cookie": cookie } : {}),
    },
  });
}

function googleUrl(state) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: "google-client",
    redirect_uri: "https://azylgo.pl/api/auth/callback/google",
    response_type: "code",
    state,
    scope: "openid email profile",
    code_challenge_method: "S256",
    code_challenge: "c".repeat(43),
  });
  return url.href;
}


async function privateState(now = new Date()) {
  const created = await createReleaseSmokeIdentity({
    secret,
    buildSha,
    now,
    nonce: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    ttlSeconds: 5 * 60,
  });
  return {
    schemaVersion: 1,
    kind: LIVE_AUTH_STATE_KIND,
    release: "v1",
    buildSha,
    createdAt: now.toISOString(),
    expiresAt: created.expiresAt,
    email: created.email,
    identity: created.identity,
    evidenceKey: created.evidenceKey,
    oauthMarker: created.evidenceKey.split("/").at(-1).replace(/\.json$/, ""),
    oauthStates: {},
    oauthStartedAt: {},
    password: "A9!" + "p".repeat(40),
  };
}

test("live production flow uses real auth mutations but never follows provider navigation", async () => {
  const now = new Date();
  const state = await privateState(now);
  const action = `${LIVE_AUTH_ORIGIN}/api/auth/verify-email?token=${"t".repeat(40)}&callbackURL=${encodeURIComponent(LIVE_AUTH_CALLBACK)}`;
  const actionHeader = await sealReleaseSmokeAction({
    secret,
    identity: state.identity,
    actionUrl: action,
    iv: new Uint8Array(12).fill(7),
  });
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    if (url.pathname === "/api/auth/sign-up/email") {
      return json({ token: null, user: { email: state.email, emailVerified: false } });
    }
    if (url.pathname === "/api/auth/send-verification-email") {
      return json({ status: true });
    }
    if (url.pathname === "/api/auth/verify-email") {
      return redirect(LIVE_AUTH_ORIGIN + LIVE_AUTH_CALLBACK, {
        status: 302,
        cookie: "__Secure-azylgo.session_token=session-secret; Path=/; HttpOnly; Secure; SameSite=Lax",
      });
    }
    if (url.pathname === "/api/auth/get-session") {
      return json({
        session: { id: "session-000000000000000000000001" },
        user: { email: state.email, emailVerified: true },
      });
    }
    if (url.pathname === "/potwierdz-email") return redirect(LIVE_AUTH_ORIGIN + "/onboarding");
    if (url.pathname === "/onboarding") {
      return new Response('<main><h1 id="account-mode-title">Tryb konta</h1><input name="accountMode"></main>', {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (url.pathname === "/konto") return redirect(LIVE_AUTH_ORIGIN + "/onboarding");
    if (url.pathname === "/api/portal/intake") {
      return new Response(JSON.stringify({ status: 403, code: "SELF_ACCOUNT_REQUIRED", retryable: false }), {
        status: 403,
        headers: { "content-type": "application/problem+json" },
      });
    }
    if (url.pathname === "/api/auth/sign-in/social") {
      const provider = JSON.parse(init.body).provider;
      if (provider === "apple") {
        return new Response(JSON.stringify({ status: 400, code: "AUTH_REQUEST_REJECTED", retryable: false }), {
          status: 400,
          headers: { "content-type": "application/problem+json" },
        });
      }
      return json(
        { url: googleUrl("g".repeat(32)) },
        200,
        { "set-cookie": "__Secure-azylgo.state=signed-state; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=300" },
      );
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  const persisted = [];
  const persistedSessions = [];
  const capturePhases = [];
  const evidence = await verifyProductionLiveAuthFlow({
    state,
    secret,
    now,
    fetchImpl,
    readCapture: async (_state, { phase }) => {
      capturePhases.push(phase);
      if (phase === "initial") return null;
      return {
        schemaVersion: 1,
        kind: "azylgo-live-release-email-capture",
        release: "v1",
        buildSha,
        identity: state.identity,
        actionHeader,
        receivedAt: now.toISOString(),
        transport: "cloudflare-email-routing",
        oauthCredentials: {
          google: "valid-client-invalid-grant",
        },
        oauthClientIdSha256: {
          google: createHash("sha256").update("google-client").digest("hex"),
        },
      };
    },
    persistState: async (value) => persisted.push(structuredClone(value.oauthStates)),
    persistSession: async (value) => persistedSessions.push(value),
  });

  assert.equal(evidence.kind, LIVE_AUTH_EVIDENCE_KIND);
  assert.deepEqual(evidence.checks, LIVE_AUTH_CHECKS);
  assert.equal(evidence.productionBoundary.providerNavigationFollowed, false);
  assert.deepEqual(capturePhases, ["initial", "retry"]);
  assert.deepEqual(persisted, [
    {},
    { google: "g".repeat(32) },
  ]);
  assert.deepEqual(persistedSessions, ["__Secure-azylgo.session_token=session-secret"]);
  assert.deepEqual(requests.map(({ url }) => url.pathname), [
    "/api/auth/sign-up/email",
    "/api/auth/send-verification-email",
    "/api/auth/verify-email",
    "/api/auth/get-session",
    "/potwierdz-email",
    "/onboarding",
    "/konto",
    "/api/portal/intake",
    "/api/auth/sign-in/social",
    "/api/auth/sign-in/social",
  ]);
  assert.ok(requests.every(({ init }) => init.redirect === "manual"));
  const resendRequest = requests.find(({ url }) => url.pathname === "/api/auth/send-verification-email");
  assert.deepEqual(resendRequest.body, { email: state.email, callbackURL: LIVE_AUTH_CALLBACK });
  const verificationRequest = requests.find(({ url }) => url.pathname === "/api/auth/verify-email");
  assert.equal(verificationRequest.init.headers.origin, undefined);
  assert.equal(verificationRequest.init.headers["sec-fetch-site"], "cross-site");
  assert.equal(verificationRequest.init.headers["sec-fetch-mode"], "navigate");
  const socialBodies = requests.filter(({ url }) => url.pathname === "/api/auth/sign-in/social").map(({ body }) => body);
  assert.deepEqual(socialBodies.map((body) => body.provider), ["google", "apple"]);
  assert.equal(socialBodies[0].additionalData.azylgoReleaseSmoke, state.oauthMarker);
  assert.equal(socialBodies[0].additionalData.azylgoReleaseSmokeProvider, "google");
  assert.equal(socialBodies[1].additionalData, undefined);
  assert.ok(socialBodies.every((body) => body.requestSignUp === true && body.disableRedirect === true));
  assertProductionLiveAuthEvidence(evidence, { buildSha });
  assert.throws(
    () => assertSyntheticSession({
      session: { id: "session-000000000000000000000002" },
      user: { email: "wrong@example.org", emailVerified: true },
    }, state.email),
    /not bound to the synthetic account/,
  );
  assert.doesNotMatch(JSON.stringify(evidence), /@|session-secret|t{16}/i);
});

test("live production flow refuses signup without the initial e-mail delivery window", async () => {
  const now = new Date("2026-08-29T12:00:00.000Z");
  const state = await privateState(now);
  let fetchCalls = 0;

  await assert.rejects(
    verifyProductionLiveAuthFlow({
      state,
      secret,
      now,
      currentTime: () => new Date(Date.parse(state.expiresAt) - 119_999),
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("Unexpected request");
      },
      readCapture: async () => {
        throw new Error("Unexpected capture read");
      },
    }),
    /insufficient time remaining for e-mail delivery/,
  );
  assert.equal(fetchCalls, 0);
});

test("live production flow refuses its one resend without the retry delivery window", async () => {
  const now = new Date("2026-08-29T12:00:00.000Z");
  const state = await privateState(now);
  const clock = [
    now,
    new Date(Date.parse(state.expiresAt) - 44_999),
  ];
  const paths = [];

  await assert.rejects(
    verifyProductionLiveAuthFlow({
      state,
      secret,
      now,
      currentTime: () => clock.shift(),
      fetchImpl: async (input) => {
        const url = new URL(input);
        paths.push(url.pathname);
        if (url.pathname === "/api/auth/sign-up/email") {
          return json({ token: null, user: { email: state.email, emailVerified: false } });
        }
        throw new Error(`Unexpected request ${url.pathname}`);
      },
      readCapture: async (_state, { phase }) => {
        assert.equal(phase, "initial");
        return null;
      },
    }),
    /insufficient time remaining for e-mail delivery/,
  );
  assert.deepEqual(paths, ["/api/auth/sign-up/email"]);
  assert.equal(clock.length, 0);
});

test("secret-bearing malformed verification and provider URLs fail with sanitized errors", async () => {
  const now = new Date();
  const state = await privateState(now);
  const secretFragment = "SECRET-VERIFICATION-VALUE";
  const actionHeader = await sealReleaseSmokeAction({
    secret,
    identity: state.identity,
    actionUrl: `not a url ${secretFragment}`,
    iv: new Uint8Array(12).fill(3),
  });
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/api/auth/sign-up/email") {
      return json({ token: null, user: { email: state.email, emailVerified: false } });
    }
    throw new Error("Unexpected request");
  };
  await assert.rejects(
    verifyProductionLiveAuthFlow({
      state,
      secret,
      now,
      fetchImpl,
      readCapture: async () => ({
        schemaVersion: 1,
        kind: "azylgo-live-release-email-capture",
        release: "v1",
        buildSha,
        identity: state.identity,
        actionHeader,
        receivedAt: now.toISOString(),
        transport: "cloudflare-email-routing",
        oauthCredentials: {
          google: "valid-client-invalid-grant",
        },
        oauthClientIdSha256: {
          google: createHash("sha256").update("google-client").digest("hex"),
        },
      }),
    }),
    (error) => {
      assert.match(error.message, /verification action URL is invalid/);
      assert.doesNotMatch(error.message, new RegExp(secretFragment));
      assert.equal(Object.hasOwn(error, "input"), false);
      return true;
    },
  );

  assert.throws(
    () => assertProductionLiveAuthEvidence({
      ...{
        schemaVersion: 1,
        kind: LIVE_AUTH_EVIDENCE_KIND,
        result: "pass",
        release: "v1",
        buildSha,
        origin: LIVE_AUTH_ORIGIN,
        checks: [...LIVE_AUTH_CHECKS],
      },
    }, { buildSha }),
    /provider set|credential evidence|account boundary/,
  );
});

test("atomic cleanup removes exact minimal flow state, OAuth markers and restores rate-limit rows", async () => {
  const now = new Date();
  const state = await privateState(now);
  state.flowPassed = true;
  state.oauthStates = { google: "g".repeat(32) };
  state.oauthStartedAt = { google: now.toISOString() };
  state.quiescenceStartedAt = now.toISOString();
  const cleanupNow = new Date(Date.parse(state.expiresAt) + 91_000);
  state.quiescedAt = cleanupNow.toISOString();
  state.temporaryMailRouteRemoved = true;
  state.rateLimitSnapshot = {
    keys: [
      "203.0.113.9|/sign-up/email",
      "203.0.113.9|/send-verification-email",
      "203.0.113.9|/verify-email",
      "203.0.113.9|/get-session",
      "203.0.113.9|/sign-in/social",
    ],
    rows: [
      { id: "rate-limit-row-0000000000000001", key: "203.0.113.9|/sign-up/email", count: 2, lastRequest: 100 },
      { id: "rate-limit-row-0000000000000002", key: "203.0.113.9|/verify-email", count: 1, lastRequest: 101 },
      { id: "rate-limit-row-0000000000000003", key: "203.0.113.9|/get-session", count: 3, lastRequest: 102 },
      { id: "rate-limit-row-0000000000000004", key: "203.0.113.9|/sign-in/social", count: 4, lastRequest: 103 },
    ],
  };
  const user = {
    id: "user-00000000-0000-4000-8000-000000000001",
    name: "acct_00000000-0000-4000-8000-000000000001",
    email: state.email,
    emailVerified: 1,
    createdAt: now.toISOString(),
  };
  const portal = "portal-00000000-0000-4000-8000-00000001";
  const representative = "representative-000000000000000000000001";
  const oauthExpiry = new Date(now.getTime() + (10 * 60_000));
  const oauthValue = (provider, oauthState) => JSON.stringify({
    azylgoReleaseSmoke: state.oauthMarker,
    azylgoReleaseSmokeProvider: provider,
    oauthState,
    callbackURL: "/onboarding",
    newUserURL: "/onboarding",
    errorURL: "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1",
    requestSignUp: true,
    codeVerifier: "c".repeat(128),
    expiresAt: oauthExpiry.getTime(),
  });
  const foreignKeys = [
    { child_table: "representative_profiles", child_column: "account_id" },
    ...Array.from({ length: 56 }, (_, index) => ({
      child_table: "synthetic_account_reference_" + String(index).padStart(2, "0"),
      child_column: "account_id",
    })),
    { child_table: "synthetic_multi_reference", child_column: "primary_account_id" },
    { child_table: "synthetic_multi_reference", child_column: "secondary_account_id" },
  ];
  let batch;
  let captureDeleted = false;
  let schemaInventoryUsed = false;
  const schemaPragmaTableNames = [];
  const inventoryQuerySizes = [];
  const queryD1 = async (body) => {
    if (body.batch) {
      if (body.batch.every((entry) => entry.sql.startsWith("PRAGMA foreign_key_list"))) {
        return body.batch.map((entry) => {
          const tableName = entry.sql.match(/\("([A-Za-z0-9_]+)"\)/)?.[1];
          if (/^sqlite_/i.test(tableName || "") || tableName?.toLowerCase() === "_cf_kv") {
            throw new Error("System-table PRAGMA must be filtered before D1 schema discovery");
          }
          schemaPragmaTableNames.push(tableName);
          return {
            success: true,
            results: foreignKeys
              .filter((item) => item.child_table === tableName)
              .map((item) => ({ table: "accounts", from: item.child_column, to: "id" })),
          };
        });
      }
      assert.equal(body.batch.every((entry) => entry.params.length <= 100), true);
      batch = body.batch;
      return body.batch.map(() => ({ success: true, results: [] }));
    }
    const sql = body.sql.replace(/\s+/g, " ");
    if (sql === "PRAGMA table_list") {
      schemaInventoryUsed = true;
      return [{ success: true, results: [
        { schema: "main", name: "_cf_KV", type: "table" },
        { schema: "main", name: "_cf_application_links", type: "table" },
        { schema: "main", name: "d1_account_links", type: "table" },
        { schema: "main", name: "d1_migrations", type: "table" },
        { schema: "main", name: "sqlite_schema", type: "table" },
        ...[...new Set(foreignKeys.map((entry) => entry.child_table))].map((name) => ({
          schema: "main",
          name,
          type: "table",
        })),
      ] }];
    }
    if (/FROM sqlite_(?:schema|master)/i.test(sql)) throw new Error("not authorized: SQLITE_AUTH");
    if (sql.includes('FROM "user" WHERE email')) return [{ success: true, results: [user] }];
    if (sql.includes("SELECT id FROM accounts WHERE email")) return [{ success: true, results: [{ id: portal }] }];
    if (sql.includes("json_extract(value, '$.azylgoReleaseSmoke')") && sql.includes("SELECT identifier")) {
      return [{ success: true, results: [
        { identifier: state.oauthStates.google, value: oauthValue("google", state.oauthStates.google), expiresAt: oauthExpiry.toISOString() },
      ] }];
    }
    if (sql.includes('FROM "verification" WHERE identifier IN')) {
      return [{ success: true, results: [
        { identifier: state.oauthStates.google, value: oauthValue("google", state.oauthStates.google), expiresAt: oauthExpiry.toISOString() },
      ] }];
    }
    if (sql.includes('FROM "account" WHERE userId')) {
      return [{ success: true, results: [{
        id: "credential-000000000000000000000001",
        accountId: user.id,
        providerId: "credential",
        userId: user.id,
        has_password: 1,
      }] }];
    }
    if (sql.includes('FROM "session" WHERE userId')) return [{ success: true, results: [{ count: 1 }] }];
    if (sql.includes("AS deletion_locks")) return [{ success: true, results: [{ deletion_locks: 0, detention_leases: 0, email_access: 0 }] }];
    if (sql.includes("SELECT id, auth_user_id")) return [{ success: true, results: [{ id: portal, auth_user_id: user.id, email: state.email, display_name: state.email }] }];
    if (sql.includes("FROM representative_profiles WHERE account_id")) return [{ success: true, results: [{ id: representative, account_id: portal, organization_name: null }] }];
    if (sql.includes("FROM profile_access_grants")) return [{ success: true, results: [{ count: 0 }] }];
    if (sql.includes("AS reference")) {
      const requestedReferences = [...sql.matchAll(/SELECT '([A-Za-z0-9_]+\.[A-Za-z0-9_]+)' AS reference/g)]
        .map((match) => match[1]);
      assert.ok(requestedReferences.length > 0 && requestedReferences.length <= 5);
      assert.equal(body.params.length, requestedReferences.length);
      inventoryQuerySizes.push(requestedReferences.length);
      return [{ success: true, results: requestedReferences.map((reference) => ({
        reference,
        count: reference === "representative_profiles.account_id" ? 1 : 0,
      })) }];
    }
    if (sql.includes('FROM "rateLimit"')) return [{ success: true, results: state.rateLimitSnapshot.rows }];
    throw new Error(`Unexpected D1 query: ${sql}`);
  };

  const evidence = await cleanupProductionLiveAuthSmoke({
    state,
    secret,
    queryD1,
    deleteCapture: async () => { captureDeleted = true; },
    now: cleanupNow,
  });
  assert.equal(captureDeleted, true);
  assert.equal(schemaInventoryUsed, true);
  assert.equal(schemaPragmaTableNames.length, 61);
  assert.equal(schemaPragmaTableNames.includes("_cf_application_links"), true);
  assert.equal(schemaPragmaTableNames.includes("d1_account_links"), true);
  assert.equal(schemaPragmaTableNames.includes("d1_migrations"), true);
  assert.equal(schemaPragmaTableNames.every((name) => !/^sqlite_/i.test(name) && name.toLowerCase() !== "_cf_kv"), true);
  assert.deepEqual(inventoryQuerySizes, [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 4]);
  const restBatch = normalizeD1RestQuery({ batch }).batch;
  assert.equal(restBatch.every((entry) => entry.params.every((param) => typeof param === "string")), true);
  assert.equal(evidence.priorAccountState, "verified-onboarding");
  assert.equal(evidence.oauthStateRowsDeleted, 1);
  const firstDelete = batch.findIndex((entry) => /^\s*DELETE/i.test(entry.sql));
  const preconditionGuards = batch.slice(0, firstDelete);
  assert.ok(preconditionGuards.length > 1);
  assert.equal(preconditionGuards.every((entry) => entry.sql.includes("json_extract(CASE WHEN")), true);
  assert.equal(preconditionGuards.every((entry) => entry.params.length <= 100), true);
  const portalGuard = preconditionGuards.find((entry) => entry.sql.includes("FROM accounts WHERE id = ?"));
  assert.match(portalGuard.sql, /display_name = \?/);
  assert.ok(portalGuard.sql.includes("emailVerified = CAST(? AS INTEGER)"));
  assert.ok(portalGuard.sql.includes('FROM "session" WHERE userId = ?) = CAST(? AS INTEGER)'));
  assert.ok(preconditionGuards[0].sql.includes("= CAST(? AS INTEGER)"));
  assert.deepEqual(portalGuard.params.slice(-7), [
    portal,
    user.id,
    state.email,
    state.email,
    representative,
    portal,
    representative,
  ]);
  assert.match(portalGuard.sql, /representative_profiles[\s\S]*organization_name IS NULL/);
  assert.equal(batch.at(-1).sql.includes("postcondition"), true);
  assert.match(batch.at(-1).sql, /FROM "verification" WHERE identifier = \?/);
  assert.ok(batch.at(-1).params.includes(state.oauthStates.google));
  const portalDelete = batch.find((entry) => /^\s*DELETE FROM accounts/.test(entry.sql));
  assert.match(portalDelete.sql, /display_name = \?/);
  assert.deepEqual(portalDelete.params, [portal, user.id, state.email, state.email]);
  const representativeDelete = batch.find((entry) => /^\s*DELETE FROM representative_profiles/.test(entry.sql));
  assert.match(representativeDelete.sql, /organization_name IS NULL/);
  assert.deepEqual(representativeDelete.params, [representative, portal]);
  const sqlOrder = batch.map((item) => item.sql).join("\n");
  assert.ok(sqlOrder.includes("VALUES (?, ?, CAST(? AS INTEGER), CAST(? AS INTEGER))"));
  assert.ok(sqlOrder.indexOf("DELETE FROM representative_profiles") < sqlOrder.indexOf("DELETE FROM accounts"));
  assert.ok(sqlOrder.indexOf('DELETE FROM "account"') < sqlOrder.indexOf('DELETE FROM "user"'));
  assert.match(sqlOrder, /json_extract\(value, '\$\.azylgoReleaseSmoke'\)/);
  assert.match(sqlOrder, /DELETE FROM "rateLimit"/);
  assertProductionLiveAuthCleanupEvidence(evidence, { buildSha });
  assert.doesNotMatch(JSON.stringify(evidence), /@|g{16}|user-|portal-/i);
});

test("schema discovery fails closed on missing PRAGMA results before any D1 delete", async () => {
  const now = new Date();
  const state = await privateState(now);
  state.quiescenceStartedAt = now.toISOString();
  const cleanupNow = new Date(Date.parse(state.expiresAt) + 91_000);
  state.quiescedAt = cleanupNow.toISOString();
  state.temporaryMailRouteRemoved = true;

  const user = {
    id: "user-00000000-0000-4000-8000-000000000001",
    name: "acct_00000000-0000-4000-8000-000000000001",
    email: state.email,
    emailVerified: 1,
    createdAt: now.toISOString(),
  };
  const portal = "portal-00000000-0000-4000-8000-00000001";
  const representative = "representative-000000000000000000000001";
  let r2Deletes = 0;
  let d1DeleteBatches = 0;
  let incompleteSchemaBatchReturned = false;
  const tableNames = Array.from({ length: 6 }, (_, index) => (
    index === 0 ? "representative_profiles" : `synthetic_account_reference_${index}`
  ));

  const queryD1 = async (body) => {
    if (body.batch) {
      if (body.batch.some((entry) => /^\s*DELETE/i.test(entry.sql))) d1DeleteBatches += 1;
      if (body.batch.every((entry) => entry.sql.startsWith("PRAGMA foreign_key_list"))) {
        incompleteSchemaBatchReturned = true;
        return body.batch.slice(0, -1).map(() => ({
          success: true,
          results: [{ table: "accounts", from: "account_id", to: "id" }],
        }));
      }
      throw new Error("Unexpected D1 batch after incomplete schema discovery");
    }
    const sql = body.sql.replace(/\s+/g, " ");
    if (sql === "PRAGMA table_list") {
      return [{ success: true, results: tableNames.map((name) => ({ schema: "main", name, type: "table" })) }];
    }
    if (sql.includes('FROM "user" WHERE email')) return [{ success: true, results: [user] }];
    if (sql.includes("SELECT id FROM accounts WHERE email")) return [{ success: true, results: [{ id: portal }] }];
    if (sql.includes("json_extract(value, '$.azylgoReleaseSmoke')") && sql.includes("SELECT identifier")) {
      return [{ success: true, results: [] }];
    }
    if (sql.includes('FROM "account" WHERE userId')) {
      return [{ success: true, results: [{
        id: "credential-000000000000000000000001",
        accountId: user.id,
        providerId: "credential",
        userId: user.id,
        has_password: 1,
      }] }];
    }
    if (sql.includes('FROM "session" WHERE userId')) return [{ success: true, results: [{ count: 1 }] }];
    if (sql.includes("AS deletion_locks")) {
      return [{ success: true, results: [{ deletion_locks: 0, detention_leases: 0, email_access: 0 }] }];
    }
    if (sql.includes("SELECT id, auth_user_id")) {
      return [{ success: true, results: [{
        id: portal,
        auth_user_id: user.id,
        email: state.email,
        display_name: state.email,
      }] }];
    }
    if (sql.includes("FROM representative_profiles WHERE account_id")) {
      return [{ success: true, results: [{ id: representative, account_id: portal, organization_name: null }] }];
    }
    if (sql.includes("FROM profile_access_grants")) return [{ success: true, results: [{ count: 0 }] }];
    throw new Error(`Unexpected D1 query: ${sql}`);
  };

  await assert.rejects(
    cleanupProductionLiveAuthSmoke({
      state,
      secret,
      queryD1,
      deleteCapture: async () => { r2Deletes += 1; },
      now: cleanupNow,
    }),
    /D1 cleanup failed during inspection/,
  );
  assert.equal(incompleteSchemaBatchReturned, true);
  assert.equal(r2Deletes, 1);
  assert.equal(d1DeleteBatches, 0);
});

test("cleanup waits for signed-identity expiry before any R2 or D1 mutation", async () => {
  const now = new Date();
  const state = await privateState(now);
  state.quiescenceStartedAt = now.toISOString();
  state.quiescedAt = now.toISOString();
  state.temporaryMailRouteRemoved = true;
  let r2Mutations = 0;
  let d1Mutations = 0;
  await assert.rejects(
    cleanupProductionLiveAuthSmoke({
      state,
      secret,
      now,
      deleteCapture: async () => { r2Mutations += 1; },
      queryD1: async () => { d1Mutations += 1; return []; },
    }),
    /late-write barrier has not elapsed/,
  );
  assert.equal(r2Mutations, 0);
  assert.equal(d1Mutations, 0);

  const shortened = structuredClone(state);
  shortened.expiresAt = new Date(now.getTime() + 60_000).toISOString();
  shortened.quiescedAt = new Date(now.getTime() + 151_000).toISOString();
  await assert.rejects(
    cleanupProductionLiveAuthSmoke({
      state: shortened,
      secret,
      now: new Date(now.getTime() + 151_000),
      deleteCapture: async () => { r2Mutations += 1; },
      queryD1: async () => { d1Mutations += 1; return []; },
    }),
    /cleanup identity is invalid/,
  );
  assert.equal(r2Mutations, 0);
  assert.equal(d1Mutations, 0);
});

test("prepared-only cleanup succeeds before account and rate-limit mutation", async () => {
  const now = new Date("2026-08-29T12:00:00.000Z");
  const state = await privateState(now);
  const cleanupNow = new Date(Date.parse(state.expiresAt) + 91_000);
  state.quiescenceStartedAt = now.toISOString();
  state.quiescedAt = cleanupNow.toISOString();
  state.temporaryMailRouteRemoved = true;
  let captureDeleted = false;
  let cleanupBatch;

  const queryD1 = async (body) => {
    if (body.batch) {
      cleanupBatch = body.batch;
      return body.batch.map(() => ({ success: true, results: [] }));
    }
    const sql = body.sql.replace(/\s+/g, " ");
    if (sql.includes('FROM "user" WHERE email')) return [{ success: true, results: [] }];
    if (sql.includes("SELECT id FROM accounts WHERE email")) return [{ success: true, results: [] }];
    if (sql.includes("json_extract(value, '$.azylgoReleaseSmoke')")) {
      return [{ success: true, results: [] }];
    }
    throw new Error(`Unexpected D1 query: ${sql}`);
  };

  const evidence = await cleanupProductionLiveAuthSmoke({
    state,
    secret,
    queryD1,
    deleteCapture: async () => { captureDeleted = true; },
    now: cleanupNow,
  });

  assert.equal(captureDeleted, true);
  assert.ok(cleanupBatch.length >= 3);
  assert.equal(evidence.priorAccountState, "absent");
  assert.equal(evidence.oauthStateRowsDeleted, 0);
  assert.equal(evidence.rateLimitStateRestored, true);
  assertProductionLiveAuthCleanupEvidence(evidence, { buildSha });
});

test("partial OAuth response state is still removed from its exact marked provider intent", async () => {
  const now = new Date();
  const state = await privateState(now);
  state.oauthStartedAt = { google: now.toISOString() };
  state.oauthStates = {};
  state.rateLimitSnapshot = {
    keys: [
      "203.0.113.9|/sign-up/email",
      "203.0.113.9|/send-verification-email",
      "203.0.113.9|/verify-email",
      "203.0.113.9|/get-session",
      "203.0.113.9|/sign-in/social",
    ],
    rows: [],
  };
  state.quiescenceStartedAt = now.toISOString();
  const cleanupNow = new Date(Date.parse(state.expiresAt) + 91_000);
  state.quiescedAt = cleanupNow.toISOString();
  state.temporaryMailRouteRemoved = true;
  const oauthState = "g".repeat(32);
  const oauthExpiry = new Date(now.getTime() + (10 * 60_000));
  const oauthRow = {
    identifier: oauthState,
    expiresAt: oauthExpiry.toISOString(),
    value: JSON.stringify({
      azylgoReleaseSmoke: state.oauthMarker,
      azylgoReleaseSmokeProvider: "google",
      oauthState,
      callbackURL: "/onboarding",
      newUserURL: "/onboarding",
      errorURL: "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1",
      requestSignUp: true,
      codeVerifier: "c".repeat(128),
      expiresAt: oauthExpiry.getTime(),
    }),
  };
  let batch;
  const queryD1 = async (body) => {
    if (body.batch) {
      batch = body.batch;
      return body.batch.map(() => ({ success: true, results: [] }));
    }
    const sql = body.sql.replace(/\s+/g, " ");
    if (sql.includes('FROM "user" WHERE email')) return [{ success: true, results: [] }];
    if (sql.includes("SELECT id FROM accounts WHERE email")) return [{ success: true, results: [] }];
    if (sql.includes("SELECT identifier") && sql.includes("azylgoReleaseSmoke")) {
      return [{ success: true, results: [oauthRow] }];
    }
    if (sql.includes('FROM "rateLimit"')) return [{ success: true, results: [] }];
    throw new Error(`Unexpected D1 query: ${sql}`);
  };
  const evidence = await cleanupProductionLiveAuthSmoke({
    state,
    secret,
    queryD1,
    deleteCapture: async () => {},
    now: cleanupNow,
  });
  assert.equal(evidence.priorAccountState, "absent");
  assert.equal(evidence.oauthStateRowsDeleted, 1);
  assert.match(batch.map((entry) => entry.sql).join("\n"), /DELETE FROM "verification"/);
  assertProductionLiveAuthCleanupEvidence(evidence, { buildSha });
});

test("recovery rejects a malformed row at an exact recorded OAuth state", async () => {
  const now = new Date();
  const state = await privateState(now);
  state.oauthStates = { google: "g".repeat(32) };
  state.oauthStartedAt = { google: now.toISOString() };
  state.rateLimitSnapshot = {
    keys: [
      "203.0.113.9|/sign-up/email",
      "203.0.113.9|/send-verification-email",
      "203.0.113.9|/verify-email",
      "203.0.113.9|/get-session",
      "203.0.113.9|/sign-in/social",
    ],
    rows: [],
  };
  state.quiescenceStartedAt = now.toISOString();
  const cleanupNow = new Date(Date.parse(state.expiresAt) + 91_000);
  state.quiescedAt = cleanupNow.toISOString();
  state.temporaryMailRouteRemoved = true;
  let batchCalls = 0;
  const queryD1 = async (body) => {
    if (body.batch) {
      batchCalls += 1;
      return body.batch.map(() => ({ success: true, results: [] }));
    }
    const sql = body.sql.replace(/\s+/g, " ");
    if (sql.includes('FROM "user" WHERE email')) return [{ success: true, results: [] }];
    if (sql.includes("SELECT id FROM accounts WHERE email")) return [{ success: true, results: [] }];
    if (sql.includes("json_extract(value, '$.azylgoReleaseSmoke')")) {
      return [{ success: true, results: [] }];
    }
    if (sql.includes('FROM "verification" WHERE identifier IN')) {
      return [{ success: true, results: [{
        identifier: state.oauthStates.google,
        value: "{malformed-json",
        expiresAt: new Date(now.getTime() + (10 * 60_000)).toISOString(),
      }] }];
    }
    throw new Error(`Unexpected D1 query: ${sql}`);
  };

  await assert.rejects(
    cleanupProductionLiveAuthSmoke({
      state,
      secret,
      queryD1,
      deleteCapture: async () => {},
      now: cleanupNow,
      allowPreviouslyCleaned: true,
    }),
    /live auth D1 cleanup failed/,
  );
  assert.equal(batchCalls, 0);
});

test("R2 absence accepts only Wrangler's exact missing-key signal", () => {
  assert.equal(r2ObjectIsMissing({ code: 1, oversized: false, output: "X [ERROR] The specified key does not exist.\n" }), true);
  for (const output of [
    "The specified bucket does not exist.",
    "403 authentication failed",
    "404 Not Found",
    "network endpoint does not exist",
  ]) {
    assert.equal(r2ObjectIsMissing({ code: 1, oversized: false, output }), false);
  }
});

test("R2 Wrangler children receive only the generic deploy token and nonsecret config", () => {
  const child = r2ChildEnvironment({
    CLOUDFLARE_API_TOKEN: "generic-deploy-token",
    CLOUDFLARE_API_KEY: "email-global-key",
    CLOUDFLARE_EMAIL: "cloudflare-owner@example.com",
    CLOUDFLARE_ACCOUNT_ID: "1".repeat(32),
    CLOUDFLARE_R2_BUCKET_NAME: "azylgo-documents",
    CLOUDFLARE_DEPLOY_API_TOKEN: "selected-deploy-token",
    CLOUDFLARE_EMAIL_SENDING_API_EMAIL: "selected-owner@example.com",
    CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY: "selected-email-global-key",
    CLOUDFLARE_EMAIL_SENDING_API_TOKEN: "selected-email-token",
    CLOUDFLARE_ZONE_API_TOKEN: "selected-zone-token",
    PRIMARY_TOKEN: "primary-candidate-token",
    LEGACY_TOKEN: "legacy-candidate-token",
    ZONE_SECURITY_TOKEN: "zone-candidate-token",
    EMAIL_SENDING_TOKEN: "email-candidate-token",
    EMAIL_SENDING_API_EMAIL: "candidate-owner@example.com",
    EMAIL_SENDING_GLOBAL_API_KEY: "candidate-email-global-key",
    AZYLGO_RELEASE_SMOKE_SECRET: "smoke-secret",
    AZYLGO_RELEASE_SMOKE_RECIPIENT: "signed-recipient@smoke.auth.azylgo.pl",
    RUNNER_TEMP: "/runner/private",
  });

  assert.equal(child.CLOUDFLARE_API_TOKEN, "generic-deploy-token");
  assert.equal(child.CLOUDFLARE_ACCOUNT_ID, "1".repeat(32));
  assert.equal(child.CLOUDFLARE_R2_BUCKET_NAME, "azylgo-documents");
  assert.equal(child.RUNNER_TEMP, "/runner/private");
  for (const name of [
    "CLOUDFLARE_DEPLOY_API_TOKEN",
    "CLOUDFLARE_API_KEY",
    "CLOUDFLARE_EMAIL",
    "CLOUDFLARE_EMAIL_SENDING_API_EMAIL",
    "CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY",
    "CLOUDFLARE_EMAIL_SENDING_API_TOKEN",
    "CLOUDFLARE_ZONE_API_TOKEN",
    "PRIMARY_TOKEN",
    "LEGACY_TOKEN",
    "ZONE_SECURITY_TOKEN",
    "EMAIL_SENDING_TOKEN",
    "EMAIL_SENDING_API_EMAIL",
    "EMAIL_SENDING_GLOBAL_API_KEY",
    "AZYLGO_RELEASE_SMOKE_SECRET",
    "AZYLGO_RELEASE_SMOKE_RECIPIENT",
  ]) {
    assert.equal(child[name], undefined);
  }
});

test("Google OAuth requires a secure SameSite=Lax state cookie", () => {
  const valid = json({}, 200, {
    "set-cookie": "__Secure-azylgo.state=signed; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=300",
  });
  assert.equal(assertOAuthStateCookie(valid), undefined);
  const none = json({}, 200, {
    "set-cookie": "__Secure-azylgo.state=signed; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=300",
  });
  assert.throws(() => assertOAuthStateCookie(none), /state cookie attributes are unsafe/);
});

test("rate-limit identity uses Better Auth's exact IPv6 /64 normalization", () => {
  assert.equal(normalizeRunnerIp("203.0.113.9"), "203.0.113.9");
  assert.equal(
    normalizeRunnerIp("2001:db8:abcd:1234:5678:9abc:def0:1234"),
    "2001:0db8:abcd:1234:0000:0000:0000:0000",
  );
});

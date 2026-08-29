import assert from "node:assert/strict";
import test from "node:test";
import { validVerifiedAccountDeletionConfirmation } from "../lib/verified-account-deletion.ts";

const APP_ORIGIN = "https://azylgo.pl";

function sessionCookie(response) {
  const setCookie = response.headers.get("set-cookie") ?? "";
  const match = setCookie.match(/((?:__Secure-)?azylgo\.session_token=[^;,\s]+)/i);
  assert.ok(match, "Expected a Better Auth session cookie.");
  return match[1];
}

async function problem(response) {
  const payload = await response.json();
  return { status: response.status, code: payload.code };
}

async function authState(db, userId) {
  const users = await db.prepare(
    'SELECT COUNT(*) AS count FROM "user" WHERE id = ?',
  ).bind(userId).first();
  const sessions = await db.prepare(
    'SELECT COUNT(*) AS count FROM "session" WHERE "userId" = ?',
  ).bind(userId).first();
  const accounts = await db.prepare(
    'SELECT COUNT(*) AS count FROM "account" WHERE "userId" = ?',
  ).bind(userId).first();
  const deletionLockTables = await db.prepare(
    "SELECT COUNT(*) AS count FROM sqlite_master "
      + "WHERE type = 'table' AND name = 'intake_account_deletion_locks'",
  ).first();
  return {
    users: Number(users?.count ?? 0),
    sessions: Number(sessions?.count ?? 0),
    accounts: Number(accounts?.count ?? 0),
    deletionLockTables: Number(deletionLockTables?.count ?? 0),
  };
}

test("Google-only deletion confirmation is Unicode-aware and empty-email fail-closed", async () => {
  const google = [{ providerId: "google" }];
  const unexpectedPasswordVerifier = async () => {
    assert.fail("Google-only confirmation must not invoke password verification.");
  };

  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: google,
    sessionEmail: " ÜSER@EXAMPLE.TEST ",
    confirmation: "üser@example.test",
    verifyPassword: unexpectedPasswordVerifier,
  }), true);
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: google,
    sessionEmail: "üser@example.test",
    confirmation: "u\u0308ser@example.test",
    verifyPassword: unexpectedPasswordVerifier,
  }), false, "canonically different Unicode must fail closed");
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: google,
    sessionEmail: "user@example.test",
    confirmation: "user\u200b@example.test",
    verifyPassword: unexpectedPasswordVerifier,
  }), false, "invisible non-trimmed characters must not compare equal");

  for (const [sessionEmail, confirmation] of [
    ["", ""],
    ["", "   "],
    ["   ", "\t"],
  ]) {
    assert.equal(await validVerifiedAccountDeletionConfirmation({
      linkedAccounts: google,
      sessionEmail,
      confirmation,
      verifyPassword: unexpectedPasswordVerifier,
    }), false);
  }

  await assert.rejects(
    validVerifiedAccountDeletionConfirmation({
      linkedAccounts: [{ providerId: "credential", password: "stored-hash" }],
      sessionEmail: "user@example.test",
      confirmation: "correct-password",
      verifyPassword: async () => {
        throw new Error("password-store-unavailable");
      },
    }),
    /password-store-unavailable/,
  );
});

test("account-deletion route rejects cross-origin and stale sessions before purge", {
  timeout: 60_000,
}, async (t) => {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-22",
    d1Databases: ["DB"],
    r2Buckets: ["BUCKET"],
  });
  const sentAuthEmails = [];
  t.after(async () => {
    delete globalThis.__AZYLGO_TEST_ENV__;
    await mf.dispose();
  });

  const bindings = await mf.getBindings();
  globalThis.__AZYLGO_TEST_ENV__ = {
    ...bindings,
    BETTER_AUTH_SECRET: "verified-deletion-route-test-secret-2026-08-29-please-never-use",
    AUTH_EMAIL: {
      async send(message) {
        sentAuthEmails.push(message);
      },
    },
  };

  const routeUrl = new URL("../app/api/auth/[...all]/route.ts", import.meta.url);
  routeUrl.searchParams.set("verified-deletion-route-test", `${process.pid}-${Date.now()}`);
  const { GET, POST } = await import(routeUrl.href);
  const { DB } = bindings;
  const credentials = {
    name: "Deletion route test",
    email: "verified-deletion-route@example.org",
    password: "Correct-Horse-Deletion-Route-2026!",
  };

  async function authPost(path, body, {
    cookie,
    origin = APP_ORIGIN,
    fetchSite = "same-origin",
    ip = "198.51.100.31",
  } = {}) {
    const headers = new Headers({
      "cf-connecting-ip": ip,
      "content-type": "application/json",
      origin,
      "sec-fetch-site": fetchSite,
    });
    if (cookie) headers.set("cookie", cookie);
    return POST(new Request(`${APP_ORIGIN}/api/auth/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }));
  }

  const signUp = await authPost("sign-up/email", {
    ...credentials,
    callbackURL: "/konto",
  });
  assert.equal(signUp.status, 200, await signUp.clone().text());
  const verificationMessage = sentAuthEmails.find(
    (message) => message.to === credentials.email,
  );
  assert.ok(verificationMessage, "Expected a verification e-mail.");
  const verificationUrl = verificationMessage.text.match(
    /https:\/\/azylgo\.pl\/api\/auth\/verify-email\?[^\s]+/,
  )?.[0];
  assert.ok(verificationUrl, "Expected a canonical verification URL.");

  const verification = await GET(new Request(verificationUrl, {
    headers: { "cf-connecting-ip": "198.51.100.31" },
  }));
  assert.ok([302, 303, 307].includes(verification.status), await verification.text());
  const cookie = sessionCookie(verification);
  const user = await DB.prepare(
    'SELECT id FROM "user" WHERE email = ?',
  ).bind(credentials.email).first();
  assert.ok(user?.id);
  const intact = {
    users: 1,
    sessions: 1,
    accounts: 1,
    deletionLockTables: 0,
  };
  assert.deepEqual(await authState(DB, user.id), intact);

  const crossOrigin = await authPost("request-account-deletion", {
    confirmation: credentials.password,
  }, {
    cookie,
    origin: "https://evil.example",
    fetchSite: "cross-site",
  });
  assert.deepEqual(await problem(crossOrigin), {
    status: 403,
    code: "FORBIDDEN_ORIGIN",
  });
  assert.deepEqual(await authState(DB, user.id), intact);

  await DB.prepare(
    'UPDATE "session" SET "createdAt" = ? WHERE "userId" = ?',
  ).bind(Date.now() - (31 * 60_000), user.id).run();
  const stale = await authPost("request-account-deletion", {
    confirmation: credentials.password,
  }, { cookie });
  assert.deepEqual(await problem(stale), {
    status: 403,
    code: "SESSION_NOT_FRESH",
  });

  const legacyStale = await authPost("request-account-deletion", {
    password: credentials.password,
  }, { cookie, ip: "198.51.100.32" });
  assert.deepEqual(await problem(legacyStale), {
    status: 403,
    code: "SESSION_NOT_FRESH",
  });

  const invalidBodies = [
    { confirmation: credentials.password, password: credentials.password },
    { confirmation: credentials.password, unexpected: true },
    { confirmation: 42 },
    { password: 42 },
  ];
  for (const [index, body] of invalidBodies.entries()) {
    const rejected = await authPost("request-account-deletion", body, {
      cookie,
      ip: `198.51.100.${33 + index}`,
    });
    assert.deepEqual(await problem(rejected), {
      status: 400,
      code: "AUTH_REQUEST_REJECTED",
    });
  }
  assert.deepEqual(await authState(DB, user.id), intact);
});

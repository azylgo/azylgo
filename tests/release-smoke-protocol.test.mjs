import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  createReleaseSmokeIdentity,
  isReleaseSmokeAddress,
  openReleaseSmokeAction,
  RELEASE_SMOKE_ACTION_HEADER,
  RELEASE_SMOKE_IDENTITY_HEADER,
  releaseSmokeEmailHeaders,
  sealReleaseSmokeAction,
  verifyReleaseSmokeIdentity,
} from "../lib/release-smoke-protocol.ts";
import {
  AuthEmailDeliveryError,
  sendAuthEmail,
} from "../lib/auth-email.ts";
import { handleReleaseSmokeEmail } from "../worker/release-smoke-email.ts";

const SECRET = "release-smoke-test-secret-with-at-least-32-bytes";
const BUILD_SHA = "a".repeat(40);
const NOW = new Date("2026-08-27T08:00:00.000Z");
const NONCE = Uint8Array.from([251, 239, 190, 239, 255, 250, 128, 65]);
const GOOGLE_ID = "google-client-id.apps.googleusercontent.com";
const GOOGLE_SECRET = "google-client-secret-value";
const APPLE_ID = "pl.azylgo.web";
const APPLE_SECRET = "apple-signed-client-secret-value";

function verificationActionUrl() {
  const action = new URL("/api/auth/verify-email", "https://azylgo.pl");
  action.searchParams.set("token", "verification-token-must-remain-confidential");
  action.searchParams.set(
    "callbackURL",
    "/potwierdz-email?lang=pl&returnTo=%2Fonboarding&verified=1",
  );
  return action.href;
}

async function identity() {
  return createReleaseSmokeIdentity({
    secret: SECRET,
    buildSha: BUILD_SHA,
    now: NOW,
    nonce: NONCE,
    ttlSeconds: 900,
  });
}

function routedMessage(to, headers) {
  let rejected = null;
  return {
    from: "no-reply@auth.azylgo.pl",
    to,
    rawSize: 1_024,
    raw: new ReadableStream(),
    headers: new Headers(headers),
    setReject(reason) {
      rejected = reason;
    },
    get rejected() {
      return rejected;
    },
  };
}

function validOAuthFetch(calls) {
  return async (url, init) => {
    const body = new URLSearchParams(init.body);
    calls.push({ url: String(url), init, body });
    return new Response(JSON.stringify({ error: "invalid_grant" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  };
}

test("release-smoke identity is lowercase, delimiter-safe, short lived, and build bound", async () => {
  const created = await identity();

  assert.equal(created.email, created.email.toLowerCase());
  assert.ok(created.email.length <= 90);
  assert.match(
    created.email,
    /^rs1-[0-9a-z]{6,9}-a{8}-[a-f0-9]{16}-[a-f0-9]{24}@smoke\.auth\.azylgo\.pl$/,
  );
  assert.equal(created.email.split("@")[0].split("-").length, 5);
  assert.equal(isReleaseSmokeAddress(created.email), true);

  // SMTP implementations may case-normalize the address. Hex ensures that
  // normalization cannot alter the signed nonce or MAC.
  const normalized = await verifyReleaseSmokeIdentity({
    secret: SECRET,
    email: created.email.toUpperCase(),
    buildSha: BUILD_SHA.toUpperCase(),
    now: NOW,
  });
  assert.equal(normalized.email, created.email);
  assert.equal(normalized.identity, created.identity);
  assert.equal(normalized.evidenceKey, created.evidenceKey);
  assert.match(created.evidenceKey, /^internal\/release-smoke\/v1\/[a-f0-9]{64}\.json$/);

  await assert.rejects(
    verifyReleaseSmokeIdentity({
      secret: SECRET,
      email: created.email.replace("-a", "--a"),
      buildSha: BUILD_SHA,
      now: NOW,
    }),
    /RELEASE_SMOKE_IDENTITY_INVALID/,
  );
  await assert.rejects(
    verifyReleaseSmokeIdentity({
      secret: SECRET,
      email: created.email,
      buildSha: "b".repeat(40),
      now: NOW,
    }),
    /RELEASE_SMOKE_IDENTITY_INVALID/,
  );
  await assert.rejects(
    verifyReleaseSmokeIdentity({
      secret: SECRET,
      email: created.email,
      buildSha: BUILD_SHA,
      now: new Date(NOW.getTime() + 901_000),
    }),
    /RELEASE_SMOKE_IDENTITY_INVALID/,
  );
});

test("verification action is authenticated and encrypted with identity-bound AES-GCM", async () => {
  const created = await identity();
  const actionUrl = verificationActionUrl();
  const header = await sealReleaseSmokeAction({
    secret: SECRET,
    identity: created.identity,
    actionUrl,
    iv: Uint8Array.from({ length: 12 }, (_, index) => index),
  });

  assert.match(header, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(header, /verification-token|verify-email|azylgo\.pl/);
  assert.equal(await openReleaseSmokeAction({
    secret: SECRET,
    identity: created.identity,
    header,
  }), actionUrl);

  const tampered = header.slice(0, -1) + (header.endsWith("a") ? "b" : "a");
  await assert.rejects(
    openReleaseSmokeAction({
      secret: SECRET,
      identity: created.identity,
      header: tampered,
    }),
    /RELEASE_SMOKE_ACTION_INVALID/,
  );
});

test("AUTH_EMAIL adds encrypted smoke headers only to a signed verification recipient", async () => {
  const created = await createReleaseSmokeIdentity({
    secret: SECRET,
    buildSha: BUILD_SHA,
    nonce: NONCE,
  });
  const actionUrl = verificationActionUrl();
  const deliveries = [];
  const binding = { async send(message) { deliveries.push(message); } };

  await sendAuthEmail({
    binding,
    kind: "verification",
    to: "person@example.org",
    url: actionUrl,
    locale: "en",
  });
  assert.equal(deliveries[0].headers[RELEASE_SMOKE_IDENTITY_HEADER], undefined);
  assert.equal(deliveries[0].headers[RELEASE_SMOKE_ACTION_HEADER], undefined);

  await sendAuthEmail({
    binding,
    kind: "verification",
    to: created.email,
    url: actionUrl,
    locale: "en",
    releaseSmokeSecret: SECRET,
    releaseSmokeBuildSha: BUILD_SHA,
  });
  const smokeHeaders = deliveries[1].headers;
  assert.equal(smokeHeaders[RELEASE_SMOKE_IDENTITY_HEADER], created.identity);
  assert.equal(await openReleaseSmokeAction({
    secret: SECRET,
    identity: created.identity,
    header: smokeHeaders[RELEASE_SMOKE_ACTION_HEADER],
  }), actionUrl);

  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      sendAuthEmail({
        binding,
        kind: "reset",
        to: created.email,
        url: actionUrl,
        locale: "en",
        releaseSmokeSecret: SECRET,
        releaseSmokeBuildSha: BUILD_SHA,
      }),
      (error) => error instanceof AuthEmailDeliveryError
        && error.code === "E_RELEASE_SMOKE_INVALID"
        && error.message === "AUTH_EMAIL_DELIVERY_FAILED",
    );
    await assert.rejects(
      sendAuthEmail({
        binding,
        kind: "verification",
        to: "not-a-signed-identity@smoke.auth.azylgo.pl",
        url: actionUrl,
        locale: "en",
      }),
      (error) => error instanceof AuthEmailDeliveryError
        && error.code === "E_RELEASE_SMOKE_INVALID",
    );
  } finally {
    console.error = originalError;
  }
  assert.equal(deliveries.length, 2);
});

test("routed live smoke validates both OAuth clients and persists only an encrypted transient capture", async () => {
  const created = await identity();
  const actionUrl = verificationActionUrl();
  const headers = await releaseSmokeEmailHeaders({
    kind: "verification",
    to: created.email,
    actionUrl,
    secret: SECRET,
    buildSha: BUILD_SHA,
    now: NOW,
  });
  const message = routedMessage(created.email, headers);
  const oauthCalls = [];
  const puts = [];
  const env = {
    AZYLGO_BUILD_SHA: BUILD_SHA,
    AZYLGO_RELEASE_SMOKE_SECRET: SECRET,
    GOOGLE_CLIENT_ID: GOOGLE_ID,
    GOOGLE_CLIENT_SECRET: GOOGLE_SECRET,
    APPLE_CLIENT_ID: APPLE_ID,
    APPLE_CLIENT_SECRET: APPLE_SECRET,
    BUCKET: {
      async put(...args) {
        puts.push(args);
        return { key: args[0] };
      },
    },
  };

  await handleReleaseSmokeEmail(message, env, {
    now: NOW,
    fetchImpl: validOAuthFetch(oauthCalls),
  });

  assert.equal(message.rejected, null);
  assert.equal(oauthCalls.length, 2);
  assert.deepEqual(oauthCalls.map(({ url }) => url), [
    "https://oauth2.googleapis.com/token",
    "https://appleid.apple.com/auth/token",
  ]);
  for (const call of oauthCalls) {
    assert.equal(call.init.method, "POST");
    assert.equal(call.init.redirect, "manual");
    assert.equal(call.body.get("code"), "azylgo-release-smoke-deliberately-invalid-code");
    assert.equal(call.body.get("grant_type"), "authorization_code");
  }
  assert.equal(oauthCalls[0].body.get("client_id"), GOOGLE_ID);
  assert.equal(oauthCalls[0].body.get("client_secret"), GOOGLE_SECRET);
  assert.equal(oauthCalls[0].body.get("redirect_uri"), "https://azylgo.pl/api/auth/callback/google");
  assert.equal(oauthCalls[1].body.get("client_id"), APPLE_ID);
  assert.equal(oauthCalls[1].body.get("client_secret"), APPLE_SECRET);
  assert.equal(oauthCalls[1].body.get("redirect_uri"), "https://azylgo.pl/api/auth/callback/apple");

  assert.equal(puts.length, 1);
  assert.equal(puts[0][0], created.evidenceKey);
  const capture = JSON.parse(puts[0][1]);
  assert.deepEqual(capture.oauthCredentials, {
    google: "valid-client-invalid-grant",
    apple: "valid-client-invalid-grant",
  });
  assert.deepEqual(capture.oauthClientIdSha256, {
    google: createHash("sha256").update(GOOGLE_ID).digest("hex"),
    apple: createHash("sha256").update(APPLE_ID).digest("hex"),
  });
  assert.equal(capture.identity, created.identity);
  assert.equal(capture.actionHeader, headers[RELEASE_SMOKE_ACTION_HEADER]);
  assert.equal(capture.transport, "cloudflare-email-routing");
  assert.equal(puts[0][2].httpMetadata.cacheControl, "no-store");
  assert.deepEqual(puts[0][2].onlyIf, { etagDoesNotMatch: "*" });
  assert.equal(await openReleaseSmokeAction({
    secret: SECRET,
    identity: capture.identity,
    header: capture.actionHeader,
  }), actionUrl);

  const serialized = puts[0][1];
  assert.doesNotMatch(serialized, /verification-token|google-client|apple-signed|client-secret/);
});

test("routed live smoke rejects invalid provider credentials and tampered capture headers fail closed", async () => {
  const created = await identity();
  const headers = await releaseSmokeEmailHeaders({
    kind: "verification",
    to: created.email,
    actionUrl: verificationActionUrl(),
    secret: SECRET,
    buildSha: BUILD_SHA,
    now: NOW,
  });
  const puts = [];
  const env = {
    AZYLGO_BUILD_SHA: BUILD_SHA,
    AZYLGO_RELEASE_SMOKE_SECRET: SECRET,
    GOOGLE_CLIENT_ID: GOOGLE_ID,
    GOOGLE_CLIENT_SECRET: GOOGLE_SECRET,
    APPLE_CLIENT_ID: APPLE_ID,
    APPLE_CLIENT_SECRET: APPLE_SECRET,
    BUCKET: { async put(...args) { puts.push(args); } },
  };

  const invalidClient = routedMessage(created.email, headers);
  await handleReleaseSmokeEmail(invalidClient, env, {
    now: NOW,
    fetchImpl: async () => new Response(JSON.stringify({ error: "invalid_client" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    }),
  });
  assert.equal(invalidClient.rejected, "Release smoke message rejected.");
  assert.equal(puts.length, 0);

  let providerCalled = false;
  const tamperedHeaders = {
    ...headers,
    [RELEASE_SMOKE_ACTION_HEADER]: headers[RELEASE_SMOKE_ACTION_HEADER].slice(0, -1)
      + (headers[RELEASE_SMOKE_ACTION_HEADER].endsWith("a") ? "b" : "a"),
  };
  const tampered = routedMessage(created.email, tamperedHeaders);
  await handleReleaseSmokeEmail(tampered, env, {
    now: NOW,
    fetchImpl: async () => {
      providerCalled = true;
      throw new Error("must not be called");
    },
  });
  assert.equal(tampered.rejected, "Release smoke message rejected.");
  assert.equal(providerCalled, false);
  assert.equal(puts.length, 0);
});

test("routed live smoke requires the exact sender and canonical verification callback", async () => {
  const created = await identity();
  const env = {
    AZYLGO_BUILD_SHA: BUILD_SHA,
    AZYLGO_RELEASE_SMOKE_SECRET: SECRET,
    GOOGLE_CLIENT_ID: GOOGLE_ID,
    GOOGLE_CLIENT_SECRET: GOOGLE_SECRET,
    APPLE_CLIENT_ID: APPLE_ID,
    APPLE_CLIENT_SECRET: APPLE_SECRET,
    BUCKET: { async put() { assert.fail("invalid routed mail must not be persisted"); } },
  };
  let providerCalls = 0;
  const fetchImpl = async () => {
    providerCalls += 1;
    throw new Error("invalid routed mail must not probe providers");
  };

  const validHeaders = await releaseSmokeEmailHeaders({
    kind: "verification",
    to: created.email,
    actionUrl: verificationActionUrl(),
    secret: SECRET,
    buildSha: BUILD_SHA,
    now: NOW,
  });
  for (const from of [
    "attacker@example.org",
    "no-reply@auth.azylgo.pl\r\nBcc: attacker@example.org",
  ]) {
    const message = routedMessage(created.email, validHeaders);
    message.from = from;
    await handleReleaseSmokeEmail(message, env, { now: NOW, fetchImpl });
    assert.equal(message.rejected, "Release smoke message rejected.");
  }

  const invalidActions = [];
  const extraActionParameter = new URL(verificationActionUrl());
  extraActionParameter.searchParams.set("extra", "1");
  invalidActions.push(extraActionParameter.href);
  const duplicateToken = new URL(verificationActionUrl());
  duplicateToken.searchParams.append("token", "another-confidential-token");
  invalidActions.push(duplicateToken.href);
  const missingLanguage = new URL("/api/auth/verify-email", "https://azylgo.pl");
  missingLanguage.searchParams.set("token", "verification-token-must-remain-confidential");
  missingLanguage.searchParams.set(
    "callbackURL",
    "/potwierdz-email?returnTo=%2Fonboarding&verified=1",
  );
  invalidActions.push(missingLanguage.href);
  const extraCallbackParameter = new URL("/api/auth/verify-email", "https://azylgo.pl");
  extraCallbackParameter.searchParams.set("token", "verification-token-must-remain-confidential");
  extraCallbackParameter.searchParams.set(
    "callbackURL",
    "/potwierdz-email?lang=pl&returnTo=%2Fonboarding&verified=1&extra=1",
  );
  invalidActions.push(extraCallbackParameter.href);

  for (const actionUrl of invalidActions) {
    const invalidHeaders = await releaseSmokeEmailHeaders({
      kind: "verification",
      to: created.email,
      actionUrl,
      secret: SECRET,
      buildSha: BUILD_SHA,
      now: NOW,
    });
    const message = routedMessage(created.email, invalidHeaders);
    await handleReleaseSmokeEmail(message, env, { now: NOW, fetchImpl });
    assert.equal(message.rejected, "Release smoke message rejected.");
  }
  assert.equal(providerCalls, 0);
});

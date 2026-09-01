import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { transportProfileBlockers } from "../private-ai/runtime/src/activation-preflight.mjs";
import {
  bodySha256,
  HMAC_AUTH_VERSION,
  RequestAuthenticator,
  signAuthenticatedRequest,
} from "../private-ai/runtime/src/request-auth.mjs";

const secret = randomBytes(32);
const now = 1_788_134_400_000;
const timestamp = Math.floor(now / 1000);
const method = "POST";
const path = "/v1/jobs";
const body = Buffer.from('{"synthetic":true}');

function signedRequest({ nonce = randomBytes(32).toString("base64url"), signedBody = body, signedPath = path,
  signedTimestamp = timestamp } = {}) {
  const digest = bodySha256(signedBody);
  const signature = signAuthenticatedRequest(secret, {
    method,
    path: signedPath,
    timestamp: signedTimestamp,
    nonce,
    bodyDigest: digest,
  });
  return {
    request: {
      headers: {
        "x-azylgo-auth-version": HMAC_AUTH_VERSION,
        "x-azylgo-auth-timestamp": String(signedTimestamp),
        "x-azylgo-auth-nonce": nonce,
        "x-azylgo-body-sha256": digest,
        "x-azylgo-signature": signature,
      },
    },
    nonce,
  };
}

function authenticator() {
  return new RequestAuthenticator({
    profile: "private-tunnel-hmac",
    hmacSecret: secret,
    allowedClientFingerprints: new Set(),
    clockSkewSeconds: 30,
    nonceTtlSeconds: 120,
    maximumNonces: 1000,
    now: () => now,
  });
}

test("private tunnel HMAC binds method, path, timestamp, nonce and body digest", () => {
  const auth = authenticator();
  const { request } = signedRequest();
  const context = auth.begin(request, method, path);
  assert.doesNotThrow(() => auth.finish(context, body));

  const tamperedBody = signedRequest();
  const tamperedContext = auth.begin(tamperedBody.request, method, path);
  assert.throws(() => auth.finish(tamperedContext, Buffer.from('{"synthetic":false}')), { code: "REQUEST_AUTHENTICATION_FAILED" });

  const wrongPath = signedRequest({ signedPath: "/v1/jobs/other" });
  const wrongPathContext = auth.begin(wrongPath.request, method, path);
  assert.throws(() => auth.finish(wrongPathContext, body), { code: "REQUEST_AUTHENTICATION_FAILED" });
});

test("private tunnel HMAC rejects replay and bounded clock skew", () => {
  const auth = authenticator();
  const replay = signedRequest();
  auth.finish(auth.begin(replay.request, method, path), body);
  assert.throws(() => auth.begin(replay.request, method, path), { code: "REQUEST_REPLAY_DETECTED" });

  const stale = signedRequest({ signedTimestamp: timestamp - 31 });
  assert.throws(() => auth.begin(stale.request, method, path), { code: "REQUEST_CLOCK_SKEW" });
});

test("preflight requires exactly one transport profile", () => {
  assert.deepEqual(transportProfileBlockers({
    AZYLGO_TRANSPORT_PROFILE: "private-tunnel-hmac",
    AZYLGO_HMAC_SECRET_PATH: "/run/secrets/transport-auth/tunnel-hmac-secret",
  }), []);
  assert.deepEqual(transportProfileBlockers({
    AZYLGO_TRANSPORT_PROFILE: "mtls",
    AZYLGO_TLS_CA_PATH: "/run/secrets/transport-auth/ca.pem",
    AZYLGO_CLIENT_FINGERPRINTS_PATH: "/run/secrets/transport-auth/fingerprints",
  }), []);
  assert.deepEqual(transportProfileBlockers({
    AZYLGO_TRANSPORT_PROFILE: "private-tunnel-hmac",
    AZYLGO_HMAC_SECRET_PATH: "/run/secrets/transport-auth/tunnel-hmac-secret",
    AZYLGO_TLS_CA_PATH: "/run/secrets/transport-auth/ca.pem",
    AZYLGO_CLIENT_FINGERPRINTS_PATH: "/run/secrets/transport-auth/fingerprints",
  }), ["TRANSPORT_PROFILE_AMBIGUOUS_OR_INCOMPLETE"]);
  assert.deepEqual(transportProfileBlockers({ AZYLGO_TRANSPORT_PROFILE: "mtls,private-tunnel-hmac" }), ["TRANSPORT_PROFILE_INVALID"]);
});

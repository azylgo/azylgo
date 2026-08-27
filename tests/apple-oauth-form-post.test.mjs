import assert from "node:assert/strict";
import test from "node:test";
import {
  APPLE_OAUTH_ORIGIN,
  isExpectedAppleOAuthCallbackRedirect,
  isTrustedAppleOAuthFormPost,
  trustedAuthOrigins,
} from "../lib/apple-oauth-callback.ts";

const validHeaders = {
  cookie: "session=unrelated; __Secure-azylgo.state=signed-state-value-1234567890",
  "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
  origin: APPLE_OAUTH_ORIGIN,
  "sec-fetch-site": "cross-site",
};

function callbackRequest({
  url = "https://azylgo.pl/api/auth/callback/apple",
  method = "POST",
  headers = {},
} = {}) {
  return new Request(url, {
    method,
    headers: { ...validHeaders, ...headers },
  });
}

test("allows only the exact state-bound Apple form_post callback", () => {
  const request = callbackRequest();
  assert.equal(isTrustedAppleOAuthFormPost(request), true);
  assert.equal(request.bodyUsed, false);
  assert.deepEqual(trustedAuthOrigins(), [
    "https://azylgo.pl",
    "http://localhost:*",
    "http://127.0.0.1:*",
  ]);
  assert.deepEqual(trustedAuthOrigins(request), [
    "https://azylgo.pl",
    "http://localhost:*",
    "http://127.0.0.1:*",
    APPLE_OAUTH_ORIGIN,
  ]);
  assert.equal(isExpectedAppleOAuthCallbackRedirect(request, new Response(null, {
    status: 302,
    headers: {
      location: "https://azylgo.pl/api/auth/callback/apple?code=valid-code&state=state-value-1234567890",
    },
  })), true);
});

test("keeps every neighboring auth POST outside the Apple exception", () => {
  const rejected = [
    callbackRequest({ method: "GET" }),
    callbackRequest({ url: "http://azylgo.pl/api/auth/callback/apple" }),
    callbackRequest({ url: "https://app.azylgo.pl/api/auth/callback/apple" }),
    callbackRequest({ url: "https://azylgo.pl/api/auth/callback/apple?next=%2Fkonto" }),
    callbackRequest({ url: "https://azylgo.pl/api/auth/callback/google" }),
    callbackRequest({ url: "https://azylgo.pl/api/auth/sign-in/social" }),
    callbackRequest({ headers: { origin: "https://evil.example" } }),
    callbackRequest({ headers: { "sec-fetch-site": "same-origin" } }),
    callbackRequest({ headers: { "content-type": "application/json" } }),
    callbackRequest({ headers: { cookie: "__Secure-azylgo.state=short" } }),
    callbackRequest({ headers: { cookie: "azylgo.state=signed-state-value-1234567890" } }),
  ];

  for (const request of rejected) {
    assert.equal(isTrustedAppleOAuthFormPost(request), false, request.url);
    assert.equal(trustedAuthOrigins(request).includes(APPLE_OAUTH_ORIGIN), false, request.url);
  }
});

test("forwards only Better Auth's exact canonical Apple POST redirect", () => {
  const request = callbackRequest();
  const rejected = [
    new Response(null, {
      status: 307,
      headers: { location: "https://azylgo.pl/api/auth/callback/apple?code=x&state=state-value-1234567890" },
    }),
    new Response(null, {
      status: 302,
      headers: { location: "https://evil.example/?code=x&state=state-value-1234567890" },
    }),
    new Response(null, {
      status: 302,
      headers: { location: "https://azylgo.pl/api/auth/callback/google?code=x&state=state-value-1234567890" },
    }),
    new Response(null, {
      status: 302,
      headers: { location: "https://azylgo.pl/api/auth/callback/apple?code=x&state=short" },
    }),
    new Response(null, {
      status: 302,
      headers: { location: "https://azylgo.pl/api/auth/callback/apple?code=x&state=state-value-1234567890&next=%2Fkonto" },
    }),
  ];
  for (const response of rejected) {
    assert.equal(isExpectedAppleOAuthCallbackRedirect(request, response), false);
  }
});

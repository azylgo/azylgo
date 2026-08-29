import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Better Auth failures are bounded and rebuilt from an allowlist", async () => {
  const route = await read("../app/api/auth/[...all]/route.ts");
  assert.match(route, /MAX_AUTH_ERROR_BYTES = 8_192/);
  assert.match(route, /response\.body\.getReader\(\)/);
  assert.match(route, /await reader\.cancel\(\)/);
  assert.match(route, /application\/problem\+json/);
  assert.match(route, /origin === new URL\(request\.url\)\.origin/);
  assert.match(route, /request\.method === "POST" && !sameOrigin\(request\)/);
  assert.doesNotMatch(route, /appleOAuthFormPost|expectedAppleRedirect/);
  assert.doesNotMatch(route, /apple-oauth-callback/);
  assert.match(route, /EMAIL_NOT_VERIFIED/);
  assert.match(route, /INVALID_TOKEN/);
  assert.match(route, /TOKEN_EXPIRED/);
  assert.match(route, /RATE_LIMITED/);
  assert.match(route, /INVALID_PASSWORD/);
  assert.match(route, /CREDENTIAL_ACCOUNT_NOT_FOUND/);
  assert.match(route, /SESSION_EXPIRED/);
  assert.match(route, /SESSION_NOT_FRESH/);
  assert.match(route, /ACCOUNT_DELETION_SCOPE_UNAVAILABLE/);
  assert.match(route, /source\.getSetCookie\(\)/);
  assert.match(route, /"x-retry-after"/);
  assert.doesNotMatch(route, /errorMessage|error\.message|String\(error\)|request\.json\(\)|request\.text\(\)/);
  assert.doesNotMatch(route, /url\.search|searchParams/);
});

test("V2 mutation problem bodies never forward domain messages", async () => {
  const [intake, documents] = await Promise.all([
    read("../app/api/portal/intake/route.ts"),
    read("../app/api/portal/intake/documents/_shared.ts"),
  ]);
  for (const source of [intake, documents]) {
    assert.match(source, /application\/problem\+json/);
    assert.match(source, /type: "about:blank"/);
    assert.match(source, /retryable: meta\.retryable/);
    assert.doesNotMatch(source, /error\.message|message: error|String\(error\)/);
  }
  assert.match(documents, /documentProblemCode/);
  assert.match(documents, /safeEvent/);
});

test("auth consumers accept the problem+json structured syntax suffix", async () => {
  const [authForm, deletion] = await Promise.all([
    read("../app/components/AuthForm.tsx"),
    read("../app/konto/SelfAccountActionsDeletion.tsx"),
  ]);
  assert.match(authForm, /(?:contentType|mediaType)\.(?:includes|endsWith)\("\+json"\)/);
  assert.match(deletion, /(?:contentType|mediaType)\.(?:includes|endsWith)\("\+json"\)/);
});

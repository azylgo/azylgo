import assert from "node:assert/strict";
import test from "node:test";

import {
  PUBLIC_AUTH_CHECKS,
  assertProductionPublicAuthSurfaceEvidence,
  verifyProductionPublicAuthSurface,
} from "../scripts/verify-production-public-auth-surface.mjs";

const buildSha = "a".repeat(40);

const registrationHtml = `<!doctype html>
<html lang="pl"><body>
  <h1>Utwórz konto AzylGo</h1>
  <form class="auth-form" novalidate>
    <button class="button auth-social-button" type="button">Kontynuuj z Google</button>
    <button class="button auth-social-button" type="button">Kontynuuj z Apple</button>
    <input id="auth-email" name="email" type="email" autocomplete="email">
    <input id="auth-password" name="password" type="password" autocomplete="new-password">
    <button class="auth-password-toggle" type="button" aria-controls="auth-password"><span>Pokaż hasło</span></button>
    <input id="auth-repeat-password" name="password-confirmation" type="password" autocomplete="new-password">
    <button type="submit">Utwórz konto</button>
  </form>
</body></html>`;

const verificationHtml = `<!doctype html>
<html lang="pl"><body>
  <h1>Potwierdź e-mail</h1>
  <h2>Nie można użyć tego linku</h2>
  <a href="/logowanie?returnTo=%2Fonboarding">Wróć do logowania</a>
</body></html>`;

function htmlResponse(body, init = {}) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { "content-type": "text/html; charset=utf-8", ...init.headers },
  });
}

function successfulFetch({ frameworkRedirect = false } = {}) {
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    requests.push({ url, init });
    if (url.pathname === "/rejestracja") return htmlResponse(registrationHtml);
    if (url.pathname === "/potwierdz-email") return htmlResponse(verificationHtml);
    if (url.pathname === "/onboarding" && frameworkRedirect) {
      return htmlResponse('<script>self.__next="/logowanie?returnTo=%2Fonboarding"</script>');
    }
    if (url.pathname === "/onboarding") {
      return new Response(null, {
        status: 307,
        headers: { location: "https://azylgo.pl/logowanie?returnTo=%2Fonboarding" },
      });
    }
    throw new Error(`Unexpected request ${url.href}`);
  };
  return { fetchImpl, requests };
}

test("live public auth smoke uses only bounded non-following GETs and emits no-PII evidence", async () => {
  const { fetchImpl, requests } = successfulFetch();
  const evidence = await verifyProductionPublicAuthSurface({
    fetchImpl,
    buildSha,
    timeoutMs: 1_000,
  });

  assert.deepEqual(requests.map(({ init }) => init.method), ["GET", "GET", "GET"]);
  assert.ok(requests.every(({ init }) => init.redirect === "manual"));
  assert.ok(requests.every(({ init }) => init.body === undefined));
  assert.ok(requests.every(({ init }) => init.signal instanceof AbortSignal));
  assert.deepEqual(evidence.checks, PUBLIC_AUTH_CHECKS);
  assert.equal(evidence.probes.onboarding.redirectSemantics, "http-redirect");
  assert.equal(evidence.socialProviders.google.startEndpointProbe, "skipped-post-required");
  assert.equal(evidence.socialProviders.apple.startEndpointProbe, "skipped-post-required");
  assert.deepEqual(evidence.productionBoundary.methodsUsed, ["GET"]);
  assert.equal(evidence.productionBoundary.accountsCreated, false);
  assert.equal(evidence.productionBoundary.emailsSent, false);
  assert.equal(evidence.productionBoundary.responseBodiesRecorded, false);
  assert.doesNotMatch(
    JSON.stringify(evidence),
    /[^\s"]+@[^\s"]+|(?:cookie|password)[=:][^,}]/i,
  );
});

test("framework-style onboarding redirects are accepted only without protected UI", async () => {
  const { fetchImpl } = successfulFetch({ frameworkRedirect: true });
  const evidence = await verifyProductionPublicAuthSurface({
    fetchImpl,
    buildSha,
    timeoutMs: 1_000,
  });
  assert.equal(evidence.probes.onboarding.status, 200);
  assert.equal(evidence.probes.onboarding.redirectSemantics, "framework-redirect");
});

test("live public auth smoke fails closed on missing social controls and mailbox shortcuts", async () => {
  const missingApple = successfulFetch();
  missingApple.fetchImpl = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/rejestracja") {
      return htmlResponse(registrationHtml.replace(/<button[^>]*>Kontynuuj z Apple<\/button>/, ""));
    }
    return successfulFetch().fetchImpl(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: missingApple.fetchImpl, buildSha, timeoutMs: 1_000 }),
    /Apple sign-in control is not configured/,
  );

  const providerShortcut = successfulFetch();
  const baseFetch = providerShortcut.fetchImpl;
  providerShortcut.fetchImpl = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/potwierdz-email") {
      return htmlResponse(verificationHtml.replace("</body>", '<a href="https://mail.google.com">Gmail</a></body>'));
    }
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: providerShortcut.fetchImpl, buildSha, timeoutMs: 1_000 }),
    /provider-specific mailbox shortcut/,
  );
});

test("onboarding gate rejects unsafe redirects and protected account-mode HTML", async () => {
  for (const onboardingResponse of [
    () => new Response(null, { status: 307, headers: { location: "https://evil.example/logowanie?returnTo=%2Fonboarding" } }),
    () => htmlResponse('<div id="account-mode-title">Tryb konta</div><script>"/logowanie?returnTo=%2Fonboarding"</script>'),
  ]) {
    const { fetchImpl: baseFetch } = successfulFetch();
    const fetchImpl = async (input, init) => {
      const url = new URL(input);
      if (url.pathname === "/onboarding") return onboardingResponse();
      return baseFetch(input, init);
    };
    await assert.rejects(
      () => verifyProductionPublicAuthSurface({ fetchImpl, buildSha, timeoutMs: 1_000 }),
      /unsafe|protected mode or intake UI/,
    );
  }
});

test("body and evidence validation are fail-closed", async () => {
  const { fetchImpl: baseFetch } = successfulFetch();
  const oversized = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/rejestracja") {
      return htmlResponse(registrationHtml, { headers: { "content-length": "5000" } });
    }
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({
      fetchImpl: oversized,
      buildSha,
      timeoutMs: 1_000,
      maxBodyBytes: 1_000,
    }),
    /body limit/,
  );

  const evidence = await verifyProductionPublicAuthSurface({
    fetchImpl: successfulFetch().fetchImpl,
    buildSha,
    timeoutMs: 1_000,
  });
  assert.throws(
    () => assertProductionPublicAuthSurfaceEvidence({
      ...evidence,
      productionBoundary: { ...evidence.productionBoundary, emailsSent: true },
    }, { buildSha }),
    /emailsSent/,
  );
  assert.throws(
    () => assertProductionPublicAuthSurfaceEvidence({
      ...evidence,
      checks: evidence.checks.slice(1),
    }, { buildSha }),
    /checks are incomplete/,
  );
});

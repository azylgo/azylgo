import assert from "node:assert/strict";
import test from "node:test";

import {
  PUBLIC_AUTH_CHECKS,
  PUBLIC_AUTH_MAX_BODY_BYTES,
  assertProductionPublicAuthSurfaceEvidence,
  verifyProductionPublicAuthSurface,
} from "../scripts/verify-production-public-auth-surface.mjs";

const buildSha = "a".repeat(40);

const registrationHtml = `<!doctype html>
<html lang="pl"><body>
  <h1>Utwórz konto AzylGo</h1>
  <form class="auth-form" novalidate>
    <button class="button auth-social-button" type="button">Kontynuuj z Google</button>
    <input id="auth-email" name="email" type="email" autocomplete="email">
    <input id="auth-password" name="password" type="password" autocomplete="new-password">
    <button class="auth-password-toggle" type="button" aria-controls="auth-password"><span>Pokaż hasło</span></button>
    <input id="auth-repeat-password" name="password-confirmation" type="password" autocomplete="new-password">
    <button type="submit">Utwórz konto</button>
  </form>
</body></html>`;

const loginHtml = `<!doctype html>
<html lang="pl"><body>
  <h1>Zaloguj się do AzylGo</h1>
  <form class="auth-form" novalidate>
    <button class="button auth-social-button" type="button">Kontynuuj z Google</button>
    <input id="auth-email" name="email" type="email" autocomplete="email">
    <input id="auth-password" name="password" type="password" autocomplete="current-password">
    <button class="auth-password-toggle" type="button" aria-controls="auth-password"><span>Pokaż hasło</span></button>
    <button type="submit">Zaloguj się</button>
  </form>
</body></html>`;

const verificationHtml = `<!doctype html>
<html lang="pl"><body>
  <h1>Potwierdź e-mail</h1>
  <h2>Nie można użyć tego linku</h2>
  <a href="/logowanie?returnTo=%2Fonboarding">Wróć do logowania</a>
</body></html>`;
const homepageHtml = `<!doctype html>
<html lang="pl"><body><a href="/polityka-prywatnosci">Polityka prywatności</a></body></html>`;

const privacyHtml = `<!doctype html>
<html lang="pl"><body>
  <h1>Polityka prywatności AzylGo</h1>
  <p>Nie uzyskujemy dostępu do Gmaila, Dysku Google ani kontaktów.</p>
  <p>Zakresy Google: <code>openid</code>, <code>email</code> i <code>profile</code>.</p>
  <a href="mailto:admin@azylgo.pl">admin@azylgo.pl</a>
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
    if (url.pathname === "/") return htmlResponse(homepageHtml);
    if (url.pathname === "/polityka-prywatnosci") return htmlResponse(privacyHtml);
    if (url.pathname === "/rejestracja") return htmlResponse(registrationHtml);
    if (url.pathname === "/logowanie") return htmlResponse(loginHtml);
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

  assert.deepEqual(requests.map(({ init }) => init.method), ["GET", "GET", "GET", "GET", "GET", "GET"]);
  assert.deepEqual(
    requests.map(({ url }) => url.pathname),
    ["/", "/polityka-prywatnosci", "/rejestracja", "/logowanie", "/potwierdz-email", "/onboarding"],
  );
  assert.ok(requests.every(({ init }) => init.redirect === "manual"));
  assert.ok(requests.every(({ init }) => init.body === undefined));
  assert.ok(requests.every(({ init }) => init.signal instanceof AbortSignal));
  assert.deepEqual(evidence.checks, PUBLIC_AUTH_CHECKS);
  assert.equal(evidence.probes.homepage.status, 200);
  assert.equal(evidence.probes.privacy.status, 200);
  assert.equal(evidence.probes.login.status, 200);
  assert.equal(evidence.probes.onboarding.redirectSemantics, "http-redirect");
  assert.deepEqual(Object.keys(evidence.socialProviders), ["google"]);
  assert.equal(evidence.socialProviders.google.startEndpointProbe, "skipped-post-required");
  assert.deepEqual(evidence.unsupportedProvidersAbsent, ["apple"]);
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

test("live public auth smoke enforces Google-only controls and rejects mailbox shortcuts", async () => {
  const { fetchImpl: baseFetch } = successfulFetch();
  const missingGoogle = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/rejestracja") {
      return htmlResponse(registrationHtml.replace(/<button[^>]*>Kontynuuj z Google<\/button>/, ""));
    }
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: missingGoogle, buildSha, timeoutMs: 1_000 }),
    /exactly one social sign-in control/,
  );

  const injectedApple = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/logowanie") {
      return htmlResponse(loginHtml.replace(
        /(<button[^>]*>Kontynuuj z Google<\/button>)/,
        '$1<button class="auth-social-button" type="button">Kontynuuj z Apple</button>',
      ));
    }
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: injectedApple, buildSha, timeoutMs: 1_000 }),
    /unsupported Apple sign-in control/,
  );

  const providerShortcut = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/potwierdz-email") {
      return htmlResponse(verificationHtml.replace("</body>", '<a href="https://mail.google.com">Gmail</a></body>'));
    }
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: providerShortcut, buildSha, timeoutMs: 1_000 }),
    /provider-specific mailbox shortcut/,
  );
});

test("live public auth smoke rejects missing or incomplete privacy disclosures", async () => {
  const { fetchImpl: baseFetch } = successfulFetch();
  const missingLink = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/") return htmlResponse("<main>AzylGo</main>");
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: missingLink, buildSha, timeoutMs: 1_000 }),
    /does not link to the canonical privacy policy/,
  );

  const incompletePolicy = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/polityka-prywatnosci") {
      return htmlResponse(privacyHtml.replaceAll("admin@azylgo.pl", "kontakt"));
    }
    return baseFetch(input, init);
  };
  await assert.rejects(
    () => verifyProductionPublicAuthSurface({ fetchImpl: incompletePolicy, buildSha, timeoutMs: 1_000 }),
    /Privacy-policy contact is missing/,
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
  assert.throws(
    () => assertProductionPublicAuthSurfaceEvidence({
      ...evidence,
      socialProviders: {
        ...evidence.socialProviders,
        apple: { configuredFromServerRenderedControls: ["registration", "login"] },
      },
    }, { buildSha }),
    /provider set must be exactly Google/,
  );
  assert.throws(
    () => assertProductionPublicAuthSurfaceEvidence({
      ...evidence,
      unsupportedProvidersAbsent: [],
    }, { buildSha }),
    /Unsupported-provider absence evidence/,
  );
});

test("public auth evidence rejects missing, extra, malformed or inconsistent probes", async () => {
  const evidence = await verifyProductionPublicAuthSurface({
    fetchImpl: successfulFetch().fetchImpl,
    buildSha,
    timeoutMs: 1_000,
  });

  for (const probes of [
    undefined,
    { ...evidence.probes, privacy: undefined },
    { ...evidence.probes, unexpected: { status: 200, bytes: 1 } },
  ]) {
    assert.throws(
      () => assertProductionPublicAuthSurfaceEvidence({ ...evidence, probes }, { buildSha }),
      /probe set is invalid|privacy probe shape is invalid/,
    );
  }

  for (const privacy of [
    { status: 204, bytes: evidence.probes.privacy.bytes },
    { status: 200, bytes: 0 },
    { status: 200, bytes: PUBLIC_AUTH_MAX_BODY_BYTES + 1 },
    { status: 200, bytes: 1.5 },
    { status: 200, bytes: evidence.probes.privacy.bytes, extra: true },
  ]) {
    assert.throws(
      () => assertProductionPublicAuthSurfaceEvidence({
        ...evidence,
        probes: { ...evidence.probes, privacy },
      }, { buildSha }),
      /privacy probe (?:shape|status|byte count) is invalid/,
    );
  }

  for (const onboarding of [
    { status: 307, bytes: 0, redirectSemantics: "framework-redirect" },
    { status: 200, bytes: 1, redirectSemantics: "http-redirect" },
    { status: 307, bytes: 0, redirectSemantics: "provider-redirect" },
    { status: 307, bytes: -1, redirectSemantics: "http-redirect" },
    { status: 200, bytes: 0, redirectSemantics: "framework-redirect" },
    { ...evidence.probes.onboarding, extra: true },
  ]) {
    assert.throws(
      () => assertProductionPublicAuthSurfaceEvidence({
        ...evidence,
        probes: { ...evidence.probes, onboarding },
      }, { buildSha }),
      /onboarding (?:probe shape|redirect semantics|status conflicts|probe byte count)/,
    );
  }
});

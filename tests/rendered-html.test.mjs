import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("redirects public aliases to the canonical HTTPS host before reading the request body", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("canonical-host-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const runtime = {
    ASSETS: {
      fetch() {
        throw new Error("Alias redirects must stop before application handling");
      },
    },
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  const getResponse = await worker.fetch(
    new Request("https://www.azylgo.pl/a%20b//c?returnTo=%2Fonboarding&lang=pl"),
    runtime,
    ctx,
  );
  assert.equal(getResponse.status, 308);
  assert.equal(
    getResponse.headers.get("location"),
    "https://azylgo.pl/a%20b//c?returnTo=%2Fonboarding&lang=pl",
  );

  const postRequest = new Request(
    "http://app.azylgo.pl/api/auth/sign-in?callbackURL=%2Fkonto%3Fstep%3D1",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ synthetic: "body-must-not-be-read" }),
    },
  );
  const postResponse = await worker.fetch(postRequest, runtime, ctx);
  assert.equal(postResponse.status, 308);
  assert.equal(
    postResponse.headers.get("location"),
    "https://azylgo.pl/api/auth/sign-in?callbackURL=%2Fkonto%3Fstep%3D1",
  );
  assert.equal(postRequest.bodyUsed, false);
  for (const response of [getResponse, postResponse]) {
    assert.equal(
      response.headers.get("strict-transport-security"),
      "max-age=31536000; includeSubDomains",
    );
  }
});

test("publishes a dependency-aware health check for pilot monitoring", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("health-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const assets = { fetch: async () => new Response("Not found", { status: 404 }) };

  const ready = await worker.fetch(new Request("https://azylgo.pl/healthz"), {
    ASSETS: assets,
    AZYLGO_BUILD_SHA: "A".repeat(40),
    DB: { prepare() {} },
    BUCKET: { get() {} },
    AUTH_EMAIL: { send() {} },
    BETTER_AUTH_SECRET: "azylgo-health-check-test-secret-2026-08-06",
  }, ctx);
  assert.equal(ready.status, 200);
  assert.equal(ready.headers.get("cache-control"), "no-store");
  assert.equal(ready.headers.get("x-azylgo-release"), "v1");
  assert.equal(ready.headers.get("x-azylgo-build-sha"), "a".repeat(40));
  assert.deepEqual(await ready.json(), {
    status: "ok",
    service: "azylgo",
    release: "v1",
    buildSha: "a".repeat(40),
  });

  const degraded = await worker.fetch(new Request("https://azylgo.pl/healthz"), { ASSETS: assets }, ctx);
  assert.equal(degraded.status, 503);
  assert.equal(degraded.headers.get("x-azylgo-build-sha"), "unknown");
  assert.deepEqual(await degraded.json(), {
    status: "degraded",
    service: "azylgo",
    release: "v1",
    buildSha: "unknown",
  });

  const missingEmail = await worker.fetch(new Request("https://azylgo.pl/healthz"), {
    ASSETS: assets,
    DB: { prepare() {} },
    BUCKET: { get() {} },
    BETTER_AUTH_SECRET: "azylgo-health-check-test-secret-2026-08-06",
  }, ctx);
  assert.equal(missingEmail.status, 503);

  const intake = await worker.fetch(
    new Request("https://azylgo.pl/api/portal/intake"),
    { ASSETS: assets },
    ctx,
  );
  assert.equal(intake.status, 401);
  assert.match(intake.headers.get("content-type") ?? "", /^application\/problem\+json/);
  assert.equal((await intake.json()).code, "AUTH_REQUIRED");
});

test("production bundle exposes no admin or reviewer surface", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("removed-routes-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const runtime = {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  };

  for (const path of ["/admin", "/konto/review", "/api/portal/v118/review"]) {
    const response = await worker.fetch(
      new Request(`https://azylgo.pl${path}`),
      runtime,
      ctx,
    );
    assert.equal(response.status, 404, `${path} must not exist in the v1 bundle`);
  }
});

test("keeps capability locale packs explicit, complete and ready for RTL", async () => {
  const [content, { AZYLGO_CAPABILITY_LOCALES }] = await Promise.all([
    import("../app/content/index.ts"),
    import("../lib/i18n-capabilities.ts"),
  ]);
  const {
    availableNavigatorLocales,
    getLegacyWorkspaceMessages,
    getNavigatorLocale,
    legacyWorkspaceLocale,
    listMessageKeys,
    translateLegacyWorkspace,
  } = content;

  assert.deepEqual(AZYLGO_CAPABILITY_LOCALES.legacyWorkspace, ["pl"]);
  assert.equal(legacyWorkspaceLocale, AZYLGO_CAPABILITY_LOCALES.legacyWorkspace[0]);
  for (const removedSilentApi of [
    "defaultLocale",
    "availableLocales",
    "isLocale",
    "resolveLocale",
    "getLocale",
    "getMessages",
    "localeParity",
  ]) {
    assert.equal(removedSilentApi in content, false, `${removedSilentApi} must not be exported`);
  }
  assert.equal(translateLegacyWorkspace("auth.form.errors.tooMany", { minutes: 2 }), "Za dużo prób. Spróbuj ponownie za około 2 min.");
  assert.match(translateLegacyWorkspace("auth.form.errors.accountMayExist"), /Ten adres e-mail może już być używany/i);
  const legacyMessages = getLegacyWorkspaceMessages();
  const keys = listMessageKeys();
  assert.deepEqual(keys, listMessageKeys(legacyMessages));
  assert.ok(keys.length > 1200, `Expected a complete Polish pack, received ${keys.length} leaves`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("negativeDecision.appeal.opening"));
  assert.ok(keys.includes("payments.document.arrearsBody"));
  assert.deepEqual(availableNavigatorLocales, ["pl", "ar"]);
  assert.equal(getNavigatorLocale("pl").direction, "ltr");
  assert.equal(getNavigatorLocale("ar").direction, "rtl");
  assert.equal(getNavigatorLocale("ar").htmlLang, "ar");
  assert.deepEqual(
    listMessageKeys(getNavigatorLocale("ar").messages),
    listMessageKeys(getNavigatorLocale("pl").messages),
  );
});

test("creates Better Auth from the current request binding", async () => {
  const authSource = await readFile(new URL("../lib/auth.ts", import.meta.url), "utf8");
  assert.doesNotMatch(authSource, /let\s+authInstance\b/);
  assert.doesNotMatch(authSource, /let\s+migrationPromise\b/);
  assert.match(authSource, /return\s+createAuth\(database, secret\)/);
});

test("keeps guest safety triage deterministic and language-independent", async () => {
  const { evaluateGuestSafety } = await import("../lib/guest-triage.ts");
  assert.deepEqual(evaluateGuestSafety({ immediateDanger: "yes" }), {
    level: "critical",
    signals: ["immediateDanger"],
    primaryAction: "callEmergency",
    sourceIds: ["emergency112"],
  });

  const urgent = evaluateGuestSafety({
    immediateDanger: "no",
    removalSoon: "unknown",
    deadlineSoon: "no",
    safeTonight: "no",
    essentials: "yes",
  });
  assert.equal(urgent.level, "urgent");
  assert.equal(urgent.primaryAction, "contactSocialHelp");
  assert.deepEqual(urgent.signals, ["uncertainRemoval", "noSafeSleep"]);
  assert.deepEqual(urgent.sourceIds, ["udscLegalAid", "freeLegalHelp", "socialAssistance", "udscSocialSupport"]);

  assert.deepEqual(evaluateGuestSafety({
    immediateDanger: "no",
    removalSoon: "no",
    deadlineSoon: "no",
    safeTonight: "yes",
    essentials: "yes",
  }), {
    level: "clear",
    signals: ["none"],
    primaryAction: "continueDiagnosis",
    sourceIds: [],
  });

  assert.equal(evaluateGuestSafety({ immediateDanger: "preferNot" }).primaryAction, "callEmergency");
});

test("keeps the public Navigator stateless and its official sources review-dated", async () => {
  const [{ navigatorPl }, { navigatorAr }, navigatorSource] = await Promise.all([
    import("../app/content/navigator-pl.ts"),
    import("../app/content/navigator-ar.ts"),
    readFile(new URL("../app/navigator/page.tsx", import.meta.url), "utf8"),
  ]);
  for (const forbidden of [/\bfetch\s*\(/, /localStorage/, /sessionStorage/, /document\.cookie/, /wa\.me/, /useSearchParams/]) {
    assert.doesNotMatch(navigatorSource, forbidden);
  }
  for (const source of Object.values(navigatorPl.sources)) {
    const url = new URL(source.href);
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, "www.gov.pl");
    assert.equal(source.reviewedAt, "2026-08-05");
  }
  assert.deepEqual(
    Object.fromEntries(Object.entries(navigatorAr.sources).map(([key, source]) => [key, [source.href, source.reviewedAt]])),
    Object.fromEntries(Object.entries(navigatorPl.sources).map(([key, source]) => [key, [source.href, source.reviewedAt]])),
  );
});

test("keeps protected legal modules Polish-only and dictionary-backed", async () => {
  const files = await Promise.all([
    "../app/sprawa/pieniadze/page.tsx",
    "../app/sprawa/negatywna-decyzja/page.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  for (const source of files) {
    assert.doesNotMatch(source, /type Language\s*=/);
    assert.doesNotMatch(source, /[А-Яа-яЁё]/);
    assert.match(source, /getLegacyWorkspaceMessages\(\)/);
    assert.doesNotMatch(source, /getMessages\("pl"\)/);
    assert.match(source, /lang=\{legacyWorkspaceLocale\}/);
  }
  const navigatorSource = await readFile(new URL("../app/navigator/page.tsx", import.meta.url), "utf8");
  assert.match(navigatorSource, /getNavigatorLocale\(locale\)/);
  assert.doesNotMatch(navigatorSource, /type Language\s*=/);
});

test("keeps every interview work-plan key in the Polish language dictionary", async () => {
  const [{ interviewPlanCatalogKeys }, { interviewPlanPl }, { interviewDefinition }] = await Promise.all([
    import("../lib/interview-plan.ts"),
    import("../app/content/interview-plan-pl.ts"),
    import("../lib/interview-catalog.ts"),
  ]);
  const { taskKeys, requirementKeys, answerKeysByTemplate } = interviewPlanCatalogKeys();
  assert.deepEqual(taskKeys.filter((key) => !interviewPlanPl.tasks[key]), []);
  assert.deepEqual(requirementKeys.filter((key) => !interviewPlanPl.documents[key]), []);
  for (const [templateKey, answerKeys] of Object.entries(answerKeysByTemplate)) {
    const interviewQuestionKeys = new Set(interviewDefinition(templateKey).sections.flatMap((section) => section.questions.map((question) => question.key)));
    assert.deepEqual(answerKeys.filter((key) => !interviewQuestionKeys.has(key)), [], `Unknown plan answer key in ${templateKey}`);
  }
});

test("keeps verified-deadline sources and automatic reminders language-keyed", async () => {
  const [{ DEADLINE_SOURCES, deadlineReminderPlan }, polishSource] = await Promise.all([
    import("../lib/deadline-control.ts"),
    readFile(new URL("../app/content/pl.ts", import.meta.url), "utf8"),
  ]);
  assert.deepEqual(DEADLINE_SOURCES.filter((key) => !polishSource.includes(`${key}:`)), []);
  const plan = deadlineReminderPlan("2026-08-20", new Date("2026-08-02T12:00:00Z"));
  assert.deepEqual(plan.map((item) => item.remindOn), ["2026-08-06", "2026-08-13", "2026-08-17", "2026-08-19", "2026-08-20"]);
  assert.deepEqual(plan.filter((item) => !polishSource.includes(`"${item.labelKey}":`)), []);
  assert.equal(new Set(plan.map((item) => item.sourceKey)).size, plan.length);
});

test("centralizes official sources and requires human review for high-risk modules", async () => {
  const { HUMAN_REVIEW_POLICIES, LEGAL_SOURCES } = await import("../lib/legal-assurance.ts");
  assert.ok(Object.keys(LEGAL_SOURCES).length >= 13);
  for (const source of Object.values(LEGAL_SOURCES)) {
    const url = new URL(source.url);
    assert.equal(url.protocol, "https:");
    assert.ok(["www.gov.pl", "bip.brpo.gov.pl"].includes(url.hostname));
    assert.match(source.reviewedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(source.reviewOwner);
    assert.ok(source.reviewEveryDays > 0);
  }
  assert.equal(HUMAN_REVIEW_POLICIES.negativeDecision.level, "required");
  assert.equal(HUMAN_REVIEW_POLICIES.detention.level, "required");
  assert.equal(HUMAN_REVIEW_POLICIES.documentAnalysis.level, "required");
  for (const policy of Object.values(HUMAN_REVIEW_POLICIES)) {
    assert.deepEqual(policy.sourceIds.filter((sourceId) => !LEGAL_SOURCES[sourceId]), []);
  }
});

test("renders the visual-first localized landing without public case collection", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("landing-r4-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/?lang=pl", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");

  const html = await response.text();
  assert.match(html, developmentPreviewMeta);
  assert.match(html, /<meta[^>]+name=["']azylgo-release["'][^>]+content=["']v1["']/i);
  assert.match(html, /href=["']#main-content["'][^>]*>Skip to main content</i);
  assert.match(html, /id=["']main-content["'][^>]+tabindex=["']-1["']/i);
  assert.match(html, /<title>AzylGo — mniej chaosu, jeden następny krok<\/title>/i);
  assert.match(html, /Powiedz, co się stało/i);
  assert.match(html, /Nie dostałem pieniędzy/i);
  assert.match(html, /DLA PRAWNIKÓW I FUNDACJI/i);
  assert.match(html, /Mniej chaosu\. Jeden następny krok\./i);
  assert.match(html, /href=["'][^"']*\/rejestracja\?lang=pl/i);
  assert.match(html, /href=["'][^"']*\/logowanie\?lang=pl/i);
  assert.doesNotMatch(html, /<form\b|<input\b|<textarea\b|type=["']file["']/i);
  assert.doesNotMatch(html, /Potwierdź adres, aby otworzyć konto|Utwórz konto AzylGo/i);
  assert.doesNotMatch(html, /href=["'][^"']*\/navigator/i);
});

test("marks authenticated surfaces as private and enables HSTS on HTTPS", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("private-cache-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://azylgo.pl/konto", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
});

test("redirects legacy Navigator traffic to V2 registration", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("navigator-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("https://azylgo.pl/navigator", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 307);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.equal(response.headers.get("location"), "https://azylgo.pl/rejestracja");
});

test("protects the address and payment document generator", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("case-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/sprawa/pieniadze", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/logowanie?returnTo=/navigator");
});

test("protects the detention urgent module", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("detention-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/sprawa/detencja"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/logowanie?returnTo=%2Fsprawa%2Fdetencja");
});

test("protects the urgent negative-decision module", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("decision-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/sprawa/negatywna-decyzja", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/logowanie?returnTo=/navigator");
});

test("protects the full complex-situation dispatcher", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("complex-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/sprawa/kompleksowa"),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/logowanie?returnTo=/navigator");
});

test("renders the Polish practical-help hub", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("help-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/pomoc"),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /POMOC PRAKTYCZNA/i);
  assert.match(html, /Nie mam gdzie spać dzisiaj/i);
  assert.match(html, /Muszę wysłać pismo/i);
});

test("renders open registration and sign-in pages", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("auth-pages-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const runtimeEnv = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  const registration = await worker.fetch(new Request("http://localhost/rejestracja?lang=pl"), runtimeEnv, ctx);
  assert.equal(registration.status, 200);
  const registrationHtml = await registration.text();
  assert.match(registrationHtml, /Utwórz konto AzylGo/i);
  assert.match(registrationHtml, /E-mail/i);
  assert.match(registrationHtml, /Hasło/i);
  assert.match(registrationHtml, /Powtórz hasło/i);

  const login = await worker.fetch(new Request("http://localhost/logowanie?lang=pl"), runtimeEnv, ctx);
  assert.equal(login.status, 200);
  const loginHtml = await login.text();
  assert.match(loginHtml, /Zaloguj się do AzylGo/i);
  assert.match(loginHtml, /E-mail/i);
  assert.match(loginHtml, /Hasło/i);
  assert.match(loginHtml, /Nie pamiętasz hasła/i);
});

test("protects the general Polish letter generator", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("letter-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/sprawa/pismo-ogolne"),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/logowanie?returnTo=/navigator");
});

test("ignores spoofed identity headers and offers real account authentication", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("account-closed-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/konto", {
      headers: {
        accept: "text/html",
        "oai-authenticated-user-email": "attacker@example.org",
        "x-forwarded-host": "azylgo-landing.example.chatgpt.site",
      },
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<html lang="en" dir="ltr">/i);
  assert.match(html, /Sign in to open your account\./i);
  assert.match(html, /Create account/i);
  assert.doesNotMatch(html, /attacker@example\.org/i);
});

test("rejects unauthenticated account API access before touching D1", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("account-api-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/api/portal", {
      headers: {
        "oai-authenticated-user-email": "attacker@example.org",
        "x-forwarded-host": "azylgo-landing.example.chatgpt.site",
      },
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Zaloguj się do AzylGo." });
});

test("rejects cross-origin account mutations", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("account-csrf-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/api/portal", {
      method: "POST",
      headers: {
        host: "azylgo.pl",
        "content-type": "application/json",
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
      body: JSON.stringify({ action: "rotate_code" }),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Odrzucono żądanie spoza AzylGo." });
});

test("requires authentication before parsing authorization uploads", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("authorization-api-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/api/portal/authorization", {
      method: "POST",
      headers: { origin: "http://localhost", "sec-fetch-site": "same-origin" },
      body: new FormData(),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Zaloguj się do AzylGo." });
});

test("requires authentication before parsing or downloading case documents", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("case-document-guard-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const runtimeEnv = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const formData = new FormData();
  formData.set("caseId", "fake-case-id");
  const upload = await worker.fetch(new Request("http://localhost/api/portal/case/document", {
    method: "POST",
    headers: { origin: "http://localhost", "sec-fetch-site": "same-origin" },
    body: formData,
  }), runtimeEnv, ctx);
  assert.equal(upload.status, 401);
  const download = await worker.fetch(new Request("http://localhost/api/portal/case/document?documentId=fake-document-id"), runtimeEnv, ctx);
  assert.equal(download.status, 401);
  const analysis = await worker.fetch(new Request("http://localhost/api/portal/case/document/analysis", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ documentId: "fake-document-id" }),
  }), runtimeEnv, ctx);
  assert.equal(analysis.status, 401);
  const analysisDownload = await worker.fetch(new Request("http://localhost/api/portal/case/document/analysis?documentId=fake-document-id"), runtimeEnv, ctx);
  assert.equal(analysisDownload.status, 401);
});

test("rejects unsigned requests to the internal document-analysis channel", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("analysis-signature-guard-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/internal/document-analysis", {
    method: "POST",
    headers: { "content-type": "application/pdf", "x-azylgo-filename": "ZG9rdW1lbnQ" },
    body: "%PDF-1.7\nunsigned\n%%EOF",
  }), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
    AI: {
      toMarkdown: async () => { throw new Error("AI must not be called"); },
      run: async () => { throw new Error("AI must not be called"); },
    },
  }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Unauthorized." });
});

test("keeps case details and case API closed on the public Worker host", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("case-guard-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const runtimeEnv = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const headers = {
    "oai-authenticated-user-email": "attacker@example.org",
    "x-forwarded-host": "azylgo-landing.example.chatgpt.site",
  };
  const page = await worker.fetch(new Request("http://localhost/konto/sprawa/fake-case", { headers, redirect: "manual" }), runtimeEnv, ctx);
  assert.equal(page.status, 307);
  assert.equal(page.headers.get("location"), "http://localhost/konto");
  const api = await worker.fetch(new Request("http://localhost/api/portal/case?caseId=fake-case", { headers }), runtimeEnv, ctx);
  assert.equal(api.status, 401);
});

test("applies the full D1 migration chain, backfills cases and stores module results", async (t) => {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-22",
    d1Databases: ["DB"],
  });
  t.after(() => mf.dispose());
  const { DB } = await mf.getBindings();
  const applyMigration = async (filename) => {
    const sql = await readFile(new URL(`../drizzle/${filename}`, import.meta.url), "utf8");
    for (const statement of sql.split(/--> statement-breakpoint\s*/).map((value) => value.trim()).filter(Boolean)) {
      await DB.prepare(statement).run();
    }
  };
  await applyMigration("0000_flimsy_anita_blake.sql");
  await applyMigration("0001_glorious_titanium_man.sql");
  await DB.prepare("INSERT INTO accounts (id, email, display_name) VALUES ('account-old', 'old@example.org', 'Stary profil')").run();
  await DB.prepare("INSERT INTO person_profiles (id, full_name, birth_date, nationality, identifier_kind, identifier_value, created_by_account_id) VALUES ('profile-old', 'Osoba istniejąca', '1990-01-01', 'Testowa', 'TZTC', 'OLD-1', 'account-old')").run();
  await DB.prepare("INSERT INTO portal_cases (id, profile_id, case_type, title, created_by_account_id) VALUES ('case-old', 'profile-old', 'negative_decision', 'Istniejąca sprawa', 'account-old')").run();
  await applyMigration("0002_rare_wendigo.sql");
  await applyMigration("0003_familiar_shocker.sql");
  await applyMigration("0004_light_amazoness.sql");
  await applyMigration("0005_elite_dreaming_celestial.sql");
  await applyMigration("0006_loving_surge.sql");
  await applyMigration("0007_large_morg.sql");
  await applyMigration("0008_dark_jocasta.sql");
  await applyMigration("0009_brainy_santa_claus.sql");
  await applyMigration("0010_broad_maelstrom.sql");
  await applyMigration("0011_young_alex_wilder.sql");
  await applyMigration("0012_military_nuke.sql");
  await DB.prepare("INSERT INTO case_module_results (id, case_id, module_type, title, summary, result_json, created_by_account_id) VALUES ('result-old', 'case-old', 'negative_decision', 'Pilny plan', 'Termin wymaga sprawdzenia', '{}', 'account-old')").run();
  const requirements = await DB.prepare("SELECT COUNT(*) AS count FROM case_document_requirements WHERE case_id = 'case-old'").first();
  const events = await DB.prepare("SELECT COUNT(*) AS count FROM case_events WHERE case_id = 'case-old' AND title = 'system.case_created'").first();
  const moduleResults = await DB.prepare("SELECT COUNT(*) AS count FROM case_module_results WHERE case_id = 'case-old'").first();
  const analysisTable = await DB.prepare("SELECT COUNT(*) AS count FROM case_document_analyses").first();
  const migratedProfile = await DB.prepare("SELECT current_location, protection_status, context_updated_at FROM person_profiles WHERE id = 'profile-old'").first();
  const contextHistory = await DB.prepare("SELECT COUNT(*) AS count FROM profile_context_history").first();
  const intakeTable = await DB.prepare("SELECT COUNT(*) AS count FROM profile_intakes").first();
  const intakeItemTable = await DB.prepare("SELECT COUNT(*) AS count FROM profile_intake_items").first();
  const problemCaseTable = await DB.prepare("SELECT COUNT(*) AS count FROM profile_problem_cases").first();
  const interviewTable = await DB.prepare("SELECT COUNT(*) AS count FROM case_interviews").first();
  const taskColumns = await DB.prepare("PRAGMA table_info(case_tasks)").all();
  const caseColumns = await DB.prepare("PRAGMA table_info(portal_cases)").all();
  const reminderColumns = await DB.prepare("PRAGMA table_info(case_reminders)").all();
  const notificationColumns = await DB.prepare("PRAGMA table_info(account_notifications)").all();
  const notificationIndexes = await DB.prepare("PRAGMA index_list(account_notifications)").all();
  const organizationProfileColumns = await DB.prepare("PRAGMA table_info(organization_profile_access)").all();
  const organizationProfileIndexes = await DB.prepare("PRAGMA index_list(organization_profile_access)").all();
  const organizationAssignmentColumns = await DB.prepare("PRAGMA table_info(organization_case_assignments)").all();
  const organizationAssignmentIndexes = await DB.prepare("PRAGMA index_list(organization_case_assignments)").all();
  assert.equal(Number(requirements.count), 5);
  assert.equal(Number(events.count), 1);
  assert.equal(Number(moduleResults.count), 1);
  assert.equal(Number(analysisTable.count), 0);
  assert.deepEqual(migratedProfile, { current_location: "unknown", protection_status: "unknown", context_updated_at: null });
  assert.equal(Number(contextHistory.count), 0);
  assert.equal(Number(intakeTable.count), 0);
  assert.equal(Number(intakeItemTable.count), 0);
  assert.equal(Number(problemCaseTable.count), 0);
  assert.equal(Number(interviewTable.count), 0);
  assert.ok(taskColumns.results.some((column) => column.name === "source_key"));
  assert.ok(caseColumns.results.some((column) => column.name === "deadline_status"));
  assert.ok(caseColumns.results.some((column) => column.name === "deadline_verified_by_account_id"));
  assert.ok(reminderColumns.results.some((column) => column.name === "source_key"));
  assert.deepEqual(notificationColumns.results.map((column) => column.name), [
    "id", "account_id", "profile_id", "case_id", "source_key", "kind", "due_on", "read_at", "created_at",
  ]);
  assert.ok(notificationIndexes.results.some((index) => index.name === "account_notification_source_unique" && index.unique === 1));
  assert.ok(notificationIndexes.results.some((index) => index.name === "account_notification_inbox_idx"));
  assert.deepEqual(organizationProfileColumns.results.map((column) => column.name), [
    "id", "organization_id", "profile_id", "granted_by_account_id", "status", "created_at", "revoked_at",
  ]);
  assert.ok(organizationProfileIndexes.results.some((index) => index.name === "organization_profile_unique" && index.unique === 1));
  assert.ok(organizationProfileIndexes.results.some((index) => index.name === "organization_profile_org_idx"));
  assert.deepEqual(organizationAssignmentColumns.results.map((column) => column.name), [
    "id", "organization_id", "case_id", "assigned_to_account_id", "assigned_by_account_id", "created_at", "updated_at",
  ]);
  assert.ok(organizationAssignmentIndexes.results.some((index) => index.name === "organization_case_assignment_unique" && index.unique === 1));
  assert.ok(organizationAssignmentIndexes.results.some((index) => index.name === "organization_case_assignment_queue_idx"));
});

test("production release smoke captures verification and initializes the self workspace", async (t) => {
  const { Miniflare } = await import("miniflare");
  const { createIntakePiiKeyring, decryptIntakePiiJson } = await import(
    "../lib/intake-pii-crypto.ts"
  );
  const intakePiiSecret = "A".repeat(43);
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
  const { DB, BUCKET } = bindings;
  globalThis.__AZYLGO_TEST_ENV__ = {
    ...bindings,
    BETTER_AUTH_SECRET: "azylgo-test-secret-2026-08-02-please-never-use-in-production-7f4a",
    GOOGLE_CLIENT_ID: "google-integration-test.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "google-integration-test-secret",
    APPLE_CLIENT_ID: "legacy-apple-id-must-be-ignored",
    APPLE_CLIENT_SECRET: "legacy-apple-secret-must-be-ignored",
    AUTH_EMAIL: {
      async send(message) {
        sentAuthEmails.push(message);
        return { messageId: "test-auth-email" };
      },
    },
    AZYLGO_INTAKE_R1_ENABLED: "true",
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: {
      get: async () => "base64:" + intakePiiSecret,
    },
    INTAKE_R2_ACCOUNT_ID: "a".repeat(32),
    INTAKE_R2_BUCKET_NAME: "azylgo-intake-test",
    INTAKE_R2_S3_ACCESS_KEY_ID: "A".repeat(20),
    INTAKE_R2_S3_SECRET_ACCESS_KEY: "test-secret-access-key-2026",
  };

  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("v2-intake-integration-test", process.pid + "-" + Date.now());
  const { default: worker } = await import(workerUrl.href);
  const runtimeEnv = {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const appOrigin = "https://azylgo.pl";

  const googleStart = await worker.fetch(new Request(
    appOrigin + "/api/auth/sign-in/social",
    {
      method: "POST",
      headers: {
        "cf-connecting-ip": "198.51.100.22",
        "content-type": "application/json",
        host: "azylgo.pl",
        origin: appOrigin,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({
        provider: "google",
        callbackURL: "/onboarding",
        newUserCallbackURL: "/onboarding",
        errorCallbackURL: "/rejestracja?oauthError=1",
        disableRedirect: true,
        requestSignUp: true,
      }),
    },
  ), runtimeEnv, ctx);
  assert.equal(googleStart.status, 200, await googleStart.clone().text());
  const googleStartCookieHeader = googleStart.headers.get("set-cookie") ?? "";
  const googleStateCookie = googleStartCookieHeader.match(
    /(__Secure-azylgo\.state=[^;,\s]+)/,
  )?.[1];
  assert.ok(googleStateCookie, "Expected Better Auth's __Secure- Google state cookie");
  assert.match(googleStartCookieHeader, /;\s*HttpOnly/i);
  assert.match(googleStartCookieHeader, /;\s*Secure/i);
  assert.match(googleStartCookieHeader, /;\s*SameSite=Lax/i);
  const googleStartPayload = await googleStart.json();
  const googleAuthorization = new URL(googleStartPayload.url);
  assert.equal(googleAuthorization.origin, "https://accounts.google.com");
  assert.equal(googleAuthorization.searchParams.get("redirect_uri"), appOrigin + "/api/auth/callback/google");
  assert.equal(googleAuthorization.searchParams.get("code_challenge_method"), "S256");
  assert.match(googleAuthorization.searchParams.get("code_challenge") ?? "", /^[A-Za-z0-9_-]{43,128}$/);
  const googleState = googleAuthorization.searchParams.get("state");
  assert.ok(googleState && googleState.length >= 16);

  const appleStart = await worker.fetch(new Request(
    appOrigin + "/api/auth/sign-in/social",
    {
      method: "POST",
      headers: {
        "cf-connecting-ip": "198.51.100.24",
        "content-type": "application/json",
        host: "azylgo.pl",
        origin: appOrigin,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({
        provider: "apple",
        callbackURL: "/onboarding",
        newUserCallbackURL: "/onboarding",
        errorCallbackURL: "/rejestracja?oauthError=1",
        disableRedirect: true,
        requestSignUp: true,
      }),
    },
  ), runtimeEnv, ctx);
  assert.equal(appleStart.status, 400, await appleStart.clone().text());
  const appleProblem = await appleStart.json();
  assert.equal(appleProblem.code, "AUTH_REQUEST_REJECTED");
  assert.equal(appleStart.headers.get("location"), null);
  assert.equal(appleStart.headers.get("set-cookie"), null);


  for (const [path, headers] of [
    ["/api/auth/callback/apple", { origin: "https://appleid.apple.com" }],
    ["/api/auth/callback/google", { origin: "https://evil.example" }],
  ]) {
    const rejected = await worker.fetch(new Request(appOrigin + path, {
      method: "POST",
      headers: {
        cookie: googleStateCookie,
        "content-type": "application/x-www-form-urlencoded",
        host: "azylgo.pl",
        "sec-fetch-site": "cross-site",
        ...headers,
      },
      body: new URLSearchParams({ code: "blocked", state: "blocked" }),
    }), runtimeEnv, ctx);
    assert.equal(rejected.status, 403);
    assert.equal((await rejected.json()).code, "FORBIDDEN_ORIGIN");
  }

  function sessionCookie(response) {
    const setCookie = response.headers.get("set-cookie") ?? "";
    const match = setCookie.match(/((?:__Secure-)?azylgo\.session_token=[^;,\s]+)/i);
    assert.ok(match, "Expected an AzylGo session cookie");
    return match[1];
  }

  async function authPost(path, body) {
    return worker.fetch(new Request(appOrigin + "/api/auth/" + path, {
      method: "POST",
      headers: {
        host: "azylgo.pl",
        "content-type": "application/json",
        origin: appOrigin,
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": "198.51.100.23",
      },
      body: JSON.stringify(body),
    }), runtimeEnv, ctx);
  }

  const credentials = {
    name: "AzylGo release smoke",
    email: "azylgo-release-smoke@example.org",
    password: "Correct-Horse-AzylGo-V2-2026!",
  };
  const verificationCallback = "/potwierdz-email?lang=pl&returnTo=%2Fonboarding&verified=1";
  const signUp = await authPost("sign-up/email", {
    ...credentials,
    callbackURL: verificationCallback,
  });
  const signUpPayload = await signUp.json();
  assert.equal(signUp.status, 200, JSON.stringify(signUpPayload));

  const verificationMessage = sentAuthEmails.find((message) => message.to === credentials.email);
  assert.ok(verificationMessage, "Expected the signup verification message to be delivered");
  const verificationUrlMatch = verificationMessage.text.match(
    /https:\/\/azylgo\.pl\/api\/auth\/verify-email\?[^\s]+/,
  );
  assert.ok(verificationUrlMatch, "Expected a canonical verification URL in the delivered message");
  const verificationUrl = new URL(verificationUrlMatch[0]);
  assert.equal(verificationUrl.origin, appOrigin);
  assert.equal(verificationUrl.pathname, "/api/auth/verify-email");
  assert.equal(verificationUrl.searchParams.get("callbackURL"), verificationCallback);

  const verification = await worker.fetch(new Request(verificationUrl, {
    headers: { host: "azylgo.pl", "cf-connecting-ip": "198.51.100.23" },
  }), runtimeEnv, ctx);
  assert.ok([302, 303, 307].includes(verification.status), await verification.text());
  const verifiedCookie = sessionCookie(verification);
  const verificationDestination = new URL(
    verification.headers.get("location") ?? "",
    appOrigin,
  );
  assert.equal(verificationDestination.pathname, "/potwierdz-email");
  assert.equal(verificationDestination.searchParams.get("returnTo"), "/onboarding");
  assert.equal(verificationDestination.searchParams.get("verified"), "1");

  const verificationResult = await worker.fetch(new Request(verificationDestination, {
    headers: { cookie: verifiedCookie, host: "azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(verificationResult.status, 307);
  assert.equal(
    verificationResult.headers.get("location"),
    appOrigin + "/onboarding",
  );
  const mandatoryMode = await worker.fetch(new Request(appOrigin + "/onboarding", {
    headers: { cookie: verifiedCookie, host: "azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(mandatoryMode.status, 200);
  const mandatoryModeHtml = await mandatoryMode.text();
  assert.match(mandatoryModeHtml, /id="account-mode-title"/);
  assert.match(mandatoryModeHtml, /name="accountMode"/);

  const duplicate = await authPost("sign-up/email", {
    name: "Amina Rahimi ponownie",
    email: credentials.email,
    password: credentials.password + "-duplicate",
    callbackURL: "/konto",
  });
  const duplicatePayload = await duplicate.json();
  assert.equal(duplicate.status, 200, JSON.stringify(duplicatePayload));
  assert.equal(duplicatePayload.token, null);
  const duplicateCount = await DB.prepare(
    'SELECT COUNT(*) AS count FROM "user" WHERE email = ?',
  ).bind(credentials.email).first();
  assert.equal(Number(duplicateCount?.count), 1);
  const removableCredentials = {
    name: "Temporary account",
    email: "delete-unverified@example.org",
    password: "Delete-This-Unverified-Account-2026!",
  };
  const removableSignUp = await authPost("sign-up/email", {
    ...removableCredentials,
    callbackURL: "/konto",
  });
  assert.equal(removableSignUp.status, 200, await removableSignUp.text());
  const deletion = await authPost("delete-unverified-user", {
    email: removableCredentials.email,
    password: removableCredentials.password,
  });
  const deletionText = await deletion.text();
  assert.equal(deletion.status, 200, deletionText);
  const removedCount = await DB.prepare(
    'SELECT COUNT(*) AS count FROM "user" WHERE email = ?',
  ).bind(removableCredentials.email).first();
  assert.equal(Number(removedCount?.count), 0);
  const removedCredentials = await DB.prepare(
    'SELECT COUNT(*) AS count FROM "account" WHERE userId IN (SELECT id FROM "user" WHERE email = ?)',
  ).bind(removableCredentials.email).first();
  assert.equal(Number(removedCredentials?.count), 0);

  const signIn = await authPost("sign-in/email", {
    email: credentials.email,
    password: credentials.password,
    rememberMe: true,
    callbackURL: "/konto",
  });
  if (signIn.status !== 200) {
    assert.fail("Sign-in failed: " + signIn.status + " " + await signIn.text());
  }
  let cookie = sessionCookie(signIn);
  const baseHeaders = () => ({ cookie, host: "azylgo.pl" });

  const get = (path) => worker.fetch(new Request(appOrigin + path, {
    headers: baseHeaders(),
  }), runtimeEnv, ctx);
  const mutate = (path, method, body) => worker.fetch(new Request(appOrigin + path, {
    method,
    headers: {
      ...baseHeaders(),
      "content-type": "application/json",
      origin: appOrigin,
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(body),
  }), runtimeEnv, ctx);
  async function expectJson(response, expectedStatus) {
    const payload = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(payload));
    return payload;
  }

  const unsignedCorrection = await worker.fetch(new Request(appOrigin + "/api/portal/intake", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: appOrigin,
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify({
      action: "correct-situation",
      expectedVersion: 1,
      mutationId: crypto.randomUUID(),
      location: "detention",
      protectionAccepted: "unknown",
    }),
  }), runtimeEnv, ctx);
  assert.equal((await expectJson(unsignedCorrection, 401)).code, "AUTH_REQUIRED");

  const crossOriginCorrection = await worker.fetch(new Request(appOrigin + "/api/portal/intake", {
    method: "POST",
    headers: {
      ...baseHeaders(),
      "content-type": "application/json",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify({
      action: "correct-situation",
      expectedVersion: 1,
      mutationId: crypto.randomUUID(),
      location: "detention",
      protectionAccepted: "unknown",
    }),
  }), runtimeEnv, ctx);
  assert.equal((await expectJson(crossOriginCorrection, 403)).code, "CROSS_ORIGIN_REJECTED");

  await DB.prepare(
    'UPDATE "user" SET "emailVerified" = 0 WHERE email = ?',
  ).bind(credentials.email).run();
  const unverifiedCorrection = await mutate("/api/portal/intake", "POST", {
    action: "correct-situation",
    expectedVersion: 1,
    mutationId: crypto.randomUUID(),
    location: "detention",
    protectionAccepted: "unknown",
  });
  assert.equal((await expectJson(unverifiedCorrection, 401)).code, "AUTH_REQUIRED");
  const unverifiedCorrectionPage = await get("/konto/sytuacja");
  assert.equal(unverifiedCorrectionPage.status, 307);
  assert.match(
    unverifiedCorrectionPage.headers.get("location") ?? "",
    /\/potwierdz-email\?returnTo=%2Fkonto%2Fsytuacja$/,
  );
  await DB.prepare(
    'UPDATE "user" SET "emailVerified" = 1 WHERE email = ?',
  ).bind(credentials.email).run();

  const verifiedSignIn = await authPost("sign-in/email", {
    email: credentials.email,
    password: credentials.password,
    rememberMe: true,
    callbackURL: "/konto",
  });
  assert.equal(verifiedSignIn.status, 200, await verifiedSignIn.clone().text());
  cookie = sessionCookie(verifiedSignIn);

  const unconfiguredAccountPage = await get("/konto");
  assert.equal(unconfiguredAccountPage.status, 307);
  assert.equal(
    unconfiguredAccountPage.headers.get("location"),
    appOrigin + "/onboarding",
  );

  const unconfiguredIntakeRequests = [
    await get("/api/portal/intake"),
    await mutate("/api/portal/intake", "PUT", {
      expectedVersion: 1,
      currentStep: "location",
      input: {},
    }),
    await mutate("/api/portal/intake", "POST", {
      action: "submit",
      expectedVersion: 1,
    }),
  ];
  for (const blocked of unconfiguredIntakeRequests) {
    const blockedPayload = await expectJson(blocked, 403);
    assert.equal(blockedPayload.code, "SELF_ACCOUNT_REQUIRED");
  }
  const intakeTableBeforeModeSelection = await DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'intake_r1_drafts'",
  ).first();
  assert.equal(intakeTableBeforeModeSelection, null);

  const blockedLegacyDashboard = await get("/api/portal");
  assert.equal(blockedLegacyDashboard.status, 403);
  const configuredAccount = await mutate(
    "/api/portal/onboarding",
    "POST",
    {
      action: "configure_account",
      role: "applicant",
      helperKind: "not_applicable",
      locale: "pl",
    },
  );
  const configuredAccountPayload = await expectJson(configuredAccount, 200);
  assert.deepEqual(configuredAccountPayload, {
    configured: true,
    role: "applicant",
    helperKind: "not_applicable",
    locale: "pl",
  });

  const initial = await expectJson(await get("/api/portal/intake"), 200);
  assert.equal(initial.schemaVersion, 1);
  assert.equal(initial.version, 1);
  assert.equal(initial.status, "draft");
  assert.equal(initial.currentStep, "location");
  assert.equal(initial.validation.complete, false);

  const completeInput = {
    location: "liberty",
    housing: "private_accommodation",
    protectionAccepted: "yes",
    returnDecision: "unknown",
    identityMethod: "manual",
    givenNames: "Amina",
    familyName: "Rahimi",
    birthDate: "1990-01-15",
    tztcNumber: "TZTC-123",
    tztcIssuedAt: "2025-01-01",
    tztcExpiresAt: "2026-12-31",
    citizenships: ["AF"],
    stateless: false,
    phone: "+48123123123",
  };
  const saved = await expectJson(await mutate("/api/portal/intake", "PUT", {
    expectedVersion: initial.version,
    currentStep: "summary",
    input: completeInput,
  }), 200);
  assert.equal(saved.version, 2);
  assert.equal(saved.currentStep, "summary");
  assert.equal(saved.validation.complete, true);
  assert.deepEqual(saved.summary, completeInput);

  const staleResponse = await mutate("/api/portal/intake", "PUT", {
    expectedVersion: initial.version,
    currentStep: "summary",
    input: { ...completeInput, givenNames: "Leaked stale value" },
  });
  assert.match(staleResponse.headers.get("content-type") ?? "", /^application\/problem\+json/);
  const stale = await expectJson(staleResponse, 409);
  assert.equal(stale.code, "VERSION_CONFLICT");
  assert.equal(stale.retryable, true);
  assert.deepEqual(stale.state, {
    schemaVersion: 1,
    version: 2,
    status: "draft",
    currentStep: "summary",
    updatedAt: saved.updatedAt,
  });
  assert.doesNotMatch(
    JSON.stringify(stale),
    /Amina|Rahimi|TZTC-123|48123123123|Leaked stale value/,
  );

  const summary = await expectJson(await mutate("/api/portal/intake", "POST", {
    action: "summary",
    expectedVersion: saved.version,
  }), 200);
  assert.equal(summary.version, 2);
  assert.deepEqual(summary.summary, completeInput);

  const beforeSubmitCorrection = await mutate("/api/portal/intake", "POST", {
    action: "correct-situation",
    expectedVersion: summary.version,
    mutationId: crypto.randomUUID(),
    location: "detention",
    protectionAccepted: "unknown",
  });
  assert.equal(
    (await expectJson(beforeSubmitCorrection, 409)).code,
    "INTAKE_NOT_SUBMITTED",
  );

  const beforeSubmitLifeToLaw = await mutate(
    "/api/portal/life-to-law",
    "POST",
    {
      mutationId: crypto.randomUUID(),
      procedureId: "IP-PROC-001",
      eventText: "This must remain blocked until onboarding is submitted",
    },
  );
  assert.equal(
    (await expectJson(beforeSubmitLifeToLaw, 409)).code,
    "ONBOARDING_REQUIRED",
  );

  const submitted = await expectJson(await mutate("/api/portal/intake", "POST", {
    action: "submit",
    expectedVersion: summary.version,
  }), 200);
  assert.equal(submitted.version, 3);
  assert.equal(submitted.status, "documents");
  assert.equal(submitted.currentStep, "documents");
  assert.ok(submitted.submittedAt);

  const repeatedSubmit = await expectJson(await mutate("/api/portal/intake", "POST", {
    action: "submit",
    expectedVersion: 2,
  }), 200);
  assert.equal(repeatedSubmit.version, 3);
  assert.equal(repeatedSubmit.status, "documents");

  const correctionPage = await get("/konto/sytuacja");
  assert.equal(correctionPage.status, 200);
  const correctionHtml = await correctionPage.text();
  assert.match(correctionHtml, /Update two important answers/);
  assert.match(correctionHtml, /Where are you now\?/);
  assert.match(correctionHtml, /Are you currently in the international protection procedure\?/);

  const preservedBeforeCorrections = await DB.prepare(`SELECT
    housing, return_decision, identity_method, given_names, family_name,
    birth_date, tztc_number, tztc_issued_at, tztc_expires_at,
    stateless, phone_e164, submitted_at
    FROM intake_r1_drafts`).first();
  assert.ok(preservedBeforeCorrections);

  const corrections = [
    { location: "detention", protectionAccepted: "no" },
    { location: "liberty", protectionAccepted: "unknown" },
    { location: "detention", protectionAccepted: "yes" },
    { location: "liberty", protectionAccepted: "no" },
    { location: "detention", protectionAccepted: "unknown" },
    { location: "liberty", protectionAccepted: "yes" },
  ];
  let corrected = submitted;
  let lastCorrectionRequest = null;
  for (const correction of corrections) {
    const request = {
      action: "correct-situation",
      expectedVersion: corrected.version,
      mutationId: crypto.randomUUID(),
      ...correction,
    };
    corrected = await expectJson(
      await mutate("/api/portal/intake", "POST", request),
      200,
    );
    assert.equal(corrected.version, request.expectedVersion + 1);
    assert.equal(corrected.status, "documents");
    assert.equal(corrected.currentStep, "documents");
    assert.equal(corrected.input.location, correction.location);
    assert.equal(
      corrected.input.protectionAccepted,
      correction.protectionAccepted,
    );
    lastCorrectionRequest = request;
  }
  assert.ok(lastCorrectionRequest);
  assert.deepEqual(corrected.input, completeInput);

  const repeatedCorrection = await expectJson(
    await mutate("/api/portal/intake", "POST", lastCorrectionRequest),
    200,
  );
  assert.equal(repeatedCorrection.version, corrected.version);
  assert.deepEqual(repeatedCorrection.input, corrected.input);

  const reusedMutation = await mutate("/api/portal/intake", "POST", {
    ...lastCorrectionRequest,
    expectedVersion: corrected.version,
    location: "detention",
  });
  assert.equal(
    (await expectJson(reusedMutation, 409)).code,
    "IDEMPOTENCY_CONFLICT",
  );

  const staleCorrection = await mutate("/api/portal/intake", "POST", {
    action: "correct-situation",
    expectedVersion: submitted.version,
    mutationId: crypto.randomUUID(),
    location: "detention",
    protectionAccepted: "unknown",
  });
  assert.equal(
    (await expectJson(staleCorrection, 409)).code,
    "VERSION_CONFLICT",
  );

  const broadCorrection = await mutate("/api/portal/intake", "POST", {
    action: "correct-situation",
    expectedVersion: corrected.version,
    mutationId: crypto.randomUUID(),
    location: "detention",
    protectionAccepted: "unknown",
    givenNames: "This field must never be reopened",
  });
  assert.equal((await expectJson(broadCorrection, 400)).code, "INVALID_INPUT");

  const preservedAfterCorrections = await DB.prepare(`SELECT
    housing, return_decision, identity_method, given_names, family_name,
    birth_date, tztc_number, tztc_issued_at, tztc_expires_at,
    stateless, phone_e164, submitted_at
    FROM intake_r1_drafts`).first();
  assert.deepEqual(preservedAfterCorrections, preservedBeforeCorrections);

  const lifeStartRequest = {
    mutationId: crypto.randomUUID(),
    procedureId: "IP-PROC-001",
    eventText: "I moved to a new address",
  };
  const lifeStarted = await expectJson(
    await mutate("/api/portal/life-to-law", "POST", lifeStartRequest),
    201,
  );
  assert.equal(lifeStarted.version, 1);
  assert.equal(lifeStarted.lastMutationId, lifeStartRequest.mutationId);
  const repeatedLifeStart = await expectJson(
    await mutate("/api/portal/life-to-law", "POST", lifeStartRequest),
    201,
  );
  assert.equal(repeatedLifeStart.id, lifeStarted.id);
  assert.equal(repeatedLifeStart.version, 1);
  const conflictingLifeStart = await mutate("/api/portal/life-to-law", "POST", {
    ...lifeStartRequest,
    eventText: "A different event with a reused mutation id",
  });
  assert.equal(
    (await expectJson(conflictingLifeStart, 409)).code,
    "IDEMPOTENCY_CONFLICT",
  );

  const lifeUpdateRequest = {
    mutationId: crypto.randomUUID(),
    id: lifeStarted.id,
    expectedVersion: lifeStarted.version,
    status: "questions",
    answers: { ...lifeStarted.answers, oldAddress: "Previous address" },
    currentQuestion: lifeStarted.currentQuestion,
  };
  await mutate("/api/portal/life-to-law", "PUT", lifeUpdateRequest); // Simulate a lost response.
  const recoveredLifeUpdate = await expectJson(
    await mutate("/api/portal/life-to-law", "PUT", lifeUpdateRequest),
    200,
  );
  assert.equal(recoveredLifeUpdate.version, 2);
  assert.equal(recoveredLifeUpdate.lastMutationId, lifeUpdateRequest.mutationId);
  const staleLifeUpdate = await mutate("/api/portal/life-to-law", "PUT", {
    ...lifeUpdateRequest,
    mutationId: crypto.randomUUID(),
  });
  assert.equal((await expectJson(staleLifeUpdate, 409)).code, "VERSION_CONFLICT");
  const authoritativeLifeState = await expectJson(
    await get("/api/portal/life-to-law"),
    200,
  );
  assert.equal(authoritativeLifeState.sessions[0].version, 2);
  assert.equal(authoritativeLifeState.sessions[0].lastMutationId, lifeUpdateRequest.mutationId);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM life_to_law_sessions").first()).count),
    1,
  );
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM life_to_law_revisions").first()).count),
    2,
  );

  const documentsInitial = await expectJson(
    await get("/api/portal/intake/documents"),
    200,
  );
  assert.equal(documentsInitial.ok, true);
  assert.equal(documentsInitial.data.state.phase, "collecting");
  assert.equal(documentsInitial.data.state.revision, 0);
  assert.equal(documentsInitial.data.state.draftPackage, null);

  const packageCreated = await expectJson(await mutate(
    "/api/portal/intake/documents/packages",
    "POST",
    { requestId: crypto.randomUUID() },
  ), 201);
  const draftPackage = packageCreated.data.state.draftPackage;
  assert.ok(draftPackage);
  assert.equal(draftPackage.version, 1);
  assert.equal(draftPackage.kind, "initial");
  assert.deepEqual(draftPackage.files, []);

  const pdfBytes = new TextEncoder().encode(
    "%PDF-1.7\nAzylGo V2 integration\n%%EOF",
  );
  const uploadCreated = await expectJson(await mutate(
    "/api/portal/intake/documents/uploads",
    "POST",
    {
      packageId: draftPackage.id,
      clientUploadId: crypto.randomUUID(),
      originalFilename: "decyzja.pdf",
      contentType: "application/pdf",
      sizeBytes: pdfBytes.byteLength,
    },
  ), 201);
  const upload = uploadCreated.data.upload;
  assert.equal(upload.transport, "direct_put");
  assert.equal(upload.status, "uploading");
  assert.equal(upload.partCount, 1);
  assert.equal(upload.parts.length, 1);
  assert.equal(upload.parts[0].method, "PUT");
  assert.equal(
    new URL(upload.parts[0].url).hostname,
    "a".repeat(32) + ".eu.r2.cloudflarestorage.com",
  );
  assert.deepEqual(upload.parts[0].headers, {
    "content-type": "application/pdf",
    "if-none-match": "*",
    "x-amz-meta-upload": upload.fileId,
  });

  const objectRow = await DB.prepare(
    "SELECT object_key FROM intake_document_files WHERE id = ?",
  ).bind(upload.fileId).first();
  assert.ok(objectRow?.object_key);
  const storedObject = await BUCKET.put(objectRow.object_key, pdfBytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { upload: upload.fileId },
  });

  const partConfirmed = await expectJson(await mutate(
    "/api/portal/intake/documents/uploads/" + upload.fileId + "/parts/1",
    "POST",
    { etag: storedObject.etag, sizeBytes: pdfBytes.byteLength },
  ), 200);
  assert.equal(partConfirmed.data.part.fileId, upload.fileId);
  assert.equal(partConfirmed.data.part.partNumber, 1);

  const uploadCompleted = await expectJson(await mutate(
    "/api/portal/intake/documents/uploads/" + upload.fileId + "/complete",
    "POST",
    {},
  ), 200);
  assert.equal(uploadCompleted.data.file.id, upload.fileId);
  assert.equal(uploadCompleted.data.file.status, "stored");
  assert.equal(
    uploadCompleted.data.state.draftPackage.files[0].originalFilename,
    "decyzja.pdf",
  );
  assert.equal(uploadCompleted.data.state.draftPackage.files[0].status, "stored");

  const expectedRevision = uploadCompleted.data.state.draftPackage.revision;
  const packageSubmitted = await expectJson(await mutate(
    "/api/portal/intake/documents/packages/" + draftPackage.id + "/submit",
    "POST",
    {
      requestId: crypto.randomUUID(),
      expectedRevision,
    },
  ), 200);
  const waiting = packageSubmitted.data.state;
  assert.equal(waiting.phase, "waiting");
  assert.equal(waiting.latestSubmittedVersion, 1);
  assert.equal(waiting.draftPackage, null);
  assert.equal(waiting.submittedPackages.length, 1);
  assert.equal(waiting.submittedPackages[0].fileCount, 1);
  assert.equal(waiting.submittedPackages[0].files.length, 1);
  assert.equal(
    waiting.submittedPackages[0].files[0].originalFilename,
    "decyzja.pdf",
  );
  assert.equal(waiting.submittedPackages[0].files[0].status, "stored");

  const persistedDocuments = await expectJson(
    await get("/api/portal/intake/documents"),
    200,
  );
  assert.equal(persistedDocuments.data.state.phase, "waiting");
  assert.equal(persistedDocuments.data.state.latestSubmittedVersion, 1);
  assert.equal(
    persistedDocuments.data.state.submittedPackages[0].files[0].originalFilename,
    "decyzja.pdf",
  );

  const revisions = await DB.prepare(
    "SELECT draft_id, version, mutation_id, change_kind, payload_json FROM intake_r1_revisions ORDER BY version",
  ).all();
  assert.deepEqual(
    revisions.results.map((row) => row.change_kind),
    ["initialize", "save", "submit", "save", "save", "save", "save", "save", "save"],
  );
  assert.deepEqual(
    revisions.results.map((row) => Number(row.version)),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  for (const revision of revisions.results) {
    assert.match(revision.payload_json, /^ag1\.test-current\./);
    assert.doesNotMatch(
      revision.payload_json,
      /Amina|Rahimi|TZTC-123|48123123123/,
    );
  }
  const correctionRevisions = revisions.results.slice(3);
  const correctionKeyring = await createIntakePiiKeyring({
    current: {
      id: "test-current",
      secret: "base64:" + intakePiiSecret,
    },
  });
  let previousAxes = {
    location: completeInput.location,
    protectionAccepted: completeInput.protectionAccepted,
  };
  for (const [index, revision] of correctionRevisions.entries()) {
    const expectedAxes = corrections[index];
    assert.match(
      revision.mutation_id,
      /^situation_correction:[0-9a-f-]{36}$/,
    );
    const auditPayload = await decryptIntakePiiJson(
      revision.payload_json,
      `draft:${revision.draft_id}:revision:${revision.version}:payload`,
      correctionKeyring,
    );
    assert.deepEqual(auditPayload.audit, {
      kind: "situation_correction",
      previous: previousAxes,
      next: expectedAxes,
    });
    assert.deepEqual(auditPayload.input, {
      ...completeInput,
      ...expectedAxes,
    });
    previousAxes = expectedAxes;
  }

  const encryptedDraft = await DB.prepare(
    "SELECT given_names, family_name, birth_date, tztc_number, tztc_issued_at, tztc_expires_at, phone_e164 FROM intake_r1_drafts",
  ).first();
  assert.ok(encryptedDraft);
  for (const value of Object.values(encryptedDraft)) {
    assert.match(value, /^ag1\.test-current\./);
  }
  assert.doesNotMatch(
    JSON.stringify(encryptedDraft),
    /Amina|Rahimi|1990-01-15|TZTC-123|2025-01-01|2026-12-31|48123123123/,
  );

  const encryptedFilename = await DB.prepare(
    "SELECT original_filename FROM intake_document_files WHERE id = ?",
  ).bind(upload.fileId).first();
  assert.match(encryptedFilename?.original_filename ?? "", /^ag1\.test-current\./);
  assert.doesNotMatch(encryptedFilename.original_filename, /decyzja\.pdf/i);

  const auditRows = await DB.prepare(
    "SELECT action FROM audit_events ORDER BY created_at, rowid",
  ).all();
  const auditActions = new Set(auditRows.results.map((row) => row.action));
  for (const action of [
    "intake.documents.case_created",
    "intake.documents.package_created",
    "intake.documents.upload_reserved",
    "intake.documents.upload_stored",
    "intake.documents.package_submitted",
  ]) {
    assert.ok(auditActions.has(action), "Missing audit action: " + action);
  }

  const processingJob = await DB.prepare(
    "SELECT source_kind, source_ref_id, status, wake_status FROM processing_jobs WHERE file_id = ?",
  ).bind(upload.fileId).first();
  assert.deepEqual(processingJob, {
    source_kind: "INTAKE_DOCUMENT",
    source_ref_id: upload.fileId,
    status: "QUEUED",
    wake_status: "RETRY",
  });

  const legacyCounts = await DB.prepare(
    "SELECT (SELECT COUNT(*) FROM person_profiles) AS profiles, (SELECT COUNT(*) FROM portal_cases) AS cases",
  ).first();
  assert.deepEqual(
    { profiles: Number(legacyCounts?.profiles), cases: Number(legacyCounts?.cases) },
    { profiles: 0, cases: 0 },
  );

  const evidencePath = process.env.AZYLGO_AUTH_SMOKE_EVIDENCE_PATH?.trim();
  if (evidencePath) {
    const buildSha = String(process.env.GITHUB_SHA || "").trim().toLowerCase();
    assert.match(buildSha, /^[a-f0-9]{40}$/);
    await writeFile(evidencePath, JSON.stringify({
      schemaVersion: 1,
      kind: "azylgo-production-auth-onboarding-smoke",
      result: "pass",
      release: "v1",
      buildSha,
      scope: "exact-built-worker-with-ephemeral-bindings",
      syntheticIdentity: "reserved-example-domain",
      emailTransport: "in-memory-send-email-capture",
      checks: [
        "registration-request-accepted",
        "verification-message-captured",
        "canonical-confirmation-url-extracted",
        "confirmation-created-auto-session",
        "confirmation-page-redirected-to-onboarding",
        "mandatory-account-mode-rendered",
        "unconfigured-intake-blocked-server-side",
        "self-account-configured",
        "intake-workspace-initialized",
      ],
      productionBoundary: {
        liveAccountCreated: false,
        liveMailboxRequired: false,
        secretsOrTokensRecorded: false,
        productionEmailBindingVerifiedSeparately: true,
        productionApexVerifiedSeparately: true,
      },
      defenseInDepth: "The separate live production gate verifies actual Cloudflare Email Sending and Routing, canonical verification, mandatory onboarding and exact synthetic cleanup. This ephemeral artifact deterministically verifies self-mode onboarding and initialized-workspace behavior without production data.",
    }, null, 2) + "\n", "utf8");
  }
});

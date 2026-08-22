import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("publishes a dependency-aware health check for pilot monitoring", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("health-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const assets = { fetch: async () => new Response("Not found", { status: 404 }) };

  const ready = await worker.fetch(new Request("https://app.azylgo.pl/healthz"), {
    ASSETS: assets,
    DB: { prepare() {} },
    BUCKET: { get() {} },
    BETTER_AUTH_SECRET: "azylgo-health-check-test-secret-2026-08-06",
  }, ctx);
  assert.equal(ready.status, 200);
  assert.equal(ready.headers.get("cache-control"), "no-store");
  assert.equal(ready.headers.get("x-azylgo-release"), "v1.27");
  assert.deepEqual(await ready.json(), { status: "ok", service: "azylgo", release: "v1.27" });

  const degraded = await worker.fetch(new Request("https://app.azylgo.pl/healthz"), { ASSETS: assets }, ctx);
  assert.equal(degraded.status, 503);
  assert.equal((await degraded.json()).status, "degraded");
});

test("keeps locale packs complete, keyed and ready for RTL", async () => {
  const { availableLocales, availableNavigatorLocales, defaultLocale, getLocale, getNavigatorLocale, listMessageKeys, localeParity, resolveLocale, translate } = await import("../app/content/index.ts");
  assert.equal(defaultLocale, "pl");
  assert.deepEqual(availableLocales, ["pl"]);
  assert.equal(resolveLocale("pl-PL"), "pl");
  assert.equal(resolveLocale("ar"), "pl");
  assert.equal(getLocale("pl").direction, "ltr");
  assert.equal(translate("auth.form.errors.tooMany", { minutes: 2 }), "Za dużo prób. Spróbuj ponownie za około 2 min.");
  assert.match(translate("auth.form.errors.accountMayExist"), /Ten adres e-mail może już być używany/i);
  const keys = listMessageKeys();
  assert.ok(keys.length > 1200, `Expected a complete Polish pack, received ${keys.length} leaves`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("negativeDecision.appeal.opening"));
  assert.ok(keys.includes("payments.document.arrearsBody"));
  for (const locale of availableLocales) assert.deepEqual(localeParity(locale), { missing: [], extra: [] });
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
    assert.match(source, /getMessages\("pl"\)/);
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

test("renders development preview metadata", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/", {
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
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  assert.match(
    response.headers.get("content-security-policy") ?? "",
    /frame-ancestors 'none'/,
  );
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");
  const html = await response.text();
  assert.match(html, developmentPreviewMeta);
  assert.match(html, /<meta[^>]+name=["']azylgo-release["'][^>]+content=["']v1\.27["']/i);
  assert.match(html, /href=["']#main-content["'][^>]*>Przejdź do głównej treści</i);
  assert.match(html, /id=["']main-content["'][^>]+tabindex=["']-1["']/i);
  assert.match(html, /AzylGo jest dla osób, które już są w Polsce/i);
  assert.match(html, /Nie pomagamy wjechać do Polski ani przekroczyć granicy/i);
  assert.match(html, /DLA PRAWNIKÓW, FUNDACJI I ORGANIZACJI/i);
  assert.doesNotMatch(html, /<form\b|<input\b|<textarea\b/i);
  assert.doesNotMatch(html, /href=["'][^"']*\/navigator/i);
});

test("marks authenticated surfaces as private and enables HSTS on HTTPS", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("private-cache-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/konto", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
});

test("protects Navigator behind an account", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("navigator-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/navigator", {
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
  assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie?returnTo=/navigator");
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
  assert.equal(response.headers.get("location"), "http://localhost/logowanie?returnTo=/navigator");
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

  const registration = await worker.fetch(new Request("http://localhost/rejestracja"), runtimeEnv, ctx);
  assert.equal(registration.status, 200);
  const registrationHtml = await registration.text();
  assert.match(registrationHtml, /UTWÓRZ BEZPIECZNE KONTO/i);
  assert.match(registrationHtml, /Imię \/ imiona/i);
  assert.match(registrationHtml, /Nazwisko \/ nazwiska/i);
  assert.match(registrationHtml, /Prowadzę swoją sprawę/i);
  assert.match(registrationHtml, /Pomagam innej osobie/i);
  assert.match(registrationHtml, /Jako prawnik, pełnomocnik albo po prostu osoba pomagająca/i);

  const professionalRegistration = await worker.fetch(new Request("http://localhost/rejestracja?role=lawyer"), runtimeEnv, ctx);
  const professionalRegistrationHtml = await professionalRegistration.text();
  assert.match(professionalRegistrationHtml, /W jakiej roli pomagasz/i);
  assert.match(professionalRegistrationHtml, /Jestem prawnikiem/i);
  assert.match(professionalRegistrationHtml, /Jestem pełnomocnikiem/i);
  assert.match(professionalRegistrationHtml, /Po prostu pomagam/i);
  assert.match(professionalRegistrationHtml, /nie otwiera cudzej sprawy/i);

  const login = await worker.fetch(new Request("http://localhost/logowanie"), runtimeEnv, ctx);
  assert.equal(login.status, 200);
  const loginHtml = await login.text();
  assert.match(loginHtml, /Wróć do swoich spraw/i);
  assert.match(loginHtml, /Ważne daty i przypomnienia/i);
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
  assert.match(html, /Zaloguj się, aby otworzyć swoje sprawy/i);
  assert.match(html, /Utwórz konto/i);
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
        host: "app.azylgo.pl",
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

test("creates a protected profile, case, and task with D1-backed state", async (t) => {
  const { Miniflare } = await import("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-22",
    d1Databases: ["DB"],
    r2Buckets: ["BUCKET"],
  });
  t.after(async () => {
    delete globalThis.__AZYLGO_TEST_ENV__;
    await mf.dispose();
  });
  globalThis.__AZYLGO_TEST_ENV__ = {
    ...(await mf.getBindings()),
    BETTER_AUTH_SECRET: "azylgo-test-secret-2026-08-02-please-never-use-in-production-7f4a",
    AI: {
      async toMarkdown(document) {
        return {
          id: "conversion-test",
          name: document.name,
          mimeType: "application/pdf",
          format: "markdown",
          tokens: 40,
          data: "# DECYZJA\n\nUrząd do Spraw Cudzoziemców\n\nNumer: DPU-TEST\n\nData: 2026-08-01\n\nOdwołanie można wnieść w terminie wskazanym w pouczeniu.",
        };
      },
      async run() {
        return { response: JSON.stringify({
          documentType: "negative_decision",
          documentTitle: "Decyzja w sprawie ochrony międzynarodowej",
          authority: "Urząd do Spraw Cudzoziemców",
          caseNumber: "DPU-TEST",
          documentDate: "2026-08-01",
          deadlineText: "Odwołanie można wnieść w terminie wskazanym w pouczeniu.",
          summary: "Dokument zawiera negatywne rozstrzygnięcie wymagające sprawdzenia przez prawnika.",
          missingPageWarnings: ["W pliku testowym nie widać pouczenia."],
          importantDates: [{ date: "2026-08-01", label: "Data decyzji", sourceText: "Data: 2026-08-01" }],
          warnings: ["Nie obliczono terminu odwołania."],
          requiresHumanReview: true,
        }) };
      },
    },
  };

  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("case-integration-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const runtimeEnv = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const appOrigin = "https://app.azylgo.pl";

  function sessionCookie(response) {
    const setCookie = response.headers.get("set-cookie") ?? "";
    const match = setCookie.match(/((?:__Secure-)?azylgo\.session_token=[^;,\s]+)/i);
    assert.ok(match, `Expected an AzylGo session cookie, received: ${setCookie}`);
    return match[1];
  }

  async function registerAndSignIn({ name, email, password, role, verifyDuplicate = false }) {
    const authPost = (path, body) => worker.fetch(new Request(`${appOrigin}/api/auth/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: appOrigin,
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": email === "koordynator@example.org" ? "198.51.100.10" : "198.51.100.11",
      },
      body: JSON.stringify(body),
    }), runtimeEnv, ctx);

    const signUp = await authPost("sign-up/email", { name, email, password, callbackURL: "/konto" });
    assert.equal(signUp.status, 200, await signUp.text());
    const cookie = sessionCookie(signUp);

    if (verifyDuplicate) {
      const duplicate = await authPost("sign-up/email", {
        name: `${name} ponownie`,
        email,
        password: `${password}-duplicate`,
        callbackURL: "/konto",
      });
      const duplicatePayload = await duplicate.json();
      assert.equal(duplicate.status, 422, JSON.stringify(duplicatePayload));
      assert.equal(duplicatePayload.code, "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL");
    }

    const onboarding = await worker.fetch(new Request(`${appOrigin}/api/portal/onboarding`, {
      method: "POST",
      headers: {
        host: "app.azylgo.pl",
        cookie,
        "content-type": "application/json",
        origin: appOrigin,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ role }),
    }), runtimeEnv, ctx);
    if (onboarding.status !== 200) assert.fail(`Onboarding failed: ${onboarding.status} ${await onboarding.text()}`);
    return { cookie, dashboard: await onboarding.json() };
  }

  const primary = await registerAndSignIn({
    name: "Koordynator Testowy",
    email: "koordynator@example.org",
    password: "Correct-Horse-AzylGo-2026!",
    role: "helper",
    verifyDuplicate: true,
  });
  assert.equal(primary.dashboard.account.mode, "helper");
  const baseHeaders = { cookie: primary.cookie, host: "app.azylgo.pl" };
  const post = (path, body) => worker.fetch(new Request(`${appOrigin}${path}`, {
    method: "POST",
    headers: { ...baseHeaders, "content-type": "application/json", origin: appOrigin, "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  }), runtimeEnv, ctx);

  const profileResponse = await post("/api/portal", {
    action: "create_profile",
    fullName: "Osoba Testowa",
    birthDate: "1990-05-12",
    nationality: "Testowa",
    identifierKind: "TZTC",
    identifierValue: "TEST-123",
    currentLocation: "at_liberty",
    protectionStatus: "in_procedure",
  });
  assert.equal(profileResponse.status, 200);
  const withProfile = await profileResponse.json();
  assert.equal(withProfile.profiles.length, 1);
  assert.equal(withProfile.workQueue.length, 0);
  assert.equal(withProfile.profiles[0].currentLocation, "at_liberty");
  assert.equal(withProfile.profiles[0].protectionStatus, "in_procedure");
  assert.match(withProfile.representative.accountCode, /^AG-R-(?:[2-9A-HJ-NP-Z]{5}-){4}[2-9A-HJ-NP-Z]{5}$/);

  const profileId = withProfile.profiles[0].id;
  const secondHelperProfileResponse = await post("/api/portal", {
    action: "create_profile",
    fullName: "Druga Osoba Testowa",
    birthDate: "1988-08-08",
    nationality: "Testowa",
    identifierKind: "TZTC",
    identifierValue: "TEST-456",
    currentLocation: "detained",
    protectionStatus: "not_in_procedure",
  });
  assert.equal(secondHelperProfileResponse.status, 200);
  const helperProfiles = await secondHelperProfileResponse.json();
  assert.equal(helperProfiles.profiles.length, 2);
  const detainedProfile = helperProfiles.profiles.find((profile) => profile.identifierValue === "TEST-456");
  assert.equal(detainedProfile.currentLocation, "detained");
  assert.equal(detainedProfile.protectionStatus, "not_in_procedure");

  const contextUpdateResponse = await post("/api/portal", {
    action: "update_context",
    profileId,
    currentLocation: "detained",
    protectionStatus: "in_procedure",
  });
  assert.equal(contextUpdateResponse.status, 200);
  const contextUpdatedDashboard = await contextUpdateResponse.json();
  const contextUpdatedProfile = contextUpdatedDashboard.profiles.find((profile) => profile.id === profileId);
  assert.equal(contextUpdatedProfile.currentLocation, "detained");
  assert.equal(contextUpdatedProfile.protectionStatus, "in_procedure");
  const profileContextHistory = await globalThis.__AZYLGO_TEST_ENV__.DB.prepare(
    "SELECT current_location, protection_status, source FROM profile_context_history WHERE profile_id = ? ORDER BY created_at, rowid",
  ).bind(profileId).all();
  assert.deepEqual(profileContextHistory.results, [
    { current_location: "at_liberty", protection_status: "in_procedure", source: "onboarding" },
    { current_location: "detained", protection_status: "in_procedure", source: "manual" },
  ]);

  const firstIntakeResponse = await post("/api/portal", {
    action: "submit_intake",
    profileId: detainedProfile.id,
    problemKeys: ["asylum_application_not_accepted", "detention_conditions", "payments_missing", "phone_or_internet", "travel_ticket"],
    knownDeadline: "2026-08-03",
    notes: "Osoba zgłasza kilka powiązanych problemów po rozmowie w detencji.",
  });
  assert.equal(firstIntakeResponse.status, 200);
  const firstIntakeDashboard = await firstIntakeResponse.json();
  const triagedProfile = firstIntakeDashboard.profiles.find((profile) => profile.id === detainedProfile.id);
  assert.equal(triagedProfile.cases.length, 5);
  assert.equal(triagedProfile.latestIntake.items.length, 5);
  assert.equal(triagedProfile.latestIntake.items.every((item) => item.reusedExisting === false), true);
  assert.equal(triagedProfile.cases.find((portalCase) => portalCase.title.includes("Nie przyjęto wniosku"))?.priority, "critical");
  assert.equal(triagedProfile.cases.find((portalCase) => portalCase.title.startsWith("Potrzebny telefon"))?.priority, "normal");
  const generatedTasks = await globalThis.__AZYLGO_TEST_ENV__.DB.prepare(
    `SELECT COUNT(*) AS count FROM case_tasks t
     JOIN portal_cases c ON c.id = t.case_id WHERE c.profile_id = ?`,
  ).bind(detainedProfile.id).first();
  assert.equal(Number(generatedTasks.count), 15);

  const repeatedIntakeResponse = await post("/api/portal", {
    action: "submit_intake",
    profileId: detainedProfile.id,
    problemKeys: ["asylum_application_not_accepted", "detention_conditions", "payments_missing", "phone_or_internet", "travel_ticket"],
    knownDeadline: "2026-08-03",
    notes: "Ponowne zgłoszenie nie może tworzyć duplikatów.",
  });
  assert.equal(repeatedIntakeResponse.status, 200);
  const repeatedIntakeDashboard = await repeatedIntakeResponse.json();
  const retriagedProfile = repeatedIntakeDashboard.profiles.find((profile) => profile.id === detainedProfile.id);
  assert.equal(retriagedProfile.cases.length, 5);
  assert.equal(retriagedProfile.latestIntake.items.every((item) => item.reusedExisting === true), true);

  const invalidIntakeResponse = await post("/api/portal", {
    action: "submit_intake",
    profileId: detainedProfile.id,
    problemKeys: ["payments_missing", "invented_problem"],
    knownDeadline: "",
    notes: "Nieznany klucz nie może zostać po cichu pominięty.",
  });
  assert.equal(invalidIntakeResponse.status, 400);

  const normalSupportCase = triagedProfile.cases.find((portalCase) => portalCase.title.startsWith("Potrzebny telefon"));
  assert.ok(normalSupportCase);
  const urgentInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId: normalSupportCase.id,
    sectionKey: "immediate",
    answers: {
      danger_now: "yes",
      safe_contact: "yes",
      preferred_language: "paszto",
      contact_details: "Kontakt przez zaufaną osobę.",
    },
    advance: true,
    complete: false,
  });
  assert.equal(urgentInterviewResponse.status, 200);
  const urgentInterviewCase = await urgentInterviewResponse.json();
  assert.equal(urgentInterviewCase.priority, "critical");
  assert.equal(urgentInterviewCase.interview.templateKey, "general");
  assert.deepEqual(urgentInterviewCase.interview.urgentSignals, ["danger_now"]);
  assert.ok(urgentInterviewCase.events.some((event) => event.title === "system.interview_urgent_risk"));

  const caseResponse = await post("/api/portal", {
    action: "create_case",
    profileId,
    caseType: "negative_decision",
    title: "Pilne odwołanie",
    priority: "critical",
    deadlineDate: "2026-08-05",
    deadlineBasis: "Pouczenie i data odbioru",
    institution: "Urząd do Spraw Cudzoziemców",
    caseNumber: "DPU-TEST",
    summary: "Test przepływu sprawy.",
  });
  assert.equal(caseResponse.status, 200);
  const withCase = await caseResponse.json();
  assert.equal(withCase.workQueue.length, 6);
  const manuallyCreatedCase = withCase.workQueue.find((portalCase) => portalCase.title === "Pilne odwołanie");
  assert.ok(manuallyCreatedCase);
  assert.equal(manuallyCreatedCase.deadlineStatus, "unverified");
  assert.equal(manuallyCreatedCase.daysLeft, null);

  const deadlineNotification = withCase.notifications.find((notification) =>
    notification.caseId === manuallyCreatedCase.id && notification.kind === "deadline_unverified");
  assert.ok(deadlineNotification);
  assert.equal(deadlineNotification.readAt, null);
  assert.ok(withCase.dailyQueue.needsVerification.some((portalCase) => portalCase.id === manuallyCreatedCase.id));
  const notificationCountBeforeRefresh = await globalThis.__AZYLGO_TEST_ENV__.DB.prepare(
    "SELECT COUNT(*) AS count FROM account_notifications WHERE account_id = ? AND source_key = ?",
  ).bind(withCase.account.id, `deadline.unverified.${manuallyCreatedCase.id}.2026-08-05`).first();
  assert.equal(Number(notificationCountBeforeRefresh.count), 1);

  const refreshedDashboardResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, { headers: baseHeaders }), runtimeEnv, ctx);
  assert.equal(refreshedDashboardResponse.status, 200);
  const refreshedDashboard = await refreshedDashboardResponse.json();
  assert.equal(refreshedDashboard.notifications.filter((notification) => notification.caseId === manuallyCreatedCase.id && notification.kind === "deadline_unverified").length, 1);

  const readNotificationResponse = await post("/api/portal", {
    action: "mark_notification_read",
    notificationId: deadlineNotification.id,
  });
  assert.equal(readNotificationResponse.status, 200);
  const dashboardAfterRead = await readNotificationResponse.json();
  assert.ok(dashboardAfterRead.notifications.find((notification) => notification.id === deadlineNotification.id)?.readAt);

  const oversizedPortalResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, {
    method: "POST",
    headers: { ...baseHeaders, "content-type": "application/json", origin: appOrigin, "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ action: "mark_notification_read", notificationId: "x", padding: "x".repeat(100_000) }),
  }), runtimeEnv, ctx);
  assert.equal(oversizedPortalResponse.status, 413);

  const markAllNotificationsResponse = await post("/api/portal", { action: "mark_all_notifications_read" });
  assert.equal(markAllNotificationsResponse.status, 200);
  const dashboardAfterMarkAll = await markAllNotificationsResponse.json();
  assert.equal(dashboardAfterMarkAll.unreadNotificationCount, 0);

  const caseId = manuallyCreatedCase.id;
  const teamHelper = await registerAndSignIn({
    name: "Osoba Zespołowa",
    email: "zespol@example.org",
    password: "Team-Correct-AzylGo-2026!",
    role: "helper",
  });
  const createOrganizationResponse = await post("/api/portal", {
    action: "create_organization",
    name: "Inicjatywa Testowa",
    kind: "volunteer_group",
  });
  assert.equal(createOrganizationResponse.status, 200);
  const organizationDashboard = await createOrganizationResponse.json();
  assert.equal(organizationDashboard.organizations.length, 1);
  const organization = organizationDashboard.organizations[0];
  assert.equal(organization.role, "owner");
  assert.equal(organization.members.length, 1);

  const addOrganizationMemberResponse = await post("/api/portal", {
    action: "add_organization_member",
    organizationId: organization.id,
    accountCode: teamHelper.dashboard.representative.accountCode,
    role: "case_worker",
  });
  assert.equal(addOrganizationMemberResponse.status, 200);
  const organizationWithMember = await addOrganizationMemberResponse.json();
  const teamMembership = organizationWithMember.organizations[0].members.find((member) => member.accountId === teamHelper.dashboard.account.id);
  assert.ok(teamMembership);
  assert.equal(teamMembership.role, "case_worker");
  assert.equal(teamMembership.codeSuffix, teamHelper.dashboard.representative.accountCode.slice(-5));

  const attachOrganizationProfileResponse = await post("/api/portal", {
    action: "add_organization_profile",
    organizationId: organization.id,
    profileId,
  });
  assert.equal(attachOrganizationProfileResponse.status, 200);
  const organizationWithProfile = await attachOrganizationProfileResponse.json();
  assert.equal(organizationWithProfile.organizations[0].profiles.length, 1);
  assert.equal(organizationWithProfile.organizations[0].profiles[0].profileId, profileId);
  assert.equal(organizationWithProfile.organizations[0].caseQueue.all.length, 1);
  assert.equal(organizationWithProfile.organizations[0].caseQueue.mine[0].id, caseId);
  assert.equal(organizationWithProfile.organizations[0].caseQueue.unassigned.length, 0);

  const teamHeaders = { cookie: teamHelper.cookie, host: "app.azylgo.pl" };
  const teamPost = (path, body) => worker.fetch(new Request(`${appOrigin}${path}`, {
    method: "POST",
    headers: { ...teamHeaders, "content-type": "application/json", origin: appOrigin, "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  }), runtimeEnv, ctx);
  const teamDashboardResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, { headers: teamHeaders }), runtimeEnv, ctx);
  assert.equal(teamDashboardResponse.status, 200);
  const teamDashboard = await teamDashboardResponse.json();
  assert.equal(teamDashboard.organizations.length, 1);
  assert.equal(teamDashboard.profiles.length, 1);
  assert.equal(teamDashboard.profiles[0].accessRole, "organization");
  assert.deepEqual(teamDashboard.profiles[0].emailAccess, []);
  assert.deepEqual(teamDashboard.profiles[0].representativeAccess, []);
  assert.ok(teamDashboard.notifications.some((notification) => notification.caseId === caseId));

  const teamCaseResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case?caseId=${caseId}`, { headers: teamHeaders }), runtimeEnv, ctx);
  assert.equal(teamCaseResponse.status, 200);
  const initialTeamCase = await teamCaseResponse.json();
  assert.equal(initialTeamCase.profile.accessRole, "organization");
  assert.equal(initialTeamCase.teamAssignments.length, 1);
  assert.equal(initialTeamCase.teamAssignments[0].assignedToAccountId, organizationDashboard.account.id);
  assert.equal(initialTeamCase.teamAssignments[0].canTake, false);

  const forbiddenSelfReassignmentResponse = await teamPost("/api/portal/case", {
    action: "assign_organization_case",
    caseId,
    organizationId: organization.id,
    assigneeAccountId: organizationDashboard.account.id,
  });
  assert.equal(forbiddenSelfReassignmentResponse.status, 403);

  const unassignOrganizationCaseResponse = await post("/api/portal/case", {
    action: "assign_organization_case",
    caseId,
    organizationId: organization.id,
    assigneeAccountId: "",
  });
  assert.equal(unassignOrganizationCaseResponse.status, 200);
  const unassignedOrganizationCase = await unassignOrganizationCaseResponse.json();
  assert.equal(unassignedOrganizationCase.teamAssignments[0].assignedToAccountId, null);
  assert.ok(unassignedOrganizationCase.events.some((event) => event.title === "system.organization_case_unassigned"));

  const teamQueueAfterUnassignResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, { headers: teamHeaders }), runtimeEnv, ctx);
  assert.equal(teamQueueAfterUnassignResponse.status, 200);
  const teamQueueAfterUnassign = await teamQueueAfterUnassignResponse.json();
  assert.equal(teamQueueAfterUnassign.organizations[0].caseQueue.unassigned[0].id, caseId);

  const takeOrganizationCaseResponse = await teamPost("/api/portal/case", {
    action: "assign_organization_case",
    caseId,
    organizationId: organization.id,
    assigneeAccountId: teamHelper.dashboard.account.id,
  });
  assert.equal(takeOrganizationCaseResponse.status, 200);
  const takenOrganizationCase = await takeOrganizationCaseResponse.json();
  assert.equal(takenOrganizationCase.teamAssignments[0].isMine, true);
  assert.equal(takenOrganizationCase.teamAssignments[0].canTake, false);
  assert.ok(takenOrganizationCase.events.some((event) => event.title === "system.organization_case_assigned"));

  const ownerReassignmentResponse = await post("/api/portal/case", {
    action: "assign_organization_case",
    caseId,
    organizationId: organization.id,
    assigneeAccountId: organizationDashboard.account.id,
  });
  assert.equal(ownerReassignmentResponse.status, 200);

  const forbiddenStealResponse = await teamPost("/api/portal/case", {
    action: "assign_organization_case",
    caseId,
    organizationId: organization.id,
    assigneeAccountId: teamHelper.dashboard.account.id,
  });
  assert.equal(forbiddenStealResponse.status, 409);

  const forbiddenTeamManagementResponse = await teamPost("/api/portal", {
    action: "add_organization_member",
    organizationId: organization.id,
    accountCode: organizationDashboard.representative.accountCode,
    role: "case_worker",
  });
  assert.equal(forbiddenTeamManagementResponse.status, 403);

  const revokeOrganizationMemberResponse = await post("/api/portal", {
    action: "revoke_organization_member",
    organizationId: organization.id,
    membershipId: teamMembership.membershipId,
  });
  assert.equal(revokeOrganizationMemberResponse.status, 200);
  const teamAfterRevocationResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, { headers: teamHeaders }), runtimeEnv, ctx);
  assert.equal(teamAfterRevocationResponse.status, 200);
  const teamAfterRevocation = await teamAfterRevocationResponse.json();
  assert.deepEqual(teamAfterRevocation.organizations, []);
  assert.deepEqual(teamAfterRevocation.profiles, []);
  assert.deepEqual(teamAfterRevocation.notifications, []);
  const teamCaseAfterRevocationResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case?caseId=${caseId}`, { headers: teamHeaders }), runtimeEnv, ctx);
  assert.equal(teamCaseAfterRevocationResponse.status, 403);

  const firstInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    sectionKey: "immediate",
    answers: { danger_now: "no", safe_contact: "yes", preferred_language: "dari", contact_details: "" },
    advance: true,
    complete: false,
  });
  assert.equal(firstInterviewResponse.status, 200);
  const firstInterviewCase = await firstInterviewResponse.json();
  assert.equal(firstInterviewCase.interview.templateKey, "negative_decision");
  assert.equal(firstInterviewCase.interview.status, "draft");
  assert.equal(firstInterviewCase.interview.currentSection, "decision_delivery");

  const invalidInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    sectionKey: "decision_delivery",
    answers: { invented_question: "yes" },
    advance: false,
    complete: false,
  });
  assert.equal(invalidInterviewResponse.status, 400);

  const oversizedInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    sectionKey: "decision_delivery",
    answers: { decision_received: "yes", decision_authority: "x".repeat(100_000) },
    advance: false,
    complete: false,
  });
  assert.equal(oversizedInterviewResponse.status, 413);

  for (const interviewStep of [
    { sectionKey: "decision_delivery", answers: { decision_received: "unknown" } },
    { sectionKey: "previous_procedure", answers: {} },
    { sectionKey: "protection_story", answers: { return_risk: "Ryzyko indywidualne wymaga weryfikacji.", persecution_events: "Opis zdarzeń testowych." } },
  ]) {
    const stepResponse = await post("/api/portal/case", {
      action: "save_interview",
      caseId,
      ...interviewStep,
      advance: true,
      complete: false,
    });
    assert.equal(stepResponse.status, 200);
  }
  const completedInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    sectionKey: "evidence_support",
    answers: { documents_available: "", new_evidence: "", lawyer_or_helper: "", help_needed: "Przygotowanie materiału do odwołania." },
    advance: true,
    complete: true,
  });
  assert.equal(completedInterviewResponse.status, 200);
  const completedInterviewCase = await completedInterviewResponse.json();
  assert.equal(completedInterviewCase.interview.status, "completed");
  assert.equal(completedInterviewCase.interview.missingKeys.length, 0);
  assert.ok(completedInterviewCase.interview.nextStepKeys.includes("lawyer_review"));
  assert.ok(completedInterviewCase.events.some((event) => event.title === "system.interview_completed"));
  assert.ok(completedInterviewCase.events.some((event) => event.title === "system.interview_plan_created"));
  assert.equal(completedInterviewCase.interview.workPlan.tasks.length, 4);
  assert.equal(completedInterviewCase.interview.workPlan.requirementKeys.length, 5);
  assert.equal(completedInterviewCase.tasks.filter((task) => task.sourceKey?.startsWith("interview.")).length, 4);
  assert.equal(completedInterviewCase.requirements.length, 5);

  const repeatedCompletedInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    sectionKey: "evidence_support",
    answers: { documents_available: "", new_evidence: "", lawyer_or_helper: "", help_needed: "Przygotowanie materiału do odwołania." },
    advance: true,
    complete: true,
  });
  assert.equal(repeatedCompletedInterviewResponse.status, 200);
  const repeatedCompletedInterviewCase = await repeatedCompletedInterviewResponse.json();
  assert.equal(repeatedCompletedInterviewCase.tasks.length, 4);
  assert.equal(repeatedCompletedInterviewCase.requirements.length, 5);
  assert.equal(repeatedCompletedInterviewCase.events.filter((event) => event.title === "system.interview_plan_created").length, 1);
  const interviewPageResponse = await worker.fetch(new Request(`${appOrigin}/konto/sprawa/${caseId}`, { headers: baseHeaders }), runtimeEnv, ctx);
  assert.equal(interviewPageResponse.status, 200);
  const interviewPageHtml = await interviewPageResponse.text();
  assert.match(interviewPageHtml, /Wywiad został uporządkowany/);
  assert.match(interviewPageHtml, /Plan pracy został utworzony/);

  const taskResponse = await post("/api/portal/case", {
    action: "add_task",
    caseId,
    title: "Uzyskać pełną decyzję i kopertę",
    dueDate: "2026-08-03",
  });
  assert.equal(taskResponse.status, 200);
  const caseDetail = await taskResponse.json();
  assert.equal(caseDetail.profile.fullName, "Osoba Testowa");
  assert.equal(caseDetail.openTaskCount, 5);
  assert.ok(caseDetail.tasks.some((task) => task.title === "Uzyskać pełną decyzję i kopertę"));
  assert.equal(caseDetail.requirements.length, 5);

  const reminderResponse = await post("/api/portal/case", {
    action: "add_reminder",
    caseId,
    title: "Sprawdzić odpowiedź urzędu",
    remindOn: "2026-08-04",
  });
  assert.equal(reminderResponse.status, 200);
  const withReminder = await reminderResponse.json();
  assert.equal(withReminder.reminders.length, 1);
  assert.equal(withReminder.reminders[0].title, "Sprawdzić odpowiedź urzędu");

  const rejectedDeadlineResponse = await post("/api/portal/case", {
    action: "verify_deadline",
    caseId,
    deadlineDate: "2026-08-20",
    deadlineBasis: "Pouczenie w pełnej decyzji i potwierdzenie odbioru.",
    deadlineSource: "instruction",
    confirmed: false,
  });
  assert.equal(rejectedDeadlineResponse.status, 400);

  const verifiedDeadlineResponse = await post("/api/portal/case", {
    action: "verify_deadline",
    caseId,
    deadlineDate: "2026-08-20",
    deadlineBasis: "Pouczenie w pełnej decyzji i potwierdzenie odbioru.",
    deadlineSource: "instruction",
    confirmed: true,
  });
  assert.equal(verifiedDeadlineResponse.status, 200);
  const withVerifiedDeadline = await verifiedDeadlineResponse.json();
  assert.equal(withVerifiedDeadline.deadlineStatus, "verified");
  assert.equal(withVerifiedDeadline.deadlineDate, "2026-08-20");
  assert.equal(withVerifiedDeadline.deadlineSource, "instruction");
  assert.ok(withVerifiedDeadline.deadlineVerifiedAt);
  assert.equal(withVerifiedDeadline.deadlineVerifiedByName, "Koordynator Testowy");
  assert.equal(withVerifiedDeadline.reminders.filter((reminder) => reminder.sourceKey?.startsWith("deadline.auto.")).length, 5);
  assert.ok(withVerifiedDeadline.events.some((event) => event.title === "system.deadline_verified"));

  const repeatedDeadlineResponse = await post("/api/portal/case", {
    action: "verify_deadline",
    caseId,
    deadlineDate: "2026-08-20",
    deadlineBasis: "Pouczenie w pełnej decyzji i potwierdzenie odbioru.",
    deadlineSource: "instruction",
    confirmed: true,
  });
  assert.equal(repeatedDeadlineResponse.status, 200);
  const repeatedDeadline = await repeatedDeadlineResponse.json();
  assert.equal(repeatedDeadline.reminders.length, 6);
  assert.equal(repeatedDeadline.events.filter((event) => event.title === "system.deadline_verified").length, 1);

  const editedDeadlineResponse = await post("/api/portal/case", {
    action: "update_case",
    caseId,
    title: "Pilne odwołanie",
    status: "new",
    priority: "critical",
    deadlineDate: "2026-08-21",
    deadlineBasis: "Nowa robocza data do ponownego sprawdzenia.",
    institution: "Urząd do Spraw Cudzoziemców",
    caseNumber: "DPU-TEST",
    summary: "Test przepływu sprawy.",
  });
  assert.equal(editedDeadlineResponse.status, 200);
  const editedDeadline = await editedDeadlineResponse.json();
  assert.equal(editedDeadline.deadlineStatus, "unverified");
  assert.equal(editedDeadline.deadlineVerifiedAt, null);
  assert.equal(editedDeadline.reminders.filter((reminder) => reminder.sourceKey?.startsWith("deadline.auto.") && reminder.status === "active").length, 0);
  assert.ok(editedDeadline.events.some((event) => event.title === "system.deadline_unverified"));
  const deadlinePageResponse = await worker.fetch(new Request(`${appOrigin}/konto/sprawa/${caseId}`, { headers: baseHeaders }), runtimeEnv, ctx);
  assert.equal(deadlinePageResponse.status, 200);
  assert.match(await deadlinePageResponse.text(), /Najpierw źródło, potem odliczanie/);

  const documentForm = new FormData();
  documentForm.set("caseId", caseId);
  documentForm.set("category", "decision");
  documentForm.set("requirementId", caseDetail.requirements[0].id);
  documentForm.set("note", "Pełna decyzja testowa");
  documentForm.set("document", new File(["%PDF-1.7\nAzylGo test\n%%EOF"], "decyzja.pdf", { type: "text/plain" }));
  const documentResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case/document`, {
    method: "POST",
    headers: { ...baseHeaders, origin: appOrigin, "sec-fetch-site": "same-origin" },
    body: documentForm,
  }), runtimeEnv, ctx);
  assert.equal(documentResponse.status, 200);
  const withDocument = await documentResponse.json();
  assert.equal(withDocument.documents.length, 1);
  assert.equal(withDocument.documents[0].contentType, "application/pdf");
  assert.equal(withDocument.requirements.find((requirement) => requirement.id === caseDetail.requirements[0].id)?.status, "received");

  const documentId = withDocument.documents[0].id;
  const analysisResponse = await post("/api/portal/case/document/analysis", { documentId });
  assert.equal(analysisResponse.status, 200);
  const withAnalysis = await analysisResponse.json();
  assert.equal(withAnalysis.documents[0].analysis.status, "needs_review");
  assert.equal(withAnalysis.documents[0].analysis.detectedType, "negative_decision");
  assert.equal(withAnalysis.documents[0].analysis.authority, "Urząd do Spraw Cudzoziemców");
  assert.equal(withAnalysis.documents[0].analysis.importantDates[0].date, "2026-08-01");
  assert.match(withAnalysis.documents[0].analysis.textPreview, /DECYZJA/);

  const recognizedTextResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case/document/analysis?documentId=${documentId}`, {
    headers: baseHeaders,
  }), runtimeEnv, ctx);
  assert.equal(recognizedTextResponse.status, 200);
  assert.equal(recognizedTextResponse.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.match(await recognizedTextResponse.text(), /Urząd do Spraw Cudzoziemców/);

  const eventResponse = await post("/api/portal/case", {
    action: "add_event",
    caseId,
    eventType: "contact",
    title: "Rozmowa z osobą",
    description: "Potwierdzono datę odbioru decyzji.",
    occurredOn: "2026-08-02",
  });
  assert.equal(eventResponse.status, 200);
  const withEvent = await eventResponse.json();
  assert.ok(withEvent.events.some((event) => event.title === "Rozmowa z osobą"));

  const helper = await registerAndSignIn({
    name: "Pomocnik Testowy",
    email: "pomocnik@example.org",
    password: "Another-Correct-AzylGo-2026!",
    role: "helper",
  });
  const accessResponse = await post("/api/portal", {
    action: "add_code",
    profileId,
    accountCode: helper.dashboard.representative.accountCode,
  });
  assert.equal(accessResponse.status, 200);
  const pendingDashboard = await accessResponse.json();
  assert.equal(pendingDashboard.pendingGrants.length, 1);

  const authorizationForm = new FormData();
  authorizationForm.set("grantId", pendingDashboard.pendingGrants[0].id);
  authorizationForm.set("authorization", new File(["%PDF-1.7\nSigned authorization\n%%EOF"], "upowaznienie.pdf", { type: "application/pdf" }));
  const authorizationResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/authorization`, {
    method: "POST",
    headers: { ...baseHeaders, origin: appOrigin, "sec-fetch-site": "same-origin" },
    body: authorizationForm,
  }), runtimeEnv, ctx);
  assert.equal(authorizationResponse.status, 200, await authorizationResponse.text());

  const helperDashboardResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, {
    headers: { cookie: helper.cookie, host: "app.azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(helperDashboardResponse.status, 200);
  const helperDashboard = await helperDashboardResponse.json();
  assert.equal(helperDashboard.profiles.length, 1);
  assert.equal(helperDashboard.profiles[0].accessRole, "representative");
  assert.equal(helperDashboard.profiles[0].cases.length, 1);
  assert.deepEqual(helperDashboard.profiles[0].emailAccess, []);
  assert.deepEqual(helperDashboard.profiles[0].representativeAccess, []);

  const helperCaseResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case?caseId=${caseId}`, {
    headers: { cookie: helper.cookie, host: "app.azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(helperCaseResponse.status, 200);
  const helperCase = await helperCaseResponse.json();
  assert.equal(helperCase.documents.length, 1);
  const helperDocumentId = helperCase.documents[0].id;
  const downloadResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case/document?documentId=${helperDocumentId}`, {
    headers: { cookie: helper.cookie, host: "app.azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(downloadResponse.status, 200);
  assert.equal(downloadResponse.headers.get("content-type"), "application/pdf");
  assert.match(downloadResponse.headers.get("content-disposition") ?? "", /attachment/);
  assert.match(await downloadResponse.text(), /^%PDF-1\.7/);

  assert.ok(helperDashboard.notifications.some((notification) => notification.caseId === caseId));
  const revokeHelperResponse = await post("/api/portal", {
    action: "revoke_access",
    profileId,
    accessId: pendingDashboard.pendingGrants[0].id,
    accessType: "code",
  });
  assert.equal(revokeHelperResponse.status, 200);
  const revokedHelperDashboardResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, {
    headers: { cookie: helper.cookie, host: "app.azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(revokedHelperDashboardResponse.status, 200);
  const revokedHelperDashboard = await revokedHelperDashboardResponse.json();
  assert.equal(revokedHelperDashboard.profiles.length, 0);
  assert.deepEqual(revokedHelperDashboard.notifications, []);
  const revokedHelperCaseResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case?caseId=${caseId}`, {
    headers: { cookie: helper.cookie, host: "app.azylgo.pl" },
  }), runtimeEnv, ctx);
  assert.equal(revokedHelperCaseResponse.status, 403);

  const applicant = await registerAndSignIn({
    name: "Wnioskodawca Testowy",
    email: "wnioskodawca@example.org",
    password: "Applicant-Correct-AzylGo-2026!",
    role: "applicant",
  });
  assert.equal(applicant.dashboard.account.mode, "self");
  assert.equal(applicant.dashboard.representative, null);
  assert.equal(applicant.dashboard.canCreateProfiles, true);

  const applicantHeaders = { cookie: applicant.cookie, host: "app.azylgo.pl" };
  const applicantPost = (path, body) => worker.fetch(new Request(`${appOrigin}${path}`, {
    method: "POST",
    headers: { ...applicantHeaders, "content-type": "application/json", origin: appOrigin, "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  }), runtimeEnv, ctx);
  const forbiddenApplicantOrganizationResponse = await applicantPost("/api/portal", {
    action: "create_organization",
    name: "Niedozwolony zespół",
    kind: "other",
  });
  assert.equal(forbiddenApplicantOrganizationResponse.status, 403);
  const ownProfileResponse = await applicantPost("/api/portal", {
    action: "create_profile",
    fullName: "Wnioskodawca Testowy",
    birthDate: "1992-04-03",
    nationality: "Testowa",
    identifierKind: "TZTC",
    identifierValue: "SELF-001",
    currentLocation: "at_liberty",
    protectionStatus: "not_in_procedure",
  });
  assert.equal(ownProfileResponse.status, 200);
  const ownDashboard = await ownProfileResponse.json();
  assert.equal(ownDashboard.profiles.length, 1);
  assert.equal(ownDashboard.canCreateProfiles, false);
  const ownPageResponse = await worker.fetch(new Request(`${appOrigin}/konto`, {
    headers: { ...applicantHeaders, accept: "text/html" },
  }), runtimeEnv, ctx);
  assert.equal(ownPageResponse.status, 200);
  const ownPageHtml = await ownPageResponse.text();
  assert.match(ownPageHtml, /Wczytujemy zapisane odpowiedzi/i);
  assert.doesNotMatch(ownPageHtml, /Centrum powiadomień|Dzienna kolejka działań|Własna sprawa/i);
  assert.doesNotMatch(ownPageHtml, /Twój account code|Załóż profil osoby/i);

  const secondProfileResponse = await applicantPost("/api/portal", {
    action: "create_profile",
    fullName: "Inna Osoba",
    birthDate: "1991-01-02",
    nationality: "Testowa",
    identifierKind: "TZTC",
    identifierValue: "OTHER-002",
    currentLocation: "at_liberty",
    protectionStatus: "in_procedure",
  });
  assert.equal(secondProfileResponse.status, 403);
  assert.deepEqual(await secondProfileResponse.json(), { error: "Konto osobiste może mieć tylko jeden własny profil." });

  const switchModeResponse = await applicantPost("/api/portal/onboarding", { role: "helper" });
  assert.equal(switchModeResponse.status, 409);

  const applicantRepresentative = await globalThis.__AZYLGO_TEST_ENV__.DB.prepare(
    `SELECT r.id FROM representative_profiles r
     JOIN accounts a ON a.id = r.account_id WHERE a.email = 'wnioskodawca@example.org'`,
  ).first();
  await globalThis.__AZYLGO_TEST_ENV__.DB.prepare(
    `INSERT INTO profile_access_grants
     (id, profile_id, representative_id, granted_by_account_id, status)
     VALUES ('forced-self-grant', ?, ?, (SELECT id FROM accounts WHERE email = 'koordynator@example.org'), 'active')`,
  ).bind(profileId, applicantRepresentative.id).run();
  const restrictedDashboardResponse = await worker.fetch(new Request(`${appOrigin}/api/portal`, { headers: applicantHeaders }), runtimeEnv, ctx);
  assert.equal(restrictedDashboardResponse.status, 200);
  const restrictedDashboard = await restrictedDashboardResponse.json();
  assert.equal(restrictedDashboard.profiles.length, 1);
  assert.equal(restrictedDashboard.profiles[0].identifierValue, "SELF-001");
  const restrictedCaseResponse = await worker.fetch(new Request(`${appOrigin}/api/portal/case?caseId=${caseId}`, { headers: applicantHeaders }), runtimeEnv, ctx);
  assert.equal(restrictedCaseResponse.status, 403);

  const auditRows = await globalThis.__AZYLGO_TEST_ENV__.DB.prepare("SELECT action FROM audit_events ORDER BY created_at, rowid").all();
  assert.deepEqual(auditRows.results.map((row) => row.action), [
    "account.role_added",
    "profile.created",
    "profile.created",
    "profile.context_updated",
    "case.created",
    "case.created",
    "case.created",
    "case.created",
    "case.created",
    "profile.intake_submitted",
    "profile.intake_submitted",
    "case.interview_saved",
    "case.created",
    "account.role_added",
    "organization.created",
    "organization.member_added",
    "organization.profile_added",
    "organization.case_unassigned",
    "organization.case_assigned",
    "organization.case_assigned",
    "organization.member_revoked",
    "case.interview_saved",
    "case.interview_saved",
    "case.interview_saved",
    "case.interview_saved",
    "case.interview_completed",
    "case.interview_completed",
    "case.task_added",
    "case.reminder_added",
    "case.deadline_verified",
    "case.updated",
    "case.document_uploaded",
    "case.document_analysis_started",
    "case.document_analyzed",
    "case.event_added",
    "account.role_added",
    "access.code_pending",
    "access.code_activated",
    "access.code_revoked",
    "account.role_added",
    "profile.created",
  ]);
});


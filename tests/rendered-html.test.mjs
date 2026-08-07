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
  assert.equal(ready.headers.get("x-azylgo-release"), "v1.17.5");
  assert.deepEqual(await ready.json(), { status: "ok", service: "azylgo", release: "v1.17.5" });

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
    assert.ok(["www.gov.pl", "bip.brpo.gov.pl", "dziennikustaw.gov.pl"].includes(url.hostname));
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
  assert.match(html, /<meta[^>]+name=["']azylgo-release["'][^>]+content=["']v1\.17\.5["']/i);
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
  assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie");
});

test("protects the address and payment document generator", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("protected-tools-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  for (const path of ["/sprawa/pieniadze", "/sprawa/pismo-ogolne"]) {
    const response = await worker.fetch(
      new Request(`https://app.azylgo.pl${path}`, { headers: { accept: "text/html" } }),
      { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
      { waitUntil() {}, passThroughOnException() {} },
    );
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie");
  }
});

test("protects the detention urgent module", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("detention-protected-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/sprawa/detencja", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie");
});

test("protects the urgent negative-decision module", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("negative-protected-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/sprawa/negatywna-decyzja", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie");
});

test("protects the full complex-situation dispatcher", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("complex-protected-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/sprawa/kompleksowa", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie");
});

test("renders the Polish practical-help hub", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("help-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/pomoc", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /Co zrobić teraz, zanim problem urośnie/i);
  assert.match(html, /Nie mam gdzie spać dzisiaj/i);
  assert.match(html, /Nie mam jedzenia lub pieniędzy/i);
});

test("renders open registration and sign-in pages", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("auth-pages-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  for (const path of ["/rejestracja", "/logowanie"]) {
    const response = await worker.fetch(
      new Request(`https://app.azylgo.pl${path}`, { headers: { accept: "text/html" } }),
      { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
      { waitUntil() {}, passThroughOnException() {} },
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  }
});

test("protects the general Polish letter generator", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("letter-protected-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/sprawa/pismo-ogolne", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://app.azylgo.pl/logowanie");
});

test("ignores spoofed identity headers and offers real account authentication", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("spoof-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/konto", {
      headers: {
        accept: "text/html",
        "x-azylgo-user-id": "spoofed-user",
        "x-azylgo-user-email": "spoofed@example.invalid",
      },
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /spoofed@example\.invalid/);
  assert.match(html, /Zaloguj się, aby otworzyć swoje sprawy/i);
});

test("rejects unauthenticated account API access before touching D1", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("api-auth-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  let touchedDatabase = false;
  const database = {
    prepare() {
      touchedDatabase = true;
      throw new Error("Database should not be touched for unauthenticated requests");
    },
  };
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://app.azylgo.pl" },
      body: JSON.stringify({ action: "create_profile" }),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: database },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 401);
  assert.equal(touchedDatabase, false);
});

test("rejects cross-origin account mutations", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("api-origin-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
      body: JSON.stringify({ action: "mark_all_notifications_read" }),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 403);
});

test("requires authentication before parsing authorization uploads", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("authorization-auth-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/authorization", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=incomplete", origin: "https://app.azylgo.pl" },
      body: "not-a-valid-multipart-body",
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 401);
});

test("requires authentication before parsing or downloading case documents", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("document-auth-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const upload = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/case/document", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=incomplete", origin: "https://app.azylgo.pl" },
      body: "not-a-valid-multipart-body",
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(upload.status, 401);
  const download = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/case/document?documentId=12345678", {
      headers: { accept: "application/pdf" },
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(download.status, 401);
});

test("rejects unsigned requests to the internal document-analysis channel", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("analysis-auth-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("https://app.azylgo.pl/api/internal/document-analysis", {
      method: "POST",
      headers: { "content-type": "application/pdf" },
      body: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 404);
});

test("keeps case details and case API closed on the public Worker host", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("case-surface-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const page = await worker.fetch(
    new Request("https://azylgo.pl/konto/sprawa/12345678", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(page.status, 404);
  const api = await worker.fetch(
    new Request("https://azylgo.pl/api/portal/case?caseId=12345678", { headers: { accept: "application/json" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(api.status, 404);
});

async function readMigrations() {
  const migrationDirectory = new URL("../drizzle/", import.meta.url);
  const entries = await readdir(migrationDirectory, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && /^\d{4}_.+\.sql$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  return Promise.all(files.map(async (file) => ({
    file,
    sql: await readFile(new URL(file, migrationDirectory), "utf8"),
  })));
}

async function createSqliteDb() {
  const migrations = await readMigrations();
  const script = [
    "PRAGMA foreign_keys = ON;",
    ...migrations.map(({ file, sql }) => `-- ${file}\n${sql.replaceAll("--> statement-breakpoint", "\n")}`),
  ].join("\n");
  return openDatabase(script);
}

function createD1(database) {
  function statement(sql) {
    let params = [];
    return {
      bind(...values) {
        params = values;
        return this;
      },
      async first() {
        return database.first(sql, params);
      },
      async all() {
        return { results: database.all(sql, params) };
      },
      async run() {
        const result = database.run(sql, params);
        return { meta: { changes: result.changes ?? 0 } };
      },
    };
  }
  return {
    prepare: statement,
    async batch(statements) {
      return database.transaction(() => statements.map((entry) => entry.run()));
    },
  };
}

async function createPortalTestWorker(label) {
  const database = await createSqliteDb();
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("portal-test", `${label}-${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  const bucketObjects = new Map();
  const bucket = {
    async put(key, value) { bucketObjects.set(key, value); },
    async get(key) {
      if (!bucketObjects.has(key)) return null;
      const value = bucketObjects.get(key);
      const body = typeof value === "string" ? value : value.stream?.() ?? value;
      return {
        body,
        async arrayBuffer() {
          if (typeof value === "string") return new TextEncoder().encode(value).buffer;
          if (value instanceof ArrayBuffer) return value;
          if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
          return value.arrayBuffer();
        },
      };
    },
    async delete(keyOrKeys) {
      const keys = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
      for (const key of keys) bucketObjects.delete(key);
    },
  };
  return { database, worker, bucket, bucketObjects };
}

async function seedAuth(database, { authUserId, email, name, role = "applicant" }) {
  const now = new Date().toISOString();
  const accountId = `acct-${authUserId}`;
  const sessionId = `session-${authUserId}`;
  const token = `token-${authUserId}`;
  database.run(
    "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
    [authUserId, name, email, 1, now, now],
  );
  database.run(
    "INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, ipAddress, userAgent, userId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [sessionId, new Date(Date.now() + 86_400_000).toISOString(), token, now, now, "127.0.0.1", "test", authUserId],
  );
  database.run(
    "INSERT INTO accounts (id, auth_user_id, email, display_name) VALUES (?, ?, ?, ?)",
    [accountId, authUserId, email, name],
  );
  database.run(
    "INSERT INTO account_roles (id, account_id, role, source) VALUES (?, ?, ?, 'self')",
    [crypto.randomUUID(), accountId, role],
  );
  return { accountId, token };
}

function cookieHeader(token) {
  return `better-auth.session_token=${token}`;
}

test("applies the full D1 migration chain, backfills cases and stores module results", async () => {
  const database = await createSqliteDb();
  const tables = database.all("SELECT name FROM sqlite_master WHERE type='table'").map((row) => row.name);
  for (const table of [
    "portal_cases", "case_tasks", "case_documents", "case_document_requirements", "case_reminders", "case_events", "case_module_results",
    "case_interviews", "profile_intakes", "profile_intake_items", "profile_problem_cases", "profile_context_history", "organizations",
    "organization_memberships", "organization_profile_access", "organization_case_assignments", "account_notifications",
  ]) assert.ok(tables.includes(table), `Missing migrated table: ${table}`);
  const columns = database.all("PRAGMA table_info(portal_cases)").map((row) => row.name);
  for (const column of ["profile_id", "assigned_to_account_id", "deadline_status", "deadline_source", "deadline_verified_at", "deadline_verified_by_account_id"]) assert.ok(columns.includes(column), `Missing portal_cases column: ${column}`);

  const now = "2026-08-02T10:00:00.000Z";
  database.run("INSERT INTO accounts (id, email, display_name) VALUES ('a1', 'owner@example.org', 'Owner')");
  database.run("INSERT INTO person_profiles (id, full_name, birth_date, nationality, identifier_kind, identifier_value, procedure_stage, created_by_account_id) VALUES ('p1', 'Osoba Testowa', '1990-01-01', 'Syria', 'TZTC', 'ABC', 'pending', 'a1')");
  database.run("INSERT INTO legacy_saved_documents (id, user_id, user_email, module_type, module_slug, title, fields_json, summary, created_at) VALUES ('legacy-1', 'a1', 'owner@example.org', 'payments', 'brak-wyplaty', 'Brak wypłaty', '{}', 'Pismo o zaległą wypłatę.', ?)", [now]);
  database.run("INSERT INTO legacy_saved_documents (id, user_id, user_email, module_type, module_slug, title, fields_json, summary, created_at) VALUES ('legacy-2', 'a1', 'owner@example.org', 'negative_decision', 'odwolanie', 'Odwołanie', '{}', 'Projekt odwołania.', ?)", [now]);
  database.run("INSERT INTO legacy_saved_documents (id, user_id, user_email, module_type, module_slug, title, fields_json, summary, created_at) VALUES ('legacy-3', 'a1', 'owner@example.org', 'other', 'notatka', 'Notatka', '{}', 'Dodatkowa informacja.', ?)", [now]);

  const migrated = await migrateLegacyCasesForAccount(createD1(database), "a1");
  assert.equal(migrated, 3);
  const cases = database.all("SELECT id, case_type, priority FROM portal_cases WHERE profile_id = 'p1' ORDER BY created_at, id");
  assert.deepEqual(cases.map((item) => item.case_type), ["negative_decision", "other", "payments"]);
  assert.equal(cases.find((item) => item.case_type === "negative_decision").priority, "urgent");
  assert.equal(database.first("SELECT COUNT(*) AS count FROM case_module_results").count, 3);
  assert.equal(database.first("SELECT COUNT(*) AS count FROM case_events WHERE event_type = 'legacy_import'").count, 3);

  const rerun = await migrateLegacyCasesForAccount(createD1(database), "a1");
  assert.equal(rerun, 0);
  assert.equal(database.first("SELECT COUNT(*) AS count FROM portal_cases").count, 3);
});

test("creates a protected profile, case, and task with D1-backed state", async () => {
  const { database, worker, bucket, bucketObjects } = await createPortalTestWorker("portal-state");
  const { accountId, token } = await seedAuth(database, {
    authUserId: "portal-user",
    email: "portal@example.org",
    name: "Koordynator Testowy",
    role: "helper",
  });
  const headers = { "content-type": "application/json", origin: "https://app.azylgo.pl", cookie: cookieHeader(token) };
  async function post(path, body) {
    return worker.fetch(
      new Request(`https://app.azylgo.pl${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
      { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: createD1(database), BUCKET: bucket, BETTER_AUTH_SECRET: "azylgo-test-secret-portal-state" },
      { waitUntil() {}, passThroughOnException() {} },
    );
  }

  const profileResponse = await post("/api/portal", {
    action: "create_profile",
    fullName: "Osoba Testowa",
    birthDate: "1992-04-15",
    nationality: "Syria",
    identifierKind: "TZTC",
    identifierValue: "TZTC-001",
    currentLocation: "at_liberty",
    protectionStatus: "in_procedure",
  });
  assert.equal(profileResponse.status, 200);
  const profileDashboard = await profileResponse.json();
  assert.equal(profileDashboard.profiles.length, 1);
  assert.equal(profileDashboard.profiles[0].currentLocation, "at_liberty");
  assert.equal(profileDashboard.profiles[0].protectionStatus, "in_procedure");
  const profileId = profileDashboard.profiles[0].id;

  const intakeResponse = await post("/api/portal", {
    action: "submit_intake",
    profileId,
    problemKeys: ["negative_decision", "payments_missing"],
    knownDeadline: "2026-08-15",
    notes: "Decyzja odebrana wczoraj. Brak wypłaty za dwa miesiące.",
  });
  assert.equal(intakeResponse.status, 200);
  const intakeDashboard = await intakeResponse.json();
  assert.equal(intakeDashboard.profiles[0].latestIntake.items.length, 2);
  assert.deepEqual(intakeDashboard.profiles[0].latestIntake.items.map((item) => item.problemKey), ["negative_decision", "payments_missing"]);
  const negativeItem = intakeDashboard.profiles[0].latestIntake.items.find((item) => item.problemKey === "negative_decision");
  const paymentItem = intakeDashboard.profiles[0].latestIntake.items.find((item) => item.problemKey === "payments_missing");
  assert.equal(negativeItem.priority, "critical");
  assert.equal(paymentItem.priority, "urgent");
  assert.notEqual(negativeItem.caseId, paymentItem.caseId);
  const caseId = negativeItem.caseId;

  const repeatedIntakeResponse = await post("/api/portal", {
    action: "submit_intake",
    profileId,
    problemKeys: ["negative_decision"],
    knownDeadline: "2026-08-15",
    notes: "Ponowne zgłoszenie tego samego problemu.",
  });
  assert.equal(repeatedIntakeResponse.status, 200);
  const repeatedDashboard = await repeatedIntakeResponse.json();
  assert.equal(repeatedDashboard.profiles[0].cases.length, 2);
  assert.equal(repeatedDashboard.profiles[0].latestIntake.items[0].reusedExisting, true);
  assert.equal(repeatedDashboard.profiles[0].latestIntake.items[0].caseId, caseId);

  const taskResponse = await post("/api/portal/case", { action: "add_task", caseId, title: "Zadzwonić do prawnika", dueDate: "2026-08-10" });
  assert.equal(taskResponse.status, 200);
  const portalCase = await taskResponse.json();
  assert.equal(portalCase.tasks.length, 1);
  assert.equal(portalCase.tasks[0].title, "Zadzwonić do prawnika");

  const interviewDraftResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    currentSection: "decision",
    answers: {
      documentComplete: "no",
      deliveryKnown: "yes",
      deliveryDate: "2026-08-03",
      representation: "self",
      counselAvailable: "yes",
    },
  });
  assert.equal(interviewDraftResponse.status, 200);
  const interviewDraft = await interviewDraftResponse.json();
  assert.equal(interviewDraft.interview.status, "draft");
  assert.equal(interviewDraft.interview.currentSection, "decision");
  assert.equal(interviewDraft.interview.answers.documentComplete, "no");
  assert.ok(interviewDraft.interview.missingKeys.includes("identityConsistent"));
  assert.ok(interviewDraft.interview.nextStepKeys.includes("interview.missing.decision.documentComplete"));

  const hiddenAnswerResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    currentSection: "decision",
    answers: { representation: "represented", counselAvailable: "yes", deliveryKnown: "no", deliveryDate: "2026-08-03" },
  });
  assert.equal(hiddenAnswerResponse.status, 200);
  const hiddenAnswer = await hiddenAnswerResponse.json();
  assert.equal(hiddenAnswer.interview.answers.deliveryKnown, "no");
  assert.equal(hiddenAnswer.interview.answers.deliveryDate, undefined);
  assert.equal(hiddenAnswer.interview.answers.counselAvailable, undefined);

  const oversizedAnswers = Object.fromEntries(Array.from({ length: 121 }, (_, index) => [`answer-${index}`, "yes"]));
  const oversizedInterviewResponse = await post("/api/portal/case", {
    action: "save_interview",
    caseId,
    currentSection: "decision",
    answers: oversizedAnswers,
  });
  assert.equal(oversizedInterviewResponse.status, 400);

  const incompleteInterviewResponse = await post("/api/portal/case", { action: "complete_interview", caseId, answers: { documentComplete: "no" } });
  assert.equal(incompleteInterviewResponse.status, 409);

  const completedInterviewResponse = await post("/api/portal/case", {
    action: "complete_interview",
    caseId,
    answers: {
      documentComplete: "no",
      deliveryKnown: "yes",
      deliveryDate: "2026-08-03",
      representation: "self",
      counselAvailable: "yes",
      appealAlreadySent: "no",
      decisionGround: "Nie uwierzono części zeznań.",
      identityConsistent: "yes",
      interpretationProblem: "no",
      interviewRecordAvailable: "no",
      newEvidence: "yes",
      refoulementRisk: "yes",
      authorityRequestedMore: "no",
      contactAvailable: "yes",
    },
  });
  assert.equal(completedInterviewResponse.status, 200);
  const completedInterview = await completedInterviewResponse.json();
  assert.equal(completedInterview.interview.status, "completed");
  assert.equal(completedInterview.interview.missingKeys.length, 0);
  assert.ok(completedInterview.interview.completedAt);
  assert.ok(completedInterview.interview.workPlan);
  assert.ok(completedInterview.interview.workPlan.taskKeys.includes("negative.contact_lawyer"));
  assert.ok(completedInterview.interview.workPlan.taskKeys.includes("negative.confirm_delivery"));
  assert.ok(completedInterview.interview.workPlan.documentKeys.includes("negative.complete_decision"));
  assert.ok(completedInterview.interview.workPlan.documentKeys.includes("negative.new_evidence"));
  assert.equal(completedInterview.tasks.filter((task) => task.sourceKey?.startsWith("interview.task.")).length, completedInterview.interview.workPlan.taskKeys.length);
  assert.equal(completedInterview.requirements.filter((item) => item.templateKey?.startsWith("interview.document.")).length, completedInterview.interview.workPlan.documentKeys.length);
  assert.ok(completedInterview.events.some((event) => event.title === "system.interview_plan_created"));

  const repeatedCompletedInterviewResponse = await post("/api/portal/case", {
    action: "complete_interview",
    caseId,
    answers: completedInterview.interview.answers,
  });
  assert.equal(repeatedCompletedInterviewResponse.status, 200);
  const repeatedCompletedInterview = await repeatedCompletedInterviewResponse.json();
  assert.equal(repeatedCompletedInterview.tasks.filter((task) => task.sourceKey?.startsWith("interview.task.")).length, completedInterview.interview.workPlan.taskKeys.length);
  assert.equal(repeatedCompletedInterview.requirements.filter((item) => item.templateKey?.startsWith("interview.document.")).length, completedInterview.interview.workPlan.documentKeys.length);
  assert.equal(repeatedCompletedInterview.events.filter((event) => event.title === "system.interview_plan_created").length, 1);

  const updatedInterviewResponse = await post("/api/portal/case", {
    action: "complete_interview",
    caseId,
    answers: { ...completedInterview.interview.answers, interpretationProblem: "yes", interpretationDetails: "Tłumacz skracał odpowiedzi." },
  });
  assert.equal(updatedInterviewResponse.status, 200);
  const updatedInterview = await updatedInterviewResponse.json();
  assert.ok(updatedInterview.interview.workPlan.taskKeys.includes("negative.describe_interpretation"));
  assert.ok(updatedInterview.tasks.some((task) => task.sourceKey === "interview.task.negative.describe_interpretation"));

  const moduleResponse = await post("/api/portal/case", { action: "save_module_result", caseId, moduleType: "negative_decision", title: "Projekt odwołania", summary: "Roboczy szkic." });
  assert.equal(moduleResponse.status, 200);
  const withModule = await moduleResponse.json();
  assert.equal(withModule.moduleResults.length, 1);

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
    title: "Odwołanie od decyzji",
    status: "active",
    priority: "critical",
    deadlineDate: "2026-08-22",
    deadlineBasis: "Data robocza po nowym piśmie.",
    institution: "UdSC",
    caseNumber: "ABC.123",
    summary: "Pilna sprawa.",
  });
  assert.equal(editedDeadlineResponse.status, 200);
  const editedDeadline = await editedDeadlineResponse.json();
  assert.equal(editedDeadline.deadlineStatus, "unverified");
  assert.equal(editedDeadline.reminders.filter((reminder) => reminder.status === "active" && reminder.sourceKey?.startsWith("deadline.auto.")).length, 0);
  assert.ok(editedDeadline.events.some((event) => event.title === "system.deadline_unverified"));

  const updateResponse = await post("/api/portal/case", {
    action: "update_case",
    caseId,
    title: "Odwołanie od decyzji",
    status: "active",
    priority: "urgent",
    deadlineDate: "2026-08-15",
    deadlineBasis: "Data odbioru decyzji wymaga potwierdzenia.",
    institution: "Urząd do Spraw Cudzoziemców",
    caseNumber: "UDSC.123",
    summary: "Pilna sprawa.",
  });
  assert.equal(updateResponse.status, 200);
  const updated = await updateResponse.json();
  assert.equal(updated.title, "Odwołanie od decyzji");
  assert.equal(updated.deadlineDate, "2026-08-15");
  assert.equal(updated.deadlineStatus, "unverified");
  assert.equal(updated.assignedToName, "Koordynator Testowy");

  const secondProfileResponse = await post("/api/portal", {
    action: "create_profile",
    fullName: "Druga Osoba",
    birthDate: "1990-01-01",
    nationality: "Afganistan",
    identifierKind: "NONE",
    identifierValue: "",
    currentLocation: "detained",
    protectionStatus: "not_in_procedure",
  });
  assert.equal(secondProfileResponse.status, 200);
  const secondDashboard = await secondProfileResponse.json();
  const secondProfileId = secondDashboard.profiles.find((profile) => profile.fullName === "Druga Osoba").id;
  const secondCaseResponse = await post("/api/portal", {
    action: "create_case",
    profileId: secondProfileId,
    caseType: "other",
    title: "Druga sprawa",
    priority: "normal",
    deadlineDate: "",
    deadlineBasis: "",
    institution: "",
    caseNumber: "",
    summary: "",
  });
  assert.equal(secondCaseResponse.status, 200);
  const secondCaseId = (await secondCaseResponse.json()).profiles.find((profile) => profile.id === secondProfileId).cases[0].id;
  const crossProfileTaskResponse = await post("/api/portal/case", { action: "add_task", caseId: secondCaseId, title: "Zły profil", dueDate: "2026-08-10" });
  assert.equal(crossProfileTaskResponse.status, 200);
  const secondCase = await crossProfileTaskResponse.json();
  assert.equal(secondCase.profile.id, secondProfileId);
  assert.equal(secondCase.tasks.length, 1);
  assert.equal(secondCase.tasks[0].title, "Zły profil");
  assert.equal(database.first("SELECT COUNT(*) AS count FROM case_tasks WHERE case_id = ?", [caseId]).count, updated.tasks.length);
  assert.equal(database.first("SELECT COUNT(*) AS count FROM case_tasks WHERE case_id = ?", [secondCaseId]).count, 1);

  const documentBody = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0x45, 0x4f, 0x46]);
  const documentForm = new FormData();
  documentForm.set("caseId", caseId);
  documentForm.set("category", "decision");
  documentForm.set("note", "Pełna decyzja");
  documentForm.set("document", new File([documentBody], "decyzja.pdf", { type: "image/png" }));
  const documentResponse = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/case/document", {
      method: "POST",
      headers: { origin: "https://app.azylgo.pl", cookie: cookieHeader(token) },
      body: documentForm,
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: createD1(database), BUCKET: bucket, BETTER_AUTH_SECRET: "azylgo-test-secret-portal-state" },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(documentResponse.status, 200);
  const withDocument = await documentResponse.json();
  assert.equal(withDocument.documents.length, 1);
  assert.equal(withDocument.documents[0].contentType, "application/pdf");
  assert.equal(withDocument.documents[0].originalFilename, "decyzja.pdf");
  assert.equal(withDocument.requirements[0].status, "missing");
  assert.equal(bucketObjects.size, 1);

  const analysisResponse = await post("/api/portal/case/document/analysis", {
    documentId: withDocument.documents[0].id,
  });
  assert.equal(analysisResponse.status, 503);
  const unavailableAnalysisCase = await post("/api/portal/case", { action: "get_case", caseId });
  assert.equal(unavailableAnalysisCase.status, 200);
  const withUnavailableAnalysis = await unavailableAnalysisCase.json();
  assert.equal(withUnavailableAnalysis.documents[0].analysis.status, "unavailable");
  assert.equal(withUnavailableAnalysis.documents[0].analysis.failureReason, "Analiza jest chwilowo niedostępna. Spróbuj ponownie później.");

  const invalidForm = new FormData();
  invalidForm.set("caseId", caseId);
  invalidForm.set("category", "decision");
  invalidForm.set("document", new File(["not-a-real-pdf"], "falszywy.pdf", { type: "application/pdf" }));
  const invalidDocumentResponse = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/case/document", { method: "POST", headers: { origin: "https://app.azylgo.pl", cookie: cookieHeader(token) }, body: invalidForm }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: createD1(database), BUCKET: bucket, BETTER_AUTH_SECRET: "azylgo-test-secret-portal-state" },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(invalidDocumentResponse.status, 415);
  assert.equal(bucketObjects.size, 1);

  const contentResponse = await worker.fetch(
    new Request(`https://app.azylgo.pl/api/portal/case/document?documentId=${withDocument.documents[0].id}`, { headers: { cookie: cookieHeader(token) } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: createD1(database), BUCKET: bucket, BETTER_AUTH_SECRET: "azylgo-test-secret-portal-state" },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(contentResponse.status, 200);
  assert.equal(contentResponse.headers.get("content-type"), "application/pdf");
  assert.match(contentResponse.headers.get("content-disposition"), /decyzja\.pdf/);
  assert.match(contentResponse.headers.get("content-security-policy"), /sandbox/);
  assert.equal(new Uint8Array(await contentResponse.arrayBuffer())[0], 0x25);

  const requirementId = withDocument.requirements[0].id;
  const documentFormWithRequirement = new FormData();
  documentFormWithRequirement.set("caseId", caseId);
  documentFormWithRequirement.set("category", "decision");
  documentFormWithRequirement.set("requirementId", requirementId);
  documentFormWithRequirement.set("document", new File([documentBody], "druga-decyzja.pdf", { type: "application/pdf" }));
  const documentRequirementResponse = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/case/document", { method: "POST", headers: { origin: "https://app.azylgo.pl", cookie: cookieHeader(token) }, body: documentFormWithRequirement }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: createD1(database), BUCKET: bucket, BETTER_AUTH_SECRET: "azylgo-test-secret-portal-state" },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(documentRequirementResponse.status, 200);
  const satisfied = await documentRequirementResponse.json();
  assert.equal(satisfied.requirements[0].status, "received");
  assert.equal(satisfied.requirements[0].documentId, satisfied.documents[0].id);

  const oversizedCasePayload = { action: "update_case", caseId, title: "x".repeat(100_000) };
  const oversizedCaseResponse = await post("/api/portal/case", oversizedCasePayload);
  assert.equal(oversizedCaseResponse.status, 413);

  const notificationDashboardResponse = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal", { headers: { cookie: cookieHeader(token) } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }), DB: createD1(database), BUCKET: bucket, BETTER_AUTH_SECRET: "azylgo-test-secret-portal-state" },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(notificationDashboardResponse.status, 200);
  const notificationDashboard = await notificationDashboardResponse.json();
  assert.ok(notificationDashboard.dailyQueue.today.some((item) => item.id === caseId));
  assert.ok(notificationDashboard.notifications.some((item) => item.caseId === caseId && item.kind === "task_due"));
  assert.ok(notificationDashboard.notifications.some((item) => item.caseId === caseId && item.kind === "deadline_unverified"));
  assert.equal(notificationDashboard.unreadNotificationCount, notificationDashboard.notifications.filter((item) => !item.readAt).length);

  const notificationId = notificationDashboard.notifications.find((item) => item.caseId === caseId).id;
  const markNotificationResponse = await post("/api/portal", { action: "mark_notification_read", notificationId });
  assert.equal(markNotificationResponse.status, 200);
  const markedNotificationDashboard = await markNotificationResponse.json();
  assert.ok(markedNotificationDashboard.notifications.find((item) => item.id === notificationId).readAt);

  const markAllResponse = await post("/api/portal", { action: "mark_all_notifications_read" });
  assert.equal(markAllResponse.status, 200);
  assert.equal((await markAllResponse.json()).unreadNotificationCount, 0);

  const missingProfileResponse = await post("/api/portal", {
    action: "create_case",
    profileId: "missing-profile",
    caseType: "other",
    title: "Nie istnieje",
    priority: "normal",
    deadlineDate: "",
    deadlineBasis: "",
    institution: "",
    caseNumber: "",
    summary: "",
  });
  assert.equal(missingProfileResponse.status, 403);

  assert.ok(database.first("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'case.created'").count >= 2);
  assert.ok(database.first("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'case.document_uploaded'").count >= 2);
  assert.ok(database.first("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'case.interview_completed'").count >= 1);
  assert.ok(database.first("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'case.interview_plan_created'").count >= 1);
  assert.ok(database.first("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'case.deadline_verified'").count >= 1);
  assert.ok(database.first("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'case.deadline_unverified'").count >= 1);
});

import assert from "node:assert/strict";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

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
  assert.match(await response.text(), developmentPreviewMeta);
});

test("renders the Navigator alpha route with its privacy promise", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("navigator-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/navigator", {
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
  const html = await response.text();
  assert.match(html, /Navigator alpha/i);
  assert.match(html, /Bez zapisywania danych/i);
  assert.match(html, /Nie przyszły pieniądze/i);
});

test("renders the address and payment document generator", async () => {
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

  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Zmień adres i wyjaśnij brak wypłaty/i);
  assert.match(html, /Dane nie opuszczają tej strony/i);
  assert.match(html, /dwa pisma/i);
});

test("renders the detention urgent module", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("detention-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/sprawa/detencja"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Jestem w detencji/i);
});

test("renders the urgent negative-decision module", async () => {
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

  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Negatywna decyzja/i);
  assert.match(html, /Dane nie opuszczają tej strony/i);
  assert.match(html, /Termin może już biec/i);
});

test("renders the full complex-situation dispatcher", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("complex-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/sprawa/kompleksowa"),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Mam kilka problemów naraz/i);
  assert.match(html, /Dane zostają w tej przeglądarce/i);
  assert.match(html, /plan według pilności/i);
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

test("renders the general Polish letter generator", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("letter-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/sprawa/pismo-ogolne"),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Przygotuj proste pismo do organu/i);
  assert.match(html, /Nie używaj tego formularza zamiast odwołania/i);
  assert.match(html, /Wpisane dane pozostają w pamięci tej strony/i);
});

test("keeps the account portal closed on the public Worker host", async () => {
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
  assert.match(html, /Konto AzylGo jest w zamkniętej wersji pilotażowej/i);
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
  assert.deepEqual(await response.json(), { error: "Zaloguj się w bezpiecznej wersji pilotażowej." });
});

test("rejects cross-origin account mutations", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("account-csrf-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/api/portal", {
      method: "POST",
      headers: {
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
  assert.deepEqual(await response.json(), { error: "Zaloguj się w bezpiecznej wersji pilotażowej." });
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
  globalThis.__AZYLGO_TEST_ENV__ = await mf.getBindings();

  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("case-integration-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const runtimeEnv = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const baseHeaders = {
    host: "pilot.chatgpt.site",
    "oai-authenticated-user-email": "koordynator@example.org",
    "oai-authenticated-user-full-name": "Koordynator%20Testowy",
    "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
  };
  const post = (path, body) => worker.fetch(new Request(`https://pilot.chatgpt.site${path}`, {
    method: "POST",
    headers: { ...baseHeaders, "content-type": "application/json", origin: "https://pilot.chatgpt.site", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  }), runtimeEnv, ctx);

  const profileResponse = await post("/api/portal", {
    action: "create_profile",
    fullName: "Osoba Testowa",
    birthDate: "1990-05-12",
    nationality: "Testowa",
    identifierKind: "TZTC",
    identifierValue: "TEST-123",
    procedureStage: "pending",
  });
  assert.equal(profileResponse.status, 200);
  const withProfile = await profileResponse.json();
  assert.equal(withProfile.profiles.length, 1);
  assert.equal(withProfile.workQueue.length, 0);
  assert.match(withProfile.representative.accountCode, /^AG-R-(?:[2-9A-HJ-NP-Z]{5}-){4}[2-9A-HJ-NP-Z]{5}$/);

  const profileId = withProfile.profiles[0].id;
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
  assert.equal(withCase.workQueue.length, 1);
  assert.equal(withCase.workQueue[0].title, "Pilne odwołanie");

  const caseId = withCase.workQueue[0].id;
  const taskResponse = await post("/api/portal/case", {
    action: "add_task",
    caseId,
    title: "Uzyskać pełną decyzję i kopertę",
    dueDate: "2026-08-03",
  });
  assert.equal(taskResponse.status, 200);
  const caseDetail = await taskResponse.json();
  assert.equal(caseDetail.profile.fullName, "Osoba Testowa");
  assert.equal(caseDetail.openTaskCount, 1);
  assert.equal(caseDetail.tasks[0].title, "Uzyskać pełną decyzję i kopertę");

  const accessResponse = await post("/api/portal", {
    action: "add_email",
    profileId,
    email: "pomocnik@example.org",
    role: "helper",
  });
  assert.equal(accessResponse.status, 200);
  const helperDashboardResponse = await worker.fetch(new Request("https://pilot.chatgpt.site/api/portal", {
    headers: { host: "pilot.chatgpt.site", "oai-authenticated-user-email": "pomocnik@example.org" },
  }), runtimeEnv, ctx);
  assert.equal(helperDashboardResponse.status, 200);
  const helperDashboard = await helperDashboardResponse.json();
  assert.equal(helperDashboard.profiles.length, 1);
  assert.equal(helperDashboard.profiles[0].accessRole, "helper");
  assert.equal(helperDashboard.profiles[0].cases.length, 1);
  assert.deepEqual(helperDashboard.profiles[0].emailAccess, []);
  assert.deepEqual(helperDashboard.profiles[0].representativeAccess, []);

  const auditRows = await globalThis.__AZYLGO_TEST_ENV__.DB.prepare("SELECT action FROM audit_events ORDER BY created_at, rowid").all();
  assert.deepEqual(auditRows.results.map((row) => row.action), ["profile.created", "case.created", "case.task_added", "access.email_added"]);
});

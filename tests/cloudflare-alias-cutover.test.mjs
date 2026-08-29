import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  ALIAS_HOSTNAMES,
  APPROVED_STRICT_TRANSPORT_SECURITY_POLICIES,
  CANONICAL_HOSTNAME,
  CANONICAL_WORKER_NAME,
  REQUIRED_REDIRECT_HEADERS,
  RETIRED_SITES_CNAME,
  RETIRED_WORKER_SERVICES,
  classifyAliasSnapshot,
  cutoverCanonicalAliases,
  discoverCanonicalRoutes,
  verifyAliasRedirect,
} from "../scripts/cutover-cloudflare-aliases.mjs";

const accountId = "1".repeat(32);
const zoneId = "2".repeat(32);
const buildSha = "3".repeat(40);
const appDomainId = "4".repeat(40);
const wwwDomainId = "5".repeat(40);
const sitesRecordId = "6".repeat(32);
const appWorkerDnsRecordId = "7".repeat(32);
const wwwWorkerDnsRecordId = "8".repeat(32);

function domain(hostname, service, id = appDomainId) {
  return {
    id,
    hostname,
    service,
    zone_id: zoneId,
    zone_name: CANONICAL_HOSTNAME,
  };
}

function workerCustomDomainDnsRecord(hostname, overrides = {}) {
  const normalizedHostname = hostname.replace(/\.$/, "");
  const domainId = (
    normalizedHostname === "www.azylgo.pl" ? wwwDomainId : appDomainId
  );
  const recordId = (
    normalizedHostname === "www.azylgo.pl" ? wwwWorkerDnsRecordId : appWorkerDnsRecordId
  );
  return {
    id: recordId,
    name: hostname,
    type: "AAAA",
    content: "100::",
    proxied: true,
    ttl: 1,
    meta: { origin_worker_id: domainId, read_only: true },
    ...overrides,
  };
}

function retiredSitesRecord(hostname = "www.azylgo.pl", overrides = {}) {
  return {
    id: sitesRecordId,
    name: hostname,
    type: "CNAME",
    content: "custom-domains.chatgpt.site.",
    ttl: 1,
    proxied: true,
    ...overrides,
  };
}

function jsonResponse(result, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, result }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("alias policy is pinned to the canonical host and two known retired services", () => {
  assert.equal(CANONICAL_HOSTNAME, "azylgo.pl");
  assert.equal(CANONICAL_WORKER_NAME, "azylgo");
  assert.deepEqual(ALIAS_HOSTNAMES, ["app.azylgo.pl", "www.azylgo.pl"]);
  assert.deepEqual(RETIRED_WORKER_SERVICES, [
    "azylgo-app-sites-proxy",
    "panasiuk95--azylgo-app",
  ]);
  assert.equal(RETIRED_SITES_CNAME, "custom-domains.chatgpt.site");
  assert.deepEqual(APPROVED_STRICT_TRANSPORT_SECURITY_POLICIES, [
    "max-age=31536000; includeSubDomains",
    "max-age=15552000; includeSubDomains; preload",
  ]);
});

test("pure preflight recognizes only canonical, retired Worker, retired Sites CNAME and open states", () => {
  assert.deepEqual(classifyAliasSnapshot({
    hostname: "app.azylgo.pl",
    domains: [domain("app.azylgo.pl", CANONICAL_WORKER_NAME)],
    dnsRecords: [workerCustomDomainDnsRecord("app.azylgo.pl.")],
    zoneId,
  }), {
    hostname: "app.azylgo.pl",
    state: "canonical_worker",
    service: CANONICAL_WORKER_NAME,
    domainId: appDomainId,
  });
  assert.equal(classifyAliasSnapshot({
    hostname: "app.azylgo.pl",
    domains: [domain("app.azylgo.pl", RETIRED_WORKER_SERVICES[0])],
    dnsRecords: [workerCustomDomainDnsRecord("app.azylgo.pl")],
    zoneId,
  }).state, "retired_worker");
  assert.equal(classifyAliasSnapshot({
    hostname: "app.azylgo.pl",
    domains: [domain("app.azylgo.pl", CANONICAL_WORKER_NAME)],
    dnsRecords: [workerCustomDomainDnsRecord("app.azylgo.pl", { meta: undefined })],
    zoneId,
  }).state, "canonical_worker");
  assert.deepEqual(classifyAliasSnapshot({
    hostname: "www.azylgo.pl",
    dnsRecords: [retiredSitesRecord("www.azylgo.pl.", {
      content: "CUSTOM-DOMAINS.CHATGPT.SITE.",
    })],
    zoneId,
  }), {
    hostname: "www.azylgo.pl",
    state: "retired_sites_cname",
    dnsRecordId: sitesRecordId,
    dnsRestore: {
      type: "CNAME",
      name: "www.azylgo.pl",
      content: RETIRED_SITES_CNAME,
      ttl: 1,
      proxied: true,
    },
  });
  assert.deepEqual(classifyAliasSnapshot({
    hostname: "www.azylgo.pl",
    zoneId,
  }), { hostname: "www.azylgo.pl", state: "open" });
});

test("pure preflight fails closed on unknown Worker, DNS, duplicate ownership and out-of-scope names", () => {
  assert.throws(() => classifyAliasSnapshot({
    hostname: "app.azylgo.pl",
    domains: [domain("app.azylgo.pl", "unknown-worker")],
    zoneId,
  }), /unknown Worker service/);
  assert.throws(() => classifyAliasSnapshot({
    hostname: "app.azylgo.pl",
    domains: [
      domain("app.azylgo.pl", RETIRED_WORKER_SERVICES[0]),
      domain("app.azylgo.pl", CANONICAL_WORKER_NAME, wwwDomainId),
    ],
    zoneId,
  }), /duplicate Worker custom domains/);
  assert.throws(() => classifyAliasSnapshot({
    hostname: "app.azylgo.pl",
    domains: [domain("app.azylgo.pl", CANONICAL_WORKER_NAME)],
    dnsRecords: [{
      id: sitesRecordId,
      name: "app.azylgo.pl",
      type: "TXT",
      content: "unexpected-coexisting-record",
    }],
    zoneId,
  }), /unknown DNS record alongside its Worker custom domain/);
  for (const dnsRecords of [
    [{
      id: appDomainId,
      name: "app.azylgo.pl",
      type: "A",
      content: "192.0.2.1",
      proxied: true,
    }],
    [workerCustomDomainDnsRecord("app.azylgo.pl", { proxied: false })],
    [workerCustomDomainDnsRecord("app.azylgo.pl", { content: "2001:db8::1" })],
    [workerCustomDomainDnsRecord("app.azylgo.pl", {
      type: "CNAME",
      content: "other.example",
    })],
    [workerCustomDomainDnsRecord("app.azylgo.pl", { id: "invalid-dns-record-id" })],
    [workerCustomDomainDnsRecord("app.azylgo.pl", {
      meta: { origin_worker_id: "8".repeat(32), read_only: true },
    })],
    [workerCustomDomainDnsRecord("app.azylgo.pl", {
      meta: { origin_worker_id: appDomainId, read_only: false },
    })],
    [
      workerCustomDomainDnsRecord("app.azylgo.pl"),
      {
        id: "8".repeat(32),
        name: "app.azylgo.pl",
        type: "TXT",
        content: "unexpected-extra-record",
      },
    ],
  ]) {
    assert.throws(() => classifyAliasSnapshot({
      hostname: "app.azylgo.pl",
      domains: [domain("app.azylgo.pl", CANONICAL_WORKER_NAME)],
      dnsRecords,
      zoneId,
    }), /unknown DNS record alongside its Worker custom domain/);
  }
  for (const record of [
    { id: sitesRecordId, name: "www.azylgo.pl", type: "CNAME", content: "other.example" },
    { id: sitesRecordId, name: "www.azylgo.pl", type: "A", content: "192.0.2.1" },
    { id: sitesRecordId, name: "www.azylgo.pl", type: "TXT", content: "unknown" },
    workerCustomDomainDnsRecord("www.azylgo.pl"),
    {
      id: wwwDomainId,
      name: "www.azylgo.pl",
      type: "AAAA",
      content: "100::",
      proxied: true,
    },
  ]) {
    assert.throws(() => classifyAliasSnapshot({
      hostname: "www.azylgo.pl",
      dnsRecords: [record],
      zoneId,
    }), /unknown DNS record/);
  }
  for (const hostname of ["azylgo.pl", "admin.azylgo.pl", "poczta.azylgo.pl", "podroz.azylgo.pl"] ) {
    assert.throws(() => classifyAliasSnapshot({ hostname, zoneId }), /outside the two approved aliases/);
  }
});

test("route discovery preserves only aliases already attached to the canonical Worker", async () => {
  const requested = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    requested.push(`${init.method || "GET"} ${url.pathname}?${url.searchParams}`);
    const hostname = url.searchParams.get("hostname");
    if (url.pathname.endsWith("/workers/domains") && hostname === "app.azylgo.pl") {
      return jsonResponse([domain("app.azylgo.pl", CANONICAL_WORKER_NAME)]);
    }
    if (url.pathname.endsWith("/workers/domains") && hostname === "www.azylgo.pl") {
      return jsonResponse([]);
    }
    if (
      url.pathname.endsWith("/dns_records")
      && ["app.azylgo.pl", "www.azylgo.pl"].includes(url.searchParams.get("name"))
    ) {
      return jsonResponse(url.searchParams.get("name") === "app.azylgo.pl"
        ? [workerCustomDomainDnsRecord("app.azylgo.pl")]
        : []);
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  assert.deepEqual(await discoverCanonicalRoutes({
    token: "test-token",
    accountId,
    zoneId,
    fetchImpl,
  }), [
    { pattern: "azylgo.pl", custom_domain: true },
    { pattern: "app.azylgo.pl", custom_domain: true },
  ]);
  assert.equal(requested.some((request) => /(?:poczta|podroz|admin|auth)\.azylgo\.pl/.test(request)), false);
  assert.equal(requested.some((request) => /dns_records.*name=azylgo\.pl(?:&|$)/.test(request)), false);
  const workerDomainRequests = requested.filter((request) => request.includes("/workers/domains?"));
  assert.equal(workerDomainRequests.length, 2);
  assert.ok(workerDomainRequests.every((request) => (
    /\/workers\/domains\?hostname=(?:app|www)\.azylgo\.pl$/.test(request)
  )));
  assert.doesNotMatch(workerDomainRequests.join("\n"), /zone_id|per_page/);
  const dnsRequests = requested.filter((request) => request.includes("/dns_records?"));
  assert.equal(dnsRequests.length, 2);
  assert.ok(dnsRequests.every((request) => /name=(?:app|www)\.azylgo\.pl/.test(request)));
});

test("cutover retries a managed DNS-first propagation race while attaching both aliases", async () => {
  const domains = new Map([
    ["app.azylgo.pl", [domain("app.azylgo.pl", RETIRED_WORKER_SERVICES[0])]],
    ["www.azylgo.pl", []],
  ]);
  const records = new Map([
    ["app.azylgo.pl", [workerCustomDomainDnsRecord("app.azylgo.pl")]],
    ["www.azylgo.pl", [retiredSitesRecord()]],
  ]);
  const mutations = [];
  let pendingAppDomain;
  let preflightCompleted = false;
  let retries = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const hostname = url.searchParams.get("hostname");
    const dnsName = url.searchParams.get("name");
    if (method === "GET" && url.pathname.endsWith("/workers/domains")) {
      if (hostname === "app.azylgo.pl" && pendingAppDomain) {
        const attached = pendingAppDomain;
        pendingAppDomain = undefined;
        domains.set(hostname, [attached]);
        return jsonResponse([]);
      }
      if (hostname === "www.azylgo.pl") preflightCompleted = true;
      return jsonResponse(domains.get(hostname) || []);
    }
    if (method === "GET" && url.pathname.endsWith("/dns_records")) {
      return jsonResponse(records.get(dnsName) || []);
    }
    assert.equal(preflightCompleted, true, "no mutation may happen before both aliases pass preflight");
    if (method === "DELETE" && url.pathname.endsWith(`/workers/domains/${appDomainId}`)) {
      mutations.push(`detach:${appDomainId}`);
      domains.set("app.azylgo.pl", []);
      records.set("app.azylgo.pl", []);
      return jsonResponse(null);
    }
    if (method === "DELETE" && url.pathname.endsWith(`/dns_records/${sitesRecordId}`)) {
      mutations.push(`delete-cname:${sitesRecordId}`);
      records.set("www.azylgo.pl", []);
      return jsonResponse(null);
    }
    if (method === "PUT" && url.pathname.endsWith("/workers/domains")) {
      const body = JSON.parse(init.body);
      assert.deepEqual(body, {
        hostname: body.hostname,
        service: CANONICAL_WORKER_NAME,
        zone_id: zoneId,
      });
      const id = body.hostname === "app.azylgo.pl" ? appDomainId : wwwDomainId;
      const attached = domain(body.hostname, CANONICAL_WORKER_NAME, id);
      records.set(body.hostname, [workerCustomDomainDnsRecord(body.hostname)]);
      if (body.hostname === "app.azylgo.pl") {
        pendingAppDomain = attached;
      } else {
        domains.set(body.hostname, [attached]);
      }
      mutations.push(`attach:${body.hostname}`);
      return jsonResponse(attached);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };
  const verifiedRedirects = [];
  const result = await cutoverCanonicalAliases({
    token: "test-token",
    accountId,
    zoneId,
    expectedBuildSha: buildSha,
    fetchImpl,
    sleepImpl: async () => { retries += 1; },
    attempts: 2,
    delayMs: 0,
    verifyApex: async (options) => ({ ...options, status: "ok" }),
    verifyRedirect: async ({ hostname }) => {
      verifiedRedirects.push(hostname);
      return { hostname, verified: true };
    },
  });

  assert.deepEqual(mutations, [
    `detach:${appDomainId}`,
    "attach:app.azylgo.pl",
    `delete-cname:${sitesRecordId}`,
    "attach:www.azylgo.pl",
  ]);
  assert.deepEqual(verifiedRedirects, ALIAS_HOSTNAMES);
  assert.deepEqual(result.domains, ALIAS_HOSTNAMES.map((hostname) => ({
    hostname,
    state: "canonical_worker",
    service: CANONICAL_WORKER_NAME,
  })));
  assert.equal(result.canonical.buildSha, buildSha);
  assert.equal(retries, 1);
});

test("failed canonical attach restores the saved retired Worker before touching the next alias", async () => {
  const domains = new Map([
    ["app.azylgo.pl", [domain("app.azylgo.pl", RETIRED_WORKER_SERVICES[0])]],
    ["www.azylgo.pl", []],
  ]);
  const records = new Map([
    ["app.azylgo.pl", []],
    ["www.azylgo.pl", [retiredSitesRecord()]],
  ]);
  const mutations = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const hostname = url.searchParams.get("hostname");
    const dnsName = url.searchParams.get("name");
    if (method === "GET" && url.pathname.endsWith("/workers/domains")) {
      return jsonResponse(domains.get(hostname) || []);
    }
    if (method === "GET" && url.pathname.endsWith("/dns_records")) {
      return jsonResponse(records.get(dnsName) || []);
    }
    if (method === "DELETE" && url.pathname.endsWith(`/workers/domains/${appDomainId}`)) {
      mutations.push("detach-retired-app");
      domains.set("app.azylgo.pl", []);
      return jsonResponse(null);
    }
    if (method === "PUT" && url.pathname.endsWith("/workers/domains")) {
      const body = JSON.parse(init.body);
      mutations.push(`attach:${body.hostname}:${body.service}`);
      if (body.service === CANONICAL_WORKER_NAME) {
        return jsonResponse(null, 403);
      }
      const restored = domain(body.hostname, body.service, appDomainId);
      domains.set(body.hostname, [restored]);
      return jsonResponse(restored);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  await assert.rejects(() => cutoverCanonicalAliases({
    token: "test-token",
    accountId,
    zoneId,
    expectedBuildSha: buildSha,
    fetchImpl,
    sleepImpl: async () => {},
    attempts: 2,
    delayMs: 0,
    verifyApex: async () => ({ status: "ok" }),
    verifyRedirect: async () => ({ verified: true }),
  }), /saved alias target was restored/);

  assert.deepEqual(mutations, [
    "detach-retired-app",
    `attach:app.azylgo.pl:${CANONICAL_WORKER_NAME}`,
    `attach:app.azylgo.pl:${RETIRED_WORKER_SERVICES[0]}`,
  ]);
  assert.equal(domains.get("app.azylgo.pl")[0].service, RETIRED_WORKER_SERVICES[0]);
  assert.deepEqual(records.get("www.azylgo.pl"), [retiredSitesRecord()]);
});

test("failed redirect verification restores the exact retired CNAME and preserves the completed alias", async () => {
  const originalCname = retiredSitesRecord("www.azylgo.pl", {
    ttl: 300,
    proxied: false,
    comment: "retired Sites rollback",
    tags: ["owner:azylgo"],
    settings: { flatten_cname: true },
  });
  const domains = new Map([
    ["app.azylgo.pl", [domain("app.azylgo.pl", CANONICAL_WORKER_NAME, appDomainId)]],
    ["www.azylgo.pl", []],
  ]);
  const records = new Map([
    ["app.azylgo.pl", [workerCustomDomainDnsRecord("app.azylgo.pl")]],
    ["www.azylgo.pl", [originalCname]],
  ]);
  const mutations = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const hostname = url.searchParams.get("hostname");
    const dnsName = url.searchParams.get("name");
    if (method === "GET" && url.pathname.endsWith("/workers/domains")) {
      return jsonResponse(domains.get(hostname) || []);
    }
    if (method === "GET" && url.pathname.endsWith("/dns_records")) {
      return jsonResponse(records.get(dnsName) || []);
    }
    if (method === "DELETE" && url.pathname.endsWith(`/dns_records/${sitesRecordId}`)) {
      mutations.push("delete-retired-cname");
      records.set("www.azylgo.pl", []);
      return jsonResponse(null);
    }
    if (method === "PUT" && url.pathname.endsWith("/workers/domains")) {
      const body = JSON.parse(init.body);
      const attached = domain(body.hostname, body.service, wwwDomainId);
      domains.set(body.hostname, [attached]);
      records.set(body.hostname, [workerCustomDomainDnsRecord(body.hostname)]);
      mutations.push(`attach:${body.hostname}:${body.service}`);
      return jsonResponse(attached);
    }
    if (method === "DELETE" && url.pathname.endsWith(`/workers/domains/${wwwDomainId}`)) {
      mutations.push("detach-created-canonical-www");
      domains.set("www.azylgo.pl", []);
      records.set("www.azylgo.pl", []);
      return jsonResponse(null);
    }
    if (method === "POST" && url.pathname.endsWith("/dns_records")) {
      const body = JSON.parse(init.body);
      mutations.push("restore-retired-cname");
      assert.deepEqual(body, {
        type: "CNAME",
        name: "www.azylgo.pl",
        content: RETIRED_SITES_CNAME,
        ttl: 300,
        proxied: false,
        comment: "retired Sites rollback",
        tags: ["owner:azylgo"],
        settings: { flatten_cname: true },
      });
      records.set("www.azylgo.pl", [{ id: sitesRecordId, ...body }]);
      return jsonResponse({ id: sitesRecordId, ...body });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  await assert.rejects(() => cutoverCanonicalAliases({
    token: "test-token",
    accountId,
    zoneId,
    expectedBuildSha: buildSha,
    fetchImpl,
    sleepImpl: async () => {},
    attempts: 2,
    delayMs: 0,
    verifyApex: async () => ({ status: "ok" }),
    verifyRedirect: async ({ hostname }) => {
      if (hostname === "www.azylgo.pl") throw new Error("redirect mismatch");
      return { hostname, verified: true };
    },
  }), /saved alias target was restored/);

  assert.deepEqual(mutations, [
    "delete-retired-cname",
    `attach:www.azylgo.pl:${CANONICAL_WORKER_NAME}`,
    "detach-created-canonical-www",
    "restore-retired-cname",
  ]);
  assert.equal(domains.get("app.azylgo.pl")[0].service, CANONICAL_WORKER_NAME);
  assert.deepEqual(records.get("www.azylgo.pl")[0], { id: sitesRecordId, ...originalCname, name: "www.azylgo.pl", content: RETIRED_SITES_CNAME });
});

test("redirect verification checks GET and POST 308, exact Location and security headers", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    requests.push({ url: url.href, method: init.method, body: init.body });
    const location = new URL(url.href);
    location.hostname = CANONICAL_HOSTNAME;
    return new Response(null, {
      status: 308,
      headers: { location: location.href, ...REQUIRED_REDIRECT_HEADERS },
    });
  };
  const result = await verifyAliasRedirect({
    hostname: "app.azylgo.pl",
    fetchImpl,
    attempts: 1,
    delayMs: 0,
  });
  assert.deepEqual(requests.map((request) => request.method), ["GET", "POST"]);
  assert.equal(requests[0].body, undefined);
  assert.equal(requests[1].body, "azylgo-alias-cutover");
  assert.ok(requests.every((request) => request.url.includes("source=alias-cutover")));
  assert.deepEqual(result.probes.map((probe) => probe.status), [308, 308]);
  assert.equal(
    result.securityHeaders["strict-transport-security"],
    "max-age=31536000; includeSubDomains",
  );
});

test("redirect verification accepts the exact effective Cloudflare zone HSTS policy", async () => {
  const fetchImpl = async (input) => {
    const location = new URL(input);
    location.hostname = CANONICAL_HOSTNAME;
    return new Response(null, {
      status: 308,
      headers: {
        location: location.href,
        ...REQUIRED_REDIRECT_HEADERS,
        "strict-transport-security": "max-age=15552000; includeSubDomains; preload",
      },
    });
  };

  const result = await verifyAliasRedirect({
    hostname: "app.azylgo.pl",
    fetchImpl,
    attempts: 1,
    delayMs: 0,
  });

  assert.deepEqual(result.probes.map((probe) => probe.status), [308, 308]);
});

test("redirect verification rejects weaker HSTS and preserves the exact final cause", async () => {
  const fetchImpl = async (input) => {
    const location = new URL(input);
    location.hostname = CANONICAL_HOSTNAME;
    return new Response(null, {
      status: 308,
      headers: {
        location: location.href,
        ...REQUIRED_REDIRECT_HEADERS,
        "strict-transport-security": "max-age=15552000; includeSubDomains",
      },
    });
  };
  let failure;

  await assert.rejects(
    () => verifyAliasRedirect({
      hostname: "app.azylgo.pl",
      fetchImpl,
      attempts: 1,
      delayMs: 0,
    }),
    (error) => {
      failure = error;
      return true;
    },
  );

  assert.match(failure.message, /unexpected strict-transport-security/);
  assert.match(failure.message, /max-age=15552000; includeSubDomains; preload/);
  assert.match(failure.cause?.message, /unexpected strict-transport-security/);
});

test("redirect verification keeps non-HSTS headers exact", async () => {
  const fetchImpl = async (input) => {
    const location = new URL(input);
    location.hostname = CANONICAL_HOSTNAME;
    return new Response(null, {
      status: 308,
      headers: {
        location: location.href,
        ...REQUIRED_REDIRECT_HEADERS,
        "cache-control": "no-store",
      },
    });
  };

  await assert.rejects(
    () => verifyAliasRedirect({
      hostname: "app.azylgo.pl",
      fetchImpl,
      attempts: 1,
      delayMs: 0,
    }),
    /unexpected cache-control "no-store"/,
  );
});

test("the single production workflow makes alias cutover mandatory and isolates it from apex rollback", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /push:\s+branches:\s+- main/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /inputs:\s+cutover_aliases|inputs\.cutover_aliases/);
  assert.doesNotMatch(workflow, /--preserve-config-routes/);
  assert.match(workflow, /node scripts\/prepare-cloudflare-route-free-config\.mjs/);
  assert.match(workflow, /dist\/server\/wrangler-deploy\.json/);
  assert.match(workflow, /^  cutover_aliases:\s*$/m);
  assert.match(workflow, /needs: deploy/);
  assert.match(workflow, /node scripts\/cutover-cloudflare-aliases\.mjs/);
  assert.match(workflow, /AZYLGO_EXPECTED_BUILD_SHA: \$\{\{ github\.sha \}\}/);
  const deployJob = workflow.indexOf("  deploy:");
  const rollback = workflow.indexOf("Roll back Worker code after failed deployment verification");
  const aliasJob = workflow.indexOf("  cutover_aliases:", workflow.indexOf("jobs:"));
  assert.ok(deployJob >= 0 && rollback > deployJob && aliasJob > rollback);
  assert.doesNotMatch(workflow.slice(aliasJob), /wrangler rollback|d1 migrations|d1 time-travel/);
  assert.match(workflow, /^  publish_result:\s*$/m);
  assert.match(workflow, /needs:\s+- deploy\s+- cutover_aliases/);
  assert.match(workflow, /DEPLOY_RESULT: \$\{\{ needs\.deploy\.result \}\}/);
  assert.match(workflow, /ALIAS_RESULT: \$\{\{ needs\.cutover_aliases\.result \}\}/);
  assert.match(workflow, /DEPLOY_RESULT.*success.*ALIAS_RESULT.*success/);
  assert.match(workflow, /--arg context "azylgo\/production-apex"/);
  assert.match(workflow, /--arg context "azylgo\/production"/);
});

test("cutover source has no mutation path for root mail or unrelated subdomains", async () => {
  const source = await readFile(
    new URL("../scripts/cutover-cloudflare-aliases.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /workers\/domains\/\$\{encodeURIComponent\(requireDomainId\(domainId\)\)\}/);
  assert.match(source, /dns_records\/\$\{encodeURIComponent\(requireCloudflareId\(dnsRecordId/);
  assert.match(source, /state === "retired_worker"/);
  assert.match(source, /state === "retired_sites_cname"/);
  assert.doesNotMatch(source, /dns_records\/batch|purge|delete zone/);
  assert.match(source, /"azylgo\.pl MX\/TXT"/);
  assert.match(source, /"poczta\.azylgo\.pl"/);
  assert.match(source, /"podroz\.azylgo\.pl"/);
});

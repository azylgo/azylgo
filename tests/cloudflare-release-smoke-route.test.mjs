import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  cleanupCloudflareReleaseSmokeRoute,
  main,
  onlyExpectedProtectedRootRoutingErrors,
  prepareCloudflareReleaseSmokeRoute,
  protectedRootRoutingErrorsIssue,
  releaseSmokeRouteExitCode,
  releaseSmokeRuleName,
  ReleaseSmokeRouteError,
  ROUTING_SUBDOMAIN_RETRY_EXIT_CODE,
  rootRoutingDkimReady,
  routingSubdomainDnsIssue,
  routingSubdomainDnsReady,
  safeErrorPayload,
  snapshotProtectedRootMailDns,
} from "../scripts/manage-cloudflare-release-smoke-route.mjs";

const ZONE_ID = "b".repeat(32);
const TOKEN = "mock-release-smoke-routing-token";
const RECIPIENT = "rs1-zik0zj-a1b2c3d4-0123456789abcdef-0123456789abcdef01234567@smoke.auth.azylgo.pl";
const WORKER_NAME = "azylgo";
const RULE_ID = "c".repeat(32);
const RULE_ID_TWO = "d".repeat(32);
const RULE_ID_THREE = "e".repeat(32);
const RULE_ID_FOUR = "f".repeat(32);
const EXPIRED_RECIPIENT = "rs1-abc123-b1b2c3d4-1123456789abcdef-1123456789abcdef01234567@smoke.auth.azylgo.pl";
const FUTURE_RECIPIENT = "rs1-zik0zj-c1b2c3d4-2123456789abcdef-2123456789abcdef01234567@smoke.auth.azylgo.pl";
const RULES_PATH = `/zones/${ZONE_ID}/email/routing/rules`;
const DNS_PATH = `/zones/${ZONE_ID}/dns_records`;
const ROUTING_DNS_PATH = `/zones/${ZONE_ID}/email/routing/dns`;

const ENV = Object.freeze({
  CLOUDFLARE_ZONE_ID: ZONE_ID,
  CLOUDFLARE_API_TOKEN: TOKEN,
  AZYLGO_RELEASE_SMOKE_RECIPIENT: RECIPIENT,
  CLOUDFLARE_RELEASE_SMOKE_WORKER: WORKER_NAME,
});

const ROOT_MAIL_RECORDS = Object.freeze([
  { type: "MX", name: "azylgo.pl", content: "mail.protonmail.ch.", priority: 10 },
  { type: "MX", name: "azylgo.pl", content: "mailsec.protonmail.ch", priority: 20 },
  { type: "TXT", name: "azylgo.pl", content: "v=spf1 include:_spf.protonmail.ch ~all" },
  { type: "CNAME", name: "protonmail._domainkey.azylgo.pl", content: "protonmail.domainkey.example." },
  { type: "TXT", name: "_dmarc.azylgo.pl", content: "v=DMARC1; p=quarantine" },
  { type: "TXT", name: "azylgo.pl", content: "protonmail-verification=synthetic-proof" },
  { type: "A", name: "azylgo.pl", content: "192.0.2.10" },
].map((record, index) => ({
  id: (index + 1).toString(16).repeat(32),
  ttl: 1,
  proxied: false,
  proxiable: false,
  comment: null,
  tags: [],
  settings: {},
  ...record,
})));

const ROUTING_SUBDOMAIN_RECORDS = Object.freeze([
  { type: "MX", name: "smoke.auth.azylgo.pl", content: "route1.mx.cloudflare.net.", priority: 12 },
  { type: "MX", name: "smoke.auth.azylgo.pl", content: "route2.mx.cloudflare.net", priority: 34 },
  { type: "MX", name: "smoke.auth.azylgo.pl", content: "route3.mx.cloudflare.net", priority: 56 },
  { type: "TXT", name: "smoke.auth.azylgo.pl", content: "v=spf1 include:_spf.mx.cloudflare.net ~all" },
].map((record, index) => ({
  id: String.fromCharCode(97 + index).repeat(32),
  ttl: 1,
  proxied: false,
  ...record,
})));

const PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS = Object.freeze([
  { type: "MX", name: "azylgo.pl", content: "route1.mx.cloudflare.net.", priority: 32, ttl: 1 },
  { type: "MX", name: "azylgo.pl", content: "route2.mx.cloudflare.net", priority: 38, ttl: 1 },
  { type: "MX", name: "azylgo.pl", content: "route3.mx.cloudflare.net", priority: 94, ttl: 1 },
  { type: "TXT", name: "azylgo.pl", content: "v=spf1 include:_spf.mx.cloudflare.net ~all", ttl: 1 },
]);

const PROTECTED_ROOT_ROUTING_ERRORS = Object.freeze(
  PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS.map((missing) => ({
    code: "dns_record_missing",
    missing,
  })),
);

const CLOUDFLARE_ROUTING_DKIM_RECORD = Object.freeze({
  id: "f".repeat(32),
  type: "TXT",
  name: "cf2024-1._domainkey.azylgo.pl",
  content: '"v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDplOrMC5ETVl3r7v7KApgkQ1QmPk/5ADiFF4VqlSPkE1ZSQBOESTFAen9Oru/HpbNj3jUq1RPzdioIUxJUTkGGMHMX" "QWcQJlzSvRPB1c2k0sZ/WLi8S16TBd9aoXII6huGMiHsz48tkFnnFoNB+hVbFZoFVMJfSt6OhWT/y+cN+wIDAQAB"',
  ttl: 1,
  proxied: false,
});

const READY_ROUTING_DNS_RECORDS = Object.freeze([
  ...ROUTING_SUBDOMAIN_RECORDS,
  CLOUDFLARE_ROUTING_DKIM_RECORD,
]);

function routingRule({ id = RULE_ID, action = WORKER_NAME, enabled = true, name, recipient = RECIPIENT } = {}) {
  return {
    id,
    name: name || releaseSmokeRuleName(recipient),
    enabled,
    matchers: [{ type: "literal", field: "to", value: recipient }],
    actions: [{ type: "worker", value: [action] }],
    priority: 0,
    source: "api",
  };
}

function envelope(result, resultInfo) {
  return {
    success: true,
    errors: [],
    messages: [],
    result,
    ...(resultInfo ? { result_info: resultInfo } : {}),
  };
}

function collectionEnvelope(result) {
  return envelope(result, {
    page: 1,
    per_page: 100,
    count: result.length,
    total_count: result.length,
    total_pages: 1,
  });
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createMockFetch(steps) {
  const pending = [...steps];
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const step = pending.shift();
    assert.ok(step, `Unexpected Cloudflare request: ${String(input)}`);
    const url = new URL(String(input));
    const apiPath = url.pathname.replace(/^\/client\/v4/, "");
    const method = init.method || "GET";
    assert.equal(apiPath, step.path);
    assert.equal(method, step.method || "GET");
    assert.equal(init.headers?.authorization, `Bearer ${TOKEN}`);
    if (step.collection) {
      assert.equal(url.searchParams.get("page"), "1");
      assert.equal(url.searchParams.get("per_page"), "100");
    } else if (step.routingQuery) {
      assert.equal(url.searchParams.get("subdomain"), step.routingQuery);
      assert.deepEqual([...url.searchParams.keys()], ["subdomain"]);
    } else {
      assert.equal(url.search, "");
    }
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if ("body" in step) assert.deepEqual(body, step.body);
    else assert.equal(body, undefined);
    calls.push({ method, path: apiPath, body, subdomain: url.searchParams.get("subdomain") });
    return jsonResponse(step.response, step.status || 200);
  };
  return {
    calls,
    fetchImpl,
    assertDone() {
      assert.deepEqual(pending, []);
    },
  };
}

function dnsStep(records) {
  return { path: DNS_PATH, collection: true, response: collectionEnvelope(records) };
}

function rulesStep(rules) {
  return { path: RULES_PATH, collection: true, response: collectionEnvelope(rules) };
}

function deleteStep(id) {
  return {
    method: "DELETE",
    path: `${RULES_PATH}/${id}`,
    response: envelope({ id }),
  };
}

function ensureRoutingSubdomainStep({
  name = "smoke.auth.azylgo.pl",
  enabled = true,
  status = "ready",
} = {}) {
  return {
    method: "POST",
    path: ROUTING_DNS_PATH,
    body: { name: "smoke.auth.azylgo.pl" },
    response: envelope({ name, enabled, status }),
  };
}

function routingStatusStep(
  result = { errors: null, record: null },
  routingQuery = "smoke.auth.azylgo.pl",
) {
  return {
    path: ROUTING_DNS_PATH,
    routingQuery,
    response: envelope(result),
  };
}

test("prepare creates only the isolated routing subdomain and exact Worker rule", async () => {
  const rule = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const expectedRuleBody = {
    name: releaseSmokeRuleName(RECIPIENT),
    enabled: true,
    matchers: [{ type: "literal", field: "to", value: RECIPIENT }],
    actions: [{ type: "worker", value: [WORKER_NAME] }],
    priority: 0,
    source: "api",
  };
  const mock = createMockFetch([
    dnsStep(ROOT_MAIL_RECORDS),
    ensureRoutingSubdomainStep(),
    routingStatusStep(),
    dnsStep(readyDns),
    rulesStep([]),
    { method: "POST", path: RULES_PATH, body: expectedRuleBody, response: envelope(rule) },
    rulesStep([rule]),
    dnsStep(readyDns),
  ]);

  const result = await prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.deepEqual(result, {
    mode: "prepare",
    status: "ready",
    domain: "smoke.auth.azylgo.pl",
    subdomainState: "created_or_reconciled",
    ruleState: "created",
    expiredRoutesDeleted: 0,
    exactRecipientRouteVerified: true,
    workerTargetVerified: true,
    rootMailDnsPreserved: true,
    piiRecorded: false,
  });
  assert.doesNotMatch(JSON.stringify(result), new RegExp(RECIPIENT));
  assert.doesNotMatch(JSON.stringify(result), new RegExp(RULE_ID));
  assert.equal(mock.calls.filter((call) => call.path === DNS_PATH).every((call) => call.method === "GET"), true);
  mock.assertDone();
});

test("prepare is idempotent when the exact subdomain and route already exist", async () => {
  const rule = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep(),
    dnsStep(readyDns),
    rulesStep([rule]),
    rulesStep([rule]),
    dnsStep(readyDns),
  ]);

  const result = await prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.equal(result.subdomainState, "verified_existing");
  assert.equal(result.ruleState, "existing");
  assert.equal(mock.calls.filter((call) => call.method === "POST" && call.path === ROUTING_DNS_PATH).length, 0);
  assert.equal(mock.calls.some((call) => call.method !== "GET" && call.path === RULES_PATH), false);
  mock.assertDone();
});

test("optional empty FQDN recommendations are ready only with exact independent zone DNS", async () => {
  const rule = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  for (const fqdnResult of [
    { errors: null },
    { errors: null, record: null },
    { errors: [], record: [] },
  ]) {
    const mock = createMockFetch([
      dnsStep(readyDns),
      routingStatusStep(fqdnResult),
      dnsStep(readyDns),
      rulesStep([rule]),
      rulesStep([rule]),
      dnsStep(readyDns),
    ]);

    const result = await prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl });

    assert.equal(result.subdomainState, "verified_existing");
    assert.deepEqual(
      mock.calls
        .filter((call) => call.path === ROUTING_DNS_PATH)
        .map((call) => call.subdomain),
      ["smoke.auth.azylgo.pl"],
    );
    assert.equal(mock.calls.some((call) => call.method !== "GET" && call.path === ROUTING_DNS_PATH), false);
    mock.assertDone();
  }
});

test("empty FQDN recommendations cannot bypass incomplete independent zone DNS", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const incompleteDns = readyDns.filter((record) => record !== ROUTING_SUBDOMAIN_RECORDS[0]);
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep(),
    dnsStep(incompleteDns),
    rulesStep([]),
    rulesStep([]),
    dnsStep(incompleteDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY"
      && error.operation === "verify-zone-routing-dns",
  );
  assert.deepEqual(
    mock.calls.filter((call) => call.path === ROUTING_DNS_PATH).map((call) => call.subdomain),
    ["smoke.auth.azylgo.pl"],
  );
  assert.equal(mock.calls.some((call) => call.method === "POST"), false);
  mock.assertDone();
});

test("nonempty target recommendations keep the routing control plane unready", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  for (const recommendations of [
    ROUTING_SUBDOMAIN_RECORDS,
    ROUTING_SUBDOMAIN_RECORDS.slice(0, 1),
  ]) {
    const mock = createMockFetch([
      dnsStep(readyDns),
      routingStatusStep({ errors: null, record: recommendations }),
      rulesStep([]),
      rulesStep([]),
      dnsStep(readyDns),
    ]);

    await assert.rejects(
      prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
      (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY"
        && error.operation === "verify-routing-subdomain-needed",
    );
    assert.deepEqual(
      mock.calls
        .filter((call) => call.path === ROUTING_DNS_PATH)
        .map((call) => call.subdomain),
      ["smoke.auth.azylgo.pl"],
    );
    assert.equal(mock.calls.some((call) => call.method === "POST"), false);
    mock.assertDone();
  }
});

test("malformed FQDN routing evidence fails before any rule mutation", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  for (const malformedResult of [
    null,
    true,
    "garbage",
    [],
    { errors: null, record: {} },
    { errors: null, record: true },
    { errors: null, record: "garbage" },
  ]) {
    const mock = createMockFetch([
      dnsStep(readyDns),
      routingStatusStep(malformedResult),
      rulesStep([]),
      rulesStep([]),
      dnsStep(readyDns),
    ]);

    await assert.rejects(
      prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
      (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY"
        && error.operation === "verify-routing-result",
    );
    assert.deepEqual(
      mock.calls
        .filter((call) => call.path === ROUTING_DNS_PATH)
        .map((call) => call.subdomain),
      ["smoke.auth.azylgo.pl"],
    );
    assert.equal(mock.calls.some((call) => call.method === "POST"), false);
    mock.assertDone();
  }
});

test("malformed, missing and out-of-scope FQDN recommendations fail closed", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  for (const { result, operation } of [
    {
      result: { errors: {}, record: null },
      operation: "verify-advisories-not-array",
    },
    {
      result: { errors: null, record: null, missing: true },
      operation: "verify-routing-missing",
    },
    {
      result: {
        errors: null,
        record: [{ type: "MX", name: "foreign.example", content: "route1.mx.cloudflare.net" }],
      },
      operation: "verify-routing-scope",
    },
    {
      result: { errors: null, record: [CLOUDFLARE_ROUTING_DKIM_RECORD] },
      operation: "verify-routing-scope",
    },
    {
      result: {
        errors: null,
        record: [
          PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0],
          PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0],
        ],
      },
      operation: "verify-routing-root-recommendations",
    },
  ]) {
    const mock = createMockFetch([
      dnsStep(readyDns),
      routingStatusStep(result),
      rulesStep([]),
      rulesStep([]),
      dnsStep(readyDns),
    ]);

    await assert.rejects(
      prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
      (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY"
        && error.operation === operation,
    );
    assert.deepEqual(
      mock.calls.filter((call) => call.path === ROUTING_DNS_PATH).map((call) => call.subdomain),
      ["smoke.auth.azylgo.pl"],
    );
    assert.equal(mock.calls.some((call) => call.method === "POST"), false);
    mock.assertDone();
  }
});

test("malformed apex recommendation fields never pass record or error allowlists", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const malformedRecords = [
    { ...PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0], type: ["MX"] },
    { ...PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0], name: { value: "azylgo.pl" } },
    { ...PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0], content: 123 },
    { ...PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0], priority: "32" },
    { ...PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0], ttl: "1" },
    { ...PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[3], content: ["v=spf1 include:_spf.mx.cloudflare.net ~all"] },
  ];

  for (const malformed of malformedRecords) {
    assert.equal(
      onlyExpectedProtectedRootRoutingErrors([{ code: "missing", missing: malformed }]),
      false,
    );
    for (const result of [
      { errors: null, record: [malformed] },
      { errors: [{ code: "missing", missing: malformed }], record: null },
    ]) {
      const mock = createMockFetch([
        dnsStep(readyDns),
        routingStatusStep(result),
        rulesStep([]),
        rulesStep([]),
        dnsStep(readyDns),
      ]);

      await assert.rejects(
        prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
        (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY",
      );
      assert.deepEqual(
        mock.calls.filter((call) => call.path === ROUTING_DNS_PATH).map((call) => call.subdomain),
        ["smoke.auth.azylgo.pl"],
      );
      assert.equal(mock.calls.some((call) => call.method === "POST"), false);
      mock.assertDone();
    }
  }

  assert.equal(
    onlyExpectedProtectedRootRoutingErrors([{
      code: ["missing"],
      missing: PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0],
    }]),
    false,
  );
});

test("ready subdomain tolerates only the expected Cloudflare apex advisories while Proton stays authoritative", async () => {
  const rule = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep({
      errors: PROTECTED_ROOT_ROUTING_ERRORS,
      record: PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS,
    }),
    dnsStep(readyDns),
    rulesStep([rule]),
    rulesStep([rule]),
    dnsStep(readyDns),
  ]);

  const result = await prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.equal(result.subdomainState, "verified_existing");
  assert.equal(result.ruleState, "existing");
  assert.equal(result.rootMailDnsPreserved, true);
  assert.equal(onlyExpectedProtectedRootRoutingErrors(PROTECTED_ROOT_ROUTING_ERRORS), true);
  assert.equal(mock.calls.some((call) => call.method === "POST"), false);
  mock.assertDone();
});

test("protected-root advisory allowlist rejects duplicates, foreign records and malformed errors", () => {
  const [first] = PROTECTED_ROOT_ROUTING_ERRORS;
  assert.equal(
    onlyExpectedProtectedRootRoutingErrors([{
      code: "missing",
      missing: {
        type: "MX",
        name: "azylgo.pl",
        content: "route1.mx.cloudflare.net",
      },
    }]),
    true,
  );
  for (const errors of [
    [...PROTECTED_ROOT_ROUTING_ERRORS, first],
    [first, first],
    [{ code: "missing", missing: ROUTING_SUBDOMAIN_RECORDS[0] }],
    [{ code: "missing", missing: ROOT_MAIL_RECORDS[0] }],
    [first, { code: "missing", missing: ROUTING_SUBDOMAIN_RECORDS[0] }],
    [{
      code: "missing",
      missing: { type: "MX", name: "child.azylgo.pl", content: "route1.mx.cloudflare.net" },
    }],
    [{
      code: "missing",
      missing: { type: "MX", name: "azylgo.pl", content: "route4.mx.cloudflare.net" },
    }],
    [{
      code: "missing",
      missing: {
        type: "TXT",
        name: "azylgo.pl",
        content: "v=spf1 include:_spf.mx.cloudflare.net include:_spf.protonmail.ch ~all",
      },
    }],
    [{ code: "missing" }],
    { code: "missing", missing: PROTECTED_ROOT_ROUTING_ADVISORY_RECORDS[0] },
    null,
  ]) {
    assert.equal(onlyExpectedProtectedRootRoutingErrors(errors), false);
  }
  assert.equal(protectedRootRoutingErrorsIssue(null), "not-array");
  assert.equal(protectedRootRoutingErrorsIssue([...PROTECTED_ROOT_ROUTING_ERRORS, first]), "too-many");
  assert.equal(protectedRootRoutingErrorsIssue([first, first]), "duplicate");
  assert.equal(
    protectedRootRoutingErrorsIssue([{ code: "missing", missing: ROUTING_SUBDOMAIN_RECORDS[0] }]),
    "subdomain",
  );
  assert.equal(
    protectedRootRoutingErrorsIssue([{ code: "conflict", missing: ROOT_MAIL_RECORDS[0] }]),
    "protected-root",
  );
  assert.equal(protectedRootRoutingErrorsIssue(PROTECTED_ROOT_ROUTING_ERRORS), null);
});

test("prepare scavenges only cryptographically named expired AzylGo rules", async () => {
  const expiredOwned = routingRule({ id: RULE_ID_THREE, recipient: EXPIRED_RECIPIENT });
  const expiredForeign = routingRule({
    id: RULE_ID_FOUR,
    recipient: EXPIRED_RECIPIENT,
    name: "manual-expired-rule",
  });
  const futureOwned = routingRule({ id: RULE_ID_TWO, recipient: FUTURE_RECIPIENT });
  const current = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(ROOT_MAIL_RECORDS),
    ensureRoutingSubdomainStep(),
    routingStatusStep(),
    dnsStep(readyDns),
    rulesStep([expiredOwned, expiredForeign, futureOwned]),
    deleteStep(RULE_ID_THREE),
    rulesStep([expiredForeign, futureOwned]),
    {
      method: "POST",
      path: RULES_PATH,
      body: {
        name: releaseSmokeRuleName(RECIPIENT),
        enabled: true,
        matchers: [{ type: "literal", field: "to", value: RECIPIENT }],
        actions: [{ type: "worker", value: [WORKER_NAME] }],
        priority: 0,
        source: "api",
      },
      response: envelope(current),
    },
    rulesStep([expiredForeign, futureOwned, current]),
    dnsStep(readyDns),
  ]);

  const result = await prepareCloudflareReleaseSmokeRoute({
    env: ENV,
    fetchImpl: mock.fetchImpl,
    now: new Date("2026-08-27T12:00:00.000Z"),
  });

  assert.equal(result.expiredRoutesDeleted, 1);
  assert.equal(Number.isSafeInteger(result.expiredRoutesDeleted), true);
  assert.equal("rules" in result, false);
  assert.equal("ruleIds" in result, false);
  assert.deepEqual(
    mock.calls.filter((call) => call.method === "DELETE").map((call) => call.path),
    [`${RULES_PATH}/${RULE_ID_THREE}`],
  );
  const rendered = JSON.stringify(result);
  assert.doesNotMatch(rendered, new RegExp(EXPIRED_RECIPIENT));
  assert.doesNotMatch(rendered, new RegExp(RULE_ID_THREE));
  assert.doesNotMatch(rendered, new RegExp(RULE_ID_FOUR));
  assert.equal(mock.calls.filter((call) => call.path === DNS_PATH).every((call) => call.method === "GET"), true);
  mock.assertDone();
});

test("prepare reconciles a drifted owned rule without updating unrelated rules", async () => {
  const drifted = routingRule({ action: "wrong-worker", enabled: false });
  const fixed = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep(),
    dnsStep(readyDns),
    rulesStep([drifted]),
    deleteStep(RULE_ID),
    { method: "POST", path: RULES_PATH, body: {
      name: releaseSmokeRuleName(RECIPIENT),
      enabled: true,
      matchers: [{ type: "literal", field: "to", value: RECIPIENT }],
      actions: [{ type: "worker", value: [WORKER_NAME] }],
      priority: 0,
      source: "api",
    }, response: envelope(fixed) },
    rulesStep([fixed]),
    dnsStep(readyDns),
  ]);

  const result = await prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.equal(result.ruleState, "recreated");
  assert.equal(mock.calls.some((call) => call.method === "PUT" || call.method === "PATCH"), false);
  mock.assertDone();
});

test("prepare removes a newly created rule when final verification fails", async () => {
  const rule = routingRule();
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep(),
    dnsStep(readyDns),
    rulesStep([]),
    { method: "POST", path: RULES_PATH, body: {
      name: releaseSmokeRuleName(RECIPIENT),
      enabled: true,
      matchers: [{ type: "literal", field: "to", value: RECIPIENT }],
      actions: [{ type: "worker", value: [WORKER_NAME] }],
      priority: 0,
      source: "api",
    }, response: envelope(rule) },
    rulesStep([]),
    rulesStep([rule]),
    deleteStep(RULE_ID),
    rulesStep([]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTE_RESPONSE_INVALID",
  );
  assert.equal(mock.calls.some((call) => call.method === "DELETE" && call.path.endsWith(RULE_ID)), true);
  mock.assertDone();
});

test("cleanup removes every duplicate owned rule and re-verifies absence", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const duplicate = routingRule({ id: RULE_ID_TWO });
  const mock = createMockFetch([
    dnsStep(readyDns),
    rulesStep([routingRule(), duplicate]),
    deleteStep(RULE_ID),
    deleteStep(RULE_ID_TWO),
    rulesStep([]),
    dnsStep(readyDns),
  ]);

  const result = await cleanupCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.deepEqual(result, {
    mode: "cleanup",
    status: "clean",
    domain: "smoke.auth.azylgo.pl",
    routesDeleted: 2,
    expiredRoutesDeleted: 0,
    temporaryRuleAbsent: true,
    rootMailDnsPreserved: true,
    piiRecorded: false,
  });
  assert.doesNotMatch(JSON.stringify(result), new RegExp(RECIPIENT));
  assert.doesNotMatch(JSON.stringify(result), new RegExp(RULE_ID));
  mock.assertDone();
});

test("cleanup scavenges expired owned rules but preserves foreign and future routing", async () => {
  const current = routingRule();
  const expiredOwned = routingRule({ id: RULE_ID_THREE, recipient: EXPIRED_RECIPIENT });
  const expiredForeign = routingRule({
    id: RULE_ID_FOUR,
    recipient: EXPIRED_RECIPIENT,
    name: "manual-expired-rule",
  });
  const futureOwned = routingRule({ id: RULE_ID_TWO, recipient: FUTURE_RECIPIENT });
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    rulesStep([current, expiredOwned, expiredForeign, futureOwned]),
    deleteStep(RULE_ID_THREE),
    rulesStep([current, expiredForeign, futureOwned]),
    deleteStep(RULE_ID),
    rulesStep([expiredForeign, futureOwned]),
    dnsStep(readyDns),
  ]);

  const result = await cleanupCloudflareReleaseSmokeRoute({
    env: ENV,
    fetchImpl: mock.fetchImpl,
    now: new Date("2026-08-27T12:00:00.000Z"),
  });

  assert.equal(result.routesDeleted, 2);
  assert.equal(result.expiredRoutesDeleted, 1);
  assert.equal(Number.isSafeInteger(result.expiredRoutesDeleted), true);
  assert.equal("rules" in result, false);
  assert.deepEqual(
    mock.calls.filter((call) => call.method === "DELETE").map((call) => call.path),
    [`${RULES_PATH}/${RULE_ID_THREE}`, `${RULES_PATH}/${RULE_ID}`],
  );
  assert.doesNotMatch(JSON.stringify(result), new RegExp(EXPIRED_RECIPIENT));
  assert.equal(mock.calls.filter((call) => call.path === DNS_PATH).every((call) => call.method === "GET"), true);
  mock.assertDone();
});

test("expired-rule scavenging attempts every proven-owned rule and fails closed on residue", async () => {
  const first = routingRule({ id: RULE_ID_THREE, recipient: EXPIRED_RECIPIENT });
  const second = routingRule({ id: RULE_ID_TWO, recipient: EXPIRED_RECIPIENT });
  const foreign = routingRule({
    id: RULE_ID_FOUR,
    recipient: EXPIRED_RECIPIENT,
    name: "manual-expired-rule",
  });
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    rulesStep([first, second, foreign]),
    {
      method: "DELETE",
      path: `${RULES_PATH}/${RULE_ID_THREE}`,
      status: 500,
      response: { success: false, errors: [{ code: 1000, message: "synthetic failure" }], messages: [], result: null },
    },
    deleteStep(RULE_ID_TWO),
    rulesStep([first, foreign]),
    rulesStep([first, foreign]),
    rulesStep([first, foreign]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    cleanupCloudflareReleaseSmokeRoute({
      env: ENV,
      fetchImpl: mock.fetchImpl,
      now: new Date("2026-08-27T12:00:00.000Z"),
    }),
    (error) => error.code === "ROUTE_SCAVENGE_INCOMPLETE",
  );
  assert.deepEqual(
    mock.calls.filter((call) => call.method === "DELETE").map((call) => call.path),
    [`${RULES_PATH}/${RULE_ID_THREE}`, `${RULES_PATH}/${RULE_ID_TWO}`],
  );
  assert.equal(mock.calls.some((call) => call.path.endsWith(RULE_ID_FOUR) && call.method === "DELETE"), false);
  assert.equal(mock.calls.filter((call) => call.path === DNS_PATH).every((call) => call.method === "GET"), true);
  mock.assertDone();
});

test("cleanup attempts every owned duplicate even when one delete call fails", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const first = routingRule();
  const second = routingRule({ id: RULE_ID_TWO });
  const mock = createMockFetch([
    dnsStep(readyDns),
    rulesStep([first, second]),
    {
      method: "DELETE",
      path: `${RULES_PATH}/${RULE_ID}`,
      status: 500,
      response: { success: false, errors: [{ code: 1000, message: "synthetic failure" }], messages: [], result: null },
    },
    deleteStep(RULE_ID_TWO),
    rulesStep([first]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    cleanupCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTE_CLEANUP_INCOMPLETE",
  );
  assert.equal(mock.calls.filter((call) => call.method === "DELETE").length, 2);
  mock.assertDone();
});

test("cleanup never deletes a foreign rule that happens to use the synthetic address", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const foreign = routingRule({ name: "unrelated-rule" });
  const inexactOwnedName = {
    ...routingRule(),
    matchers: [{ type: "literal", field: "to", value: RECIPIENT.toUpperCase() }],
  };
  const mock = createMockFetch([
    dnsStep(readyDns),
    rulesStep([foreign, inexactOwnedName]),
    rulesStep([foreign, inexactOwnedName]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    cleanupCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTE_CONFLICT",
  );
  assert.equal(mock.calls.some((call) => call.method === "DELETE"), false);
  mock.assertDone();
});

test("ready DNS cannot bypass a missing or misconfigured Email Routing registration", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep({
      errors: [{
        code: "missing",
        missing: {
          type: "MX",
          name: "smoke.auth.azylgo.pl",
          content: "route1.mx.cloudflare.net",
        },
      }],
      record: ROUTING_SUBDOMAIN_RECORDS.slice(1),
    }),
    rulesStep([]),
    rulesStep([]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY",
  );
  assert.equal(mock.calls.filter((call) => call.method === "POST" && call.path === ROUTING_DNS_PATH).length, 0);
  assert.equal(mock.calls.some((call) => call.method === "POST" && call.path === RULES_PATH), false);
  mock.assertDone();
});

test("expected apex advisories cannot hide target DNS recommendations", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep({
      errors: PROTECTED_ROOT_ROUTING_ERRORS,
      record: ROUTING_SUBDOMAIN_RECORDS.slice(1),
    }),
    rulesStep([]),
    rulesStep([]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY"
      && error.operation === "verify-routing-subdomain-needed",
  );
  assert.equal(mock.calls.some((call) => call.method === "POST" && call.path === RULES_PATH), false);
  mock.assertDone();
});

test("expected apex advisories cannot hide malformed target recommendations", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const permissiveRecords = ROUTING_SUBDOMAIN_RECORDS.map((record) =>
    record.type === "TXT"
      ? { ...record, content: "v=spf1 include:_spf.mx.cloudflare.net +all" }
      : record);
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep({
      errors: PROTECTED_ROOT_ROUTING_ERRORS,
      record: permissiveRecords,
    }),
    rulesStep([]),
    rulesStep([]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY"
      && error.operation === "verify-routing-subdomain-needed",
  );
  assert.equal(mock.calls.some((call) => call.method === "POST" && call.path === RULES_PATH), false);
  mock.assertDone();
});

test("a non-ready routing service state blocks rule creation before the DNS query", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const mock = createMockFetch([
    dnsStep(ROOT_MAIL_RECORDS),
    ensureRoutingSubdomainStep({ status: "misconfigured" }),
    rulesStep([]),
    rulesStep([]),
    dnsStep(readyDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY",
  );
  assert.equal(mock.calls.some((call) => call.method === "GET" && call.path === ROUTING_DNS_PATH), false);
  assert.equal(mock.calls.some((call) => call.method === "POST" && call.path === RULES_PATH), false);
  mock.assertDone();
});

test("zone-wide Cloudflare routing DKIM is mandatory after subdomain onboarding", async () => {
  const dnsWithoutRootDkim = [...ROOT_MAIL_RECORDS, ...ROUTING_SUBDOMAIN_RECORDS];
  const mock = createMockFetch([
    dnsStep(ROOT_MAIL_RECORDS),
    ensureRoutingSubdomainStep(),
    routingStatusStep(),
    dnsStep(dnsWithoutRootDkim),
    rulesStep([]),
    rulesStep([]),
    dnsStep(dnsWithoutRootDkim),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROUTING_SUBDOMAIN_NOT_READY",
  );
  assert.equal(mock.calls.some((call) => call.method === "POST" && call.path === RULES_PATH), false);
  mock.assertDone();
});

test("arbitrary root DKIM drift remains protected while the exact Cloudflare selector is allowed", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const foreignRootDkim = {
    id: "9".repeat(32),
    type: "TXT",
    name: "unexpected._domainkey.azylgo.pl",
    content: "v=DKIM1; k=rsa; p=QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo",
    ttl: 1,
    proxied: false,
  };
  const driftedDns = [...readyDns, foreignRootDkim];
  const mock = createMockFetch([
    dnsStep(readyDns),
    routingStatusStep(),
    dnsStep(driftedDns),
    rulesStep([]),
    rulesStep([]),
    dnsStep(driftedDns),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROOT_MAIL_DNS_DRIFT",
  );
  assert.equal(mock.calls.some((call) => call.method === "POST" && call.path === ROUTING_DNS_PATH), false);
  mock.assertDone();
});
test("root Proton MX, SPF, DKIM and DMARC drift fails closed", async () => {
  const readyDns = [...ROOT_MAIL_RECORDS, ...READY_ROUTING_DNS_RECORDS];
  const changedRoot = ROOT_MAIL_RECORDS.map((record) =>
    record.type === "MX" && record.content.startsWith("mail.protonmail.ch")
      ? { ...record, priority: 5 }
      : record);
  const mock = createMockFetch([
    dnsStep(ROOT_MAIL_RECORDS),
    ensureRoutingSubdomainStep(),
    routingStatusStep(),
    dnsStep([...changedRoot, ...READY_ROUTING_DNS_RECORDS]),
    rulesStep([]),
    rulesStep([]),
    dnsStep([...changedRoot, ...READY_ROUTING_DNS_RECORDS]),
  ]);

  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => error.code === "ROOT_MAIL_DNS_DRIFT",
  );
  assert.equal(mock.calls.filter((call) => call.path === DNS_PATH).every((call) => call.method === "GET"), true);
  assert.equal(routingSubdomainDnsReady(readyDns), true);
  mock.assertDone();
});

test("TTL, proxy and exact content-representation drift each fail closed", async () => {
  const mutations = [
    (record) => ({ ...record, ttl: 120 }),
    (record) => ({ ...record, proxied: true }),
    (record) => ({ ...record, content: "MAIL.PROTONMAIL.CH" }),
  ];
  for (const mutate of mutations) {
    const changedRoot = ROOT_MAIL_RECORDS.map((record, index) => index === 0 ? mutate(record) : record);
    const mock = createMockFetch([
      dnsStep(ROOT_MAIL_RECORDS),
      ensureRoutingSubdomainStep(),
      routingStatusStep(),
      dnsStep([...changedRoot, ...READY_ROUTING_DNS_RECORDS]),
      rulesStep([]),
      rulesStep([]),
      dnsStep([...changedRoot, ...READY_ROUTING_DNS_RECORDS]),
    ]);

    await assert.rejects(
      prepareCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
      (error) => error.code === "ROOT_MAIL_DNS_DRIFT",
    );
    mock.assertDone();
  }
});

test("errors and successful evidence never reveal recipient, token, rule ID or API details", async () => {
  const rawMessage = `Denied ${TOKEN} for ${RECIPIENT} and rule ${RULE_ID}`;
  const mock = createMockFetch([{
    path: DNS_PATH,
    collection: true,
    status: 403,
    response: {
      success: false,
      errors: [{ code: 9109, message: rawMessage }],
      messages: [],
      result: null,
    },
  },
  rulesStep([routingRule()]),
  deleteStep(RULE_ID),
  rulesStep([])]);

  await assert.rejects(
    cleanupCloudflareReleaseSmokeRoute({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => {
      const rendered = JSON.stringify(safeErrorPayload(error));
      assert.equal(error.code, "CLOUDFLARE_PERMISSION_DENIED");
      assert.doesNotMatch(rendered, new RegExp(TOKEN));
      assert.doesNotMatch(rendered, new RegExp(RECIPIENT));
      assert.doesNotMatch(rendered, new RegExp(RULE_ID));
      assert.doesNotMatch(rendered, /9109/);
      return true;
    },
  );
  assert.equal(mock.calls.some((call) => call.method === "DELETE" && call.path.endsWith(RULE_ID)), true);
  mock.assertDone();
});

test("only routing-subdomain convergence receives the retryable process exit code", () => {
  assert.equal(
    releaseSmokeRouteExitCode(new ReleaseSmokeRouteError("ROUTING_SUBDOMAIN_NOT_READY")),
    ROUTING_SUBDOMAIN_RETRY_EXIT_CODE,
  );

  for (const code of [
    "CLOUDFLARE_API_ERROR",
    "CLOUDFLARE_NETWORK_ERROR",
    "CLOUDFLARE_PERMISSION_DENIED",
    "CLOUDFLARE_RESPONSE_INVALID",
    "CONFIGURATION_INVALID",
    "ROOT_MAIL_DNS_DRIFT",
    "ROOT_MAIL_DNS_INCOMPLETE",
    "ROUTE_CLEANUP_INCOMPLETE",
    "ROUTE_CONFLICT",
    "ROUTE_PREPARE_CLEANUP_FAILED",
    "ROUTE_RESPONSE_INVALID",
    "ROUTE_SCAVENGE_INCOMPLETE",
  ]) {
    assert.equal(releaseSmokeRouteExitCode(new ReleaseSmokeRouteError(code)), 1, code);
  }
  assert.equal(releaseSmokeRouteExitCode(new ReleaseSmokeRouteError("UNKNOWN_CODE")), 1);
  assert.equal(releaseSmokeRouteExitCode({ code: "ROUTING_SUBDOMAIN_NOT_READY" }), 1);
  assert.equal(releaseSmokeRouteExitCode(new Error("ROUTING_SUBDOMAIN_NOT_READY")), 1);
});

test("configuration is fixed to a lowercase synthetic address and the azylgo Worker", async () => {
  for (const overrides of [
    { AZYLGO_RELEASE_SMOKE_RECIPIENT: RECIPIENT.toUpperCase() },
    { AZYLGO_RELEASE_SMOKE_RECIPIENT: "person@example.com" },
    { AZYLGO_RELEASE_SMOKE_RECIPIENT: "rs1-generic_nonce-and-mac@smoke.auth.azylgo.pl" },
    { CLOUDFLARE_RELEASE_SMOKE_WORKER: "other-worker" },
  ]) {
    await assert.rejects(
      prepareCloudflareReleaseSmokeRoute({ env: { ...ENV, ...overrides }, fetchImpl: async () => assert.fail("API must not be called") }),
      (error) => error.code === "CONFIGURATION_INVALID",
    );
  }
  await assert.rejects(
    prepareCloudflareReleaseSmokeRoute({
      env: { ...ENV, AZYLGO_RELEASE_SMOKE_RECIPIENT: EXPIRED_RECIPIENT },
      now: new Date("2026-08-27T12:00:00.000Z"),
      fetchImpl: async () => assert.fail("API must not be called for an expired recipient"),
    }),
    (error) => error.code === "CONFIGURATION_INVALID",
  );
  await assert.rejects(main([]), (error) => error.code === "CONFIGURATION_INVALID");
});

test("DNS snapshots retain exact full records and the source has no root DNS write path", async () => {
  const before = snapshotProtectedRootMailDns(ROOT_MAIL_RECORDS);
  const reordered = snapshotProtectedRootMailDns([...ROOT_MAIL_RECORDS].reverse());
  assert.deepEqual(before, reordered);
  const firstProtected = before[0].record;
  assert.equal("id" in firstProtected, true);
  assert.equal("ttl" in firstProtected, true);
  assert.equal("proxied" in firstProtected, true);
  assert.equal("settings" in firstProtected, true);
  assert.equal("comment" in firstProtected, true);
  assert.equal("tags" in firstProtected, true);

  for (const changed of [
    ROOT_MAIL_RECORDS.map((record, index) => index === 0 ? { ...record, ttl: 120 } : record),
    ROOT_MAIL_RECORDS.map((record, index) => index === 0 ? { ...record, proxied: true } : record),
    ROOT_MAIL_RECORDS.map((record, index) => index === 0 ? { ...record, content: record.content.toUpperCase() } : record),
  ]) {
    assert.notDeepEqual(before, snapshotProtectedRootMailDns(changed));
  }
  assert.equal(routingSubdomainDnsReady(ROUTING_SUBDOMAIN_RECORDS), true);
  assert.equal(routingSubdomainDnsIssue(ROUTING_SUBDOMAIN_RECORDS), null);
  for (const content of [
    "v=spf1 include:_spf.mx.cloudflare.net +all",
    "v=spf1 include:_spf.mx.cloudflare.net -all",
    "v=spf1 include:_spf.mx.cloudflare.net include:attacker.example ~all",
    "v=spf1 include:_spf.mx.cloudflare.net ~all extra",
  ]) {
    const records = ROUTING_SUBDOMAIN_RECORDS.map((record) =>
      record.type === "TXT" ? { ...record, content } : record);
    assert.equal(routingSubdomainDnsReady(records), false, content);
    assert.equal(routingSubdomainDnsIssue(records), "spf-content", content);
  }
  assert.equal(routingSubdomainDnsIssue([]), "absent");
  assert.equal(routingSubdomainDnsIssue(ROUTING_SUBDOMAIN_RECORDS.slice(1)), "mx-count");
  assert.equal(routingSubdomainDnsReady(ROUTING_SUBDOMAIN_RECORDS.slice(1)), false);
  assert.equal(routingSubdomainDnsReady(ROUTING_SUBDOMAIN_RECORDS.filter((record) => record.type !== "TXT")), false);
  assert.equal(rootRoutingDkimReady(READY_ROUTING_DNS_RECORDS), true);
  assert.equal(rootRoutingDkimReady(ROUTING_SUBDOMAIN_RECORDS), false);
  assert.deepEqual(
    before,
    snapshotProtectedRootMailDns([...ROOT_MAIL_RECORDS, CLOUDFLARE_ROUTING_DKIM_RECORD]),
  );
  assert.equal(rootRoutingDkimReady([
    ...READY_ROUTING_DNS_RECORDS,
    { ...CLOUDFLARE_ROUTING_DKIM_RECORD, id: "8".repeat(32) },
  ]), false);
  for (const content of [
    "v=DKIM1; k=rsa; p=",
    "v=DKIM1; k=rsa; p=A",
    "v=DKIM1; k=rsa; p=A=",
    "v=DKIM1; k=rsa; p=not-base64!",
    "v=DKIM1; k=rsa; p=QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=",
    "k=rsa; p=QUJDREVGRw; v=DKIM1",
    "v=DKIM1; p=QUJDREVGRw; p=SElKS0w",
  ]) {
    const malformed = READY_ROUTING_DNS_RECORDS.map((record) =>
      record === CLOUDFLARE_ROUTING_DKIM_RECORD ? { ...record, content } : record);
    assert.equal(rootRoutingDkimReady(malformed), false);
  }

  const source = await readFile(new URL("../scripts/manage-cloudflare-release-smoke-route.mjs", import.meta.url), "utf8");
  assert.match(source, /body: \{ name: RELEASE_SMOKE_ROUTING_DOMAIN \}/);
  assert.match(source, /new URLSearchParams\(\{ subdomain: RELEASE_SMOKE_ROUTING_DOMAIN \}\)/);
  assert.doesNotMatch(source, /RELEASE_SMOKE_ROUTING_LABEL/);
  assert.doesNotMatch(source, /verify-routing-subdomain-label/);
  assert.match(source, /status !== "ready"/);
  assert.match(source, /\^rs1-\[0-9a-z\]\{6,9\}-\[a-f0-9\]\{8\}-\[a-f0-9\]\{16\}-\[a-f0-9\]\{24\}@smoke/);
  assert.match(source, /type: "worker", value: \[config\.workerName\]/);
  assert.match(source, /method: "DELETE"/);
  assert.doesNotMatch(source, /dns_records[^\n]*method:\s*"(?:POST|PUT|PATCH|DELETE)"/);
  assert.doesNotMatch(source, /email\/routing\/dns[^\n]*method:\s*"DELETE"/);
  assert.doesNotMatch(source, /console\.(?:log|error)[^\n]*(?:recipient|token|rule\.id)/i);
  assert.doesNotMatch(source, /CLOUDFLARE_API_TOKEN\s*=/);
});

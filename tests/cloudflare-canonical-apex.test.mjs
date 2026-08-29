import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CANONICAL_HOSTNAME,
  MAX_RESPONSE_BYTES,
  inspectCanonicalApex,
  main,
  validateCanonicalApexSnapshot,
} from "../scripts/verify-cloudflare-canonical-apex.mjs";

const accountId = "1".repeat(32);
const zoneId = "2".repeat(32);
const domainId = "3".repeat(40);
const token = "zone-token-secret-1234567890";

const zone = (overrides = {}) => ({
  id: zoneId,
  name: CANONICAL_HOSTNAME,
  status: "active",
  account: { id: accountId },
  ...overrides,
});
const domain = (overrides = {}) => ({
  id: domainId,
  hostname: CANONICAL_HOSTNAME,
  zone_id: zoneId,
  zone_name: CANONICAL_HOSTNAME,
  service: "azylgo",
  ...overrides,
});
const mail = () => ({
  id: "4".repeat(32),
  name: CANONICAL_HOSTNAME,
  type: "MX",
  content: "mail.protonmail.ch",
  proxied: false,
});
const managed = (overrides = {}) => ({
  id: "5".repeat(32),
  name: CANONICAL_HOSTNAME,
  type: "AAAA",
  content: "100::",
  proxied: true,
  meta: { origin_worker_id: domainId, read_only: true },
  ...overrides,
});
const state = (overrides = {}) => ({
  accountId,
  expectedZoneId: zoneId,
  zones: [zone()],
  domains: [domain()],
  dnsRecords: [mail()],
  ...overrides,
});

function resultInfo(result, perPage) {
  return {
    count: result.length,
    page: 1,
    per_page: perPage,
    total_count: result.length,
    total_pages: result.length ? 1 : 0,
  };
}

function workerDomainsResultInfo(result) {
  return {
    count: result.length,
    page: 1,
    per_page: 20,
    total_count: 2000,
    total_pages: 100,
  };
}

function response(result, info, options = {}) {
  const status = options.status ?? 200;
  return new Response(JSON.stringify({
    success: options.success ?? status < 400,
    errors: Object.hasOwn(options, "errors") ? options.errors : [],
    messages: Object.hasOwn(options, "messages") ? options.messages : [],
    result,
    ...(info ? { result_info: info } : {}),
  }), { status, headers: { "content-type": "application/json" } });
}

function mockFetch({
  zones = [zone()],
  domains = [domain()],
  dns = [mail(), managed()],
  domainInfo = workerDomainsResultInfo(domains),
  envelopeOptions = {},
} = {}) {
  const requests = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    requests.push({ url, options });
    if (url.pathname === "/client/v4/zones") {
      return response(zones, resultInfo(zones, 50), envelopeOptions);
    }
    if (url.pathname.endsWith("/workers/domains")) {
      return response(domains, domainInfo, envelopeOptions);
    }
    if (url.pathname.endsWith("/dns_records")) {
      return response(dns, resultInfo(dns, 100), envelopeOptions);
    }
    throw new Error("unexpected test URL");
  };
  return { fetchImpl, requests };
}

test("pure gate accepts Proton records plus absent or exact managed Worker DNS", () => {
  assert.deepEqual(validateCanonicalApexSnapshot(state()), {
    domainId,
    dnsState: "absent",
    dnsMeta: "not-applicable",
  });
  for (const meta of [undefined, {}, { origin_worker_id: domainId }, { read_only: true }, {
    origin_worker_id: domainId,
    read_only: true,
  }]) {
    const dnsRecord = managed(meta === undefined ? { meta: undefined } : { meta });
    const result = validateCanonicalApexSnapshot(state({ dnsRecords: [mail(), dnsRecord] }));
    assert.equal(result.dnsState, "managed-aaaa");
    assert.equal(result.dnsMeta, meta === undefined ? "omitted" : "compatible");
  }
});

test("zone/domain/DNS adversarial matrix fails closed", () => {
  const bad = [
    state({ zones: [] }),
    state({ zones: [zone(), zone()] }),
    state({ zones: [zone({ id: "9".repeat(32) })] }),
    state({ zones: [zone({ status: "pending" })] }),
    state({ zones: [zone({ account: { id: "9".repeat(32) } })] }),
    state({ domains: [] }),
    state({ domains: [domain(), domain()] }),
    state({ domains: [domain({ hostname: "app.azylgo.pl" })] }),
    state({ domains: [domain({ zone_id: "9".repeat(32) })] }),
    state({ domains: [domain({ zone_name: "example.com" })] }),
    state({ domains: [domain({ service: "foreign" })] }),
    state({ domains: [domain({ id: 123 })] }),
    state({ dnsRecords: [managed({ id: "bad" })] }),
    state({ dnsRecords: [managed({ name: "app.azylgo.pl" })] }),
    state({ dnsRecords: [managed({ type: "A", content: "192.0.2.1" })] }),
    state({ dnsRecords: [managed({ content: "2001:db8::1" })] }),
    state({ dnsRecords: [managed({ proxied: false })] }),
    state({ dnsRecords: [managed(), managed({ id: "6".repeat(32) })] }),
    state({ dnsRecords: [managed({ meta: null })] }),
    state({ dnsRecords: [managed({ meta: { origin_worker_id: "9".repeat(40) } })] }),
    state({ dnsRecords: [managed({ meta: { read_only: false } })] }),
  ];
  for (const candidate of bad) {
    assert.throws(() => validateCanonicalApexSnapshot(candidate));
  }
});

test("live gate uses exactly three GET-only exact API queries", async () => {
  const { fetchImpl, requests } = mockFetch();
  assert.deepEqual(await inspectCanonicalApex({ token, accountId, expectedZoneId: zoneId, fetchImpl }), {
    domainId,
    dnsState: "managed-aaaa",
    dnsMeta: "compatible",
  });
  assert.equal(requests.length, 3);
  assert.ok(requests.every(({ options }) => (
    options.method === "GET"
    && options.redirect === "error"
    && options.headers.authorization === `Bearer ${token}`
    && !Object.hasOwn(options, "body")
  )));
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), {
    "account.id": accountId,
    match: "all",
    name: CANONICAL_HOSTNAME,
    page: "1",
    per_page: "50",
    status: "active",
  });
  assert.deepEqual(Object.fromEntries(requests[1].url.searchParams), {
    hostname: CANONICAL_HOSTNAME,
    zone_id: zoneId,
    zone_name: CANONICAL_HOSTNAME,
  });
  assert.deepEqual(Object.fromEntries(requests[2].url.searchParams), {
    match: "all",
    name: CANONICAL_HOSTNAME,
    page: "1",
    per_page: "100",
  });
});

test("HTTP-200 success accepts documented diagnostic arrays and rejects malformed collections", async () => {
  const diagnostic = [{ code: 1000, message: "documented diagnostic" }];
  const accepted = mockFetch({
    envelopeOptions: { errors: diagnostic, messages: diagnostic },
  });
  assert.deepEqual(
    await inspectCanonicalApex({
      token,
      accountId,
      expectedZoneId: zoneId,
      fetchImpl: accepted.fetchImpl,
    }),
    { domainId, dnsState: "managed-aaaa", dnsMeta: "compatible" },
  );
  assert.equal(accepted.requests.length, 3);

  for (const [field, value] of [
    ["errors", null],
    ["errors", "diagnostic"],
    ["messages", null],
    ["messages", 1000],
  ]) {
    const malformed = mockFetch({ envelopeOptions: { [field]: value } });
    await assert.rejects(
      inspectCanonicalApex({
        token,
        accountId,
        expectedZoneId: zoneId,
        fetchImpl: malformed.fetchImpl,
      }),
      /canonical-zone-read failed \(HTTP 200\)/,
    );
    assert.equal(malformed.requests.length, 1);
  }
});

test("pagination accepts unfiltered domain totals but rejects an ambiguous full page", async () => {
  const accepted = mockFetch();
  await inspectCanonicalApex({ token, accountId, expectedZoneId: zoneId, fetchImpl: accepted.fetchImpl });
  assert.equal(accepted.requests.length, 3);

  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    const zones = [zone()];
    return response(zones, {
      count: 1,
      page: 1,
      per_page: 1,
      total_count: 2000,
      total_pages: 2000,
    });
  };
  await assert.rejects(
    inspectCanonicalApex({ token, accountId, expectedZoneId: zoneId, fetchImpl }),
    /response is incomplete/,
  );
  assert.equal(requests, 1);
});

test("capture/verify CLI emits only exclusive safe evidence and domain_id output", async () => {
  const environment = {
    CLOUDFLARE_API_TOKEN: token,
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_ZONE_ID: zoneId,
    GITHUB_OUTPUT: "github-output.txt",
  };
  const writes = [];
  const outputs = [];
  const { fetchImpl } = mockFetch();
  const writeFileImpl = async (...args) => writes.push(args);
  const appendFileImpl = async (...args) => outputs.push(args);
  const captured = await main(["capture", "capture.json"], {
    environment,
    fetchImpl,
    writeFileImpl,
    appendFileImpl,
  });
  assert.equal(captured.domain.id, domainId);
  assert.equal(captured.sensitiveValuesRecorded, false);
  assert.equal(captured.rawCloudflarePayloadRecorded, false);
  assert.deepEqual(writes[0][2], { encoding: "utf8", mode: 0o600, flag: "wx" });
  assert.equal(writes[0][1].includes(token), false);
  assert.equal(writes[0][1].includes("mail.protonmail.ch"), false);
  assert.deepEqual(outputs[0], ["github-output.txt", `domain_id=${domainId}\n`, "utf8"]);

  writes.length = 0;
  outputs.length = 0;
  const verified = await main(["verify", domainId, "verify.json"], {
    environment: { ...environment, GITHUB_OUTPUT: undefined },
    fetchImpl,
    writeFileImpl,
    appendFileImpl,
  });
  assert.equal(verified.domain.unchangedSinceCapture, true);
  assert.equal(writes.length, 1);
  assert.equal(outputs.length, 0);
  await assert.rejects(
    main(["verify", "9".repeat(40), "mismatch.json"], {
      environment,
      fetchImpl,
      writeFileImpl,
      appendFileImpl,
    }),
    /changed after capture/,
  );
});

test("bounded/network/API failures do not disclose token or raw payload", async () => {
  const marker = "raw-payload-marker";
  for (const fetchImpl of [
    async () => { throw new Error(`${marker}:${token}`); },
    async () => response(null, undefined, {
      status: 403,
      success: false,
      errors: [{ code: 10000, message: `${marker}:${token}` }],
    }),
    async () => new Response("x".repeat(MAX_RESPONSE_BYTES + 1), { status: 200 }),
  ]) {
    await assert.rejects(
      inspectCanonicalApex({ token, accountId, expectedZoneId: zoneId, fetchImpl }),
      (error) => {
        assert.equal(error.message.includes(token), false);
        assert.equal(error.message.includes(marker), false);
        return true;
      },
    );
  }
});

test("source contains no Cloudflare mutation path or stdout evidence", async () => {
  const source = await readFile(new URL("../scripts/verify-cloudflare-canonical-apex.mjs", import.meta.url), "utf8");
  assert.match(source, /method: "GET"/);
  assert.doesNotMatch(source, /method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/);
  assert.doesNotMatch(source, /workers\/domains\/[${]/);
  assert.doesNotMatch(source, /dns_records\/[${]/);
  assert.match(source, /flag: "wx"/);
  assert.doesNotMatch(source, /console\.log/);
});

test("production workflow fences canonical apex ownership around mutation and deploy gates", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const step = (name) => {
    const start = workflow.indexOf(`      - name: ${name}`);
    assert.ok(start >= 0, `missing workflow step: ${name}`);
    const next = workflow.indexOf("\n      - name:", start + 1);
    return {
      start,
      block: workflow.slice(start, next < 0 ? workflow.length : next),
    };
  };

  const routeFree = step("Prepare the route-free Worker upload config");
  const capture = step("Capture exact canonical apex ownership before mutation");
  const d1Mutation = step("Apply reviewed additive D1 migrations");
  const deploy = step("Deploy Worker with complete v1 bindings");
  const confirm = step("Confirm atomically deployed Worker secrets");
  const verify = step("Verify exact canonical apex ownership after deploy");
  const postGates = step("Verify required send_email binding and apex production release");

  assert.ok(routeFree.start < capture.start, "ownership capture must follow route-free config");
  assert.ok(capture.start < d1Mutation.start, "ownership capture must precede D1 mutation");
  assert.ok(capture.start < deploy.start, "ownership capture must precede Worker upload");
  assert.ok(deploy.start < confirm.start, "secret confirmation must follow the real deploy");
  assert.ok(confirm.start < verify.start, "post-deploy ownership verification must follow secret confirmation");
  assert.ok(verify.start < postGates.start, "ownership verification must precede post-deploy gates");

  assert.match(capture.block, /select-cloudflare-deploy-credential\.mjs run zone --/);
  assert.match(verify.block, /select-cloudflare-deploy-credential\.mjs run zone --/);
  assert.match(capture.block, /id: canonical_apex/);
  assert.match(verify.block, /steps\.deploy\.outputs\.attempted == 'true'/);
  assert.match(verify.block, /if: \$\{\{ always\(\) && steps\.canonical_apex\.outcome == 'success' && steps\.deploy\.outputs\.attempted == 'true' \}\}/);
  assert.match(verify.block, /\$\{\{ steps\.canonical_apex\.outputs\.domain_id \}\}/);
  assert.doesNotMatch(
    deploy.block,
    /workers\/(?:domains|routes)|dns_records|ensure-cloudflare-domains|cutover-cloudflare-aliases|verify-cloudflare-canonical-apex/i,
  );
});

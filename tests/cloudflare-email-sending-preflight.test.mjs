import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  EMAIL_SENDING_DOMAIN,
  classifyCloudflareFailure,
  compareRootMailDns,
  ensureCloudflareEmailSending,
  expectedSendingDnsInstalled,
  isCompleteRootMailSnapshot,
  safeErrorPayload,
  snapshotRootMailDns,
  validateExpectedSendingDns,
} from "../scripts/ensure-cloudflare-email-sending.mjs";

const ACCOUNT_ID = "a".repeat(32);
const ZONE_ID = "b".repeat(32);
const API_EMAIL = "cloudflare-owner@example.com";
const GLOBAL_API_KEY = "mock-global-api-key";
const ZONE_TOKEN = "mock-zone-dns-token";
const SUBDOMAIN_TAG = "c".repeat(32);
const SUBDOMAIN_COLLECTION = `/zones/${ZONE_ID}/email/sending/subdomains`;
const SUBDOMAIN_ITEM = `${SUBDOMAIN_COLLECTION}/${SUBDOMAIN_TAG}`;

const ENV = Object.freeze({
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
  CLOUDFLARE_ZONE_ID: ZONE_ID,
  CLOUDFLARE_EMAIL: API_EMAIL,
  CLOUDFLARE_API_KEY: GLOBAL_API_KEY,
  CLOUDFLARE_ZONE_API_TOKEN: ZONE_TOKEN,
});

const ROOT_MAIL_RECORDS = Object.freeze([
  { type: "MX", name: "azylgo.pl", content: "mail.protonmail.ch.", priority: 10 },
  { type: "MX", name: "azylgo.pl", content: "mailsec.protonmail.ch", priority: 20 },
  { type: "TXT", name: "azylgo.pl", content: "v=spf1 include:_spf.protonmail.ch ~all" },
  { type: "TXT", name: "protonmail._domainkey.azylgo.pl", content: "v=DKIM1; k=rsa; p=PUBLICKEY" },
  { type: "TXT", name: "_dmarc.azylgo.pl", content: "v=DMARC1; p=quarantine" },
  { type: "TXT", name: "azylgo.pl", content: "protonmail-verification=verification-value" },
  { type: "A", name: "azylgo.pl", content: "192.0.2.10" },
]);

const EXPECTED_SENDING_DNS = Object.freeze([
  {
    type: "TXT",
    name: "auth.azylgo.pl",
    content: "v=spf1 include:_spf.mx.cloudflare.net ~all",
  },
  {
    type: "TXT",
    name: "cf2026._domainkey.auth.azylgo.pl",
    content: "v=DKIM1; k=rsa; p=CLOUDFLAREKEY",
  },
  {
    type: "CNAME",
    name: "cf-bounce.auth.azylgo.pl",
    content: "bounce.mx.cloudflare.net.",
  },
]);

function sendingSubdomain({
  enabled = true,
  previewEnabled = false,
  dropSuppressedRecipients = false,
} = {}) {
  return {
    enabled,
    name: EMAIL_SENDING_DOMAIN,
    tag: SUBDOMAIN_TAG,
    preview_enabled: previewEnabled,
    drop_suppressed_recipients: dropSuppressedRecipients,
    return_path_domain: `cf-bounce.${EMAIL_SENDING_DOMAIN}`,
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

function dnsEnvelope(records) {
  return envelope(records, {
    page: 1,
    per_page: 100,
    count: records.length,
    total_count: records.length,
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
    const method = init.method || "GET";
    const apiPath = url.pathname.replace(/^\/client\/v4/, "");
    assert.equal(method, step.method || "GET");
    assert.equal(apiPath, step.path);
    if (apiPath.includes("/dns_records")) {
      assert.equal(init.headers?.authorization, `Bearer ${ZONE_TOKEN}`);
      assert.equal(init.headers?.["x-auth-email"], undefined);
      assert.equal(init.headers?.["x-auth-key"], undefined);
    } else {
      assert.equal(init.headers?.authorization, undefined);
      assert.equal(init.headers?.["x-auth-email"], API_EMAIL);
      assert.equal(init.headers?.["x-auth-key"], GLOBAL_API_KEY);
    }
    assert.equal(apiPath.includes("/email/routing"), false);
    if (step.dnsList) {
      assert.equal(url.searchParams.get("page"), "1");
      assert.equal(url.searchParams.get("per_page"), "100");
      assert.equal(method, "GET");
    } else {
      assert.equal(url.search, "");
    }
    const parsedBody = init.body === undefined ? undefined : JSON.parse(init.body);
    if ("body" in step) assert.deepEqual(parsedBody, step.body);
    else assert.equal(parsedBody, undefined);
    calls.push({ method, pathname: apiPath, body: parsedBody });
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
  return {
    path: `/zones/${ZONE_ID}/dns_records`,
    dnsList: true,
    response: dnsEnvelope(records),
  };
}

function successfulSteps({ listed, created, verified, readyRecords, finalRecords } = {}) {
  const privateRow = verified || sendingSubdomain();
  const allDnsRecords = [...ROOT_MAIL_RECORDS, ...EXPECTED_SENDING_DNS];
  const steps = [
    dnsStep([...ROOT_MAIL_RECORDS]),
    {
      path: SUBDOMAIN_COLLECTION,
      response: envelope(listed ?? [privateRow]),
    },
  ];
  if (created) {
    steps.push({
      method: "POST",
      path: SUBDOMAIN_COLLECTION,
      body: { name: EMAIL_SENDING_DOMAIN },
      response: envelope(created),
    });
  }
  steps.push(
    {
      path: `${SUBDOMAIN_ITEM}/dns`,
      response: envelope(EXPECTED_SENDING_DNS),
    },
    dnsStep(readyRecords || allDnsRecords),
    {
      method: "PATCH",
      path: SUBDOMAIN_ITEM,
      body: {
        preview_enabled: false,
      },
      response: envelope(privateRow),
    },
    {
      path: SUBDOMAIN_ITEM,
      response: envelope(privateRow),
    },
    dnsStep(finalRecords || allDnsRecords),
  );
  return steps;
}

test("Email Sending preflight requires a distinct zone credential for DNS verification", async () => {
  await assert.rejects(
    ensureCloudflareEmailSending({
      env: {
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        CLOUDFLARE_ZONE_ID: ZONE_ID,
        CLOUDFLARE_EMAIL: API_EMAIL,
        CLOUDFLARE_API_KEY: GLOBAL_API_KEY,
      },
      fetchImpl: async () => {
        throw new Error("fetch must not run");
      },
    }),
    (error) => error?.code === "CONFIGURATION_INVALID",
  );
});

test("Email Sending preflight requires the complete Global API Key credential pair", async () => {
  let fetchCalled = false;
  await assert.rejects(
    ensureCloudflareEmailSending({
      env: {
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        CLOUDFLARE_ZONE_ID: ZONE_ID,
        CLOUDFLARE_EMAIL: API_EMAIL,
        CLOUDFLARE_ZONE_API_TOKEN: ZONE_TOKEN,
      },
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error("fetch must not run");
      },
    }),
    (error) => error?.code === "CONFIGURATION_INVALID",
  );
  assert.equal(fetchCalled, false);
});

test("existing exact sending subdomain is reconciled idempotently", async () => {
  const mock = createMockFetch(successfulSteps());
  const result = await ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.deepEqual(result, {
    status: "ready",
    domain: "auth.azylgo.pl",
    state: "existing",
    enabled: true,
    previewEnabled: false,
    dropSuppressedRecipients: false,
    expectedDnsRecordsVerified: 3,
    rootMailDnsPreserved: true,
    accountScopeConfigured: true,
  });
  assert.equal(mock.calls.filter((call) => call.method === "POST").length, 0);
  assert.equal(mock.calls.filter((call) => call.pathname.endsWith("/dns_records"))
    .every((call) => call.method === "GET"), true);
  mock.assertDone();
});

test("missing exact sending subdomain is created without wildcard scope", async () => {
  const privateRow = sendingSubdomain();
  const mock = createMockFetch(successfulSteps({
    listed: [{ ...privateRow, name: "*.azylgo.pl" }],
    created: privateRow,
  }));
  const result = await ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.equal(result.state, "created");
  assert.deepEqual(mock.calls.find((call) => call.method === "POST")?.body, {
    name: "auth.azylgo.pl",
  });
  mock.assertDone();
});

test("activity preview is forced off and the suppression policy is re-read", async () => {
  const exposedRow = sendingSubdomain({
    previewEnabled: true,
    dropSuppressedRecipients: false,
  });
  const privateRow = sendingSubdomain();
  const steps = successfulSteps({ listed: [exposedRow], verified: privateRow });
  steps[4].response = envelope(privateRow);
  const mock = createMockFetch(steps);

  const result = await ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.equal(result.previewEnabled, false);
  assert.equal(result.dropSuppressedRecipients, false);
  const patchCall = mock.calls.find((call) => call.method === "PATCH");
  assert.deepEqual(patchCall?.body, {
    preview_enabled: false,
  });
  assert.equal(mock.calls.some((call) =>
    call.method === "GET" && call.pathname === SUBDOMAIN_ITEM), true);
  mock.assertDone();
});

test("suppressed-recipient dropping fails closed when Cloudflare reports it enabled", async () => {
  const unsafeRow = sendingSubdomain({ dropSuppressedRecipients: true });
  const steps = successfulSteps({ listed: [unsafeRow], verified: unsafeRow });
  steps.pop();
  const mock = createMockFetch(steps);

  await assert.rejects(
    ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => {
      assert.equal(error.code, "SUBDOMAIN_POLICY_NOT_APPLIED");
      return true;
    },
  );
  assert.equal(mock.calls.some((call) => call.method === "PATCH"), true);
  mock.assertDone();
});

test("permission failures are classified without exposing token or API details", async () => {
  const mock = createMockFetch([
    dnsStep([...ROOT_MAIL_RECORDS]),
    {
      path: SUBDOMAIN_COLLECTION,
      status: 403,
      response: {
        success: false,
        errors: [{
          code: 9109,
          message: `Invalid Global API Key ${GLOBAL_API_KEY} for ${API_EMAIL}`,
        }],
        messages: [],
      },
    },
  ]);

  await assert.rejects(
    ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => {
      assert.equal(error.code, "EMAIL_SENDING_PERMISSION_DENIED");
      assert.equal(error.status, 403);
      const rendered = JSON.stringify(safeErrorPayload(error));
      assert.doesNotMatch(rendered, new RegExp(GLOBAL_API_KEY));
      assert.doesNotMatch(rendered, new RegExp(API_EMAIL.replace(".", "\\.")));
      assert.doesNotMatch(rendered, new RegExp(ZONE_TOKEN));
      assert.doesNotMatch(rendered, /private@example\.com/);
      assert.doesNotMatch(rendered, /9109/);
      return true;
    },
  );
  mock.assertDone();
});

test("missing Email Sending entitlement is distinct from a permission failure", async () => {
  const mock = createMockFetch([
    dnsStep([...ROOT_MAIL_RECORDS]),
    { path: SUBDOMAIN_COLLECTION, response: envelope([]) },
    {
      method: "POST",
      path: SUBDOMAIN_COLLECTION,
      body: { name: EMAIL_SENDING_DOMAIN },
      status: 403,
      response: {
        success: false,
        errors: [{
          code: 1000,
          message: "Email Sending entitlement is not available for owner@example.com",
        }],
        messages: [],
      },
    },
  ]);

  await assert.rejects(
    ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => {
      assert.equal(error.code, "EMAIL_SENDING_NOT_ENTITLED");
      assert.doesNotMatch(JSON.stringify(safeErrorPayload(error)), /owner@example\.com|1000/);
      return true;
    },
  );
  mock.assertDone();
});

test("root Proton Mail DNS drift fails closed after policy reconciliation", async () => {
  const changedRoot = ROOT_MAIL_RECORDS.map((record) =>
    record.type === "MX" && record.content.startsWith("mail.protonmail.ch")
      ? { ...record, priority: 5 }
      : record);
  const mock = createMockFetch(successfulSteps({
    finalRecords: [...changedRoot, ...EXPECTED_SENDING_DNS],
  }));

  await assert.rejects(
    ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => {
      assert.equal(error.code, "ROOT_MAIL_DNS_DRIFT");
      return true;
    },
  );
  mock.assertDone();
});

test("expected sending DNS must be installed before settings can mutate", async () => {
  const privateRow = sendingSubdomain();
  const mock = createMockFetch([
    dnsStep([...ROOT_MAIL_RECORDS]),
    { path: SUBDOMAIN_COLLECTION, response: envelope([privateRow]) },
    { path: `${SUBDOMAIN_ITEM}/dns`, response: envelope(EXPECTED_SENDING_DNS) },
    dnsStep([...ROOT_MAIL_RECORDS]),
  ]);

  await assert.rejects(
    ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl }),
    (error) => {
      assert.equal(error.code, "SENDING_DNS_NOT_READY");
      return true;
    },
  );
  assert.equal(mock.calls.some((call) => call.method === "PATCH"), false);
  mock.assertDone();
});

test("failure classifier distinguishes disabled and quota states", () => {
  assert.deepEqual(classifyCloudflareFailure({
    status: 400,
    errors: [{ message: "Email Sending is disabled for this zone" }],
    operation: "create-sending-subdomain",
  }), {
    code: "EMAIL_SENDING_DISABLED",
    status: 400,
    operation: "create-sending-subdomain",
  });
  assert.deepEqual(classifyCloudflareFailure({
    status: 429,
    errors: [{ message: "Request contained an address that must never be returned" }],
    operation: "apply-sending-policy",
  }), {
    code: "EMAIL_SENDING_QUOTA_EXCEEDED",
    status: 429,
    operation: "apply-sending-policy",
  });
});

test("DNS helpers preserve Proton records and compare semantic Cloudflare DNS", () => {
  const before = snapshotRootMailDns(ROOT_MAIL_RECORDS);
  const reordered = snapshotRootMailDns([...ROOT_MAIL_RECORDS].reverse());
  assert.equal(isCompleteRootMailSnapshot(before), true);
  assert.equal(compareRootMailDns(before, reordered), true);
  assert.equal(before.some((record) => record.kind === "proton-verification"), true);

  const expected = validateExpectedSendingDns(EXPECTED_SENDING_DNS);
  const actual = EXPECTED_SENDING_DNS.map((record) => ({
    ...record,
    name: `${record.name}.`,
    content: record.type === "CNAME" ? record.content.toUpperCase() : `"${record.content}"`,
  }));
  assert.equal(expectedSendingDnsInstalled(expected, actual), true);
  assert.throws(
    () => validateExpectedSendingDns([{ type: "TXT", name: "azylgo.pl", content: "unsafe" }]),
    (error) => error.code === "SENDING_DNS_INVALID",
  );
});

test("TXT comparison joins only complete adjacent quoted character strings", () => {
  const name = "cf2026._domainkey.auth.azylgo.pl";
  const content = "v=DKIM1; k=rsa; p=" + "A".repeat(300);
  const expected = [{ type: "TXT", name, content }];
  const firstChunk = content.slice(0, 255);
  const secondChunk = content.slice(255);
  const chunked = '"' + firstChunk + '" "' + secondChunk + '"';

  assert.equal(expectedSendingDnsInstalled(expected, [
    { type: "TXT", name, content: chunked },
  ]), true);
  assert.equal(expectedSendingDnsInstalled(expected, [
    { type: "TXT", name, content: '"' + firstChunk + '"\t"' + secondChunk + '"' },
  ]), true);
  assert.equal(expectedSendingDnsInstalled(expected, [
    {
      type: "TXT",
      name,
      content: '"' + firstChunk + '" "' + secondChunk.slice(0, -1) + 'B"',
    },
  ]), false);
  assert.equal(expectedSendingDnsInstalled(expected, [
    { type: "TXT", name, content: chunked },
    { type: "TXT", name: "unused-empty.auth.azylgo.pl", content: '""' },
    { type: "TXT", name: "unused-chunked.auth.azylgo.pl", content: '"" ""' },
  ]), true);

  for (const malformed of [
    '"' + firstChunk + '""' + secondChunk + '"',
    '"' + firstChunk + '" garbage "' + secondChunk + '"',
    '"' + firstChunk + '" "' + secondChunk,
    '"' + firstChunk + '"\n"' + secondChunk + '"',
  ]) {
    assert.equal(expectedSendingDnsInstalled(expected, [
      { type: "TXT", name, content: malformed },
    ]), false);
  }
});

test("preflight accepts Cloudflare DNS with a chunked DKIM TXT value", async () => {
  const dkimIndex = EXPECTED_SENDING_DNS.findIndex((record) =>
    record.type === "TXT" && record.name.includes("._domainkey."));
  assert.notEqual(dkimIndex, -1);
  const longDkim = {
    ...EXPECTED_SENDING_DNS[dkimIndex],
    content: "v=DKIM1; k=rsa; p=" + "A".repeat(300),
  };
  const expectedDns = EXPECTED_SENDING_DNS.map((record, index) =>
    index === dkimIndex ? longDkim : record);
  const installedDns = [
    ...ROOT_MAIL_RECORDS,
    ...expectedDns.map((record, index) => index === dkimIndex ? {
      ...record,
      content: '"' + record.content.slice(0, 255) + '" "'
        + record.content.slice(255) + '"',
    } : record),
  ];
  const steps = successfulSteps({
    readyRecords: installedDns,
    finalRecords: installedDns,
  });
  const requirementsStep = steps.find((step) =>
    step.path === `${SUBDOMAIN_ITEM}/dns`);
  assert.ok(requirementsStep);
  requirementsStep.response = envelope(expectedDns);
  const mock = createMockFetch(steps);

  const result = await ensureCloudflareEmailSending({ env: ENV, fetchImpl: mock.fetchImpl });

  assert.equal(result.state, "existing");
  assert.equal(mock.calls.some((call) => call.method === "PATCH"), true);
  mock.assertDone();
});

test("preflight source cannot mutate root DNS, delete resources, or enable Email Routing", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-email-sending.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /\/email\/sending\/subdomains/);
  assert.match(source, /preview_enabled: false/);
  assert.match(source, /verified\.dropSuppressedRecipients !== false/);
  assert.doesNotMatch(source, /body:\s*\{[^}]*drop_suppressed_recipients/s);
  assert.doesNotMatch(source, /\/email\/routing/);
  assert.doesNotMatch(source, /method:\s*"(?:PUT|DELETE)"/);
  assert.doesNotMatch(source, /CLOUDFLARE_API_TOKEN\s*=/);
  assert.match(source, /"x-auth-email": authentication\.email/);
  assert.match(source, /"x-auth-key": authentication\.globalApiKey/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DEFAULT_HOSTNAMES,
  VERIFIER_USER_AGENT,
  buildAttachPayload,
  conflictingWebRecords,
  describeUnexpectedResponse,
  normalizeHostnames,
  parseDnsAnswers,
  prioritizeIpAddresses,
} from "../scripts/ensure-cloudflare-domains.mjs";

test("production domain scope is limited to the apex and application host", () => {
  assert.deepEqual(DEFAULT_HOSTNAMES, ["azylgo.pl", "app.azylgo.pl"]);
  assert.deepEqual(
    normalizeHostnames(["azylgo.pl.", "app.azylgo.pl", "AZYLGO.PL"]),
    ["azylgo.pl", "app.azylgo.pl"],
  );
  assert.throws(() => normalizeHostnames(["localhost"]), /Invalid hostname/);
});

test("custom-domain attachment uses an exact Worker service and zone", () => {
  assert.deepEqual(buildAttachPayload({
    hostname: "app.azylgo.pl",
    service: "azylgo",
    zoneId: "0123456789abcdef0123456789abcdef",
  }), {
    hostname: "app.azylgo.pl",
    service: "azylgo",
    zone_id: "0123456789abcdef0123456789abcdef",
  });
  assert.throws(() => buildAttachPayload({
    hostname: "app.azylgo.pl",
    service: "",
    zoneId: "invalid",
  }));
});

test("domain preflight ignores mail and verification records but blocks web conflicts", () => {
  const records = [
    { name: "azylgo.pl", type: "MX", content: "mail.protonmail.ch" },
    { name: "azylgo.pl", type: "TXT", content: "v=spf1 include:_spf.protonmail.ch" },
    { name: "_dmarc.azylgo.pl", type: "TXT", content: "v=DMARC1" },
    { name: "azylgo.pl", type: "A", content: "192.0.2.1" },
    { name: "app.azylgo.pl", type: "CNAME", content: "old.example" },
  ];
  assert.deepEqual(
    conflictingWebRecords(records, "azylgo.pl").map((record) => record.type),
    ["A"],
  );
  assert.deepEqual(
    conflictingWebRecords(records, "app.azylgo.pl").map((record) => record.type),
    ["CNAME"],
  );
});

test("DNS-over-HTTPS parsing keeps unique addresses and always prefers IPv4", () => {
  assert.deepEqual(prioritizeIpAddresses([
    "2606:4700::6810:101",
    "104.16.1.2",
    "104.16.1.1",
    "2606:4700::6810:101",
    "not-an-address",
  ]), ["104.16.1.1", "104.16.1.2", "2606:4700::6810:101"]);

  assert.deepEqual(parseDnsAnswers({
    Status: 0,
    Answer: [
      { type: 5, data: "alias.example." },
      { type: 28, data: "2606:4700::6810:101" },
      { type: 1, data: "104.16.1.1" },
      { type: 1, data: "104.16.1.1" },
      { type: 16, data: "not-an-address" },
    ],
  }), ["104.16.1.1", "2606:4700::6810:101"]);
  assert.deepEqual(parseDnsAnswers({ Status: 3, Answer: [] }), []);
});

test("unexpected edge responses expose bounded Cloudflare diagnostics", () => {
  const description = describeUnexpectedResponse({
    status: 403,
    headers: {
      server: "cloudflare",
      "content-type": "text/html; charset=UTF-8",
      "cf-ray": "123-WAW",
      "cf-mitigated": "challenge",
      location: "https://example.invalid/blocked",
    },
    body: `<html>\n${"blocked ".repeat(200)}\u0000</html>`,
  });
  assert.match(description, /HTTP 403/);
  assert.match(description, /server=cloudflare/);
  assert.match(description, /cf-ray=123-WAW/);
  assert.match(description, /cf-mitigated=challenge/);
  assert.match(description, /body=/);
  assert.ok(description.length < 1_000);
});

test("repair code uses Worker domains API and never mutates mail or raw DNS records", async () => {
  const source = await readFile(new URL("../scripts/ensure-cloudflare-domains.mjs", import.meta.url), "utf8");
  assert.match(source, /workers\/domains/);
  assert.match(source, /method: "PUT"/);
  assert.match(source, /dns_records\?/);
  assert.doesNotMatch(source, /dns_records\/\$\{/);
  assert.doesNotMatch(source, /method: "(?:POST|PUT|PATCH|DELETE)"[^]*dns_records/);
  assert.match(source, /already attached to another Worker/);
  assert.match(source, /refusing to replace it automatically/);
  assert.match(source, /untouched: \["MX", "TXT", "DKIM", "DMARC", "www\.azylgo\.pl"\]/);
});

test("production verification uses browser-compatible headers and supports a public verify-only preflight", async () => {
  const source = await readFile(new URL("../scripts/ensure-cloudflare-domains.mjs", import.meta.url), "utf8");
  assert.match(VERIFIER_USER_AGENT, /Mozilla\/5\.0/);
  assert.match(VERIFIER_USER_AGENT, /Chrome\//);
  assert.match(source, /application\/json,text\/plain,\*\/\*/);
  assert.match(source, /accept-language/);
  assert.match(source, /cache-control/);
  assert.match(source, /argv\.includes\("--verify-only"\)/);
  assert.match(source, /if \(!verifyOnly\)/);
  assert.match(source, /AZYLGO_VERIFY_ATTEMPTS/);
  assert.match(source, /describeUnexpectedResponse\(response\)/);
});

test("production verification bypasses runner DNS and unavailable IPv6 while checking hostname TLS", async () => {
  const source = await readFile(new URL("../scripts/ensure-cloudflare-domains.mjs", import.meta.url), "utf8");
  assert.match(source, /cloudflare-dns\.com\/dns-query/);
  assert.match(source, /resolveDnsType\(hostname, "A"\)/);
  assert.match(source, /if \(ipv4\.length\) return ipv4/);
  assert.match(source, /hostname: address/);
  assert.match(source, /family,/);
  assert.match(source, /autoSelectFamily: false/);
  assert.match(source, /servername: hostname/);
  assert.match(source, /rejectUnauthorized: true/);
  assert.match(source, /socket\.once\("error", rejectOnce\)/);
  assert.doesNotMatch(source, /lookup\(_hostname/);
  assert.match(source, /expectedStatus: 200/);
  assert.match(source, /body\?\.release !== release/);
  assert.match(source, /path: "\/api\/portal\/v118"/);
  assert.match(source, /expectedStatus: 401/);
});

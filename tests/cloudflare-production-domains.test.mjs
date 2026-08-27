import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DEFAULT_HOSTNAMES,
  VERIFIER_USER_AGENT,
  buildAttachPayload,
  buildRegionalHostnameCreatePayload,
  conflictingWebRecords,
  describeUnexpectedResponse,
  isExactHealthBody,
  normalizeExpectedBuildSha,
  normalizeHostnames,
  parseDnsAnswers,
  prioritizeIpAddresses,
} from "../scripts/ensure-cloudflare-domains.mjs";

test("normalizes required production SHAs and validates the exact health contract", () => {
  const buildSha = "a".repeat(40);
  assert.equal(normalizeExpectedBuildSha("  " + "A".repeat(40) + "  "), buildSha);
  assert.equal(normalizeExpectedBuildSha(undefined), undefined);
  assert.throws(() => normalizeExpectedBuildSha("abc123"), /full 40-character hexadecimal commit SHA/);

  const exact = { status: "ok", service: "azylgo", release: "v1", buildSha };
  assert.equal(isExactHealthBody(exact, { release: "v1", buildSha }), true);
  assert.equal(isExactHealthBody({ ...exact, extra: true }, { release: "v1", buildSha }), false);
  assert.equal(isExactHealthBody({ ...exact, buildSha: "b".repeat(40) }, { release: "v1", buildSha }), false);
  assert.equal(isExactHealthBody({ ...exact, buildSha: "unknown" }, { release: "v1" }), true);
});

test("default production domain scope is the canonical apex only", () => {
  assert.deepEqual(DEFAULT_HOSTNAMES, ["azylgo.pl"]);
  assert.deepEqual(
    normalizeHostnames(["azylgo.pl.", "app.azylgo.pl", "www.azylgo.pl", "AZYLGO.PL"]),
    ["azylgo.pl", "app.azylgo.pl", "www.azylgo.pl"],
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

test("regional-hostname bootstrap is pinned to the EU region", () => {
  assert.deepEqual(buildRegionalHostnameCreatePayload({
    hostname: "azylgo.pl",
  }), {
    hostname: "azylgo.pl",
    region_key: "eu",
  });
  assert.throws(() => buildRegionalHostnameCreatePayload({
    hostname: "azylgo.pl",
    regionKey: "!",
  }), /Invalid Cloudflare region key/);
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
  assert.match(source, /addressing\/regional_hostnames/);
  assert.match(source, /method: "POST"/);
  assert.match(source, /method: "PATCH"/);
  assert.match(source, /region_key: target/);
  assert.match(source, /method: "PUT"/);
  assert.match(source, /dns_records\?/);
  assert.doesNotMatch(source, /dns_records\/\$\{/);
  assert.doesNotMatch(source, /method: "(?:POST|PUT|PATCH|DELETE)"[^]*dns_records/);
  assert.match(source, /already attached to another Worker/);
  assert.match(source, /refusing to replace it automatically/);
  assert.match(source, /"app\.azylgo\.pl"/);
  assert.match(source, /"www\.azylgo\.pl"/);
  assert.match(source, /aliasMutation: "scripts\/cutover-cloudflare-aliases\.mjs only"/);
  assert.match(source, /AZYLGO_EXPECTED_BUILD_SHA/);
  assert.match(source, /expectedBuildSha: buildSha \?\? null/);
  assert.match(source, /\/api\/portal\/intake=401/);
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
  assert.match(source, /isExactHealthBody\(body/);
  assert.match(source, /x-azylgo-build-sha/);
  assert.match(source, /path: "\/api\/portal\/intake"/);
  assert.doesNotMatch(source, /path: "\/api\/portal\/v118"/);
  assert.match(source, /expectedStatus: 401/);
});

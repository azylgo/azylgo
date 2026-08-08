import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  EXPECTED_PRODUCTION_RELEASE,
  EXPECTED_WORKERS_DEV_HOSTNAME,
  workersDevHostname,
} from "../scripts/ensure-cloudflare-workers-dev.mjs";

test("the stable workers.dev hostname is deterministic and authentication-approved", async () => {
  assert.equal(
    workersDevHostname("azylgo", "viachaslaupanasiuk95"),
    EXPECTED_WORKERS_DEV_HOSTNAME,
  );
  assert.equal(EXPECTED_WORKERS_DEV_HOSTNAME, "azylgo.viachaslaupanasiuk95.workers.dev");
  assert.equal(EXPECTED_PRODUCTION_RELEASE, "v1.27");
  assert.throws(() => workersDevHostname("azylgo", "invalid.subdomain"), /invalid workers\.dev account subdomain/i);

  const auth = await readFile(new URL("../lib/auth.ts", import.meta.url), "utf8");
  assert.match(auth, new RegExp(`"${EXPECTED_WORKERS_DEV_HOSTNAME.replaceAll(".", "\\.")}"`));
  assert.match(auth, new RegExp(`"https://${EXPECTED_WORKERS_DEV_HOSTNAME.replaceAll(".", "\\.")}"`));
});

test("the fallback uses only Workers subdomain APIs allowed by Workers Scripts Write", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-workers-dev.mjs", import.meta.url),
    "utf8",
  );
  assert.ok(source.includes(
    'const root = `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(normalizedAccountId)}/workers`;',
  ));
  assert.ok(source.includes(
    'const account = await cloudflareRequest(`${root}/subdomain`, { token });',
  ));
  assert.ok(source.includes(
    'const settingsUrl = `${root}/scripts/${encodeURIComponent(normalizedWorkerName)}/subdomain`;',
  ));
  assert.match(source, /method: "POST"/);
  assert.match(source, /enabled: true, previews_enabled: false/);
  assert.doesNotMatch(source, /\/zones\//);
  assert.doesNotMatch(source, /dns_records|bot_management|rulesets|settings\/browser_check/);
});

test("the fallback is release-gated by health, authentication and hostname TLS", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-workers-dev.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /verifyProductionHostname/);
  assert.match(source, /release: EXPECTED_PRODUCTION_RELEASE/);
  assert.match(source, /healthStatus/);
  assert.match(source, /apiStatus/);
  assert.match(source, /public_url=/);
  assert.match(source, /hostname=/);
  assert.match(source, /GITHUB_OUTPUT/);
});

test("the fallback never prints or persists the Cloudflare token", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-workers-dev.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /console\.(?:log|error)\([^\n]*CLOUDFLARE_API_TOKEN/);
  const outputSection = source.slice(
    source.indexOf("async function writeGithubOutput"),
    source.indexOf("export async function main"),
  );
  assert.ok(outputSection.length > 0);
  assert.doesNotMatch(outputSection, /token/iu);
  assert.match(source, /authorization: `Bearer \$\{token\}`/);
});

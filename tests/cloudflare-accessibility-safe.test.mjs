import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  ensureCloudflareAccessibilitySafely,
} from "../scripts/ensure-cloudflare-accessibility-safe.mjs";

test("safe accessibility reconciler is exported for the zone workflow", () => {
  assert.equal(typeof ensureCloudflareAccessibilitySafely, "function");
});

test("top-rule repair patches the existing rule without an invalid empty position", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-accessibility-safe.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /20011:.*already at the top/i);
  assert.match(source, /method: "PATCH", token, body: desired/);
  assert.doesNotMatch(source, /position:\s*\{\s*before:\s*""/);
  assert.match(source, /updated_top_rule_without_position/);
  assert.match(source, /updatedRules\[0\]\?\.id !== verified\?\.id/);
});

test("repair remains scoped to the AzylGo zone rule and never touches DNS or application data", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-accessibility-safe.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /ACCESSIBILITY_RULE_REF/);
  assert.match(source, /http_request_firewall_custom/);
  assert.doesNotMatch(source, /dns_records|MX|SPF|DKIM|DMARC/);
  assert.doesNotMatch(source, /D1Database|portalBucket|BETTER_AUTH_SECRET/);
});

test("branded-domain verification is read-only and uses no zone mutation credential", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/verify-cloudflare-branded-domains.yml", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN|ZONE_SECURITY_API_TOKEN/);
  assert.doesNotMatch(workflow, /ensure-cloudflare-accessibility-safe\.mjs/);
  assert.match(workflow, /Verify public domains without mutation/);
  assert.match(workflow, /azylgo\/branded-domains/);
});

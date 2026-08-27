import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  DEFAULT_HOSTNAMES,
  buildAccessibilityAudit,
  main,
  normalizeHostnames,
} from "../scripts/ensure-cloudflare-accessibility.mjs";

test("accessibility audit covers only the canonical origin and exact redirect aliases", () => {
  assert.deepEqual(DEFAULT_HOSTNAMES, ["azylgo.pl", "app.azylgo.pl", "www.azylgo.pl"]);
  assert.deepEqual(
    normalizeHostnames(["AZYLGO.PL", "www.azylgo.pl.", "app.azylgo.pl", "azylgo.pl"]),
    ["azylgo.pl", "www.azylgo.pl", "app.azylgo.pl"],
  );
  assert.throws(
    () => normalizeHostnames(["admin.azylgo.pl"]),
    /outside the v1 public topology/,
  );
  assert.throws(() => normalizeHostnames(["localhost"]), /Invalid hostname/);
});

test("audit explicitly preserves WAF, bot and browser protections", () => {
  const audit = buildAccessibilityAudit();
  assert.equal(audit.mutationAllowed, false);
  assert.equal(audit.zoneSettings, "unchanged");
  assert.equal(audit.botManagement, "unchanged");
  assert.equal(audit.firewallRules, "unchanged");
  assert.ok(audit.retainedProtection.includes("managed WAF"));
  assert.ok(audit.retainedProtection.includes("bot protection"));
  assert.ok(audit.retainedProtection.includes("browser integrity checks"));
});

test("the retained PR command is audit-only and has no Cloudflare mutation path", async () => {
  await assert.rejects(() => main([]), /audit-only/);
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-accessibility.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /authorization\s*:/i);
  assert.doesNotMatch(source, /method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/);
  assert.doesNotMatch(source, /action:\s*["']skip["']/);
  assert.doesNotMatch(source, /browser_check[\s\S]{0,80}["']off["']/);
  assert.doesNotMatch(source, /fight_mode[\s\S]{0,80}false/);
});

test("pull-request CI invokes only the credential-free dry audit", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/validate-pull-request.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /node scripts\/ensure-cloudflare-accessibility\.mjs --dry-run/);
  assert.doesNotMatch(
    workflow,
    /CLOUDFLARE_(?:API|AUDIT|DEPLOY|ZONE_SECURITY)_TOKEN/,
  );
});

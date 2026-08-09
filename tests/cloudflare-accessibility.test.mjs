import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  ACCESSIBILITY_RULE_REF,
  ACCESSIBLE_SECURITY_LEVEL,
  accessibilityExpression,
  accessibilityRuleUpdatePayload,
  buildAccessibilitySkipRule,
  desiredBotManagementPatch,
  desiredZoneSetting,
  normalizeHostnames,
  sanitizedBotConfiguration,
} from "../scripts/ensure-cloudflare-accessibility.mjs";

test("accessibility scope is exact, deterministic and zone-local", () => {
  assert.deepEqual(
    normalizeHostnames(["AZYLGO.PL", "app.azylgo.pl.", "admin.azylgo.pl", "azylgo.pl"]),
    ["azylgo.pl", "app.azylgo.pl", "admin.azylgo.pl"],
  );
  assert.equal(
    accessibilityExpression(["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"]),
    '(http.host in {"admin.azylgo.pl" "app.azylgo.pl" "azylgo.pl"})',
  );
  assert.throws(() => normalizeHostnames(["localhost"]), /Invalid hostname/);
});

test("high-friction zone settings are reduced without disabling ordinary protection", () => {
  assert.equal(desiredZoneSetting({ id: "browser_check", value: "on" }), "off");
  assert.equal(desiredZoneSetting({ id: "browser_check", value: "off" }), null);
  assert.equal(desiredZoneSetting({ id: "security_level", value: "under_attack" }), ACCESSIBLE_SECURITY_LEVEL);
  assert.equal(desiredZoneSetting({ id: "security_level", value: "high" }), ACCESSIBLE_SECURITY_LEVEL);
  assert.equal(desiredZoneSetting({ id: "security_level", value: "medium" }), null);
  assert.equal(desiredZoneSetting({ id: "security_level", value: "low" }), null);
});

test("Bot Fight Mode and challenging SBFM actions become non-challenging", () => {
  assert.deepEqual(desiredBotManagementPatch({
    fight_mode: true,
    sbfm_definitely_automated: "managed_challenge",
    sbfm_likely_automated: "block",
    sbfm_verified_bots: "block",
    sbfm_static_resource_protection: true,
    enable_js: true,
  }), {
    fight_mode: false,
    sbfm_definitely_automated: "allow",
    sbfm_likely_automated: "allow",
    sbfm_verified_bots: "allow",
    sbfm_static_resource_protection: false,
    enable_js: false,
  });

  assert.deepEqual(desiredBotManagementPatch({
    fight_mode: false,
    sbfm_definitely_automated: "allow",
    sbfm_likely_automated: "allow",
    sbfm_verified_bots: "allow",
    sbfm_static_resource_protection: false,
    enable_js: false,
  }), {});

  assert.deepEqual(desiredBotManagementPatch({
    stale_zone_configuration: {
      fight_mode: true,
      sbfm_definitely_automated: "managed_challenge",
    },
  }), {
    fight_mode: false,
    sbfm_definitely_automated: "allow",
  });
});

test("sanitized bot output contains no token, identifier or secret material", () => {
  assert.deepEqual(sanitizedBotConfiguration({
    fight_mode: false,
    sbfm_definitely_automated: "allow",
    sbfm_likely_automated: "allow",
    sbfm_verified_bots: "allow",
    sbfm_static_resource_protection: false,
    enable_js: false,
    internal_identifier: "must-not-leak",
  }), {
    fightMode: false,
    definitelyAutomated: "allow",
    likelyAutomated: "allow",
    verifiedBots: "allow",
    staticResourceProtection: false,
    javascriptDetections: false,
  });
});

test("the first custom rule skips only challenge-producing layers", () => {
  const rule = buildAccessibilitySkipRule(["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"]);
  assert.equal(rule.action, "skip");
  assert.equal(rule.ref, ACCESSIBILITY_RULE_REF);
  assert.equal(rule.enabled, true);
  assert.deepEqual(rule.action_parameters, {
    ruleset: "current",
    phases: ["http_request_sbfm"],
    products: ["bic", "securityLevel"],
  });
  assert.doesNotMatch(JSON.stringify(rule), /http_ratelimit|http_request_firewall_managed/);
  assert.doesNotMatch(JSON.stringify(rule), /d1|r2|secret|database/iu);
});

test("an already-first rule is updated without an invalid Cloudflare position", () => {
  const rule = buildAccessibilitySkipRule(["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"]);
  const inPlace = accessibilityRuleUpdatePayload(rule, false);
  const moveToFirst = accessibilityRuleUpdatePayload(rule, true);
  assert.equal("position" in inPlace, false);
  assert.deepEqual(moveToFirst.position, { before: "" });
  assert.deepEqual(inPlace, rule);
});

test("the implementation preserves managed WAF, rate limiting and DDoS", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-accessibility.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /retainedProtection/);
  assert.match(source, /Cloudflare DDoS/);
  assert.match(source, /managed WAF/);
  assert.match(source, /rate limiting/);
  assert.match(source, /application authentication/);
  assert.doesNotMatch(source, /phases:\s*\[[^\]]*http_request_firewall_managed/s);
  assert.doesNotMatch(source, /phases:\s*\[[^\]]*http_ratelimit/s);
});

test("the accessibility rule is created or updated at the first custom-rule position", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-accessibility.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /http_request_firewall_custom\/entrypoint/);
  assert.match(source, /position:\s*\{ before: "" \}/);
  assert.match(source, /moveToFirst: !isFirst/);
  assert.match(source, /Duplicate AzylGo accessibility rules/);
  assert.match(source, /updatedRules\[0\]\?\.ref !== ACCESSIBILITY_RULE_REF/);
});

test("the script updates only documented Cloudflare settings and APIs", async () => {
  const source = await readFile(
    new URL("../scripts/ensure-cloudflare-accessibility.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /settings\/\$\{encodeURIComponent\(settingId\)\}/);
  assert.match(source, /\/bot_management/);
  assert.match(source, /\/rulesets/);
  assert.doesNotMatch(source, /dns_records/);
  assert.doesNotMatch(source, /workers\/scripts/);
  assert.doesNotMatch(source, /portalBucket|D1Database|BETTER_AUTH_SECRET/);
});

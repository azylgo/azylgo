#!/usr/bin/env node

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const ACCESSIBILITY_RULE_REF = "azylgo_accessibility_baseline_v1";
export const ACCESSIBILITY_RULE_DESCRIPTION =
  "AzylGo accessibility: no browser or bot challenge on public application hostnames";
export const DEFAULT_ZONE_NAME = "azylgo.pl";
export const DEFAULT_HOSTNAMES = Object.freeze(["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"]);
export const ACCESSIBLE_SECURITY_LEVEL = "medium";

const CHALLENGING_SBFM_ACTIONS = new Set(["block", "managed_challenge"]);
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024;

function cleanHostname(value) {
  const hostname = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname.length > 253) throw new Error("Invalid empty or oversized hostname.");
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)) {
    throw new Error(`Invalid hostname: ${hostname}`);
  }
  return hostname;
}

export function normalizeHostnames(values = DEFAULT_HOSTNAMES) {
  const result = [];
  const seen = new Set();
  for (const value of values) {
    const hostname = cleanHostname(value);
    if (seen.has(hostname)) continue;
    seen.add(hostname);
    result.push(hostname);
  }
  if (!result.length) throw new Error("At least one hostname is required.");
  return result;
}

function quoteRulesValue(value) {
  return `"${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

export function accessibilityExpression(hostnames = DEFAULT_HOSTNAMES) {
  const values = normalizeHostnames(hostnames).map(quoteRulesValue).join(" ");
  return `(http.host in {${values}})`;
}

export function desiredZoneSetting(setting) {
  const id = String(setting?.id || "");
  const value = setting?.value;
  if (id === "browser_check" && value !== "off") return "off";
  if (id === "security_level" && ["high", "under_attack"].includes(value)) {
    return ACCESSIBLE_SECURITY_LEVEL;
  }
  return null;
}

export function desiredBotManagementPatch(configuration) {
  const current = configuration && typeof configuration === "object" ? configuration : {};
  const stale = current.stale_zone_configuration && typeof current.stale_zone_configuration === "object"
    ? current.stale_zone_configuration
    : {};
  const patch = {};

  if (current.fight_mode === true || stale.fight_mode === true) patch.fight_mode = false;
  if (CHALLENGING_SBFM_ACTIONS.has(current.sbfm_definitely_automated)
    || CHALLENGING_SBFM_ACTIONS.has(stale.sbfm_definitely_automated)) {
    patch.sbfm_definitely_automated = "allow";
  }
  if (CHALLENGING_SBFM_ACTIONS.has(current.sbfm_likely_automated)
    || CHALLENGING_SBFM_ACTIONS.has(stale.sbfm_likely_automated)) {
    patch.sbfm_likely_automated = "allow";
  }
  if (current.sbfm_verified_bots === "block" || stale.sbfm_verified_bots === "block") {
    patch.sbfm_verified_bots = "allow";
  }
  if (current.sbfm_static_resource_protection === true
    || stale.sbfm_static_resource_protection === true) {
    patch.sbfm_static_resource_protection = false;
  }
  if (current.enable_js === true) patch.enable_js = false;
  return patch;
}

export function buildAccessibilitySkipRule(hostnames = DEFAULT_HOSTNAMES) {
  return {
    action: "skip",
    action_parameters: {
      ruleset: "current",
      phases: ["http_request_sbfm"],
      products: ["bic", "securityLevel"],
    },
    expression: accessibilityExpression(hostnames),
    description: ACCESSIBILITY_RULE_DESCRIPTION,
    enabled: true,
    logging: { enabled: true },
    ref: ACCESSIBILITY_RULE_REF,
  };
}

export function accessibilityRuleUpdatePayload(rule, moveToFirst) {
  return moveToFirst
    ? { ...rule, position: { before: "" } }
    : { ...rule };
}

export function sanitizedBotConfiguration(configuration) {
  const current = configuration && typeof configuration === "object" ? configuration : {};
  return {
    fightMode: current.fight_mode ?? null,
    definitelyAutomated: current.sbfm_definitely_automated ?? null,
    likelyAutomated: current.sbfm_likely_automated ?? null,
    verifiedBots: current.sbfm_verified_bots ?? null,
    staticResourceProtection: current.sbfm_static_resource_protection ?? null,
    javascriptDetections: current.enable_js ?? null,
  };
}

function cloudflareError(status, payload) {
  const errors = Array.isArray(payload?.errors) ? payload.errors : [];
  const details = errors
    .map((error) => [error?.code, error?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function cloudflareRequest(url, {
  token,
  method = "GET",
  body,
  headers = {},
  timeoutMs = 120_000,
} = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...headers,
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (text.length > MAX_API_RESPONSE_BYTES) {
    throw new Error(`Cloudflare API response exceeded ${MAX_API_RESPONSE_BYTES} bytes.`);
  }
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Cloudflare returned non-JSON data with HTTP ${response.status}.`);
    }
  }
  if (!response.ok || payload.success === false) {
    throw new Error(cloudflareError(response.status, payload));
  }
  return payload.result ?? payload;
}

async function activeZone({ token, zoneName }) {
  const query = new URLSearchParams({ name: zoneName, status: "active", per_page: "50" });
  const zones = await cloudflareRequest(`${CLOUDFLARE_API_ROOT}/zones?${query}`, { token });
  const matches = (Array.isArray(zones) ? zones : [])
    .filter((zone) => zone?.name === zoneName && zone?.status === "active");
  if (matches.length !== 1) {
    throw new Error(`Expected one active Cloudflare zone for ${zoneName}; found ${matches.length}.`);
  }
  return matches[0];
}

async function getZoneSetting({ token, zoneId, settingId }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/settings/${encodeURIComponent(settingId)}`,
    { token },
  );
}

async function updateZoneSetting({ token, zoneId, settingId, value }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/settings/${encodeURIComponent(settingId)}`,
    {
      token,
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value }),
    },
  );
}

async function getBotManagement({ token, zoneId }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/bot_management`,
    { token },
  );
}

async function updateBotManagement({ token, zoneId, patch }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/bot_management`,
    {
      token,
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
}

async function listZoneRulesets({ token, zoneId }) {
  const result = await cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/rulesets`,
    { token },
  );
  return Array.isArray(result) ? result : [];
}

async function getZoneRuleset({ token, zoneId, rulesetId }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/rulesets/${encodeURIComponent(rulesetId)}`,
    { token },
  );
}

async function createCustomEntrypoint({ token, zoneId, rule }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/rulesets/phases/http_request_firewall_custom/entrypoint`,
    {
      token,
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        description: "AzylGo zone custom firewall entry point",
        rules: [rule],
      }),
    },
  );
}

async function createAccessibilityRule({ token, zoneId, rulesetId, rule }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/rulesets/${encodeURIComponent(rulesetId)}/rules`,
    {
      token,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...rule, position: { before: "" } }),
    },
  );
}

async function updateAccessibilityRule({ token, zoneId, rulesetId, ruleId, rule, moveToFirst }) {
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/rulesets/${encodeURIComponent(rulesetId)}/rules/${encodeURIComponent(ruleId)}`,
    {
      token,
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(accessibilityRuleUpdatePayload(rule, moveToFirst)),
    },
  );
}

async function ensureAccessibilityRule({ token, zoneId, hostnames }) {
  const desired = buildAccessibilitySkipRule(hostnames);
  const rulesets = await listZoneRulesets({ token, zoneId });
  const entrypoints = rulesets.filter((ruleset) =>
    ruleset?.kind === "zone" && ruleset?.phase === "http_request_firewall_custom");
  if (entrypoints.length > 1) {
    throw new Error(`Cloudflare returned ${entrypoints.length} custom-firewall entry point rulesets.`);
  }
  if (!entrypoints.length) {
    const created = await createCustomEntrypoint({ token, zoneId, rule: desired });
    const createdRule = Array.isArray(created?.rules)
      ? created.rules.find((rule) => rule?.ref === ACCESSIBILITY_RULE_REF)
      : null;
    if (!createdRule) throw new Error("Cloudflare created the ruleset without the accessibility rule.");
    return { rulesetId: created.id, ruleId: createdRule.id, state: "created_entrypoint" };
  }

  const ruleset = await getZoneRuleset({ token, zoneId, rulesetId: entrypoints[0].id });
  const rules = Array.isArray(ruleset?.rules) ? ruleset.rules : [];
  const matches = rules.filter((rule) =>
    rule?.ref === ACCESSIBILITY_RULE_REF || rule?.description === ACCESSIBILITY_RULE_DESCRIPTION);
  if (matches.length > 1) throw new Error("Duplicate AzylGo accessibility rules require manual cleanup.");
  if (!matches.length) {
    const updated = await createAccessibilityRule({
      token,
      zoneId,
      rulesetId: ruleset.id,
      rule: desired,
    });
    const createdRule = Array.isArray(updated?.rules)
      ? updated.rules.find((rule) => rule?.ref === ACCESSIBILITY_RULE_REF)
      : null;
    if (!createdRule) throw new Error("Cloudflare did not return the new accessibility rule.");
    return { rulesetId: updated.id, ruleId: createdRule.id, state: "created_rule" };
  }

  const current = matches[0];
  const sameDefinition = current.action === desired.action
    && current.expression === desired.expression
    && current.enabled !== false
    && current.ref === desired.ref
    && JSON.stringify(current.action_parameters ?? {}) === JSON.stringify(desired.action_parameters)
    && JSON.stringify(current.logging ?? {}) === JSON.stringify(desired.logging);
  const isFirst = rules[0]?.id === current.id;
  if (sameDefinition && isFirst) {
    return { rulesetId: ruleset.id, ruleId: current.id, state: "already_current" };
  }
  const updated = await updateAccessibilityRule({
    token,
    zoneId,
    rulesetId: ruleset.id,
    ruleId: current.id,
    rule: desired,
    moveToFirst: !isFirst,
  });
  const updatedRules = Array.isArray(updated?.rules) ? updated.rules : [];
  if (updatedRules[0]?.ref !== ACCESSIBILITY_RULE_REF) {
    throw new Error("Cloudflare did not move the accessibility rule to the first position.");
  }
  return { rulesetId: updated.id, ruleId: updatedRules[0].id, state: "updated_rule" };
}

async function ensureZoneSettings({ token, zoneId }) {
  const settingIds = ["browser_check", "security_level"];
  const results = [];
  for (const settingId of settingIds) {
    const current = await getZoneSetting({ token, zoneId, settingId });
    const desired = desiredZoneSetting(current);
    if (desired === null) {
      results.push({ id: settingId, before: current?.value ?? null, after: current?.value ?? null, state: "unchanged" });
      continue;
    }
    const updated = await updateZoneSetting({ token, zoneId, settingId, value: desired });
    if (updated?.value !== desired) {
      throw new Error(`Cloudflare did not apply ${settingId}=${desired}.`);
    }
    results.push({ id: settingId, before: current?.value ?? null, after: updated.value, state: "updated" });
  }
  return results;
}

async function ensureBotAccessibility({ token, zoneId }) {
  const current = await getBotManagement({ token, zoneId });
  const patch = desiredBotManagementPatch(current);
  if (!Object.keys(patch).length) {
    return { before: sanitizedBotConfiguration(current), after: sanitizedBotConfiguration(current), state: "unchanged" };
  }
  const updated = await updateBotManagement({ token, zoneId, patch });
  for (const [key, value] of Object.entries(patch)) {
    if (updated?.[key] !== value) throw new Error(`Cloudflare did not apply bot setting ${key}.`);
  }
  return { before: sanitizedBotConfiguration(current), after: sanitizedBotConfiguration(updated), state: "updated" };
}

export async function ensureCloudflareAccessibility({ token, zoneName, hostnames }) {
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  const normalizedZone = cleanHostname(zoneName);
  const normalizedHostnames = normalizeHostnames(hostnames);
  if (normalizedHostnames.some((hostname) =>
    hostname !== normalizedZone && !hostname.endsWith(`.${normalizedZone}`))) {
    throw new Error("All accessibility hostnames must belong to the configured zone.");
  }
  const zone = await activeZone({ token, zoneName: normalizedZone });
  const settings = await ensureZoneSettings({ token, zoneId: zone.id });
  const botManagement = await ensureBotAccessibility({ token, zoneId: zone.id });
  const customRule = await ensureAccessibilityRule({
    token,
    zoneId: zone.id,
    hostnames: normalizedHostnames,
  });
  return {
    zone: zone.name,
    hostnames: normalizedHostnames,
    settings,
    botManagement,
    customRule,
    retainedProtection: ["Cloudflare DDoS", "managed WAF", "rate limiting", "application authentication"],
  };
}

export async function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const zoneName = cleanHostname(process.env.CLOUDFLARE_ZONE_NAME || DEFAULT_ZONE_NAME);
  const hostnames = normalizeHostnames(
    String(process.env.AZYLGO_PRODUCTION_HOSTNAMES || DEFAULT_HOSTNAMES.join(","))
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  if (dryRun) {
    console.log(JSON.stringify({
      dryRun: true,
      zoneName,
      hostnames,
      zoneSettings: { browser_check: "off", highOrUnderAttackSecurityLevel: ACCESSIBLE_SECURITY_LEVEL },
      botManagement: {
        fight_mode: false,
        challengingSbfmActions: "allow",
        staticResourceProtection: false,
        javascriptDetections: false,
      },
      customRule: buildAccessibilitySkipRule(hostnames),
      retainedProtection: ["Cloudflare DDoS", "managed WAF", "rate limiting", "application authentication"],
    }));
    return;
  }
  const result = await ensureCloudflareAccessibility({
    token: process.env.CLOUDFLARE_API_TOKEN,
    zoneName,
    hostnames,
  });
  console.log(JSON.stringify(result));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

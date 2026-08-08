#!/usr/bin/env node

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ACCESSIBILITY_RULE_DESCRIPTION,
  ACCESSIBILITY_RULE_REF,
  CLOUDFLARE_API_ROOT,
  DEFAULT_HOSTNAMES,
  DEFAULT_ZONE_NAME,
  buildAccessibilitySkipRule,
  ensureCloudflareAccessibility,
  normalizeHostnames,
} from "./ensure-cloudflare-accessibility.mjs";

const TOP_RULE_NOOP = /20011:.*already at the top/i;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function normalizedZoneName(value) {
  const zoneName = String(value || DEFAULT_ZONE_NAME).trim().toLowerCase().replace(/\.$/, "");
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(zoneName)) {
    throw new Error("Invalid Cloudflare zone name.");
  }
  return zoneName;
}

async function cloudflareRequest(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${CLOUDFLARE_API_ROOT}${path}`, {
    method,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new Error(`Cloudflare API response exceeded ${MAX_RESPONSE_BYTES} bytes.`);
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
    const details = (Array.isArray(payload.errors) ? payload.errors : [])
      .map((item) => [item?.code, item?.message].filter(Boolean).join(": "))
      .filter(Boolean)
      .join("; ");
    throw new Error(`Cloudflare API request failed (${response.status})${details ? `: ${details}` : "."}`);
  }
  return payload.result ?? payload;
}

function sameRuleDefinition(current, desired) {
  return current?.action === desired.action
    && current?.expression === desired.expression
    && current?.enabled !== false
    && current?.ref === desired.ref
    && JSON.stringify(current?.action_parameters ?? {}) === JSON.stringify(desired.action_parameters)
    && JSON.stringify(current?.logging ?? {}) === JSON.stringify(desired.logging);
}

async function repairTopRuleWithoutPosition({ token, zoneName, hostnames }) {
  const query = new URLSearchParams({ name: zoneName, status: "active", per_page: "50" });
  const zones = await cloudflareRequest(`/zones?${query}`, { token });
  const matches = (Array.isArray(zones) ? zones : [])
    .filter((zone) => zone?.name === zoneName && zone?.status === "active");
  if (matches.length !== 1) {
    throw new Error(`Expected one active Cloudflare zone for ${zoneName}; found ${matches.length}.`);
  }
  const zoneId = matches[0].id;
  const rulesets = await cloudflareRequest(`/zones/${encodeURIComponent(zoneId)}/rulesets`, { token });
  const entrypoints = (Array.isArray(rulesets) ? rulesets : [])
    .filter((ruleset) => ruleset?.kind === "zone" && ruleset?.phase === "http_request_firewall_custom");
  if (entrypoints.length !== 1) {
    throw new Error(`Expected one custom-firewall entrypoint; found ${entrypoints.length}.`);
  }
  const ruleset = await cloudflareRequest(
    `/zones/${encodeURIComponent(zoneId)}/rulesets/${encodeURIComponent(entrypoints[0].id)}`,
    { token },
  );
  const rules = Array.isArray(ruleset?.rules) ? ruleset.rules : [];
  const candidates = rules.filter((rule) =>
    rule?.ref === ACCESSIBILITY_RULE_REF || rule?.description === ACCESSIBILITY_RULE_DESCRIPTION);
  if (candidates.length !== 1) {
    throw new Error(`Expected one AzylGo accessibility rule; found ${candidates.length}.`);
  }
  const current = candidates[0];
  if (rules[0]?.id !== current.id) {
    throw new Error("Cloudflare reported a top-rule no-op, but the AzylGo rule is not first.");
  }

  const desired = buildAccessibilitySkipRule(hostnames);
  const updated = await cloudflareRequest(
    `/zones/${encodeURIComponent(zoneId)}/rulesets/${encodeURIComponent(ruleset.id)}/rules/${encodeURIComponent(current.id)}`,
    { method: "PATCH", token, body: desired },
  );
  const updatedRules = Array.isArray(updated?.rules) ? updated.rules : [];
  const verified = updatedRules.find((rule) => rule?.id === current.id || rule?.ref === ACCESSIBILITY_RULE_REF);
  if (updatedRules[0]?.id !== verified?.id || !sameRuleDefinition(verified, desired)) {
    throw new Error("Cloudflare did not preserve and update the first AzylGo accessibility rule.");
  }
  return {
    zone: zoneName,
    hostnames,
    customRule: { rulesetId: updated.id, ruleId: verified.id, state: "updated_top_rule_without_position" },
  };
}

export async function ensureCloudflareAccessibilitySafely({ token, zoneName, hostnames }) {
  try {
    return await ensureCloudflareAccessibility({ token, zoneName, hostnames });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!TOP_RULE_NOOP.test(message)) throw error;
    return repairTopRuleWithoutPosition({ token, zoneName, hostnames });
  }
}

export async function main() {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  const zoneName = normalizedZoneName(process.env.CLOUDFLARE_ZONE_NAME);
  const hostnames = normalizeHostnames(
    String(process.env.AZYLGO_PRODUCTION_HOSTNAMES || DEFAULT_HOSTNAMES.join(","))
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const result = await ensureCloudflareAccessibilitySafely({ token, zoneName, hostnames });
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

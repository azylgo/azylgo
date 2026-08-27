#!/usr/bin/env node

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_ZONE_NAME = "azylgo.pl";
export const DEFAULT_HOSTNAMES = Object.freeze([
  "azylgo.pl",
  "app.azylgo.pl",
  "www.azylgo.pl",
]);

const V1_HOSTNAMES = new Set(DEFAULT_HOSTNAMES);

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
    if (!V1_HOSTNAMES.has(hostname)) {
      throw new Error(`Hostname is outside the v1 public topology: ${hostname}`);
    }
    if (seen.has(hostname)) continue;
    seen.add(hostname);
    result.push(hostname);
  }
  if (!result.length) throw new Error("At least one v1 hostname is required.");
  return result;
}

export function buildAccessibilityAudit(hostnames = DEFAULT_HOSTNAMES) {
  return {
    hostnames: normalizeHostnames(hostnames),
    mutationAllowed: false,
    zoneSettings: "unchanged",
    botManagement: "unchanged",
    firewallRules: "unchanged",
    retainedProtection: [
      "Cloudflare DDoS protection",
      "managed WAF",
      "bot protection",
      "browser integrity checks",
      "rate limiting",
      "application authentication",
    ],
  };
}

export async function main(argv = process.argv.slice(2)) {
  if (!argv.includes("--dry-run")) {
    throw new Error("Cloudflare accessibility mutation is disabled; this command is audit-only.");
  }
  const zoneName = cleanHostname(process.env.CLOUDFLARE_ZONE_NAME || DEFAULT_ZONE_NAME);
  if (zoneName !== DEFAULT_ZONE_NAME) throw new Error("Accessibility audit is limited to the AzylGo zone.");
  const hostnames = normalizeHostnames(
    String(process.env.AZYLGO_PRODUCTION_HOSTNAMES || DEFAULT_HOSTNAMES.join(","))
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  console.log(JSON.stringify({ dryRun: true, zoneName, ...buildAccessibilityAudit(hostnames) }));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

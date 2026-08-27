#!/usr/bin/env node

import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const REQUIRED_PROBE_NAMES = Object.freeze([
  "active-zone",
  "zone-dns",
  "email-sending-collection",
  "worker-settings",
  "worker-secrets",
  "worker-domains",
  "d1-database",
]);

const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const DATABASE_ID_PATTERN = /^[a-f0-9-]{32,64}$/i;

function requireConfiguration(value, pattern, label) {
  const candidate = String(value || "").trim();
  if (!pattern.test(candidate)) throw new Error(`${label} is invalid.`);
  return candidate;
}

function safeCandidateName(value) {
  const candidate = String(value || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(candidate)) {
    throw new Error("Cloudflare credential candidate name is invalid.");
  }
  return candidate;
}

function safeProbeError(candidateName, probeName, status) {
  const error = new Error(
    `${candidateName} failed read-only Cloudflare capability probe ${probeName}`
      + `${Number.isInteger(status) ? ` (HTTP ${status})` : ""}.`,
  );
  error.candidateName = candidateName;
  error.probeName = probeName;
  if (Number.isInteger(status)) error.status = status;
  return error;
}

async function probeJson({ fetchImpl, token, path, candidateName, probeName }) {
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw safeProbeError(candidateName, probeName);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw safeProbeError(candidateName, probeName, response.status);
  }
  if (!response.ok || payload?.success !== true || !("result" in payload)) {
    throw safeProbeError(candidateName, probeName, response.status);
  }
  return payload.result;
}

export async function probeCloudflareCredential({
  candidate,
  accountId,
  databaseId,
  databaseName,
  workerName,
  zoneName,
  fetchImpl = globalThis.fetch,
}) {
  const candidateName = safeCandidateName(candidate?.name);
  const token = String(candidate?.token || "").trim();
  if (!token) throw safeProbeError(candidateName, "configured-token");

  const zoneQuery = new URLSearchParams({ name: zoneName, status: "active" });
  const zones = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "active-zone",
    path: `/zones?${zoneQuery}`,
  });
  const exactZones = (Array.isArray(zones) ? zones : []).filter((zone) => (
    String(zone?.name || "").trim().toLowerCase() === zoneName
    && zone?.status === "active"
  ));
  if (exactZones.length !== 1 || !ACCOUNT_ID_PATTERN.test(String(exactZones[0]?.id || ""))) {
    throw safeProbeError(candidateName, "active-zone");
  }
  const zoneId = String(exactZones[0].id);

  const dnsQuery = new URLSearchParams({ name: zoneName });
  const dnsRecords = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "zone-dns",
    path: `/zones/${encodeURIComponent(zoneId)}/dns_records?${dnsQuery}`,
  });
  if (!Array.isArray(dnsRecords)) throw safeProbeError(candidateName, "zone-dns");

  const sendingSubdomains = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "email-sending-collection",
    path: `/zones/${encodeURIComponent(zoneId)}/email/sending/subdomains`,
  });
  if (!Array.isArray(sendingSubdomains)) {
    throw safeProbeError(candidateName, "email-sending-collection");
  }

  const workerBase = `/accounts/${encodeURIComponent(accountId)}`
    + `/workers/scripts/${encodeURIComponent(workerName)}`;
  const settings = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "worker-settings",
    path: `${workerBase}/settings`,
  });
  if (!settings || typeof settings !== "object" || !Array.isArray(settings.bindings)) {
    throw safeProbeError(candidateName, "worker-settings");
  }

  const secrets = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "worker-secrets",
    path: `${workerBase}/secrets`,
  });
  if (!Array.isArray(secrets)) throw safeProbeError(candidateName, "worker-secrets");

  const domainQuery = new URLSearchParams({ hostname: zoneName });
  const domains = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "worker-domains",
    path: `/accounts/${encodeURIComponent(accountId)}/workers/domains?${domainQuery}`,
  });
  if (!Array.isArray(domains)) throw safeProbeError(candidateName, "worker-domains");

  const database = await probeJson({
    fetchImpl,
    token,
    candidateName,
    probeName: "d1-database",
    path: `/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}`,
  });
  if (
    String(database?.uuid || "").trim().toLowerCase() !== databaseId.toLowerCase()
    || String(database?.name || "").trim() !== databaseName
  ) {
    throw safeProbeError(candidateName, "d1-database");
  }

  return {
    candidateName,
    token,
    zoneId,
    probes: [...REQUIRED_PROBE_NAMES],
  };
}

export async function selectCloudflareDeployCredential({
  candidates,
  accountId,
  databaseId,
  databaseName,
  workerName = "azylgo",
  zoneName = "azylgo.pl",
  fetchImpl = globalThis.fetch,
}) {
  const exactAccountId = requireConfiguration(
    accountId,
    ACCOUNT_ID_PATTERN,
    "CLOUDFLARE_ACCOUNT_ID",
  );
  const exactDatabaseId = requireConfiguration(
    databaseId,
    DATABASE_ID_PATTERN,
    "CLOUDFLARE_D1_DATABASE_ID",
  );
  if (String(databaseName || "").trim() !== "azylgo-portal") {
    throw new Error("CLOUDFLARE_D1_DATABASE_NAME is invalid.");
  }
  if (String(workerName || "").trim() !== "azylgo") {
    throw new Error("CLOUDFLARE_WORKER_NAME is invalid.");
  }
  if (String(zoneName || "").trim().toLowerCase() !== "azylgo.pl") {
    throw new Error("Cloudflare production zone name is invalid.");
  }

  const failures = [];
  const seenTokens = new Set();
  for (const rawCandidate of Array.isArray(candidates) ? candidates : []) {
    const candidateName = safeCandidateName(rawCandidate?.name);
    const token = String(rawCandidate?.token || "").trim();
    if (!token) {
      failures.push({ candidateName, probeName: "configured-token" });
      continue;
    }
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);
    try {
      return await probeCloudflareCredential({
        candidate: { name: candidateName, token },
        accountId: exactAccountId,
        databaseId: exactDatabaseId,
        databaseName: "azylgo-portal",
        workerName: "azylgo",
        zoneName: "azylgo.pl",
        fetchImpl,
      });
    } catch (error) {
      failures.push({
        candidateName,
        probeName: String(error?.probeName || "unknown"),
        ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
      });
    }
  }
  const summary = failures
    .map((failure) => `${failure.candidateName}:${failure.probeName}`
      + `${failure.status ? `:HTTP${failure.status}` : ""}`)
    .join(", ");
  throw new Error(
    `No Cloudflare credential passed every required read-only capability probe${summary ? ` (${summary})` : ""}.`,
  );
}

export async function main() {
  const selected = await selectCloudflareDeployCredential({
    // Ordering is deliberate: admin is preferred only after it passes every probe.
    candidates: [
      { name: "admin", token: process.env.ADMIN_TOKEN },
      { name: "primary", token: process.env.PRIMARY_TOKEN },
      { name: "legacy", token: process.env.LEGACY_TOKEN },
    ],
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID,
    databaseName: process.env.CLOUDFLARE_D1_DATABASE_NAME,
    workerName: process.env.CLOUDFLARE_WORKER_NAME,
    zoneName: "azylgo.pl",
  });
  const githubEnv = String(process.env.GITHUB_ENV || "").trim();
  if (!githubEnv) throw new Error("GITHUB_ENV is required for safe credential handoff.");
  // GitHub masks every secrets.* value. Write the chosen value only to GITHUB_ENV, never stdout.
  await appendFile(githubEnv, [
    `CLOUDFLARE_API_TOKEN=${selected.token}`,
    `CLOUDFLARE_ZONE_ID=${selected.zoneId}`,
    `CLOUDFLARE_CREDENTIAL_SOURCE=${selected.candidateName}`,
    "",
  ].join("\n"), "utf8");
  console.log(JSON.stringify({
    selectedCredential: selected.candidateName,
    capabilityProbes: selected.probes,
    tokenExposed: false,
  }));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

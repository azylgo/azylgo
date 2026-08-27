#!/usr/bin/env node

import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const DEFAULT_ZONE_NAME = "azylgo.pl";
export const DEFAULT_WORKER_NAME = "azylgo";
export const DEFAULT_HOSTNAMES = Object.freeze(["azylgo.pl"]);
export const DEFAULT_REGION_KEY = "eu";
export const WEB_DNS_TYPES = Object.freeze(new Set(["A", "AAAA", "CNAME"]));
export const VERIFIER_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const DEFAULT_VERIFY_ATTEMPTS = 24;
const DEFAULT_VERIFY_DELAY_MS = 5_000;
const BUILD_SHA_PATTERN = /^[a-f0-9]{40}$/;

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

function cleanHostname(value) {
  const hostname = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname.length > 253) throw new Error("Invalid empty or oversized hostname.");
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)) {
    throw new Error(`Invalid hostname: ${hostname}`);
  }
  return hostname;
}

function positiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, maximum);
}

function nonNegativeInteger(value, fallback, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, maximum);
}

export function normalizeExpectedBuildSha(value) {
  const candidate = String(value || "").trim().toLowerCase();
  if (!candidate) return undefined;
  if (!BUILD_SHA_PATTERN.test(candidate)) {
    throw new Error("AZYLGO_EXPECTED_BUILD_SHA must be a full 40-character hexadecimal commit SHA.");
  }
  return candidate;
}

export function isExactHealthBody(body, { release = "v1", buildSha } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body).sort();
  if (keys.join(",") !== "buildSha,release,service,status") return false;
  const reportedBuildSha = body.buildSha;
  if (reportedBuildSha !== "unknown"
    && (typeof reportedBuildSha !== "string" || !BUILD_SHA_PATTERN.test(reportedBuildSha))) {
    return false;
  }
  const requiredBuildSha = normalizeExpectedBuildSha(buildSha);
  return body.status === "ok"
    && body.service === "azylgo"
    && body.release === release
    && (!requiredBuildSha || reportedBuildSha === requiredBuildSha);
}

export function normalizeHostnames(values = DEFAULT_HOSTNAMES) {
  const unique = [];
  const seen = new Set();
  for (const value of values) {
    const hostname = cleanHostname(value);
    if (!seen.has(hostname)) {
      seen.add(hostname);
      unique.push(hostname);
    }
  }
  if (unique.length === 0) throw new Error("At least one production hostname is required.");
  return unique;
}

export function buildAttachPayload({ hostname, service, zoneId }) {
  const normalizedHostname = cleanHostname(hostname);
  const normalizedService = String(service || "").trim();
  const normalizedZoneId = String(zoneId || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(normalizedService)) throw new Error("Invalid Worker service name.");
  if (!/^[a-f0-9]{32}$/i.test(normalizedZoneId)) throw new Error("Invalid Cloudflare zone ID.");
  return {
    hostname: normalizedHostname,
    service: normalizedService,
    zone_id: normalizedZoneId,
  };
}

export function buildRegionalHostnameCreatePayload({ hostname, regionKey = DEFAULT_REGION_KEY }) {
  const normalizedHostname = cleanHostname(hostname);
  const normalizedRegionKey = String(regionKey || "").trim().toLowerCase();
  if (!/^[a-z0-9-]{2,32}$/.test(normalizedRegionKey)) throw new Error("Invalid Cloudflare region key.");
  return { hostname: normalizedHostname, region_key: normalizedRegionKey };
}

export function conflictingWebRecords(records, hostname) {
  const expected = cleanHostname(hostname);
  return (Array.isArray(records) ? records : []).filter((record) => {
    const name = String(record?.name || "").toLowerCase().replace(/\.$/, "");
    const type = String(record?.type || "").toUpperCase();
    return name === expected && WEB_DNS_TYPES.has(type);
  });
}

export function prioritizeIpAddresses(values) {
  const addresses = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const address = String(value || "").trim();
    if (!isIP(address) || seen.has(address)) continue;
    seen.add(address);
    addresses.push(address);
  }
  return addresses.sort((left, right) => {
    const familyDifference = isIP(left) - isIP(right);
    return familyDifference || left.localeCompare(right);
  });
}

export function parseDnsAnswers(payload) {
  if (!payload || Number(payload.Status) !== 0) return [];
  return prioritizeIpAddresses(
    (Array.isArray(payload.Answer) ? payload.Answer : [])
      .filter((answer) => [1, 28].includes(Number(answer?.type)))
      .map((answer) => answer?.data),
  );
}

export function describeUnexpectedResponse(response) {
  const headers = response?.headers ?? {};
  const body = String(response?.body || "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
  const details = [
    `HTTP ${Number(response?.status) || 0}`,
    headers.server ? `server=${headers.server}` : "",
    headers["content-type"] ? `content-type=${headers["content-type"]}` : "",
    headers["cf-ray"] ? `cf-ray=${headers["cf-ray"]}` : "",
    headers["cf-mitigated"] ? `cf-mitigated=${headers["cf-mitigated"]}` : "",
    headers.location ? `location=${headers.location}` : "",
    body ? `body=${JSON.stringify(body)}` : "body=<empty>",
  ].filter(Boolean);
  return details.join("; ");
}

function cloudflareError(status, payload) {
  const errors = Array.isArray(payload?.errors) ? payload.errors : [];
  const details = errors
    .map((error) => [error?.code, error?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function jsonRequest(url, { token, method = "GET", body, headers = {}, timeoutMs = 60_000 } = {}) {
  const requestHeaders = { accept: "application/json", ...headers };
  if (token) requestHeaders.authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method,
    headers: requestHeaders,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Expected JSON from ${new URL(url).hostname}, received HTTP ${response.status}.`);
    }
  }
  if (!response.ok || payload.success === false) {
    throw new Error(cloudflareError(response.status, payload));
  }
  return payload;
}

async function getActiveZone({ token, zoneName }) {
  const query = new URLSearchParams({ name: zoneName, status: "active", per_page: "50" });
  const payload = await jsonRequest(`${CLOUDFLARE_API_ROOT}/zones?${query}`, { token });
  const zones = (Array.isArray(payload.result) ? payload.result : [])
    .filter((zone) => zone?.name === zoneName && zone?.status === "active");
  if (zones.length !== 1) {
    throw new Error(`Expected exactly one active Cloudflare zone for ${zoneName}, found ${zones.length}.`);
  }
  return zones[0];
}

async function listWorkerDomains({ token, accountId, hostname }) {
  const query = new URLSearchParams({ hostname });
  const payload = await jsonRequest(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/domains?${query}`,
    { token },
  );
  return (Array.isArray(payload.result) ? payload.result : [])
    .filter((domain) => String(domain?.hostname || "").toLowerCase() === hostname);
}

async function listExactDnsRecords({ token, zoneId, hostname }) {
  const query = new URLSearchParams({ name: hostname, per_page: "100" });
  const payload = await jsonRequest(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/dns_records?${query}`,
    { token },
  );
  return Array.isArray(payload.result) ? payload.result : [];
}

async function attachWorkerDomain({ token, accountId, workerName, zoneId, hostname }) {
  const payload = buildAttachPayload({ hostname, service: workerName, zoneId });
  const response = await jsonRequest(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/domains`,
    {
      token,
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: 120_000,
    },
  );
  const domain = response.result;
  if (domain?.hostname !== hostname || domain?.service !== workerName) {
    throw new Error(`Cloudflare did not attach ${hostname} to ${workerName} as requested.`);
  }
  return domain;
}

export async function ensureWorkerDomains({ token, accountId, zoneName, workerName, hostnames }) {
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  if (!/^[a-f0-9]{32}$/i.test(String(accountId || ""))) throw new Error("CLOUDFLARE_ACCOUNT_ID is invalid.");
  const normalizedZone = cleanHostname(zoneName);
  const normalizedHostnames = normalizeHostnames(hostnames);
  if (normalizedHostnames.some((hostname) => hostname !== normalizedZone && !hostname.endsWith(`.${normalizedZone}`))) {
    throw new Error("Every production hostname must belong to the configured Cloudflare zone.");
  }

  const zone = await getActiveZone({ token, zoneName: normalizedZone });
  const preflight = [];
  for (const hostname of normalizedHostnames) {
    const domains = await listWorkerDomains({ token, accountId, hostname });
    if (domains.length > 1) throw new Error(`Cloudflare returned duplicate Worker custom domains for ${hostname}.`);
    if (domains.length === 1) {
      if (domains[0].service !== workerName) {
        throw new Error(`${hostname} is already attached to another Worker: ${domains[0].service}.`);
      }
      preflight.push({ hostname, state: "already_attached", domain: domains[0] });
      continue;
    }

    const records = await listExactDnsRecords({ token, zoneId: zone.id, hostname });
    const conflicts = conflictingWebRecords(records, hostname);
    if (conflicts.length) {
      const types = [...new Set(conflicts.map((record) => record.type))].join(", ");
      throw new Error(`${hostname} has an existing web DNS record (${types}); refusing to replace it automatically.`);
    }
    preflight.push({ hostname, state: "missing" });
  }

  const results = [];
  for (const item of preflight) {
    if (item.state === "already_attached") {
      results.push({ hostname: item.hostname, state: item.state, service: workerName });
      continue;
    }
    const domain = await attachWorkerDomain({
      token,
      accountId,
      workerName,
      zoneId: zone.id,
      hostname: item.hostname,
    });
    results.push({ hostname: item.hostname, state: "attached", service: domain.service });
  }
  return results;
}

export async function ensureRegionalHostnames({
  token,
  zoneName,
  hostnames,
  regionKey = DEFAULT_REGION_KEY,
}) {
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  const normalizedZone = cleanHostname(zoneName);
  const normalizedHostnames = normalizeHostnames(hostnames);
  const target = buildRegionalHostnameCreatePayload({
    hostname: normalizedHostnames[0],
    regionKey,
  }).region_key;
  if (normalizedHostnames.some((hostname) => hostname !== normalizedZone && !hostname.endsWith(`.${normalizedZone}`))) {
    throw new Error("Every regional hostname must belong to the configured Cloudflare zone.");
  }

  const zone = await getActiveZone({ token, zoneName: normalizedZone });
  const collectionUrl = `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zone.id)}/addressing/regional_hostnames`;
  const listed = await jsonRequest(collectionUrl, { token });
  const existing = new Map();
  for (const item of Array.isArray(listed.result) ? listed.result : []) {
    const hostname = String(item?.hostname || "").trim().toLowerCase();
    if (!normalizedHostnames.includes(hostname)) continue;
    if (existing.has(hostname)) throw new Error(`Cloudflare returned duplicate Regional Hostnames for ${hostname}.`);
    existing.set(hostname, item);
  }

  const results = [];
  for (const hostname of normalizedHostnames) {
    const current = existing.get(hostname);
    if (current && String(current.region_key || "").toLowerCase() === target) {
      results.push({ hostname, state: "already_regional", regionKey: target });
      continue;
    }

    const response = current
      ? await jsonRequest(`${collectionUrl}/${encodeURIComponent(hostname)}`, {
        token,
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ region_key: target }),
      })
      : await jsonRequest(collectionUrl, {
        token,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildRegionalHostnameCreatePayload({ hostname, regionKey: target })),
      });
    if (
      String(response.result?.hostname || "").toLowerCase() !== hostname
      || String(response.result?.region_key || "").toLowerCase() !== target
    ) {
      throw new Error(`Cloudflare did not regionalize ${hostname} in ${target} as requested.`);
    }
    results.push({
      hostname,
      state: current ? "region_updated" : "regionalized",
      regionKey: target,
    });
  }
  return results;
}

async function resolveDnsType(hostname, type) {
  const query = new URLSearchParams({ name: hostname, type });
  const payload = await jsonRequest(`https://cloudflare-dns.com/dns-query?${query}`, {
    headers: { accept: "application/dns-json" },
    timeoutMs: 20_000,
  });
  return parseDnsAnswers(payload);
}

async function resolveWithDoh(hostname) {
  const ipv4 = (await resolveDnsType(hostname, "A"))
    .filter((address) => isIP(address) === 4);
  if (ipv4.length) return ipv4;
  return (await resolveDnsType(hostname, "AAAA"))
    .filter((address) => isIP(address) === 6);
}

export function requestViaAddress({ hostname, address, path, method = "GET", timeoutMs = 20_000 }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const family = isIP(address);
    if (!family) {
      rejectPromise(new Error(`Invalid resolved address for ${hostname}: ${address}`));
      return;
    }

    let settled = false;
    const rejectOnce = (error) => {
      if (settled) return;
      settled = true;
      rejectPromise(error instanceof Error ? error : new Error(String(error)));
    };
    const resolveOnce = (value) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };

    const request = httpsRequest({
      protocol: "https:",
      hostname: address,
      family,
      autoSelectFamily: false,
      port: 443,
      path,
      method,
      servername: hostname,
      rejectUnauthorized: true,
      headers: {
        host: hostname,
        accept: "application/json,text/plain,*/*",
        "accept-language": "pl-PL,pl;q=0.9,en;q=0.8",
        "cache-control": "no-cache",
        pragma: "no-cache",
        "user-agent": VERIFIER_USER_AGENT,
      },
    }, (response) => {
      const chunks = [];
      let total = 0;
      response.once("error", rejectOnce);
      response.on("data", (chunk) => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          request.destroy(new Error("Verification response exceeded 1 MB."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        resolveOnce({
          status: response.statusCode || 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
          address,
        });
      });
    });
    request.once("socket", (socket) => socket.once("error", rejectOnce));
    request.once("error", rejectOnce);
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`Timed out reaching ${hostname}${path}.`)));
    request.end();
  });
}

async function requestFirstHealthyAddress({ hostname, path, expectedStatus }) {
  const addresses = await resolveWithDoh(hostname);
  if (!addresses.length) throw new Error(`DNS-over-HTTPS returned no public address for ${hostname}.`);
  const errors = [];
  for (const address of addresses) {
    try {
      const response = await requestViaAddress({ hostname, address, path });
      if (response.status === expectedStatus) return response;
      errors.push(`${address}: ${describeUnexpectedResponse(response)}`);
    } catch (error) {
      errors.push(`${address}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`${hostname}${path} failed through all resolved addresses: ${errors.join("; ")}`);
}

export async function verifyProductionHostname({
  hostname,
  release = "v1",
  buildSha,
  attempts = DEFAULT_VERIFY_ATTEMPTS,
  delayMs = DEFAULT_VERIFY_DELAY_MS,
}) {
  const normalizedHostname = cleanHostname(hostname);
  const requiredBuildSha = normalizeExpectedBuildSha(buildSha);
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const health = await requestFirstHealthyAddress({
        hostname: normalizedHostname,
        path: "/healthz",
        expectedStatus: 200,
      });
      const body = JSON.parse(health.body);
      const buildShaHeader = health.headers["x-azylgo-build-sha"];
      if (!isExactHealthBody(body, { release, buildSha: requiredBuildSha })
        || Array.isArray(buildShaHeader)
        || buildShaHeader !== body.buildSha) {
        throw new Error(`Unexpected health response: ${describeUnexpectedResponse(health)}`);
      }
      const api = await requestFirstHealthyAddress({
        hostname: normalizedHostname,
        path: "/api/portal/intake",
        expectedStatus: 401,
      });
      return {
        hostname: normalizedHostname,
        release: body.release,
        buildSha: body.buildSha,
        healthStatus: health.status,
        apiStatus: api.status,
        address: health.address,
      };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(delayMs);
    }
  }
  throw new Error(
    `Could not verify ${normalizedHostname} after ${attempts} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

export async function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const verifyOnly = argv.includes("--verify-only");
  const zoneName = cleanHostname(process.env.CLOUDFLARE_ZONE_NAME || DEFAULT_ZONE_NAME);
  const workerName = String(process.env.CLOUDFLARE_WORKER_NAME || DEFAULT_WORKER_NAME).trim();
  const hostnames = normalizeHostnames(
    String(process.env.AZYLGO_PRODUCTION_HOSTNAMES || DEFAULT_HOSTNAMES.join(","))
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const attempts = positiveInteger(process.env.AZYLGO_VERIFY_ATTEMPTS, DEFAULT_VERIFY_ATTEMPTS, 60);
  const delayMs = nonNegativeInteger(process.env.AZYLGO_VERIFY_DELAY_MS, DEFAULT_VERIFY_DELAY_MS, 60_000);
  const buildSha = normalizeExpectedBuildSha(process.env.AZYLGO_EXPECTED_BUILD_SHA);

  if (dryRun) {
    console.log(JSON.stringify({
      dryRun: true,
      zoneName,
      workerName,
      hostnames,
      expectedBuildSha: buildSha ?? null,
      mutations: "attach-missing-worker-custom-domains-and-regionalize-eu",
      untouched: [
        "MX",
        "TXT",
        "DKIM",
        "DMARC",
        "app.azylgo.pl",
        "www.azylgo.pl",
      ],
      aliasMutation: "scripts/cutover-cloudflare-aliases.mjs only",
      verification: [
        "IPv4-first DNS-over-HTTPS",
        "hostname TLS",
        "browser-compatible headers",
        buildSha ? `/healthz=v1+${buildSha}` : "/healthz=v1+reported-build-sha",
        "/api/portal/intake=401",
      ],
    }));
    return;
  }

  if (!verifyOnly) {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const ensured = await ensureWorkerDomains({
      token,
      accountId,
      zoneName,
      workerName,
      hostnames,
    });
    const regional = await ensureRegionalHostnames({
      token,
      zoneName,
      hostnames,
    });
    console.log(JSON.stringify({ domains: ensured, regional }));
  }

  const verified = [];
  for (const hostname of hostnames) {
    verified.push(await verifyProductionHostname({ hostname, buildSha, attempts, delayMs }));
  }
  console.log(JSON.stringify({ verified }));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

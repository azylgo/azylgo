#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyProductionHostname } from "./ensure-cloudflare-domains.mjs";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const CANONICAL_HOSTNAME = "azylgo.pl";
export const CANONICAL_WORKER_NAME = "azylgo";
export const ALIAS_HOSTNAMES = Object.freeze(["app.azylgo.pl", "www.azylgo.pl"]);
export const RETIRED_WORKER_SERVICES = Object.freeze([
  "azylgo-app-sites-proxy",
  "panasiuk95--azylgo-app",
]);
export const RETIRED_SITES_CNAME = "custom-domains.chatgpt.site";
export const REQUIRED_REDIRECT_HEADERS = Object.freeze({
  "cache-control": "private, no-store, max-age=0",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
});
export const APPROVED_STRICT_TRANSPORT_SECURITY_POLICIES = Object.freeze([
  REQUIRED_REDIRECT_HEADERS["strict-transport-security"],
  "max-age=15552000; includeSubDomains; preload",
]);

const BUILD_SHA_PATTERN = /^[a-f0-9]{40}$/;
const CLOUDFLARE_ID_PATTERN = /^[a-f0-9]{32}$/i;
const DOMAIN_ID_PATTERN = /^[a-f0-9-]{32,64}$/i;
const WORKER_CUSTOM_DOMAIN_DNS_PENDING = "WORKER_CUSTOM_DOMAIN_DNS_PENDING";
const DEFAULT_ATTEMPTS = 30;
const DEFAULT_DELAY_MS = 2_000;

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

function normalizeHostname(value) {
  return String(value || "").trim().toLowerCase().replace(/\.$/, "");
}

function normalizeCname(value) {
  return normalizeHostname(value);
}

function unknownDnsSummary(dnsRecords) {
  return dnsRecords
    .map((record) => `${String(record?.type || "?").toUpperCase()}:${normalizeCname(record?.content) || "?"}`)
    .join(", ")
    .slice(0, 500);
}

function workerCustomDomainDnsCoreMatches(record, alias) {
  return (
    normalizeHostname(record?.name) === alias
    && String(record?.type || "").trim().toUpperCase() === "AAAA"
    && String(record?.content || "").trim().toLowerCase() === "100::"
    && record?.proxied === true
  );
}

function workerDnsMetaMatchesDomain(record, domainId) {
  const meta = record?.meta;
  if (meta !== undefined && (typeof meta !== "object" || meta === null || Array.isArray(meta))) {
    return false;
  }
  if (
    meta?.origin_worker_id !== undefined
    && String(meta.origin_worker_id).trim() !== domainId
  ) {
    return false;
  }
  return meta?.read_only === undefined || meta.read_only === true;
}

function isWorkerCustomDomainDnsRecord(record, alias, domainId) {
  return (
    workerCustomDomainDnsCoreMatches(record, alias)
    && CLOUDFLARE_ID_PATTERN.test(String(record?.id || "").trim())
    && workerDnsMetaMatchesDomain(record, domainId)
  );
}

function isPendingWorkerCustomDomainDnsRecord(record, alias) {
  const recordId = String(record?.id || "").trim();
  const originWorkerId = String(record?.meta?.origin_worker_id || "").trim();
  return (
    workerCustomDomainDnsCoreMatches(record, alias)
    && CLOUDFLARE_ID_PATTERN.test(recordId)
    && DOMAIN_ID_PATTERN.test(originWorkerId)
    && record?.meta?.read_only === true
  );
}

function workerCustomDomainDnsPendingError(alias, dnsRecords) {
  const error = new Error(
    `${alias} has an unknown DNS record while its Worker custom-domain ownership is still propagating; refusing cutover (${unknownDnsSummary(dnsRecords)}).`,
  );
  error.code = WORKER_CUSTOM_DOMAIN_DNS_PENDING;
  return error;
}

function retiredSitesCnameRestorePayload(record, alias) {
  const ttl = Number(record?.ttl);
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 86_400 || typeof record?.proxied !== "boolean") {
    throw new Error(`${alias} retired Sites CNAME cannot be restored exactly; refusing cutover.`);
  }
  const payload = {
    type: "CNAME",
    name: alias,
    content: RETIRED_SITES_CNAME,
    ttl,
    proxied: record.proxied,
  };
  if (record.comment !== undefined && record.comment !== null) {
    if (typeof record.comment !== "string" || record.comment.length > 500) {
      throw new Error(`${alias} retired Sites CNAME comment cannot be restored exactly.`);
    }
    payload.comment = record.comment;
  }
  if (record.tags !== undefined) {
    if (
      !Array.isArray(record.tags)
      || record.tags.length > 100
      || !record.tags.every((tag) => typeof tag === "string" && tag.length <= 256)
    ) {
      throw new Error(`${alias} retired Sites CNAME tags cannot be restored exactly.`);
    }
    payload.tags = [...record.tags];
  }
  if (record.settings !== undefined && record.settings !== null) {
    if (typeof record.settings !== "object" || Array.isArray(record.settings)) {
      throw new Error(`${alias} retired Sites CNAME settings cannot be restored exactly.`);
    }
    const settings = Object.entries(record.settings);
    if (settings.some(([name, value]) => (
      !["flatten_cname", "ipv4_only", "ipv6_only"].includes(name)
      || typeof value !== "boolean"
    ))) {
      throw new Error(`${alias} retired Sites CNAME settings cannot be restored exactly.`);
    }
    if (settings.length > 0) payload.settings = Object.fromEntries(settings);
  }
  return payload;
}

function requireExactAlias(value) {
  const hostname = normalizeHostname(value);
  if (!ALIAS_HOSTNAMES.includes(hostname)) {
    throw new Error(`Refusing to operate outside the two approved aliases: ${hostname || "<empty>"}.`);
  }
  return hostname;
}

function requireCloudflareId(value, label) {
  const candidate = String(value || "").trim();
  if (!CLOUDFLARE_ID_PATTERN.test(candidate)) {
    throw new Error(`${label} is invalid.`);
  }
  return candidate;
}

function requireDomainId(value) {
  const candidate = String(value || "").trim();
  if (!DOMAIN_ID_PATTERN.test(candidate)) {
    throw new Error("Worker custom-domain ID is invalid.");
  }
  return candidate;
}

function requireBuildSha(value) {
  const candidate = String(value || "").trim().toLowerCase();
  if (!BUILD_SHA_PATTERN.test(candidate)) {
    throw new Error("AZYLGO_EXPECTED_BUILD_SHA must be the full deployed commit SHA.");
  }
  return candidate;
}

function cloudflareError(status, payload) {
  const details = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map((item) => [item?.code, item?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ")
    .slice(0, 600);
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function apiJson(url, {
  token,
  fetchImpl = globalThis.fetch,
  method = "GET",
  body,
  timeoutMs = 60_000,
} = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Expected JSON from Cloudflare API, received HTTP ${response.status}.`);
    }
  }
  if (!response.ok || payload?.success === false) {
    throw new Error(cloudflareError(response.status, payload));
  }
  return payload;
}

async function resolveActiveZone({ token, zoneId, fetchImpl = globalThis.fetch }) {
  if (zoneId) {
    return {
      id: requireCloudflareId(zoneId, "CLOUDFLARE_ZONE_ID"),
      name: CANONICAL_HOSTNAME,
    };
  }
  const query = new URLSearchParams({
    name: CANONICAL_HOSTNAME,
    status: "active",
    per_page: "50",
  });
  const payload = await apiJson(`${CLOUDFLARE_API_ROOT}/zones?${query}`, {
    token,
    fetchImpl,
  });
  const zones = (Array.isArray(payload?.result) ? payload.result : []).filter((zone) => (
    normalizeHostname(zone?.name) === CANONICAL_HOSTNAME
    && zone?.status === "active"
  ));
  if (zones.length !== 1) {
    throw new Error("Expected exactly one active Cloudflare zone for azylgo.pl.");
  }
  return {
    id: requireCloudflareId(zones[0]?.id, "Cloudflare zone ID"),
    name: CANONICAL_HOSTNAME,
  };
}

async function listAliasDomains({ token, accountId, hostname, fetchImpl }) {
  const alias = requireExactAlias(hostname);
  const query = new URLSearchParams({ hostname: alias });
  const payload = await apiJson(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/domains?${query}`,
    { token, fetchImpl },
  );
  const domains = Array.isArray(payload?.result) ? payload.result : [];
  if (domains.some((domain) => normalizeHostname(domain?.hostname) !== alias)) {
    throw new Error(`Cloudflare returned a custom domain outside the exact ${alias} query.`);
  }
  return domains;
}

async function listAliasDnsRecords({ token, zoneId, hostname, fetchImpl }) {
  const alias = requireExactAlias(hostname);
  const query = new URLSearchParams({ name: alias, per_page: "100" });
  const payload = await apiJson(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/dns_records?${query}`,
    { token, fetchImpl },
  );
  const records = Array.isArray(payload?.result) ? payload.result : [];
  if (records.some((record) => normalizeHostname(record?.name) !== alias)) {
    throw new Error(`Cloudflare returned a DNS record outside the exact ${alias} query.`);
  }
  return records;
}

export function classifyAliasSnapshot({
  hostname,
  domains = [],
  dnsRecords = [],
  zoneId,
}) {
  const alias = requireExactAlias(hostname);
  const expectedZoneId = requireCloudflareId(zoneId, "Cloudflare zone ID");
  if (!Array.isArray(domains) || !Array.isArray(dnsRecords)) {
    throw new Error(`Invalid Cloudflare alias snapshot for ${alias}.`);
  }
  if (domains.length > 1) {
    throw new Error(`Cloudflare returned duplicate Worker custom domains for ${alias}.`);
  }
  if (domains.length === 1) {
    const domain = domains[0];
    if (
      normalizeHostname(domain?.hostname) !== alias
      || String(domain?.zone_id || "").trim() !== expectedZoneId
      || normalizeHostname(domain?.zone_name) !== CANONICAL_HOSTNAME
    ) {
      throw new Error(`Worker custom-domain ownership metadata is invalid for ${alias}.`);
    }
    const service = String(domain?.service || "").trim();
    const domainId = requireDomainId(domain?.id);
    const hasExpectedWorkerDns = (
      dnsRecords.length === 0
      || (
        dnsRecords.length === 1
        && isWorkerCustomDomainDnsRecord(dnsRecords[0], alias, domainId)
      )
    );
    if (!hasExpectedWorkerDns) {
      throw new Error(
        `${alias} has an unknown DNS record alongside its Worker custom domain; refusing cutover (${unknownDnsSummary(dnsRecords)}).`,
      );
    }
    if (service === CANONICAL_WORKER_NAME) {
      return { hostname: alias, state: "canonical_worker", service, domainId };
    }
    if (RETIRED_WORKER_SERVICES.includes(service)) {
      return { hostname: alias, state: "retired_worker", service, domainId };
    }
    throw new Error(`${alias} is attached to an unknown Worker service: ${service || "<empty>"}.`);
  }

  if (dnsRecords.length === 0) {
    return { hostname: alias, state: "open" };
  }
  if (dnsRecords.length === 1 && isPendingWorkerCustomDomainDnsRecord(dnsRecords[0], alias)) {
    throw workerCustomDomainDnsPendingError(alias, dnsRecords);
  }
  if (dnsRecords.length === 1) {
    const record = dnsRecords[0];
    if (
      normalizeHostname(record?.name) === alias
      && String(record?.type || "").trim().toUpperCase() === "CNAME"
      && normalizeCname(record?.content) === RETIRED_SITES_CNAME
    ) {
      return {
        hostname: alias,
        state: "retired_sites_cname",
        dnsRecordId: requireCloudflareId(record?.id, "Retired Sites CNAME record ID"),
        dnsRestore: retiredSitesCnameRestorePayload(record, alias),
      };
    }
  }
  throw new Error(`${alias} has an unknown DNS record; refusing cutover (${unknownDnsSummary(dnsRecords)}).`);
}

async function inspectAlias({ token, accountId, zoneId, hostname, fetchImpl }) {
  const [domains, dnsRecords] = await Promise.all([
    listAliasDomains({
      token,
      accountId,
      hostname,
      fetchImpl,
    }),
    listAliasDnsRecords({ token, zoneId, hostname, fetchImpl }),
  ]);
  return classifyAliasSnapshot({ hostname, domains, dnsRecords, zoneId });
}

function validateCredentials({ token, accountId }) {
  if (!String(token || "").trim()) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  return requireCloudflareId(accountId, "CLOUDFLARE_ACCOUNT_ID");
}

export async function discoverCanonicalRoutes({
  token,
  accountId,
  zoneId,
  fetchImpl = globalThis.fetch,
}) {
  const exactAccountId = validateCredentials({ token, accountId });
  const zone = await resolveActiveZone({ token, zoneId, fetchImpl });
  const snapshots = await Promise.all(ALIAS_HOSTNAMES.map((hostname) => inspectAlias({
    token,
    accountId: exactAccountId,
    zoneId: zone.id,
    hostname,
    fetchImpl,
  })));
  return [CANONICAL_HOSTNAME, ...snapshots
    .filter((snapshot) => snapshot.state === "canonical_worker")
    .map((snapshot) => snapshot.hostname)]
    .map((pattern) => ({ pattern, custom_domain: true }));
}

export async function preserveAttachedAliasesInConfig({
  configPath,
  token,
  accountId,
  zoneId,
  fetchImpl = globalThis.fetch,
}) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  if (
    !Array.isArray(config?.routes)
    || config.routes.length !== 1
    || config.routes[0]?.pattern !== CANONICAL_HOSTNAME
    || config.routes[0]?.custom_domain !== true
  ) {
    throw new Error("Generated Worker config must start with the exact apex-only route.");
  }
  const routes = await discoverCanonicalRoutes({ token, accountId, zoneId, fetchImpl });
  config.routes = routes;
  await writeFile(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
  return { routes };
}

async function detachRetiredWorkerDomain({ token, accountId, domainId, fetchImpl }) {
  await apiJson(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/domains/${encodeURIComponent(requireDomainId(domainId))}`,
    { token, fetchImpl, method: "DELETE" },
  );
}

async function deleteRetiredSitesCname({ token, zoneId, dnsRecordId, fetchImpl }) {
  await apiJson(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(requireCloudflareId(dnsRecordId, "Retired Sites CNAME record ID"))}`,
    { token, fetchImpl, method: "DELETE" },
  );
}

async function attachWorkerAlias({
  token,
  accountId,
  zoneId,
  hostname,
  service,
  fetchImpl,
}) {
  const alias = requireExactAlias(hostname);
  const exactService = String(service || "").trim();
  if (exactService !== CANONICAL_WORKER_NAME && !RETIRED_WORKER_SERVICES.includes(exactService)) {
    throw new Error(`Refusing to attach ${alias} to an unknown Worker service.`);
  }
  const payload = await apiJson(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/domains`,
    {
      token,
      fetchImpl,
      method: "PUT",
      timeoutMs: 120_000,
      body: {
        hostname: alias,
        service: exactService,
        zone_id: zoneId,
      },
    },
  );
  return classifyAliasSnapshot({
    hostname: alias,
    domains: [payload?.result],
    dnsRecords: [],
    zoneId,
  });
}

async function restoreRetiredSitesCname({ token, zoneId, snapshot, fetchImpl }) {
  if (snapshot?.state !== "retired_sites_cname" || !snapshot.dnsRestore) {
    throw new Error("Retired Sites CNAME restoration snapshot is invalid.");
  }
  await apiJson(
    `${CLOUDFLARE_API_ROOT}/zones/${encodeURIComponent(zoneId)}/dns_records`,
    {
      token,
      fetchImpl,
      method: "POST",
      body: snapshot.dnsRestore,
    },
  );
}

async function detachCanonicalAliasCreatedByThisRun({
  token,
  accountId,
  hostname,
  expectedDomainId,
  currentSnapshot,
  fetchImpl,
}) {
  const alias = requireExactAlias(hostname);
  const domainId = requireDomainId(expectedDomainId);
  if (
    currentSnapshot?.hostname !== alias
    || currentSnapshot?.state !== "canonical_worker"
    || currentSnapshot?.service !== CANONICAL_WORKER_NAME
    || currentSnapshot?.domainId !== domainId
  ) {
    throw new Error(`Refusing to detach an unproven canonical Worker domain for ${alias}.`);
  }
  await apiJson(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/domains/${encodeURIComponent(domainId)}`,
    { token, fetchImpl, method: "DELETE" },
  );
}

async function waitForOpenOrCanonicalAlias({
  token,
  accountId,
  zoneId,
  hostname,
  fetchImpl,
  sleepImpl,
  attempts,
  delayMs,
}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const snapshot = await inspectAlias({
        token,
        accountId,
        zoneId,
        hostname,
        fetchImpl,
      });
      if (snapshot.state === "open" || snapshot.state === "canonical_worker") return snapshot;
      if (snapshot.state !== "retired_worker" && snapshot.state !== "retired_sites_cname") {
        throw new Error(`Unexpected alias state for ${hostname}: ${snapshot.state}.`);
      }
      lastError = new Error(`${hostname} is still releasing its retired custom domain.`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await sleepImpl(delayMs);
  }
  throw new Error(
    `Timed out waiting for ${hostname} to become safe for attachment: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function waitForOpenAlias(options) {
  let lastError;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      const snapshot = await inspectAlias({
        token: options.token,
        accountId: options.accountId,
        zoneId: options.zoneId,
        hostname: options.hostname,
        fetchImpl: options.fetchImpl,
      });
      if (snapshot.state === "open") return snapshot;
      lastError = new Error(`${options.hostname} is still releasing the canonical Worker domain.`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < options.attempts) await options.sleepImpl(options.delayMs);
  }
  throw new Error(
    `Timed out waiting for ${options.hostname} to become open for restoration: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function waitForCanonicalAlias({
  token,
  accountId,
  zoneId,
  hostname,
  fetchImpl,
  sleepImpl,
  attempts,
  delayMs,
}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const snapshot = await inspectAlias({
        token,
        accountId,
        zoneId,
        hostname,
        fetchImpl,
      });
      if (snapshot.state === "canonical_worker") return snapshot;
      lastError = new Error(`${hostname} is not attached to ${CANONICAL_WORKER_NAME} yet.`);
    } catch (error) {
      lastError = error;
      if (
        error?.code !== WORKER_CUSTOM_DOMAIN_DNS_PENDING
        && /unknown Worker service|unknown DNS record|duplicate Worker custom domains|ownership metadata/.test(String(error?.message || error))
      ) {
        throw error;
      }
    }
    if (attempt < attempts) await sleepImpl(delayMs);
  }
  throw new Error(
    `Timed out waiting for ${hostname} on ${CANONICAL_WORKER_NAME}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

function restoredAliasMatches(snapshot, originalSnapshot) {
  if (originalSnapshot.state === "retired_worker") {
    return snapshot.state === "retired_worker" && snapshot.service === originalSnapshot.service;
  }
  return originalSnapshot.state === "retired_sites_cname"
    && snapshot.state === "retired_sites_cname"
    && JSON.stringify(snapshot.dnsRestore) === JSON.stringify(originalSnapshot.dnsRestore);
}

async function waitForRestoredAlias({
  token,
  accountId,
  zoneId,
  originalSnapshot,
  fetchImpl,
  sleepImpl,
  attempts,
  delayMs,
}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const snapshot = await inspectAlias({
        token,
        accountId,
        zoneId,
        hostname: originalSnapshot.hostname,
        fetchImpl,
      });
      if (restoredAliasMatches(snapshot, originalSnapshot)) return snapshot;
      lastError = new Error(`${originalSnapshot.hostname} has not returned to its saved target yet.`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await sleepImpl(delayMs);
  }
  throw new Error(
    `Timed out restoring ${originalSnapshot.hostname}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function compensateAliasCutover({
  token,
  accountId,
  zoneId,
  originalSnapshot,
  attachedCanonicalDomainId,
  fetchImpl,
  sleepImpl,
  attempts,
  delayMs,
}) {
  let current = await inspectAlias({
    token,
    accountId,
    zoneId,
    hostname: originalSnapshot.hostname,
    fetchImpl,
  });
  if (restoredAliasMatches(current, originalSnapshot)) return current;
  if (current.state === "canonical_worker") {
    await detachCanonicalAliasCreatedByThisRun({
      token,
      accountId,
      hostname: originalSnapshot.hostname,
      expectedDomainId: attachedCanonicalDomainId,
      currentSnapshot: current,
      fetchImpl,
    });
    current = await waitForOpenAlias({
      token,
      accountId,
      zoneId,
      hostname: originalSnapshot.hostname,
      fetchImpl,
      sleepImpl,
      attempts,
      delayMs,
    });
  }
  if (current.state !== "open") {
    throw new Error(`Refusing to overwrite unexpected ${originalSnapshot.hostname} state during restoration.`);
  }
  if (originalSnapshot.state === "retired_worker") {
    await attachWorkerAlias({
      token,
      accountId,
      zoneId,
      hostname: originalSnapshot.hostname,
      service: originalSnapshot.service,
      fetchImpl,
    });
  } else if (originalSnapshot.state === "retired_sites_cname") {
    await restoreRetiredSitesCname({ token, zoneId, snapshot: originalSnapshot, fetchImpl });
  } else {
    throw new Error(`No approved restoration target exists for ${originalSnapshot.hostname}.`);
  }
  return waitForRestoredAlias({
    token,
    accountId,
    zoneId,
    originalSnapshot,
    fetchImpl,
    sleepImpl,
    attempts,
    delayMs,
  });
}

function redirectProbeUrl(hostname, method) {
  const lowerMethod = method.toLowerCase();
  return `https://${hostname}/__azylgo-canonical-check/${lowerMethod}?source=alias-cutover&method=${lowerMethod}`;
}

async function verifyOneRedirect({ hostname, method, fetchImpl }) {
  const sourceUrl = redirectProbeUrl(hostname, method);
  const source = new URL(sourceUrl);
  const expected = new URL(sourceUrl);
  expected.hostname = CANONICAL_HOSTNAME;
  const response = await fetchImpl(source, {
    method,
    redirect: "manual",
    headers: {
      accept: "text/plain",
      "cache-control": "no-cache",
      "user-agent": "AzylGo canonical alias verifier",
      ...(method === "POST" ? { "content-type": "text/plain; charset=utf-8" } : {}),
    },
    body: method === "POST" ? "azylgo-alias-cutover" : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status !== 308) {
    throw new Error(`${hostname} ${method} returned HTTP ${response.status}, expected 308.`);
  }
  if (response.headers.get("location") !== expected.href) {
    throw new Error(`${hostname} ${method} did not preserve the exact path and query.`);
  }
  for (const [name, value] of Object.entries(REQUIRED_REDIRECT_HEADERS)) {
    const actual = response.headers.get(name);
    if (
      name === "strict-transport-security"
      && APPROVED_STRICT_TRANSPORT_SECURITY_POLICIES.includes(actual)
    ) {
      continue;
    }
    if (actual !== value) {
      const expected = name === "strict-transport-security"
        ? APPROVED_STRICT_TRANSPORT_SECURITY_POLICIES.map((policy) => JSON.stringify(policy)).join(" or ")
        : JSON.stringify(value);
      throw new Error(
        `${hostname} ${method} returned unexpected ${name} ${JSON.stringify(actual)}; expected ${expected}.`,
      );
    }
  }
  if ((await response.text()).length !== 0) {
    throw new Error(`${hostname} ${method} redirect unexpectedly returned a body.`);
  }
  return { method, status: response.status, location: expected.href };
}

export async function verifyAliasRedirect({
  hostname,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
  attempts = 24,
  delayMs = 5_000,
}) {
  const alias = requireExactAlias(hostname);
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const probes = [];
      for (const method of ["GET", "POST"]) {
        probes.push(await verifyOneRedirect({ hostname: alias, method, fetchImpl }));
      }
      return { hostname: alias, probes, securityHeaders: REQUIRED_REDIRECT_HEADERS };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleepImpl(delayMs);
    }
  }
  throw new Error(
    `Could not verify canonical redirects for ${alias}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    { cause: lastError },
  );
}

export async function cutoverCanonicalAliases({
  token,
  accountId,
  zoneId,
  expectedBuildSha,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
  attempts = DEFAULT_ATTEMPTS,
  delayMs = DEFAULT_DELAY_MS,
  verifyApex = verifyProductionHostname,
  verifyRedirect = verifyAliasRedirect,
}) {
  const exactAccountId = validateCredentials({ token, accountId });
  const exactBuildSha = requireBuildSha(expectedBuildSha);
  const zone = await resolveActiveZone({ token, zoneId, fetchImpl });

  const [apex, initialSnapshots] = await Promise.all([
    verifyApex({ hostname: CANONICAL_HOSTNAME, release: "v1", buildSha: exactBuildSha }),
    Promise.all(ALIAS_HOSTNAMES.map((hostname) => inspectAlias({
      token,
      accountId: exactAccountId,
      zoneId: zone.id,
      hostname,
      fetchImpl,
    }))),
  ]);

  const domains = [];
  const redirects = [];
  // Mutation starts only after both aliases and the exact apex release pass preflight.
  // Each alias completes detach -> attach -> redirect verification before the next alias
  // is touched, and a saved retired target is restored if that sequence fails.
  for (const originalSnapshot of initialSnapshots) {
    const hostname = originalSnapshot.hostname;
    let originalRemoved = false;
    let attachedCanonicalDomainId;
    try {
      if (originalSnapshot.state === "retired_worker") {
        await detachRetiredWorkerDomain({
          token,
          accountId: exactAccountId,
          domainId: originalSnapshot.domainId,
          fetchImpl,
        });
        originalRemoved = true;
      } else if (originalSnapshot.state === "retired_sites_cname") {
        await deleteRetiredSitesCname({
          token,
          zoneId: zone.id,
          dnsRecordId: originalSnapshot.dnsRecordId,
          fetchImpl,
        });
        originalRemoved = true;
      }

      let snapshot = await waitForOpenOrCanonicalAlias({
        token,
        accountId: exactAccountId,
        zoneId: zone.id,
        hostname,
        fetchImpl,
        sleepImpl,
        attempts,
        delayMs,
      });
      if (snapshot.state === "open") {
        snapshot = await attachWorkerAlias({
          token,
          accountId: exactAccountId,
          zoneId: zone.id,
          hostname,
          service: CANONICAL_WORKER_NAME,
          fetchImpl,
        });
        attachedCanonicalDomainId = snapshot.domainId;
      }
      const canonicalSnapshot = await waitForCanonicalAlias({
        token,
        accountId: exactAccountId,
        zoneId: zone.id,
        hostname,
        fetchImpl,
        sleepImpl,
        attempts,
        delayMs,
      });
      if (
        attachedCanonicalDomainId
        && canonicalSnapshot.domainId !== attachedCanonicalDomainId
      ) {
        throw new Error(`${hostname} canonical Worker domain changed during cutover.`);
      }
      const redirect = await verifyRedirect({ hostname, fetchImpl, sleepImpl });
      domains.push(canonicalSnapshot);
      redirects.push(redirect);
    } catch (error) {
      if (!originalRemoved) throw error;
      try {
        await compensateAliasCutover({
          token,
          accountId: exactAccountId,
          zoneId: zone.id,
          originalSnapshot,
          attachedCanonicalDomainId,
          fetchImpl,
          sleepImpl,
          attempts,
          delayMs,
        });
      } catch (restorationError) {
        throw new AggregateError(
          [error, restorationError],
          `${hostname} cutover failed and its saved alias target could not be restored.`,
        );
      }
      const causeMessage = error instanceof Error ? error.message : String(error);
      throw new Error(`${hostname} cutover failed; its saved alias target was restored. Cause: ${causeMessage}`, {
        cause: error,
      });
    }
  }
  return {
    canonical: { hostname: CANONICAL_HOSTNAME, release: "v1", buildSha: exactBuildSha, apex },
    domains: domains.map(({ hostname, state, service }) => ({ hostname, state, service })),
    redirects,
    untouched: [
      "azylgo.pl MX/TXT",
      "poczta.azylgo.pl",
      "podroz.azylgo.pl",
      "auth.azylgo.pl",
    ],
  };
}

export async function main(argv = process.argv.slice(2)) {
  const token = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const zoneId = String(process.env.CLOUDFLARE_ZONE_ID || "").trim() || undefined;
  const preserveIndex = argv.indexOf("--preserve-config-routes");
  if (preserveIndex !== -1) {
    const configPath = argv[preserveIndex + 1];
    if (!configPath || argv.length !== 2) {
      throw new Error("Use --preserve-config-routes with exactly one generated Wrangler config path.");
    }
    const result = await preserveAttachedAliasesInConfig({
      configPath,
      token,
      accountId,
      zoneId,
    });
    console.log(JSON.stringify(result));
    return;
  }
  if (argv.length !== 0) throw new Error("Unknown canonical-alias cutover argument.");
  const result = await cutoverCanonicalAliases({
    token,
    accountId,
    zoneId,
    expectedBuildSha: process.env.AZYLGO_EXPECTED_BUILD_SHA,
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

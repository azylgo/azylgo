#!/usr/bin/env node

import { appendFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const CANONICAL_HOSTNAME = "azylgo.pl";
export const CANONICAL_WORKER_NAME = "azylgo";
export const MAX_RESPONSE_BYTES = 256 * 1024;

const CLOUDFLARE_ID_PATTERN = /^[a-f0-9]{32}$/i;
const DOMAIN_ID_PATTERN = /^(?:[a-f0-9]{32,64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
const DNS_TYPE_PATTERN = /^[A-Z][A-Z0-9]{0,15}$/;
const WEB_DNS_TYPES = new Set(["A", "AAAA", "CNAME"]);
const REQUEST_TIMEOUT_MS = 30_000;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireCloudflareId(value, label) {
  invariant(
    typeof value === "string"
      && value === value.trim()
      && CLOUDFLARE_ID_PATTERN.test(value),
    `${label} is invalid.`,
  );
  return value.toLowerCase();
}

export function requireWorkerDomainId(value, label = "Worker custom-domain ID") {
  invariant(
    typeof value === "string"
      && value === value.trim()
      && DOMAIN_ID_PATTERN.test(value),
    `${label} is invalid.`,
  );
  return value.toLowerCase();
}

function requireToken(value) {
  invariant(
    typeof value === "string"
      && value === value.trim()
      && TOKEN_PATTERN.test(value)
      && !/[\r\n\0]/.test(value),
    "The scoped Cloudflare zone credential is unavailable.",
  );
  return value;
}

function requirePath(value, label) {
  invariant(
    typeof value === "string"
      && value.length > 0
      && value.length <= 4096
      && !/[\r\n\0]/.test(value),
    `${label} path is invalid.`,
  );
  return value;
}

function safeCloudflareCodes(payload) {
  const codes = [];
  for (const item of Array.isArray(payload?.errors) ? payload.errors : []) {
    if (!Number.isSafeInteger(item?.code)) continue;
    const code = String(item.code);
    if (!codes.includes(code)) codes.push(code);
    if (codes.length === 5) break;
  }
  return codes;
}

function safeRequestFailure(operation, status, payload) {
  const statusText = Number.isInteger(status) ? `HTTP ${status}` : "network error";
  const codes = safeCloudflareCodes(payload);
  return new Error(
    `${operation} failed (${statusText}${codes.length ? `; Cloudflare codes ${codes.join(",")}` : ""}).`,
  );
}

async function readBoundedJson(response) {
  const contentLengthValue = response?.headers?.get?.("content-length");
  if (contentLengthValue !== null && contentLengthValue !== undefined && contentLengthValue !== "") {
    invariant(/^\d+$/.test(contentLengthValue), "Cloudflare returned an invalid response length.");
    invariant(
      Number(contentLengthValue) <= MAX_RESPONSE_BYTES,
      "Cloudflare response exceeded the safe size limit.",
    );
  }
  invariant(
    response?.body && typeof response.body.getReader === "function",
    "Cloudflare response body is missing.",
  );

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      invariant(value instanceof Uint8Array, "Cloudflare response body is invalid.");
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Cloudflare response exceeded the safe size limit.");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new Error("Cloudflare returned invalid JSON.");
  }
}

function exactSuccessEnvelope(payload) {
  const exactEmptyArray = (value) => value === undefined
    || (Array.isArray(value) && value.length === 0);
  return isPlainObject(payload)
    && payload.success === true
    && Object.hasOwn(payload, "result")
    && exactEmptyArray(payload.errors)
    && exactEmptyArray(payload.messages);
}

function validateCompletePage(payload, result, { operation, requestedPerPage }) {
  invariant(Array.isArray(result), `${operation} returned an invalid result.`);
  invariant(result.length <= requestedPerPage, `${operation} returned too many records.`);
  const info = payload.result_info;
  if (info === undefined) {
    invariant(
      result.length < requestedPerPage,
      `${operation} pagination is ambiguous.`,
    );
    return;
  }
  invariant(isPlainObject(info), `${operation} pagination is invalid.`);
  for (const key of ["count", "page", "per_page"]) {
    invariant(Number.isSafeInteger(info[key]) && info[key] >= 0, `${operation} pagination is invalid.`);
  }
  for (const key of ["total_count", "total_pages"]) {
    if (info[key] !== undefined) {
      invariant(Number.isSafeInteger(info[key]) && info[key] >= 0, `${operation} pagination is invalid.`);
    }
  }
  invariant(
    info.page === 1
      && info.count === result.length
      && info.per_page >= 1
      && info.per_page <= requestedPerPage
      && result.length < info.per_page
      && (info.total_count === undefined || info.total_count >= info.count),
    `${operation} response is incomplete.`,
  );
}

async function cloudflareGet({ fetchImpl, token, path, operation }) {
  invariant(typeof fetchImpl === "function", "A fetch implementation is required.");
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method: "GET",
      redirect: "error",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "cache-control": "no-cache, no-store",
        "user-agent": "AzylGo canonical apex control-plane verifier",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw safeRequestFailure(operation);
  }

  let payload;
  try {
    payload = await readBoundedJson(response);
  } catch (error) {
    if (!response?.ok) throw safeRequestFailure(operation, response?.status);
    throw error;
  }
  if (!response?.ok || !exactSuccessEnvelope(payload)) {
    throw safeRequestFailure(operation, response?.status, payload);
  }
  return payload;
}

function validateActiveZone(zones, { accountId, expectedZoneId }) {
  invariant(Array.isArray(zones) && zones.length === 1, "Expected exactly one active canonical zone.");
  const zone = zones[0];
  invariant(isPlainObject(zone), "Canonical zone metadata is invalid.");
  invariant(
    typeof zone.id === "string"
      && requireCloudflareId(zone.id, "Canonical zone ID") === expectedZoneId
      && zone.name === CANONICAL_HOSTNAME
      && zone.status === "active"
      && isPlainObject(zone.account)
      && typeof zone.account.id === "string"
      && requireCloudflareId(zone.account.id, "Canonical zone account ID") === accountId,
    "Canonical zone does not match the expected production zone.",
  );
}

function validateCanonicalDomain(domains, { expectedZoneId }) {
  invariant(
    Array.isArray(domains) && domains.length === 1,
    "Expected exactly one canonical Worker custom domain.",
  );
  const domain = domains[0];
  invariant(isPlainObject(domain), "Canonical Worker custom-domain metadata is invalid.");
  const domainId = requireWorkerDomainId(domain.id);
  invariant(
    domain.hostname === CANONICAL_HOSTNAME
      && typeof domain.zone_id === "string"
      && requireCloudflareId(domain.zone_id, "Worker custom-domain zone ID") === expectedZoneId
      && domain.zone_name === CANONICAL_HOSTNAME
      && domain.service === CANONICAL_WORKER_NAME,
    "Canonical Worker custom domain does not match the expected production binding.",
  );
  return domainId;
}

function validateWorkerDnsMeta(meta, domainId) {
  if (meta === undefined) return "omitted";
  invariant(isPlainObject(meta), "Canonical Worker DNS metadata is invalid.");
  if (Object.hasOwn(meta, "origin_worker_id")) {
    invariant(
      typeof meta.origin_worker_id === "string"
        && requireWorkerDomainId(meta.origin_worker_id, "Worker DNS origin ID") === domainId,
      "Canonical Worker DNS origin metadata does not match its custom domain.",
    );
  }
  if (Object.hasOwn(meta, "read_only")) {
    invariant(meta.read_only === true, "Canonical Worker DNS record is not Cloudflare-managed.");
  }
  return "compatible";
}

function validateCanonicalDns(dnsRecords, domainId) {
  invariant(Array.isArray(dnsRecords), "Canonical DNS response is invalid.");
  for (const record of dnsRecords) {
    invariant(isPlainObject(record), "Canonical DNS record is invalid.");
    invariant(
      typeof record.id === "string"
        && record.id === record.id.trim()
        && CLOUDFLARE_ID_PATTERN.test(record.id)
        && record.name === CANONICAL_HOSTNAME
        && typeof record.type === "string"
        && DNS_TYPE_PATTERN.test(record.type),
      "Canonical DNS record is malformed or outside the exact apex query.",
    );
  }
  const webRecords = dnsRecords.filter((record) => WEB_DNS_TYPES.has(record.type));
  if (webRecords.length === 0) {
    return Object.freeze({ state: "absent", meta: "not-applicable" });
  }
  invariant(webRecords.length === 1, "Canonical apex has duplicate or conflicting web DNS records.");
  const record = webRecords[0];
  invariant(
    record.type === "AAAA"
      && record.content === "100::"
      && record.proxied === true,
    "Canonical apex web DNS is not the expected Cloudflare-managed Worker record.",
  );
  return Object.freeze({
    state: "managed-aaaa",
    meta: validateWorkerDnsMeta(record.meta, domainId),
  });
}

export function validateCanonicalApexSnapshot({
  accountId,
  expectedZoneId,
  zones,
  domains,
  dnsRecords,
}) {
  const exactAccountId = requireCloudflareId(accountId, "CLOUDFLARE_ACCOUNT_ID");
  const exactZoneId = requireCloudflareId(expectedZoneId, "CLOUDFLARE_ZONE_ID");
  validateActiveZone(zones, { accountId: exactAccountId, expectedZoneId: exactZoneId });
  const domainId = validateCanonicalDomain(domains, { expectedZoneId: exactZoneId });
  const dns = validateCanonicalDns(dnsRecords, domainId);
  return Object.freeze({
    domainId,
    dnsState: dns.state,
    dnsMeta: dns.meta,
  });
}

export async function inspectCanonicalApex({
  token,
  accountId,
  expectedZoneId,
  fetchImpl = globalThis.fetch,
}) {
  const exactToken = requireToken(token);
  const exactAccountId = requireCloudflareId(accountId, "CLOUDFLARE_ACCOUNT_ID");
  const exactZoneId = requireCloudflareId(expectedZoneId, "CLOUDFLARE_ZONE_ID");

  const zoneQuery = new URLSearchParams({
    "account.id": exactAccountId,
    match: "all",
    name: CANONICAL_HOSTNAME,
    page: "1",
    per_page: "50",
    status: "active",
  });
  const zonePayload = await cloudflareGet({
    fetchImpl,
    token: exactToken,
    path: `/zones?${zoneQuery}`,
    operation: "canonical-zone-read",
  });
  validateCompletePage(zonePayload, zonePayload.result, {
    operation: "Canonical zone read",
    requestedPerPage: 50,
  });

  const domainQuery = new URLSearchParams({
    hostname: CANONICAL_HOSTNAME,
    zone_id: exactZoneId,
    zone_name: CANONICAL_HOSTNAME,
  });
  const domainPayload = await cloudflareGet({
    fetchImpl,
    token: exactToken,
    path: `/accounts/${encodeURIComponent(exactAccountId)}/workers/domains?${domainQuery}`,
    operation: "canonical-worker-domain-read",
  });
  validateCompletePage(domainPayload, domainPayload.result, {
    operation: "Canonical Worker custom-domain read",
    requestedPerPage: 100,
  });

  const dnsQuery = new URLSearchParams({
    match: "all",
    name: CANONICAL_HOSTNAME,
    page: "1",
    per_page: "100",
  });
  const dnsPayload = await cloudflareGet({
    fetchImpl,
    token: exactToken,
    path: `/zones/${encodeURIComponent(exactZoneId)}/dns_records?${dnsQuery}`,
    operation: "canonical-apex-dns-read",
  });
  validateCompletePage(dnsPayload, dnsPayload.result, {
    operation: "Canonical apex DNS read",
    requestedPerPage: 100,
  });

  return validateCanonicalApexSnapshot({
    accountId: exactAccountId,
    expectedZoneId: exactZoneId,
    zones: zonePayload.result,
    domains: domainPayload.result,
    dnsRecords: dnsPayload.result,
  });
}

export function buildCanonicalApexEvidence(snapshot, { mode, expectedDomainId } = {}) {
  invariant(isPlainObject(snapshot), "Canonical apex snapshot is invalid.");
  const domainId = requireWorkerDomainId(snapshot.domainId);
  invariant(
    snapshot.dnsState === "absent" || snapshot.dnsState === "managed-aaaa",
    "Canonical apex DNS state is invalid.",
  );
  invariant(
    snapshot.dnsMeta === "not-applicable"
      || snapshot.dnsMeta === "omitted"
      || snapshot.dnsMeta === "compatible",
    "Canonical apex DNS metadata state is invalid.",
  );
  invariant(mode === "capture" || mode === "verify", "Canonical apex evidence mode is invalid.");
  if (mode === "verify") {
    invariant(
      requireWorkerDomainId(expectedDomainId, "Expected Worker custom-domain ID") === domainId,
      "Canonical Worker custom-domain ID changed after capture.",
    );
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-canonical-apex-control-plane",
    result: "pass",
    mode,
    hostname: CANONICAL_HOSTNAME,
    service: CANONICAL_WORKER_NAME,
    zone: {
      active: true,
      expectedIdMatched: true,
      expectedAccountMatched: true,
    },
    domain: {
      id: domainId,
      unique: true,
      exactZoneMatched: true,
      unchangedSinceCapture: mode === "verify" ? true : null,
    },
    dns: {
      state: snapshot.dnsState,
      meta: snapshot.dnsMeta,
      webRecordCount: snapshot.dnsState === "managed-aaaa" ? 1 : 0,
    },
    api: {
      readOnly: true,
      requestCount: 3,
      method: "GET",
    },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

async function writeSafeEvidence(path, evidence, writeFileImpl) {
  const exactPath = requirePath(path, "Canonical apex evidence");
  await writeFileImpl(exactPath, `${JSON.stringify(evidence, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
    flag: "wx",
  });
}

export async function main(argv = process.argv.slice(2), {
  environment = process.env,
  fetchImpl = globalThis.fetch,
  writeFileImpl = writeFile,
  appendFileImpl = appendFile,
} = {}) {
  const mode = argv[0];
  if (mode !== "capture" && mode !== "verify") {
    throw new Error(
      "Usage: verify-cloudflare-canonical-apex.mjs capture <evidence-path> | verify <expected-domain-id> <evidence-path>",
    );
  }
  const isCapture = mode === "capture";
  invariant(
    (isCapture && argv.length === 2) || (!isCapture && argv.length === 3),
    "Canonical apex verifier arguments are invalid.",
  );

  const expectedDomainId = isCapture
    ? undefined
    : requireWorkerDomainId(argv[1], "Expected Worker custom-domain ID");
  const evidencePath = requirePath(argv[isCapture ? 1 : 2], "Canonical apex evidence");
  let githubOutputPath;
  if (isCapture) {
    githubOutputPath = requirePath(environment.GITHUB_OUTPUT, "GITHUB_OUTPUT");
    invariant(
      resolve(githubOutputPath) !== resolve(evidencePath),
      "Canonical apex evidence must not overwrite GITHUB_OUTPUT.",
    );
  }

  const snapshot = await inspectCanonicalApex({
    token: environment.CLOUDFLARE_API_TOKEN,
    accountId: environment.CLOUDFLARE_ACCOUNT_ID,
    expectedZoneId: environment.CLOUDFLARE_ZONE_ID,
    fetchImpl,
  });
  const evidence = buildCanonicalApexEvidence(snapshot, { mode, expectedDomainId });
  await writeSafeEvidence(evidencePath, evidence, writeFileImpl);
  if (isCapture) {
    await appendFileImpl(githubOutputPath, `domain_id=${snapshot.domainId}\n`, "utf8");
  }
  return evidence;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Canonical apex verification failed.");
    process.exitCode = 1;
  });
}

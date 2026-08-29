#!/usr/bin/env node

import { createHash, createPublicKey } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const ROOT_MAIL_DOMAIN = "azylgo.pl";
export const RELEASE_SMOKE_ROUTING_DOMAIN = "smoke.auth.azylgo.pl";
export const RELEASE_SMOKE_WORKER_NAME = "azylgo";
export const ROUTING_SUBDOMAIN_RETRY_EXIT_CODE = 75;

const CLOUDFLARE_ROUTING_DKIM_NAME = `cf2024-1._domainkey.${ROOT_MAIL_DOMAIN}`;
const CLOUDFLARE_ROUTING_MX_TARGETS = Object.freeze([
  "route1.mx.cloudflare.net",
  "route2.mx.cloudflare.net",
  "route3.mx.cloudflare.net",
]);
const CLOUDFLARE_ROUTING_SPF = "v=spf1 include:_spf.mx.cloudflare.net ~all";

const MAX_API_RESPONSE_BYTES = 1024 * 1024;
const API_TIMEOUT_MS = 60_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const CLOUDFLARE_ID_PATTERN = /^[a-f0-9]{32}$/i;
const SAFE_OPERATION_PATTERN = /^[a-z0-9-]{1,64}$/;
const OWNED_RULE_NAME_PATTERN = /^azylgo-release-smoke-[a-f0-9]{16}$/;

const SAFE_ERROR_MESSAGES = Object.freeze({
  CLOUDFLARE_API_ERROR: "Cloudflare rejected the release-smoke routing request.",
  CLOUDFLARE_NETWORK_ERROR: "Cloudflare could not be reached for release-smoke routing.",
  CLOUDFLARE_PERMISSION_DENIED: "The Cloudflare token cannot manage release-smoke routing.",
  CLOUDFLARE_RESPONSE_INVALID: "Cloudflare returned an invalid release-smoke routing response.",
  CONFIGURATION_INVALID: "The release-smoke routing configuration is invalid.",
  ROOT_MAIL_DNS_DRIFT: "The protected Proton Mail DNS records changed during release-smoke routing.",
  ROOT_MAIL_DNS_INCOMPLETE: "The protected Proton Mail DNS baseline is incomplete.",
  ROUTE_CLEANUP_INCOMPLETE: "The temporary release-smoke routing rule was not fully removed.",
  ROUTE_CONFLICT: "A conflicting routing rule already uses the release-smoke address.",
  ROUTE_PREPARE_CLEANUP_FAILED: "Release-smoke route preparation failed and cleanup could not be verified.",
  ROUTE_RESPONSE_INVALID: "Cloudflare returned an invalid release-smoke routing rule.",
  ROUTE_SCAVENGE_INCOMPLETE: "Expired release-smoke routing rules were not fully removed.",
  ROUTING_SUBDOMAIN_NOT_READY: "The isolated release-smoke routing subdomain is not ready.",
});

export class ReleaseSmokeRouteError extends Error {
  constructor(code, { status, operation } = {}) {
    super(SAFE_ERROR_MESSAGES[code] || SAFE_ERROR_MESSAGES.CLOUDFLARE_API_ERROR);
    this.name = "ReleaseSmokeRouteError";
    this.code = SAFE_ERROR_MESSAGES[code] ? code : "CLOUDFLARE_API_ERROR";
    if (Number.isInteger(status) && status >= 100 && status <= 599) this.status = status;
    if (SAFE_OPERATION_PATTERN.test(String(operation || ""))) this.operation = operation;
  }
}

function fail(code, details) {
  throw new ReleaseSmokeRouteError(code, details);
}

function cleanRecipient(value) {
  const recipient = String(value || "").trim();
  if (
    recipient !== recipient.toLowerCase()
    || recipient.length > 90
    || !/^rs1-[0-9a-z]{6,9}-[a-f0-9]{8}-[a-f0-9]{16}-[a-f0-9]{24}@smoke\.auth\.azylgo\.pl$/.test(recipient)
  ) {
    fail("CONFIGURATION_INVALID");
  }
  return recipient;
}

function cleanWorkerName(value) {
  const workerName = String(value || RELEASE_SMOKE_WORKER_NAME).trim();
  if (workerName !== RELEASE_SMOKE_WORKER_NAME) fail("CONFIGURATION_INVALID");
  return workerName;
}

function cleanNow(value) {
  const now = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(now.getTime())) fail("CONFIGURATION_INVALID");
  return now;
}

export function releaseSmokeRecipientExpiresAt(recipient) {
  const canonical = cleanRecipient(recipient);
  const encoded = canonical.slice(0, canonical.indexOf("@")).split("-")[1] || "";
  const seconds = Number.parseInt(encoded, 36);
  if (!/^[0-9a-z]{6,9}$/.test(encoded) || !Number.isSafeInteger(seconds)) {
    fail("CONFIGURATION_INVALID");
  }
  const timestamp = seconds * 1_000;
  if (!Number.isSafeInteger(timestamp)) fail("CONFIGURATION_INVALID");
  return timestamp;
}

function readConfiguration(env) {
  const zoneId = String(env?.CLOUDFLARE_ZONE_ID || "").trim();
  const token = String(env?.CLOUDFLARE_API_TOKEN || "").trim();
  if (!CLOUDFLARE_ID_PATTERN.test(zoneId) || !token || token.length > 4_096 || /[\r\n\u0000]/.test(token)) {
    fail("CONFIGURATION_INVALID");
  }
  return {
    zoneId,
    token,
    recipient: cleanRecipient(env?.AZYLGO_RELEASE_SMOKE_RECIPIENT),
    workerName: cleanWorkerName(env?.CLOUDFLARE_RELEASE_SMOKE_WORKER),
  };
}

function asReleaseSmokeRouteError(error) {
  return error instanceof ReleaseSmokeRouteError ? error : new ReleaseSmokeRouteError("CLOUDFLARE_API_ERROR");
}

async function cloudflareRequest({ fetchImpl, token, path, operation, method = "GET", body }) {
  if (typeof fetchImpl !== "function" || !SAFE_OPERATION_PATTERN.test(operation)) fail("CONFIGURATION_INVALID");
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch {
    fail("CLOUDFLARE_NETWORK_ERROR", { operation });
  }

  let text;
  try {
    text = await response.text();
  } catch {
    fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });
  }
  if (text.length > MAX_API_RESPONSE_BYTES) fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });

  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });
  }
  if (!response.ok || payload?.success === false) {
    const status = Number(response?.status);
    fail(status === 401 || status === 403 ? "CLOUDFLARE_PERMISSION_DENIED" : "CLOUDFLARE_API_ERROR", { status, operation });
  }
  if (payload?.success !== true || !("result" in payload)) {
    fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });
  }
  return payload;
}

function normalizeDnsName(value) {
  const candidate = String(value || "").trim().toLowerCase();
  return (candidate === "@" ? ROOT_MAIL_DOMAIN : candidate).replace(/\.$/, "");
}

function normalizeTxt(value) {
  const content = String(value || "").trim();
  const legacyNormalized = content.length >= 2 && content.startsWith('"') && content.endsWith('"')
    ? content.slice(1, -1).trim()
    : content;
  if (!content.startsWith('"')) return legacyNormalized;

  const chunks = [];
  let remaining = content;
  while (remaining) {
    const match = /^"((?:\\.|[^"\\])*)"(?:[ \t]+|$)/.exec(remaining);
    if (!match) return legacyNormalized;
    chunks.push(match[1]);
    remaining = remaining.slice(match[0].length);
  }
  const normalized = chunks.join("").trim();
  return normalized || content;
}

function validDkimTxtContent(value) {
  const parts = normalizeTxt(value).split(";").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return false;
  const tags = new Map();
  for (const part of parts) {
    const separator = part.indexOf("=");
    const name = separator > 0 ? part.slice(0, separator).trim().toLowerCase() : "";
    const content = separator > 0 ? part.slice(separator + 1).trim() : "";
    if (!/^[a-z][a-z0-9_]*$/.test(name) || tags.has(name)) return false;
    tags.set(name, content);
  }
  if (parts[0].slice(0, parts[0].indexOf("=")).trim().toLowerCase() !== "v") return false;
  if (String(tags.get("v") || "").toUpperCase() !== "DKIM1") return false;
  const publicKey = String(tags.get("p") || "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(publicKey) || publicKey.length > 4096) return false;

  const unpadded = publicKey.replace(/=+$/, "");
  const paddingLength = publicKey.length - unpadded.length;
  if (unpadded.length % 4 === 1) return false;
  const expectedPaddingLength = (4 - (unpadded.length % 4)) % 4;
  if (paddingLength !== 0 && paddingLength !== expectedPaddingLength) return false;

  try {
    const padded = unpadded + "=".repeat(expectedPaddingLength);
    const der = Buffer.from(padded, "base64");
    if (
      der.length < 128
      || der.length > 1024
      || der.toString("base64").replace(/=+$/, "") !== unpadded
    ) {
      return false;
    }
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    const canonicalDer = key.export({ format: "der", type: "spki" });
    const modulusLength = Number(key.asymmetricKeyDetails?.modulusLength || 0);
    return key.asymmetricKeyType === "rsa"
      && Buffer.isBuffer(canonicalDer)
      && canonicalDer.equals(der)
      && modulusLength >= 1024;
  } catch {
    return false;
  }
}

function normalizeDnsRecord(record) {
  const type = String(record?.type || "").trim().toUpperCase();
  const name = normalizeDnsName(record?.name);
  let content = type === "TXT" ? normalizeTxt(record?.content) : String(record?.content || "").trim();
  if (["CNAME", "MX", "NS", "PTR"].includes(type)) content = content.toLowerCase().replace(/\.$/, "");
  const priority = type === "MX" && record?.priority !== undefined ? Number(record.priority) : null;
  return { type, name, content, priority };
}

function isCloudflareRoutingDkim(record) {
  return record.type === "TXT"
    && record.name === CLOUDFLARE_ROUTING_DKIM_NAME
    && validDkimTxtContent(record.content);
}

function protectedRootMailKind(record) {
  if (record.type === "MX" && record.name === ROOT_MAIL_DOMAIN) return "mx";
  if (record.type === "TXT" && record.name === ROOT_MAIL_DOMAIN && /^v=spf1(?:\s|$)/i.test(record.content)) return "spf";
  if (isCloudflareRoutingDkim(record)) return null;
  if (["TXT", "CNAME"].includes(record.type) && record.name.endsWith(`._domainkey.${ROOT_MAIL_DOMAIN}`)) return "dkim";
  if (record.type === "TXT" && record.name === `_dmarc.${ROOT_MAIL_DOMAIN}` && /^v=dmarc1(?:\s|;|$)/i.test(record.content)) return "dmarc";
  if (record.type === "TXT" && record.name === ROOT_MAIL_DOMAIN && /^protonmail-verification=/i.test(record.content)) return "proton-verification";
  return null;
}

function canonicalJsonValue(value) {
  if (Array.isArray(value)) return value.map(canonicalJsonValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalJsonValue(value[key])]),
    );
  }
  return value;
}

function protectedRootMailRecords(records) {
  return (Array.isArray(records) ? records : [])
    .map((raw) => ({ raw, normalized: normalizeDnsRecord(raw) }))
    .map((entry) => ({ ...entry, kind: protectedRootMailKind(entry.normalized) }))
    .filter((entry) => entry.kind);
}

export function snapshotProtectedRootMailDns(records) {
  const snapshot = protectedRootMailRecords(records).map(({ raw, kind }) => {
    const id = String(raw?.id || "").trim();
    if (!CLOUDFLARE_ID_PATTERN.test(id)) {
      fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-zone-dns" });
    }
    return { id, kind, record: canonicalJsonValue(raw) };
  });
  if (new Set(snapshot.map((entry) => entry.id)).size !== snapshot.length) {
    fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-zone-dns" });
  }
  return snapshot.sort((left, right) => left.id.localeCompare(right.id));
}

function checkedRootMailSnapshot(records) {
  const protectedRecords = protectedRootMailRecords(records);
  const snapshot = snapshotProtectedRootMailDns(records);
  const kinds = new Set(protectedRecords.map((entry) => entry.kind));
  const protonMxTargets = new Set(
    protectedRecords
      .filter(({ kind }) => kind === "mx")
      .map(({ normalized }) => normalized.content),
  );
  const hasProtonMx = ["mail.protonmail.ch", "mailsec.protonmail.ch"]
    .every((target) => protonMxTargets.has(target));
  const hasProtonSpf = protectedRecords.some(({ kind, normalized }) =>
    kind === "spf" && /(?:^|\s)include:_spf\.protonmail\.ch(?:\s|$)/i.test(normalized.content));
  const hasProtonDkim = protectedRecords.some(({ kind, normalized }) =>
    kind === "dkim" && normalized.name.startsWith(`protonmail._domainkey.`));
  if (!hasProtonMx || !hasProtonSpf || !hasProtonDkim || !kinds.has("dmarc")) fail("ROOT_MAIL_DNS_INCOMPLETE");
  return snapshot;
}

function assertRootMailUnchanged(before, records) {
  if (JSON.stringify(before) !== JSON.stringify(checkedRootMailSnapshot(records))) fail("ROOT_MAIL_DNS_DRIFT");
}

export function routingSubdomainDnsIssue(records) {
  const normalized = (Array.isArray(records) ? records : []).map(normalizeDnsRecord);
  const subdomainRecords = normalized.filter((record) => record.name === RELEASE_SMOKE_ROUTING_DOMAIN);
  if (subdomainRecords.length === 0) return "absent";
  const mailExchangers = normalized.filter((record) => record.type === "MX" && record.name === RELEASE_SMOKE_ROUTING_DOMAIN);
  const mailExchangerTargets = new Set(mailExchangers.map((record) => record.content));
  if (mailExchangers.length !== CLOUDFLARE_ROUTING_MX_TARGETS.length) return "mx-count";
  if (
    mailExchangerTargets.size !== CLOUDFLARE_ROUTING_MX_TARGETS.length
    || !CLOUDFLARE_ROUTING_MX_TARGETS.every((target) => mailExchangerTargets.has(target))
  ) return "mx-targets";
  const spfRecords = normalized.filter((record) => record.type === "TXT" && record.name === RELEASE_SMOKE_ROUTING_DOMAIN && /^v=spf1(?:\s|$)/i.test(record.content));
  if (spfRecords.length !== 1) return "spf-count";
  if (spfRecords[0].content !== CLOUDFLARE_ROUTING_SPF) return "spf-content";
  return null;
}

export function routingSubdomainDnsReady(records) {
  return routingSubdomainDnsIssue(records) === null;
}

function expectedProtectedRootRoutingRecord(rawRecord) {
  if (!rawRecord || typeof rawRecord !== "object" || Array.isArray(rawRecord)) return false;
  if (
    typeof rawRecord.type !== "string"
    || typeof rawRecord.name !== "string"
    || typeof rawRecord.content !== "string"
  ) return false;
  if (
    rawRecord.priority !== undefined
    && rawRecord.priority !== null
    && (
      typeof rawRecord.priority !== "number"
      || !Number.isInteger(rawRecord.priority)
      || rawRecord.priority < 0
      || rawRecord.priority > 65_535
    )
  ) return false;
  if (
    rawRecord.ttl !== undefined
    && (
      typeof rawRecord.ttl !== "number"
      || !Number.isInteger(rawRecord.ttl)
      || (rawRecord.ttl !== 1 && (rawRecord.ttl < 60 || rawRecord.ttl > 86_400))
    )
  ) return false;
  const record = normalizeDnsRecord(rawRecord);
  if (record.name !== ROOT_MAIL_DOMAIN) return false;
  if (record.type === "MX") {
    return CLOUDFLARE_ROUTING_MX_TARGETS.includes(record.content);
  }
  return record.type === "TXT"
    && record.priority === null
    && record.content === CLOUDFLARE_ROUTING_SPF;
}

export function protectedRootRoutingErrorsIssue(errors) {
  if (!Array.isArray(errors)) return "not-array";
  if (errors.length > 4) return "too-many";
  const seen = new Set();
  for (const error of errors) {
    if (!error || typeof error !== "object" || Array.isArray(error)) return "bad-entry";
    if (error.code !== undefined && typeof error.code !== "string") return "bad-entry";
    if (!expectedProtectedRootRoutingRecord(error.missing)) {
      const record = normalizeDnsRecord(error.missing);
      if (record.name === RELEASE_SMOKE_ROUTING_DOMAIN) return "subdomain";
      if (record.name === ROOT_MAIL_DOMAIN && protectedRootMailKind(record)) return "protected-root";
      if (record.name === ROOT_MAIL_DOMAIN) return "root-other";
      return "out-of-scope";
    }
    const record = normalizeDnsRecord(error.missing);
    const key = `${record.type}|${record.name}|${record.content}`;
    if (seen.has(key)) return "duplicate";
    seen.add(key);
  }
  return null;
}

export function onlyExpectedProtectedRootRoutingErrors(errors) {
  return protectedRootRoutingErrorsIssue(errors) === null;
}

export function rootRoutingDkimReady(records) {
  const matching = (Array.isArray(records) ? records : [])
    .map(normalizeDnsRecord)
    .filter((record) => record.name === CLOUDFLARE_ROUTING_DKIM_NAME);
  return matching.length === 1 && isCloudflareRoutingDkim(matching[0]);
}

async function listAllZoneDnsRecords(client) {
  const records = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ page: String(page), per_page: String(PAGE_SIZE) });
    const payload = await cloudflareRequest({ ...client, path: `/zones/${encodeURIComponent(client.zoneId)}/dns_records?${query}`, operation: "list-zone-dns" });
    if (!Array.isArray(payload.result)) fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-zone-dns" });
    records.push(...payload.result);
    const totalPages = Number(payload.result_info?.total_pages);
    if (Number.isInteger(totalPages) && totalPages > MAX_PAGES) fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-zone-dns" });
    if (Number.isInteger(totalPages) && totalPages >= 1) {
      if (page >= totalPages) return records;
    } else if (payload.result.length < PAGE_SIZE) return records;
  }
  fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-zone-dns" });
}

async function listAllRoutingRules(client) {
  const rules = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ page: String(page), per_page: String(PAGE_SIZE) });
    const payload = await cloudflareRequest({ ...client, path: `/zones/${encodeURIComponent(client.zoneId)}/email/routing/rules?${query}`, operation: "list-routing-rules" });
    if (!Array.isArray(payload.result)) fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-routing-rules" });
    rules.push(...payload.result);
    const totalPages = Number(payload.result_info?.total_pages);
    if (Number.isInteger(totalPages) && totalPages > MAX_PAGES) fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-routing-rules" });
    if (Number.isInteger(totalPages) && totalPages >= 1) {
      if (page >= totalPages) return rules;
    } else if (payload.result.length < PAGE_SIZE) return rules;
  }
  fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-routing-rules" });
}

export function releaseSmokeRuleName(recipient) {
  const digest = createHash("sha256").update(cleanRecipient(recipient), "utf8").digest("hex").slice(0, 16);
  return `azylgo-release-smoke-${digest}`;
}

function exactRecipientMatcher(rule, recipient) {
  const matchers = Array.isArray(rule?.matchers) ? rule.matchers : [];
  return matchers.length === 1
    && matchers[0]?.type === "literal"
    && matchers[0]?.field === "to"
    && matchers[0]?.value === recipient;
}

function isOwnedRule(rule, config) {
  return String(rule?.name || "") === releaseSmokeRuleName(config.recipient) && exactRecipientMatcher(rule, config.recipient);
}

function usesRecipient(rule, recipient) {
  return (Array.isArray(rule?.matchers) ? rule.matchers : []).some((matcher) => matcher?.type === "literal" && matcher?.field === "to" && String(matcher?.value || "").trim().toLowerCase() === recipient);
}

function validRuleId(value) {
  const id = String(value || "").trim();
  if (!CLOUDFLARE_ID_PATTERN.test(id)) fail("ROUTE_RESPONSE_INVALID");
  return id;
}

function isExactPreparedRule(rule, config) {
  if (!isOwnedRule(rule, config) || rule?.enabled !== true) return false;
  const actions = Array.isArray(rule?.actions) ? rule.actions : [];
  return actions.length === 1 && actions[0]?.type === "worker" && Array.isArray(actions[0]?.value) && actions[0].value.length === 1 && actions[0].value[0] === config.workerName && CLOUDFLARE_ID_PATTERN.test(String(rule?.id || ""));
}

function partitionRecipientRules(rules, config) {
  const relevant = (Array.isArray(rules) ? rules : []).filter((rule) => usesRecipient(rule, config.recipient));
  return { owned: relevant.filter((rule) => isOwnedRule(rule, config)), foreign: relevant.filter((rule) => !isOwnedRule(rule, config)) };
}

function provablyOwnedReleaseSmokeRule(rule) {
  const matchers = Array.isArray(rule?.matchers) ? rule.matchers : [];
  if (
    matchers.length !== 1
    || matchers[0]?.type !== "literal"
    || matchers[0]?.field !== "to"
    || typeof matchers[0]?.value !== "string"
  ) return null;
  let recipient;
  let expiresAt;
  try {
    recipient = cleanRecipient(matchers[0].value);
    expiresAt = releaseSmokeRecipientExpiresAt(recipient);
  } catch {
    return null;
  }
  const actions = Array.isArray(rule?.actions) ? rule.actions : [];
  const name = String(rule?.name || "");
  const id = String(rule?.id || "").trim();
  if (
    !OWNED_RULE_NAME_PATTERN.test(name)
    || name !== releaseSmokeRuleName(recipient)
    || actions.length !== 1
    || actions[0]?.type !== "worker"
    || !Array.isArray(actions[0]?.value)
    || actions[0].value.length !== 1
    || actions[0].value[0] !== RELEASE_SMOKE_WORKER_NAME
    || rule?.source !== "api"
    || rule?.priority !== 0
    || (rule?.enabled !== true && rule?.enabled !== false)
    || !CLOUDFLARE_ID_PATTERN.test(id)
  ) return null;
  return { id, recipient, expiresAt };
}

async function deleteRule(client, rule) {
  const id = validRuleId(rule?.id);
  await cloudflareRequest({ ...client, path: `/zones/${encodeURIComponent(client.zoneId)}/email/routing/rules/${encodeURIComponent(id)}`, operation: "delete-routing-rule", method: "DELETE" });
}

async function scavengeExpiredOwnedRules(client, now) {
  const before = await listAllRoutingRules(client);
  const expired = before
    .map((rule) => ({ rule, ownership: provablyOwnedReleaseSmokeRule(rule) }))
    .filter((entry) => entry.ownership && entry.ownership.expiresAt <= now.getTime());
  if (expired.length === 0) return { routesDeleted: 0, rules: before };
  for (const entry of expired) {
    try {
      await deleteRule(client, entry.rule);
    } catch {
      // Verify the complete set after attempting every proven-owned stale rule.
    }
  }
  const after = await listAllRoutingRules(client);
  const remaining = after
    .map(provablyOwnedReleaseSmokeRule)
    .filter((ownership) => ownership && ownership.expiresAt <= now.getTime());
  if (remaining.length !== 0) fail("ROUTE_SCAVENGE_INCOMPLETE");
  return { routesDeleted: expired.length, rules: after };
}

async function deleteOwnedRules(client, config, { allowForeign = false, initialRules } = {}) {
  const before = partitionRecipientRules(initialRules ?? await listAllRoutingRules(client), config);
  for (const rule of before.owned) {
    try {
      await deleteRule(client, rule);
    } catch {
      // Continue so a failure on one duplicate never prevents cleanup attempts for the others.
    }
  }
  const after = partitionRecipientRules(await listAllRoutingRules(client), config);
  if (after.owned.length !== 0) fail("ROUTE_CLEANUP_INCOMPLETE");
  if (!allowForeign && (before.foreign.length !== 0 || after.foreign.length !== 0)) fail("ROUTE_CONFLICT");
  return before.owned.length;
}

async function ensureRoutingSubdomain(client, initialDnsRecords) {
  const hadReadyDns = routingSubdomainDnsReady(initialDnsRecords)
    && rootRoutingDkimReady(initialDnsRecords);
  if (!hadReadyDns) {
    const payload = await cloudflareRequest({ ...client, path: `/zones/${encodeURIComponent(client.zoneId)}/email/routing/dns`, operation: "ensure-routing-subdomain", method: "POST", body: { name: RELEASE_SMOKE_ROUTING_DOMAIN } });
    const name = normalizeDnsName(payload.result?.name);
    const status = String(payload.result?.status || "").trim().toLowerCase();
    if (name !== RELEASE_SMOKE_ROUTING_DOMAIN || payload.result?.enabled !== true || status !== "ready") {
      fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "enable-routing-subdomain" });
    }
  }

  // This endpoint returns DNS records still needed for configuration, not the
  // zone's installed records. Read the documented FQDN only; actual DNS is
  // verified independently before and after the temporary rule is reconciled.
  const query = new URLSearchParams({ subdomain: RELEASE_SMOKE_ROUTING_DOMAIN });
  const verified = await cloudflareRequest({
    ...client,
    path: `/zones/${encodeURIComponent(client.zoneId)}/email/routing/dns?${query}`,
    operation: "verify-routing-subdomain",
  });
  const result = verified.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-routing-result" });
  }
  if (result.record !== null && result.record !== undefined && !Array.isArray(result.record)) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-routing-result" });
  }
  const records = Array.isArray(result.record) ? result.record : [];
  const errors = result.errors == null ? [] : result.errors;
  const hasMissing = result.missing !== undefined && result.missing !== null;
  const recordsStayInScope = records.every((record) => {
    const recordName = normalizeDnsName(record?.name);
    return recordName === RELEASE_SMOKE_ROUTING_DOMAIN
      || recordName.endsWith(`.${RELEASE_SMOKE_ROUTING_DOMAIN}`)
      || expectedProtectedRootRoutingRecord(record);
  });
  const advisoryIssue = protectedRootRoutingErrorsIssue(errors);
  if (advisoryIssue) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: `verify-advisories-${advisoryIssue}` });
  }
  if (hasMissing) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-routing-missing" });
  }
  if (!recordsStayInScope) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-routing-scope" });
  }
  const protectedRootRecommendationKeys = records
    .filter(expectedProtectedRootRoutingRecord)
    .map((record) => {
      const normalized = normalizeDnsRecord(record);
      return `${normalized.type}|${normalized.name}|${normalized.content}`;
    });
  if (
    protectedRootRecommendationKeys.length > 4
    || new Set(protectedRootRecommendationKeys).size !== protectedRootRecommendationKeys.length
  ) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-routing-root-recommendations" });
  }
  const targetRecommendationsPresent = records.some((record) => {
    const recordName = normalizeDnsName(record?.name);
    return recordName === RELEASE_SMOKE_ROUTING_DOMAIN
      || recordName.endsWith(`.${RELEASE_SMOKE_ROUTING_DOMAIN}`);
  });
  if (targetRecommendationsPresent) {
    fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-routing-subdomain-needed" });
  }
  return hadReadyDns ? "verified_existing" : "created_or_reconciled";
}

async function createRoutingRule(client, config) {
  const body = {
    name: releaseSmokeRuleName(config.recipient),
    enabled: true,
    matchers: [{ type: "literal", field: "to", value: config.recipient }],
    actions: [{ type: "worker", value: [config.workerName] }],
    priority: 0,
    source: "api",
  };
  const payload = await cloudflareRequest({ ...client, path: `/zones/${encodeURIComponent(client.zoneId)}/email/routing/rules`, operation: "create-routing-rule", method: "POST", body });
  if (!isExactPreparedRule(payload.result, config)) fail("ROUTE_RESPONSE_INVALID");
}

async function reconcileRoutingRule(client, config, initialRules) {
  const initial = partitionRecipientRules(initialRules ?? await listAllRoutingRules(client), config);
  if (initial.foreign.length !== 0) fail("ROUTE_CONFLICT");
  let state = "existing";
  if (initial.owned.length !== 1 || !isExactPreparedRule(initial.owned[0], config)) {
    for (const rule of initial.owned) await deleteRule(client, rule);
    await createRoutingRule(client, config);
    state = initial.owned.length === 0 ? "created" : "recreated";
  }
  const final = partitionRecipientRules(await listAllRoutingRules(client), config);
  if (final.foreign.length !== 0 || final.owned.length !== 1 || !isExactPreparedRule(final.owned[0], config)) fail("ROUTE_RESPONSE_INVALID");
  return state;
}

export async function prepareCloudflareReleaseSmokeRoute({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  let config;
  let client;
  let rootMailBefore;
  let operationNow;
  try {
    operationNow = cleanNow(now);
    config = readConfiguration(env);
    if (releaseSmokeRecipientExpiresAt(config.recipient) <= operationNow.getTime()) {
      fail("CONFIGURATION_INVALID");
    }
    client = { fetchImpl, token: config.token, zoneId: config.zoneId };
    const initialDnsRecords = await listAllZoneDnsRecords(client);
    rootMailBefore = checkedRootMailSnapshot(initialDnsRecords);
    const subdomainState = await ensureRoutingSubdomain(client, initialDnsRecords);
    const readyDnsRecords = await listAllZoneDnsRecords(client);
    assertRootMailUnchanged(rootMailBefore, readyDnsRecords);
    if (!routingSubdomainDnsReady(readyDnsRecords) || !rootRoutingDkimReady(readyDnsRecords)) {
      fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-zone-routing-dns" });
    }
    const scavenged = await scavengeExpiredOwnedRules(client, operationNow);
    const expiredRoutesDeleted = scavenged.routesDeleted;
    const ruleState = await reconcileRoutingRule(client, config, scavenged.rules);
    const finalDnsRecords = await listAllZoneDnsRecords(client);
    assertRootMailUnchanged(rootMailBefore, finalDnsRecords);
    if (!routingSubdomainDnsReady(finalDnsRecords) || !rootRoutingDkimReady(finalDnsRecords)) {
      fail("ROUTING_SUBDOMAIN_NOT_READY", { operation: "verify-final-routing-dns" });
    }
    return {
      mode: "prepare", status: "ready", domain: RELEASE_SMOKE_ROUTING_DOMAIN, subdomainState, ruleState,
      expiredRoutesDeleted,
      exactRecipientRouteVerified: true, workerTargetVerified: true, rootMailDnsPreserved: true, piiRecorded: false,
    };
  } catch (error) {
    const original = asReleaseSmokeRouteError(error);
    let cleanupFailed = false;
    let scavengedRules;
    if (config && client) {
      try {
        if (operationNow) {
          const scavenged = await scavengeExpiredOwnedRules(client, operationNow);
          scavengedRules = scavenged.rules;
        }
      } catch {
        cleanupFailed = true;
      }
      try {
        await deleteOwnedRules(client, config, { allowForeign: true, initialRules: scavengedRules });
      } catch {
        cleanupFailed = true;
      }
    }
    if (client && rootMailBefore) {
      try {
        assertRootMailUnchanged(rootMailBefore, await listAllZoneDnsRecords(client));
      } catch (rootError) {
        const safeRootError = asReleaseSmokeRouteError(rootError);
        if (["ROOT_MAIL_DNS_DRIFT", "ROOT_MAIL_DNS_INCOMPLETE"].includes(safeRootError.code)) {
          throw safeRootError;
        }
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) throw new ReleaseSmokeRouteError("ROUTE_PREPARE_CLEANUP_FAILED");
    throw original;
  }
}

export async function cleanupCloudflareReleaseSmokeRoute({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  const operationNow = cleanNow(now);
  const config = readConfiguration(env);
  const client = { fetchImpl, token: config.token, zoneId: config.zoneId };
  let rootMailBefore;
  let rootEvidenceError;
  try {
    rootMailBefore = checkedRootMailSnapshot(await listAllZoneDnsRecords(client));
  } catch (error) {
    rootEvidenceError = asReleaseSmokeRouteError(error);
  }

  let expiredRoutesDeleted = 0;
  let activeRecipientRoutesDeleted = 0;
  const routeCleanupErrors = [];
  let scavengedRules;
  try {
    const scavenged = await scavengeExpiredOwnedRules(client, operationNow);
    expiredRoutesDeleted = scavenged.routesDeleted;
    scavengedRules = scavenged.rules;
  } catch (error) {
    routeCleanupErrors.push(asReleaseSmokeRouteError(error));
  }
  try {
    activeRecipientRoutesDeleted = await deleteOwnedRules(client, config, { initialRules: scavengedRules });
  } catch (error) {
    routeCleanupErrors.push(asReleaseSmokeRouteError(error));
  }

  let finalRootEvidenceError;
  if (rootMailBefore) {
    try {
      assertRootMailUnchanged(rootMailBefore, await listAllZoneDnsRecords(client));
    } catch (error) {
      finalRootEvidenceError = asReleaseSmokeRouteError(error);
    }
  }
  if (routeCleanupErrors.length) throw routeCleanupErrors[0];
  if (rootEvidenceError) throw rootEvidenceError;
  if (finalRootEvidenceError) throw finalRootEvidenceError;
  return {
    mode: "cleanup", status: "clean", domain: RELEASE_SMOKE_ROUTING_DOMAIN,
    routesDeleted: expiredRoutesDeleted + activeRecipientRoutesDeleted,
    expiredRoutesDeleted,
    temporaryRuleAbsent: true, rootMailDnsPreserved: true, piiRecorded: false,
  };
}

export function safeErrorPayload(error) {
  const safeError = asReleaseSmokeRouteError(error);
  return {
    ok: false, code: safeError.code, message: safeError.message,
    ...(safeError.status ? { status: safeError.status } : {}),
    ...(safeError.operation ? { operation: safeError.operation } : {}),
  };
}

export function releaseSmokeRouteExitCode(error) {
  return asReleaseSmokeRouteError(error).code === "ROUTING_SUBDOMAIN_NOT_READY"
    ? ROUTING_SUBDOMAIN_RETRY_EXIT_CODE
    : 1;
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1 || !["prepare", "cleanup"].includes(argv[0])) fail("CONFIGURATION_INVALID");
  const result = argv[0] === "prepare" ? await prepareCloudflareReleaseSmokeRoute() : await cleanupCloudflareReleaseSmokeRoute();
  console.log(JSON.stringify({ ok: true, ...result }));
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify(safeErrorPayload(error)));
    process.exitCode = releaseSmokeRouteExitCode(error);
  });
}

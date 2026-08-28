#!/usr/bin/env node

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const ROOT_MAIL_DOMAIN = "azylgo.pl";
export const EMAIL_SENDING_DOMAIN = "auth.azylgo.pl";

const MAX_API_RESPONSE_BYTES = 1024 * 1024;
const DNS_PAGE_SIZE = 100;
const MAX_DNS_PAGES = 100;
const PRIORITY_DNS_TYPES = new Set(["MX", "SRV", "URI"]);
const DOMAIN_ID_PATTERN = /^[a-f0-9]{32}$/i;
const SAFE_OPERATION_PATTERN = /^[a-z0-9-]{1,64}$/;

const SAFE_ERROR_MESSAGES = Object.freeze({
  CLOUDFLARE_API_ERROR: "Cloudflare rejected the Email Sending preflight request.",
  CLOUDFLARE_NETWORK_ERROR: "Cloudflare could not be reached for the Email Sending preflight.",
  CLOUDFLARE_RESPONSE_INVALID: "Cloudflare returned an invalid Email Sending response.",
  CONFIGURATION_INVALID: "The Cloudflare Email Sending preflight configuration is invalid.",
  DNS_RECORD_LIMIT_EXCEEDED: "The Cloudflare DNS record set exceeded the safe preflight limit.",
  EMAIL_SENDING_DISABLED: "Cloudflare Email Sending is disabled for the required subdomain.",
  EMAIL_SENDING_NOT_ENTITLED: "This Cloudflare account is not entitled to Email Sending.",
  EMAIL_SENDING_PERMISSION_DENIED: "The Cloudflare credentials cannot manage Email Sending for this zone.",
  EMAIL_SENDING_QUOTA_EXCEEDED: "The Cloudflare Email Sending quota or API rate limit was exceeded.",
  ROOT_MAIL_DNS_DRIFT: "The protected Proton Mail DNS records changed during preflight.",
  ROOT_MAIL_DNS_INCOMPLETE: "The protected Proton Mail DNS baseline is incomplete.",
  SENDING_DNS_INVALID: "Cloudflare returned invalid DNS requirements for the sending subdomain.",
  SENDING_DNS_NOT_READY: "The sending subdomain DNS records are not installed exactly as required.",
  SUBDOMAIN_AMBIGUOUS: "Cloudflare returned an ambiguous exact sending subdomain.",
  SUBDOMAIN_POLICY_NOT_APPLIED: "Cloudflare did not apply the required private sending policy.",
  SUBDOMAIN_RESPONSE_INVALID: "Cloudflare returned an invalid exact sending subdomain.",
});

export class EmailSendingPreflightError extends Error {
  constructor(code, { status, operation } = {}) {
    super(SAFE_ERROR_MESSAGES[code] || SAFE_ERROR_MESSAGES.CLOUDFLARE_API_ERROR);
    this.name = "EmailSendingPreflightError";
    this.code = SAFE_ERROR_MESSAGES[code] ? code : "CLOUDFLARE_API_ERROR";
    if (Number.isInteger(status) && status >= 100 && status <= 599) this.status = status;
    if (SAFE_OPERATION_PATTERN.test(String(operation || ""))) this.operation = operation;
  }
}

function fail(code, details) {
  throw new EmailSendingPreflightError(code, details);
}

function cleanDomain(value) {
  const domain = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (
    !domain
    || domain.length > 253
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)
  ) {
    fail("CONFIGURATION_INVALID");
  }
  return domain;
}

function cleanDnsName(value, zoneName) {
  const candidate = String(value || "").trim().toLowerCase();
  const name = candidate === "@" ? cleanDomain(zoneName) : candidate.replace(/\.$/, "");
  if (
    !name
    || name.length > 253
    || name.startsWith(".")
    || name.endsWith(".")
    || name.includes("..")
    || !/^[a-z0-9_*.-]+$/.test(name)
  ) {
    fail("SENDING_DNS_INVALID");
  }
  return name;
}

function cleanSubdomainTag(value) {
  const tag = String(value || "").trim();
  if (!/^[a-z0-9_-]{1,32}$/i.test(tag)) fail("SUBDOMAIN_RESPONSE_INVALID");
  return tag;
}

function normalizeTxtContent(value) {
  const content = String(value || "").trim();
  const legacyNormalized = content.length >= 2
    && content.startsWith('"')
    && content.endsWith('"')
    ? content.slice(1, -1).trim()
    : content;
  if (!content.startsWith('"')) return legacyNormalized;

  const chunks = [];
  let index = 0;
  while (index < content.length) {
    if (content[index] !== '"') return legacyNormalized;
    index += 1;

    let chunk = "";
    let closed = false;
    while (index < content.length) {
      const character = content[index];
      if (character === "\\") {
        if (index + 1 >= content.length) return legacyNormalized;
        chunk += character + content[index + 1];
        index += 2;
      } else if (character === '"') {
        index += 1;
        closed = true;
        break;
      } else {
        chunk += character;
        index += 1;
      }
    }

    if (!closed) return legacyNormalized;
    chunks.push(chunk);
    if (index === content.length) {
      const normalized = chunks.join("").trim();
      return normalized || content;
    }

    const separatorStart = index;
    while (content[index] === " " || content[index] === "\t") index += 1;
    if (index === separatorStart || content[index] !== '"') return legacyNormalized;
  }

  return legacyNormalized;
}

function normalizeDnsContent(type, value) {
  const content = type === "TXT" ? normalizeTxtContent(value) : String(value || "").trim();
  if (!content) fail("SENDING_DNS_INVALID");
  if (["CNAME", "MX", "NS", "PTR"].includes(type)) {
    return content.toLowerCase().replace(/\.$/, "");
  }
  return content;
}

export function normalizeDnsRecord(record, { zoneName = ROOT_MAIL_DOMAIN } = {}) {
  const type = String(record?.type || "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}$/.test(type)) fail("SENDING_DNS_INVALID");
  const priorityValue = record?.priority;
  let priority = null;
  if (PRIORITY_DNS_TYPES.has(type) && priorityValue !== undefined && priorityValue !== null) {
    priority = Number(priorityValue);
    if (!Number.isInteger(priority) || priority < 0 || priority > 65535) {
      fail("SENDING_DNS_INVALID");
    }
  }
  return {
    type,
    name: cleanDnsName(record?.name, zoneName),
    content: normalizeDnsContent(type, record?.content),
    priority,
  };
}

function dnsRecordKey(record) {
  return JSON.stringify([record.type, record.name, record.content, record.priority]);
}

export function canonicalDnsSet(records, { zoneName = ROOT_MAIL_DOMAIN } = {}) {
  return new Set((Array.isArray(records) ? records : []).map((record) =>
    dnsRecordKey(normalizeDnsRecord(record, { zoneName }))));
}

function rootMailRecordKind(record, rootDomain) {
  if (record.type === "MX" && record.name === rootDomain) return "mx";
  if (
    record.type === "TXT"
    && record.name === rootDomain
    && /^v=spf1(?:\s|$)/i.test(record.content)
  ) return "spf";
  if (
    record.type === "TXT"
    && record.name === `_dmarc.${rootDomain}`
    && /^v=dmarc1(?:\s|;|$)/i.test(record.content)
  ) return "dmarc";
  if (
    ["TXT", "CNAME"].includes(record.type)
    && record.name.endsWith(`._domainkey.${rootDomain}`)
  ) return "dkim";
  if (
    record.type === "TXT"
    && record.name === rootDomain
    && /^protonmail-verification=/i.test(record.content)
  ) return "proton-verification";
  return null;
}

export function snapshotRootMailDns(records, rootDomain = ROOT_MAIL_DOMAIN) {
  const root = cleanDomain(rootDomain);
  const snapshot = [];
  for (const rawRecord of Array.isArray(records) ? records : []) {
    const record = normalizeDnsRecord(rawRecord, { zoneName: root });
    const kind = rootMailRecordKind(record, root);
    if (kind) snapshot.push({ kind, ...record });
  }
  return snapshot.sort((left, right) =>
    `${left.kind}:${dnsRecordKey(left)}`.localeCompare(`${right.kind}:${dnsRecordKey(right)}`));
}

export function isCompleteRootMailSnapshot(snapshot) {
  const records = Array.isArray(snapshot) ? snapshot : [];
  const kinds = new Set(records.map((record) => record?.kind));
  const hasProtonMx = records.some((record) =>
    record?.kind === "mx" && /(?:^|\.)protonmail\.ch$/i.test(String(record?.content || "")));
  const hasProtonSpf = records.some((record) =>
    record?.kind === "spf" && /(?:^|\s)include:_spf\.protonmail\.ch(?:\s|$)/i.test(String(record?.content || "")));
  return hasProtonMx
    && hasProtonSpf
    && kinds.has("dkim")
    && kinds.has("dmarc");
}

export function compareRootMailDns(before, after) {
  return JSON.stringify(Array.isArray(before) ? before : [])
    === JSON.stringify(Array.isArray(after) ? after : []);
}

export function classifyCloudflareFailure({ status, errors, operation } = {}) {
  const numericStatus = Number(status);
  const safeStatus = Number.isInteger(numericStatus) && numericStatus >= 100 && numericStatus <= 599
    ? numericStatus
    : undefined;
  const safeOperation = SAFE_OPERATION_PATTERN.test(String(operation || "")) ? operation : undefined;
  const signal = (Array.isArray(errors) ? errors : [])
    .map((error) => `${String(error?.code || "")} ${String(error?.message || "")}`)
    .join(" ")
    .slice(0, 8_000)
    .toLowerCase();

  let code = "CLOUDFLARE_API_ERROR";
  if (
    safeStatus === 429
    || /\b(?:quota|rate[ -]?limit|too many requests|limit (?:has been )?(?:reached|exceeded)|capacity)\b/.test(signal)
  ) {
    code = "EMAIL_SENDING_QUOTA_EXCEEDED";
  } else if (
    /\b(?:entitlement|not entitled|product access|not available (?:for|on)|requires? (?:a )?(?:paid )?plan)\b/.test(signal)
  ) {
    code = "EMAIL_SENDING_NOT_ENTITLED";
  } else if (/\b(?:disabled|not enabled|inactive)\b/.test(signal)) {
    code = "EMAIL_SENDING_DISABLED";
  } else if (
    safeStatus === 401
    || safeStatus === 403
    || /\b(?:permission|unauthori[sz]ed|authentication|forbidden|access denied|credentials?|api token)\b/.test(signal)
  ) {
    code = "EMAIL_SENDING_PERMISSION_DENIED";
  }
  return {
    code,
    ...(safeStatus ? { status: safeStatus } : {}),
    ...(safeOperation ? { operation: safeOperation } : {}),
  };
}

function validateSubdomain(record, expectedName = EMAIL_SENDING_DOMAIN) {
  const expected = cleanDomain(expectedName);
  const name = String(record?.name || "").trim().toLowerCase().replace(/\.$/, "");
  if (name !== expected || name.startsWith("*.")) fail("SUBDOMAIN_RESPONSE_INVALID");
  return {
    name,
    tag: cleanSubdomainTag(record?.tag),
    enabled: record?.enabled === true,
    previewEnabled: record?.preview_enabled,
    dropSuppressedRecipients: record?.drop_suppressed_recipients,
  };
}

export function selectExactSendingSubdomain(records, expectedName = EMAIL_SENDING_DOMAIN) {
  const expected = cleanDomain(expectedName);
  const exact = (Array.isArray(records) ? records : []).filter((record) =>
    String(record?.name || "").trim().toLowerCase().replace(/\.$/, "") === expected);
  if (exact.length > 1) fail("SUBDOMAIN_AMBIGUOUS");
  return exact.length === 1 ? validateSubdomain(exact[0], expected) : null;
}

export function validateExpectedSendingDns(records, sendingDomain = EMAIL_SENDING_DOMAIN) {
  const domain = cleanDomain(sendingDomain);
  if (!Array.isArray(records) || records.length === 0 || records.length > 100) {
    fail("SENDING_DNS_INVALID");
  }
  const normalized = records.map((record) => normalizeDnsRecord(record));
  if (normalized.some((record) =>
    record.name.includes("*")
    || (record.name !== domain && !record.name.endsWith(`.${domain}`)))) {
    fail("SENDING_DNS_INVALID");
  }
  const keys = normalized.map(dnsRecordKey);
  if (new Set(keys).size !== keys.length) fail("SENDING_DNS_INVALID");
  return normalized.sort((left, right) => dnsRecordKey(left).localeCompare(dnsRecordKey(right)));
}

export function expectedSendingDnsInstalled(expectedRecords, actualRecords) {
  const expected = Array.isArray(expectedRecords) ? expectedRecords : [];
  if (expected.length === 0) return false;
  const actual = canonicalDnsSet(actualRecords);
  return expected.every((record) => actual.has(dnsRecordKey(normalizeDnsRecord(record))));
}

function readConfiguration(env) {
  const accountId = String(env?.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const zoneId = String(env?.CLOUDFLARE_ZONE_ID || "").trim();
  const email = String(env?.CLOUDFLARE_EMAIL || "");
  const globalApiKey = String(env?.CLOUDFLARE_API_KEY || "");
  const zoneToken = String(env?.CLOUDFLARE_ZONE_API_TOKEN || "");
  if (
    !DOMAIN_ID_PATTERN.test(accountId)
    || !DOMAIN_ID_PATTERN.test(zoneId)
    || email !== email.trim()
    || email.length > 254
    || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(email)
    || /[\r\n\0]/.test(email)
    || globalApiKey !== globalApiKey.trim()
    || !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(globalApiKey)
    || /[\r\n\0]/.test(globalApiKey)
    || !zoneToken
    || zoneToken !== zoneToken.trim()
    || zoneToken.length > 4_096
    || /[\r\n\0]/.test(zoneToken)
  ) {
    fail("CONFIGURATION_INVALID");
  }
  return { accountId, zoneId, email, globalApiKey, zoneToken };
}

function authenticationHeaders(authentication) {
  if (authentication?.kind === "global-api-key") {
    return {
      "x-auth-email": authentication.email,
      "x-auth-key": authentication.globalApiKey,
    };
  }
  if (authentication?.kind === "bearer") {
    return { authorization: `Bearer ${authentication.token}` };
  }
  fail("CONFIGURATION_INVALID");
}

async function cloudflareRequest({
  fetchImpl,
  authentication,
  path,
  operation,
  method = "GET",
  body,
}) {
  if (typeof fetchImpl !== "function") fail("CONFIGURATION_INVALID");
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...authenticationHeaders(authentication),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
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
  if (text.length > MAX_API_RESPONSE_BYTES) {
    fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });
  }

  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });
  }
  if (!response.ok || payload?.success === false) {
    const classification = classifyCloudflareFailure({
      status: response?.status,
      errors: payload?.errors,
      operation,
    });
    throw new EmailSendingPreflightError(classification.code, classification);
  }
  if (payload?.success !== true || !("result" in payload)) {
    fail("CLOUDFLARE_RESPONSE_INVALID", { status: response?.status, operation });
  }
  return payload;
}

async function listAllZoneDnsRecords(client) {
  const records = [];
  for (let page = 1; page <= MAX_DNS_PAGES; page += 1) {
    const query = new URLSearchParams({ page: String(page), per_page: String(DNS_PAGE_SIZE) });
    const payload = await cloudflareRequest({
      ...client,
      path: `/zones/${encodeURIComponent(client.zoneId)}/dns_records?${query}`,
      operation: "list-zone-dns",
    });
    if (!Array.isArray(payload.result)) {
      fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-zone-dns" });
    }
    records.push(...payload.result);

    const reportedPages = Number(payload.result_info?.total_pages);
    if (Number.isInteger(reportedPages) && reportedPages > MAX_DNS_PAGES) {
      fail("DNS_RECORD_LIMIT_EXCEEDED", { operation: "list-zone-dns" });
    }
    if (Number.isInteger(reportedPages) && reportedPages >= 1) {
      if (page >= reportedPages) return records;
    } else if (payload.result.length < DNS_PAGE_SIZE) {
      return records;
    }
  }
  fail("DNS_RECORD_LIMIT_EXCEEDED", { operation: "list-zone-dns" });
}

function checkedRootMailSnapshot(records) {
  const snapshot = snapshotRootMailDns(records);
  if (!isCompleteRootMailSnapshot(snapshot)) fail("ROOT_MAIL_DNS_INCOMPLETE");
  return snapshot;
}

function assertRootMailUnchanged(before, records) {
  const after = checkedRootMailSnapshot(records);
  if (!compareRootMailDns(before, after)) fail("ROOT_MAIL_DNS_DRIFT");
  return after;
}

export async function ensureCloudflareEmailSending({
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const config = readConfiguration(env);
  const emailClient = {
    fetchImpl,
    authentication: {
      kind: "global-api-key",
      email: config.email,
      globalApiKey: config.globalApiKey,
    },
    zoneId: config.zoneId,
  };
  const zoneClient = {
    fetchImpl,
    authentication: { kind: "bearer", token: config.zoneToken },
    zoneId: config.zoneId,
  };
  const collectionPath = `/zones/${encodeURIComponent(config.zoneId)}/email/sending/subdomains`;

  const initialDnsRecords = await listAllZoneDnsRecords(zoneClient);
  const rootMailBefore = checkedRootMailSnapshot(initialDnsRecords);

  const listed = await cloudflareRequest({
    ...emailClient,
    path: collectionPath,
    operation: "list-sending-subdomains",
  });
  if (!Array.isArray(listed.result)) {
    fail("CLOUDFLARE_RESPONSE_INVALID", { operation: "list-sending-subdomains" });
  }

  const previous = selectExactSendingSubdomain(listed.result);
  let current = previous;
  let state = "existing";
  if (!previous || !previous.enabled) {
    const created = await cloudflareRequest({
      ...emailClient,
      path: collectionPath,
      operation: previous ? "reenable-sending-subdomain" : "create-sending-subdomain",
      method: "POST",
      body: { name: EMAIL_SENDING_DOMAIN },
    });
    current = validateSubdomain(created.result);
    if (!current.enabled) fail("EMAIL_SENDING_DISABLED");
    state = previous ? "re_enabled" : "created";
  }

  const itemPath = `${collectionPath}/${encodeURIComponent(current.tag)}`;
  const requiredDns = await cloudflareRequest({
    ...emailClient,
    path: `${itemPath}/dns`,
    operation: "get-sending-dns",
  });
  const expectedDnsRecords = validateExpectedSendingDns(requiredDns.result);

  const readyDnsRecords = await listAllZoneDnsRecords(zoneClient);
  assertRootMailUnchanged(rootMailBefore, readyDnsRecords);
  if (!expectedSendingDnsInstalled(expectedDnsRecords, readyDnsRecords)) {
    fail("SENDING_DNS_NOT_READY");
  }

  await cloudflareRequest({
    ...emailClient,
    path: itemPath,
    operation: "apply-sending-policy",
    method: "PATCH",
    body: {
      preview_enabled: false,
    },
  });

  const reread = await cloudflareRequest({
    ...emailClient,
    path: itemPath,
    operation: "verify-sending-policy",
  });
  const verified = validateSubdomain(reread.result);
  if (!verified.enabled) fail("EMAIL_SENDING_DISABLED");
  if (verified.previewEnabled !== false || verified.dropSuppressedRecipients !== false) {
    fail("SUBDOMAIN_POLICY_NOT_APPLIED");
  }

  const finalDnsRecords = await listAllZoneDnsRecords(zoneClient);
  assertRootMailUnchanged(rootMailBefore, finalDnsRecords);
  if (!expectedSendingDnsInstalled(expectedDnsRecords, finalDnsRecords)) {
    fail("SENDING_DNS_NOT_READY");
  }

  return {
    status: "ready",
    domain: EMAIL_SENDING_DOMAIN,
    state,
    enabled: true,
    previewEnabled: false,
    dropSuppressedRecipients: false,
    expectedDnsRecordsVerified: expectedDnsRecords.length,
    rootMailDnsPreserved: true,
    accountScopeConfigured: Boolean(config.accountId),
  };
}

export function safeErrorPayload(error) {
  const safeError = error instanceof EmailSendingPreflightError
    ? error
    : new EmailSendingPreflightError("CLOUDFLARE_API_ERROR");
  return {
    ok: false,
    code: safeError.code,
    message: safeError.message,
    ...(safeError.status ? { status: safeError.status } : {}),
    ...(safeError.operation ? { operation: safeError.operation } : {}),
  };
}

export async function main() {
  const result = await ensureCloudflareEmailSending();
  console.log(JSON.stringify({ ok: true, ...result }));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify(safeErrorPayload(error)));
    process.exitCode = 1;
  });
}

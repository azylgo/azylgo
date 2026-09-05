#!/usr/bin/env node

import { spawn } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const DEPLOY_PROBE_NAMES = Object.freeze([
  "worker-settings",
  "worker-secrets",
  "d1-database",
  "r2-bucket",
]);
export const EMAIL_SENDING_PROBE_NAMES = Object.freeze([
  "email-sending-collection",
]);
export const ZONE_IDENTITY_PROBE_NAMES = Object.freeze([
  "active-zone",
]);
export const ZONE_PROBE_NAMES = Object.freeze([
  "zone-dns",
  "email-routing-configuration",
  "email-routing-dns",
  "email-routing-rules",
  "worker-domains",
]);
export const REQUIRED_PROBE_NAMES = Object.freeze([
  ...new Set([
    ...DEPLOY_PROBE_NAMES,
    ...EMAIL_SENDING_PROBE_NAMES,
    ...ZONE_IDENTITY_PROBE_NAMES,
    ...ZONE_PROBE_NAMES,
  ]),
]);

const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const DATABASE_ID_PATTERN = /^[a-f0-9-]{32,64}$/i;
const ROLE_TOKEN_ENV = Object.freeze({
  none: null,
  "release-smoke": null,
  deploy: "CLOUDFLARE_DEPLOY_API_TOKEN",
  "deploy-release-smoke": "CLOUDFLARE_DEPLOY_API_TOKEN",
  "email-sending": null,
  zone: "CLOUDFLARE_ZONE_API_TOKEN",
});
const CREDENTIAL_ENV_TO_STRIP = Object.freeze([
  "ADMIN_TOKEN",
  "AUDIT_TOKEN",
  "PRIMARY_TOKEN",
  "LEGACY_TOKEN",
  "ZONE_SECURITY_TOKEN",
  "EMAIL_SENDING_TOKEN",
  "EMAIL_SENDING_API_EMAIL",
  "EMAIL_SENDING_GLOBAL_API_KEY",
]);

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

function safeToken(value) {
  const token = String(value || "");
  if (
    token !== token.trim()
    || !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(token)
    || /[\r\n\0]/.test(token)
  ) {
    throw new Error("Cloudflare credential token is invalid.");
  }
  return token;
}

function safeEmail(value) {
  const email = String(value || "");
  if (
    email !== email.trim()
    || email.length > 254
    || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(email)
    || /[\r\n\0]/.test(email)
  ) {
    throw new Error("Cloudflare credential email is invalid.");
  }
  return email;
}

function safeGlobalApiKey(value) {
  try {
    return safeToken(value);
  } catch {
    throw new Error("Cloudflare Global API Key is invalid.");
  }
}

function githubEnvironmentLine(name, value, { token = false } = {}) {
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) {
    throw new Error("GitHub environment variable name is invalid.");
  }
  const exactValue = token ? safeToken(value) : String(value || "");
  if (!exactValue || /[\r\n\0]/.test(exactValue)) {
    throw new Error("GitHub environment variable value is invalid.");
  }
  return `${name}=${exactValue}`;
}

function safeProbeError(candidateName, role, probeName, status) {
  const error = new Error(
    `${candidateName} failed read-only Cloudflare ${role} capability probe ${probeName}`
      + `${Number.isInteger(status) ? ` (HTTP ${status})` : ""}.`,
  );
  error.candidateName = candidateName;
  error.role = role;
  error.probeName = probeName;
  if (Number.isInteger(status)) error.status = status;
  return error;
}

function probeToken(candidateName, role, value) {
  try {
    return safeToken(value);
  } catch {
    throw safeProbeError(candidateName, role, "configured-token-format");
  }
}

function safeExtraHeaders(headers) {
  const result = {};
  for (const [rawName, rawValue] of Object.entries(headers || {})) {
    const name = String(rawName).trim().toLowerCase();
    const value = String(rawValue);
    if (
      !/^[a-z0-9-]{1,64}$/.test(name)
      || name === "authorization"
      || name === "accept"
      || !value
      || value !== value.trim()
      || /[\r\n\0]/.test(value)
    ) {
      throw new Error("Cloudflare capability probe header is invalid.");
    }
    result[name] = value;
  }
  return result;
}

async function probeJson({
  fetchImpl,
  token,
  path,
  candidateName,
  role,
  probeName,
  extraHeaders,
}) {
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method: "GET",
      headers: {
        ...safeExtraHeaders(extraHeaders),
        accept: "application/json",
        authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw safeProbeError(candidateName, role, probeName);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw safeProbeError(candidateName, role, probeName, response.status);
  }
  if (!response.ok || payload?.success !== true || !("result" in payload)) {
    throw safeProbeError(candidateName, role, probeName, response.status);
  }
  return payload.result;
}

async function probeEmailSendingJson({
  fetchImpl,
  email,
  globalApiKey,
  path,
  candidateName,
  role,
  probeName,
}) {
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${path}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        "x-auth-email": email,
        "x-auth-key": globalApiKey,
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw safeProbeError(candidateName, role, probeName);
  }
  let text;
  try {
    text = await response.text();
  } catch {
    throw safeProbeError(candidateName, role, probeName, response?.status);
  }
  if (text.length > 1024 * 1024) {
    throw safeProbeError(candidateName, role, probeName, response?.status);
  }
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    throw safeProbeError(candidateName, role, probeName, response?.status);
  }
  if (!response.ok || payload?.success !== true || !("result" in payload)) {
    throw safeProbeError(candidateName, role, probeName, response.status);
  }
  return payload.result;
}

function exactConfiguration({
  accountId,
  databaseId,
  databaseName,
  r2BucketName,
  workerName,
  zoneName,
}) {
  const exactAccountId = requireConfiguration(accountId, ACCOUNT_ID_PATTERN, "CLOUDFLARE_ACCOUNT_ID");
  const exactDatabaseId = requireConfiguration(
    databaseId,
    DATABASE_ID_PATTERN,
    "CLOUDFLARE_D1_DATABASE_ID",
  );
  if (!["azylgo-portal", "azylgo-portal-eu"].includes(String(databaseName || "").trim())) {
    throw new Error("CLOUDFLARE_D1_DATABASE_NAME is invalid.");
  }
  if (String(workerName || "").trim() !== "azylgo") {
    throw new Error("CLOUDFLARE_WORKER_NAME is invalid.");
  }
  if (String(r2BucketName || "").trim() !== "azylgo-documents") {
    throw new Error("CLOUDFLARE_R2_BUCKET_NAME is invalid.");
  }
  if (String(zoneName || "").trim().toLowerCase() !== "azylgo.pl") {
    throw new Error("Cloudflare production zone name is invalid.");
  }
  return {
    accountId: exactAccountId,
    databaseId: exactDatabaseId,
    databaseName: String(databaseName).trim(),
    r2BucketName: "azylgo-documents",
    workerName: "azylgo",
    zoneName: "azylgo.pl",
  };
}

async function probeWorkerDomains({
  fetchImpl,
  token,
  candidateName,
  role,
  accountId,
  zoneId,
  zoneName,
}) {
  const domainQuery = new URLSearchParams({
    hostname: zoneName,
    zone_id: zoneId,
    zone_name: zoneName,
  });
  const domains = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "worker-domains",
    path: `/accounts/${encodeURIComponent(accountId)}/workers/domains?${domainQuery}`,
  });
  if (!Array.isArray(domains)) throw safeProbeError(candidateName, role, "worker-domains");
  const foreign = domains.some((domain) => (
    (domain?.zone_id != null && String(domain.zone_id).trim().toLowerCase() !== zoneId)
    || (domain?.zone_name != null
      && String(domain.zone_name).trim().toLowerCase() !== zoneName)
    || (domain?.hostname != null
      && String(domain.hostname).trim().toLowerCase() !== zoneName)
  ));
  if (foreign) throw safeProbeError(candidateName, role, "worker-domains");
}

export async function probeCloudflareDeployCredential({
  candidate,
  accountId,
  databaseId,
  databaseName,
  r2BucketName,
  workerName,
  fetchImpl = globalThis.fetch,
}) {
  const role = "deploy";
  const candidateName = safeCandidateName(candidate?.name);
  const token = probeToken(candidateName, role, candidate?.token);

  const workerBase = `/accounts/${encodeURIComponent(accountId)}`
    + `/workers/scripts/${encodeURIComponent(workerName)}`;
  const settings = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "worker-settings",
    path: `${workerBase}/settings`,
  });
  if (!settings || typeof settings !== "object" || !Array.isArray(settings.bindings)) {
    throw safeProbeError(candidateName, role, "worker-settings");
  }

  const secrets = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "worker-secrets",
    path: `${workerBase}/secrets`,
  });
  if (!Array.isArray(secrets)) throw safeProbeError(candidateName, role, "worker-secrets");

  const database = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "d1-database",
    path: `/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}`,
  });
  if (
    String(database?.uuid || "").trim().toLowerCase() !== databaseId.toLowerCase()
    || String(database?.name || "").trim() !== databaseName
  ) {
    throw safeProbeError(candidateName, role, "d1-database");
  }
  const bucket = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "r2-bucket",
    path: `/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(r2BucketName)}`,
    extraHeaders: { "cf-r2-jurisdiction": "eu" },
  });
  if (
    String(bucket?.name || "").trim() !== r2BucketName
    || (
      bucket?.jurisdiction != null
      && String(bucket.jurisdiction).trim().toLowerCase() !== "eu"
    )
  ) {
    throw safeProbeError(candidateName, role, "r2-bucket");
  }
  return { candidateName, token, probes: [...DEPLOY_PROBE_NAMES] };
}

async function probeActiveZone({
  fetchImpl,
  token,
  candidateName,
  role,
  accountId,
  zoneName,
}) {
  const zoneQuery = new URLSearchParams({
    "account.id": accountId,
    match: "all",
    name: zoneName,
    per_page: "50",
    status: "active",
  });
  const zones = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "active-zone",
    path: `/zones?${zoneQuery}`,
  });
  const exactZones = (Array.isArray(zones) ? zones : []).filter((zone) => (
    String(zone?.name || "").trim().toLowerCase() === zoneName
    && zone?.status === "active"
    && String(zone?.account?.id || "").trim().toLowerCase() === accountId.toLowerCase()
  ));
  if (exactZones.length !== 1 || !ACCOUNT_ID_PATTERN.test(String(exactZones[0]?.id || ""))) {
    throw safeProbeError(candidateName, role, "active-zone");
  }
  return String(exactZones[0].id).toLowerCase();
}

export async function probeCloudflareZoneIdentityCredential({
  candidate,
  accountId,
  zoneName,
  fetchImpl = globalThis.fetch,
}) {
  const role = "zone-identity";
  const candidateName = safeCandidateName(candidate?.name);
  const token = probeToken(candidateName, role, candidate?.token);
  const zoneId = await probeActiveZone({
    fetchImpl,
    token,
    candidateName,
    role,
    accountId,
    zoneName,
  });
  return { candidateName, zoneId, probes: [...ZONE_IDENTITY_PROBE_NAMES] };
}

export async function probeCloudflareEmailSendingCredential({
  candidate,
  zoneId,
  fetchImpl = globalThis.fetch,
}) {
  const role = "email-sending";
  const candidateName = safeCandidateName(candidate?.name);
  let email;
  let globalApiKey;
  try {
    email = safeEmail(candidate?.email);
    globalApiKey = safeGlobalApiKey(candidate?.globalApiKey);
  } catch {
    throw safeProbeError(candidateName, role, "configured-credential-format");
  }
  if (!ACCOUNT_ID_PATTERN.test(String(zoneId || ""))) {
    throw safeProbeError(candidateName, role, "production-zone-id");
  }
  const sendingSubdomains = await probeEmailSendingJson({
    fetchImpl,
    email,
    globalApiKey,
    candidateName,
    role,
    probeName: "email-sending-collection",
    path: `/zones/${encodeURIComponent(zoneId)}/email/sending/subdomains`,
  });
  if (!Array.isArray(sendingSubdomains)) {
    throw safeProbeError(candidateName, role, "email-sending-collection");
  }
  return {
    candidateName,
    email,
    globalApiKey,
    zoneId,
    probes: [...EMAIL_SENDING_PROBE_NAMES],
  };
}

export async function probeCloudflareZoneCredential({
  candidate,
  accountId,
  zoneId,
  zoneName,
  fetchImpl = globalThis.fetch,
}) {
  const role = "zone";
  const candidateName = safeCandidateName(candidate?.name);
  const token = probeToken(candidateName, role, candidate?.token);
  const exactZoneId = requireConfiguration(
    zoneId,
    ACCOUNT_ID_PATTERN,
    "CLOUDFLARE_ZONE_ID",
  ).toLowerCase();

  const dnsQuery = new URLSearchParams({ name: zoneName });
  const dnsRecords = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "zone-dns",
    path: `/zones/${encodeURIComponent(exactZoneId)}/dns_records?${dnsQuery}`,
  });
  if (!Array.isArray(dnsRecords)) throw safeProbeError(candidateName, role, "zone-dns");

  const routingSettings = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "email-routing-configuration",
    path: `/zones/${encodeURIComponent(exactZoneId)}/email/routing`,
  });
  if (!routingSettings || typeof routingSettings !== "object") {
    throw safeProbeError(candidateName, role, "email-routing-configuration");
  }

  const routingDnsQuery = new URLSearchParams({ subdomain: "smoke.auth.azylgo.pl" });
  const routingDns = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "email-routing-dns",
    path: `/zones/${encodeURIComponent(exactZoneId)}/email/routing/dns?${routingDnsQuery}`,
  });
  if (!routingDns || typeof routingDns !== "object") {
    throw safeProbeError(candidateName, role, "email-routing-dns");
  }

  const routingRules = await probeJson({
    fetchImpl,
    token,
    candidateName,
    role,
    probeName: "email-routing-rules",
    path: `/zones/${encodeURIComponent(exactZoneId)}/email/routing/rules`,
  });
  if (!Array.isArray(routingRules)) {
    throw safeProbeError(candidateName, role, "email-routing-rules");
  }

  await probeWorkerDomains({
    fetchImpl,
    token,
    candidateName,
    role,
    accountId,
    zoneId: exactZoneId,
    zoneName,
  });
  return { candidateName, token, zoneId: exactZoneId, probes: [...ZONE_PROBE_NAMES] };
}

async function selectRoleCredential({ role, candidates, probe }) {
  const failures = [];
  const seenTokens = new Set();
  for (const rawCandidate of Array.isArray(candidates) ? candidates : []) {
    const candidateName = safeCandidateName(rawCandidate?.name);
    const rawToken = String(rawCandidate?.token || "");
    if (!rawToken) {
      failures.push({ candidateName, probeName: "configured-token" });
      continue;
    }
    let token;
    try {
      token = safeToken(rawToken);
    } catch {
      failures.push({ candidateName, probeName: "configured-token-format" });
      continue;
    }
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);
    try {
      return await probe({ candidate: { name: candidateName, token } });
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
    `No Cloudflare ${role} credential passed every required read-only capability probe`
      + `${summary ? ` (${summary})` : ""}.`,
  );
}

async function selectEmailSendingCredential({ candidates, probe }) {
  const failures = [];
  const seenCredentials = new Set();
  for (const rawCandidate of Array.isArray(candidates) ? candidates : []) {
    const candidateName = safeCandidateName(rawCandidate?.name);
    const rawEmail = String(rawCandidate?.email || "");
    const rawGlobalApiKey = String(rawCandidate?.globalApiKey || "");
    if (!rawEmail || !rawGlobalApiKey) {
      failures.push({ candidateName, probeName: "configured-credential-pair" });
      continue;
    }
    let email;
    let globalApiKey;
    try {
      email = safeEmail(rawEmail);
      globalApiKey = safeGlobalApiKey(rawGlobalApiKey);
    } catch {
      failures.push({ candidateName, probeName: "configured-credential-format" });
      continue;
    }
    const identity = `${email}\0${globalApiKey}`;
    if (seenCredentials.has(identity)) continue;
    seenCredentials.add(identity);
    try {
      return await probe({ candidate: { name: candidateName, email, globalApiKey } });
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
    "No Cloudflare email-sending credential passed every required read-only capability probe"
      + `${summary ? ` (${summary})` : ""}.`,
  );
}

export async function selectCloudflareDeployCredential({
  candidates,
  accountId,
  databaseId,
  databaseName,
  r2BucketName = "azylgo-documents",
  workerName = "azylgo",
  zoneName = "azylgo.pl",
  fetchImpl = globalThis.fetch,
}) {
  const exact = exactConfiguration({
    accountId,
    databaseId,
    databaseName,
    r2BucketName,
    workerName,
    zoneName,
  });
  return selectRoleCredential({
    role: "deploy",
    candidates,
    probe: ({ candidate }) => probeCloudflareDeployCredential({
      candidate,
      ...exact,
      fetchImpl,
    }),
  });
}

export async function selectCloudflareEmailSendingCredential({
  candidates,
  accountId,
  databaseId,
  databaseName,
  r2BucketName = "azylgo-documents",
  workerName = "azylgo",
  zoneName = "azylgo.pl",
  zoneId,
  fetchImpl = globalThis.fetch,
}) {
  const exact = exactConfiguration({
    accountId,
    databaseId,
    databaseName,
    r2BucketName,
    workerName,
    zoneName,
  });
  return selectEmailSendingCredential({
    candidates,
    probe: ({ candidate }) => probeCloudflareEmailSendingCredential({
      candidate,
      ...exact,
      zoneId,
      fetchImpl,
    }),
  });
}

export async function selectCloudflareZoneCredential({
  candidates,
  accountId,
  databaseId,
  databaseName,
  r2BucketName = "azylgo-documents",
  workerName = "azylgo",
  zoneName = "azylgo.pl",
  zoneId,
  fetchImpl = globalThis.fetch,
}) {
  const exact = exactConfiguration({
    accountId,
    databaseId,
    databaseName,
    r2BucketName,
    workerName,
    zoneName,
  });
  return selectRoleCredential({
    role: "zone",
    candidates,
    probe: ({ candidate }) => probeCloudflareZoneCredential({
      candidate,
      ...exact,
      zoneId,
      fetchImpl,
    }),
  });
}

export async function selectCloudflareZoneIdentity({
  candidates,
  accountId,
  databaseId,
  databaseName,
  r2BucketName = "azylgo-documents",
  workerName = "azylgo",
  zoneName = "azylgo.pl",
  fetchImpl = globalThis.fetch,
}) {
  const exact = exactConfiguration({
    accountId,
    databaseId,
    databaseName,
    r2BucketName,
    workerName,
    zoneName,
  });
  return selectRoleCredential({
    role: "zone-identity",
    candidates,
    probe: ({ candidate }) => probeCloudflareZoneIdentityCredential({
      candidate,
      ...exact,
      fetchImpl,
    }),
  });
}

export async function selectCloudflareCredentialBundle({
  deployCandidates,
  emailSendingCandidates,
  zoneIdentityCandidates,
  zoneCandidates,
  ...options
}) {
  const deploy = await selectCloudflareDeployCredential({
    candidates: deployCandidates,
    ...options,
  });
  const zoneIdentity = await selectCloudflareZoneIdentity({
    candidates: zoneIdentityCandidates,
    ...options,
  });
  const zone = await selectCloudflareZoneCredential({
    candidates: zoneCandidates,
    zoneId: zoneIdentity.zoneId,
    ...options,
  });
  const emailSending = await selectCloudflareEmailSendingCredential({
    candidates: emailSendingCandidates,
    zoneId: zone.zoneId,
    ...options,
  });
  return { deploy, emailSending, zone, zoneIdentity };
}

export async function runWithCloudflareCredential({
  role,
  command,
  args = [],
  environment = process.env,
  spawnImpl = spawn,
}) {
  if (!(role in ROLE_TOKEN_ENV)) throw new Error("Cloudflare credential role is invalid.");
  const tokenEnvironmentName = ROLE_TOKEN_ENV[role];
  let token = "";
  if (tokenEnvironmentName) {
    try {
      token = safeToken(environment?.[tokenEnvironmentName]);
    } catch {
      throw new Error(`The selected Cloudflare ${role} credential is unavailable.`);
    }
  }
  let email = "";
  let globalApiKey = "";
  if (role === "email-sending") {
    try {
      email = safeEmail(environment?.CLOUDFLARE_EMAIL_SENDING_API_EMAIL);
      globalApiKey = safeGlobalApiKey(
        environment?.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY,
      );
    } catch {
      throw new Error("The selected Cloudflare email-sending credential pair is unavailable.");
    }
  }
  const zoneToken = role === "email-sending"
    ? (() => {
        try {
          return safeToken(environment?.CLOUDFLARE_ZONE_API_TOKEN);
        } catch {
          return "";
        }
      })()
    : "";
  if (role === "email-sending" && !zoneToken) {
    throw new Error("The selected Cloudflare zone credential is unavailable for DNS verification.");
  }
  const exactCommand = String(command || "").trim();
  if (!exactCommand || exactCommand.includes("\0")) {
    throw new Error("A scoped Cloudflare command is required.");
  }

  const childEnvironment = { ...environment };
  delete childEnvironment.CLOUDFLARE_API_TOKEN;
  delete childEnvironment.CLOUDFLARE_API_KEY;
  delete childEnvironment.CLOUDFLARE_EMAIL;
  delete childEnvironment.CLOUDFLARE_DEPLOY_API_TOKEN;
  delete childEnvironment.CLOUDFLARE_EMAIL_SENDING_API_TOKEN;
  delete childEnvironment.CLOUDFLARE_EMAIL_SENDING_API_EMAIL;
  delete childEnvironment.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY;
  delete childEnvironment.CLOUDFLARE_ZONE_API_TOKEN;
  if (!role.endsWith("release-smoke")) delete childEnvironment.AZYLGO_RELEASE_SMOKE_SECRET;
  for (const name of CREDENTIAL_ENV_TO_STRIP) delete childEnvironment[name];
  if (token) childEnvironment.CLOUDFLARE_API_TOKEN = token;
  if (role === "email-sending") {
    childEnvironment.CLOUDFLARE_EMAIL = email;
    childEnvironment.CLOUDFLARE_API_KEY = globalApiKey;
    childEnvironment.CLOUDFLARE_ZONE_API_TOKEN = zoneToken;
  }

  const child = spawnImpl(exactCommand, args.map(String), {
    env: childEnvironment,
    stdio: "inherit",
    windowsHide: true,
  });
  return new Promise((resolveRun, rejectRun) => {
    child.once("error", () => rejectRun(new Error("Unable to start scoped Cloudflare command.")));
    child.once("close", (code, signal) => {
      if (signal) {
        rejectRun(new Error("Scoped Cloudflare command was terminated by a signal."));
        return;
      }
      resolveRun(Number.isInteger(code) ? code : 1);
    });
  });
}

async function selectAndPersistBundle() {
  const sharedOptions = {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID,
    databaseName: process.env.CLOUDFLARE_D1_DATABASE_NAME,
    r2BucketName: process.env.CLOUDFLARE_R2_BUCKET_NAME,
    workerName: process.env.CLOUDFLARE_WORKER_NAME,
    zoneName: "azylgo.pl",
  };
  const selected = await selectCloudflareCredentialBundle({
    // Bearer-token roles may use their reviewed fallbacks. Email Sending accepts only its dedicated pair.
    deployCandidates: [
      { name: "primary", token: process.env.PRIMARY_TOKEN },
      { name: "legacy", token: process.env.LEGACY_TOKEN },
    ],
    emailSendingCandidates: [
      {
        name: "email-sending",
        email: process.env.EMAIL_SENDING_API_EMAIL,
        globalApiKey: process.env.EMAIL_SENDING_GLOBAL_API_KEY,
      },
    ],
    zoneIdentityCandidates: [
      { name: "primary", token: process.env.PRIMARY_TOKEN },
      { name: "legacy", token: process.env.LEGACY_TOKEN },
    ],
    zoneCandidates: [
      { name: "zone-security", token: process.env.ZONE_SECURITY_TOKEN },
      { name: "primary", token: process.env.PRIMARY_TOKEN },
      { name: "legacy", token: process.env.LEGACY_TOKEN },
    ],
    ...sharedOptions,
  });
  const githubEnv = String(process.env.GITHUB_ENV || "").trim();
  if (!githubEnv) throw new Error("GITHUB_ENV is required for safe credential handoff.");
  // GitHub masks every secrets.* value. Persist values only through GITHUB_ENV, never stdout/artifacts.
  await appendFile(githubEnv, [
    githubEnvironmentLine("CLOUDFLARE_DEPLOY_API_TOKEN", selected.deploy.token, { token: true }),
    githubEnvironmentLine(
      "CLOUDFLARE_EMAIL_SENDING_API_EMAIL",
      selected.emailSending.email,
    ),
    githubEnvironmentLine(
      "CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY",
      selected.emailSending.globalApiKey,
      { token: true },
    ),
    githubEnvironmentLine("CLOUDFLARE_ZONE_API_TOKEN", selected.zone.token, { token: true }),
    githubEnvironmentLine("CLOUDFLARE_ZONE_ID", selected.zone.zoneId),
    githubEnvironmentLine("CLOUDFLARE_DEPLOY_CREDENTIAL_SOURCE", selected.deploy.candidateName),
    githubEnvironmentLine("CLOUDFLARE_EMAIL_SENDING_CREDENTIAL_SOURCE", selected.emailSending.candidateName),
    githubEnvironmentLine("CLOUDFLARE_ZONE_CREDENTIAL_SOURCE", selected.zone.candidateName),
    "",
  ].join("\n"), "utf8");
  console.log(JSON.stringify({
    selectedCredentials: {
      deploy: selected.deploy.candidateName,
      emailSending: selected.emailSending.candidateName,
      zone: selected.zone.candidateName,
    },
    capabilityProbes: {
      deploy: selected.deploy.probes,
      emailSending: selected.emailSending.probes,
      zone: selected.zone.probes,
      zoneIdentity: selected.zoneIdentity.probes,
    },
    tokenExposed: false,
  }));
}

async function selectAndPersistZoneCredential() {
  const sharedOptions = {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID,
    databaseName: process.env.CLOUDFLARE_D1_DATABASE_NAME,
    workerName: process.env.CLOUDFLARE_WORKER_NAME,
    zoneName: "azylgo.pl",
  };
  const zoneIdentity = await selectCloudflareZoneIdentity({
    candidates: [
      { name: "primary", token: process.env.PRIMARY_TOKEN },
      { name: "legacy", token: process.env.LEGACY_TOKEN },
    ],
    ...sharedOptions,
  });
  const zone = await selectCloudflareZoneCredential({
    candidates: [
      { name: "zone-security", token: process.env.ZONE_SECURITY_TOKEN },
      { name: "primary", token: process.env.PRIMARY_TOKEN },
      { name: "legacy", token: process.env.LEGACY_TOKEN },
    ],
    zoneId: zoneIdentity.zoneId,
    ...sharedOptions,
  });
  const githubEnv = String(process.env.GITHUB_ENV || "").trim();
  if (!githubEnv) throw new Error("GITHUB_ENV is required for safe credential handoff.");
  await appendFile(githubEnv, [
    githubEnvironmentLine("CLOUDFLARE_ZONE_API_TOKEN", zone.token, { token: true }),
    githubEnvironmentLine("CLOUDFLARE_ZONE_ID", zone.zoneId),
    githubEnvironmentLine("CLOUDFLARE_ZONE_CREDENTIAL_SOURCE", zone.candidateName),
    "",
  ].join("\n"), "utf8");
  console.log(JSON.stringify({
    selectedCredentials: { zone: zone.candidateName },
    capabilityProbes: { zone: zone.probes, zoneIdentity: zoneIdentity.probes },
    tokenExposed: false,
  }));
}

export async function main(args = process.argv.slice(2)) {
  if (args[0] === "run") {
    const separator = args.indexOf("--");
    if (separator !== 2 || args.length < 4) {
      throw new Error(
        "Usage: select-cloudflare-deploy-credential.mjs run <none|release-smoke|deploy|deploy-release-smoke|email-sending|zone> -- <command> [...args]",
      );
    }
    const exitCode = await runWithCloudflareCredential({
      role: args[1],
      command: args[3],
      args: args.slice(4),
    });
    process.exitCode = exitCode;
    return;
  }
  if (args.length === 2 && args[0] === "select" && args[1] === "zone") {
    await selectAndPersistZoneCredential();
    return;
  }
  if (args.length !== 0) throw new Error("Unknown Cloudflare credential selector command.");
  await selectAndPersistBundle();
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

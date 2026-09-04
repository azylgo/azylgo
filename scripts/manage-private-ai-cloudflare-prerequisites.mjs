#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SPEC_URL = new URL(
  "../infra/cloudflare/private-ai-prerequisites.release.json",
  import.meta.url,
);
const API_ROOT = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID = /^[a-f0-9]{32}$/;
const STORE_ID = /^[A-Za-z0-9_-]{8,32}$/;
const RESOURCE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const SECRET_NAME = /^[a-z][a-z0-9-]{2,127}$/;
const PLAN_DIGEST = /^[a-f0-9]{64}$/;
const SOURCE_SHA = /^[a-f0-9]{40}$/;
const NUMERIC_ID = /^[1-9][0-9]{0,19}$/;
const PREREQUISITES_WORKFLOW = ".github/workflows/bootstrap-private-ai-cloudflare-prerequisites.yml";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 30_000;
const TARGET_ENCODINGS = new Set([
  "base64-prefix-standard-32-bytes",
  "base64url-unpadded-32-bytes-as-text",
]);
const DNS_NAME = /^(?=.{1,253}$)(?:_[a-z0-9_-]{1,62}|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:_[a-z0-9_-]{1,62}|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function canonicalJson(value) {
  return JSON.stringify(stableValue(value));
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function exactSourceSha(value) {
  invariant(SOURCE_SHA.test(String(value || "")),
    "Cloudflare private-AI prerequisite source SHA is invalid.");
  return value;
}

function clone(value) {
  return structuredClone(value);
}

function exactKeys(value, keys, message) {
  invariant(value && typeof value === "object" && !Array.isArray(value), message);
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), message);
}

function exactToken(value) {
  const token = String(value || "");
  invariant(
    token === token.trim()
      && token.length >= 20
      && token.length <= 4_096
      && /^[A-Za-z0-9._~+/=-]+$/.test(token)
      && !/[\r\n\0]/.test(token),
    "CLOUDFLARE_API_TOKEN is invalid.",
  );
  return token;
}

function exactGlobalApiEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  invariant(email.length <= 254 && EMAIL.test(email) && !/[\r\n\0]/.test(email),
    "Cloudflare Global API Key email is invalid.");
  return email;
}

function exactGlobalApiKey(value) {
  const key = String(value || "");
  invariant(key === key.trim() && key.length >= 20 && key.length <= 4_096
    && /^[A-Za-z0-9._~+/=-]+$/.test(key) && !/[\r\n\0]/.test(key),
  "Cloudflare Global API Key is invalid.");
  return key;
}

export function resolvePrivateAiPrerequisiteCloudflareAuth({ token, apiEmail, globalApiKey }) {
  const tokenPresent = String(token ?? "").length > 0;
  const emailPresent = String(apiEmail ?? "").length > 0;
  const globalKeyPresent = String(globalApiKey ?? "").length > 0;
  const globalModePresent = emailPresent || globalKeyPresent;
  invariant(Number(tokenPresent) + Number(globalModePresent) === 1,
    "Exactly one Cloudflare authentication mode must be configured.");
  if (tokenPresent) {
    return Object.freeze({
      mode: "bearer",
      headers: Object.freeze({ authorization: `Bearer ${exactToken(token)}` }),
    });
  }
  invariant(emailPresent && globalKeyPresent,
    "Cloudflare Global API Key authentication requires both email and key.");
  return Object.freeze({
    mode: "global-api-key",
    headers: Object.freeze({
      "X-Auth-Email": exactGlobalApiEmail(apiEmail),
      "X-Auth-Key": exactGlobalApiKey(globalApiKey),
    }),
  });
}

function exactStoreId(value) {
  const result = String(value || "").trim();
  invariant(STORE_ID.test(result), "AZYLGO_SECRETS_STORE_ID is invalid.");
  return result;
}

function exactDnsName(value, label) {
  const result = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  invariant(DNS_NAME.test(result), `${label} is invalid.`);
  return result;
}

function exactLifecycleRule(value) {
  assert.deepEqual(value, {
    id: "abort-incomplete-multipart-after-24-hours",
    enabled: true,
    conditions: { prefix: "" },
    abortMultipartUploadsTransition: {
      condition: { type: "Age", maxAge: 86_400 },
    },
  });
  return value;
}

function exactSecretDefinition(value) {
  exactKeys(value, ["comment", "encoding", "name", "scopes"],
    "Cloudflare private-AI secret definition is invalid.");
  invariant(SECRET_NAME.test(value.name), "Cloudflare private-AI secret name is invalid.");
  assert.deepEqual(value.scopes, ["workers"]);
  invariant(TARGET_ENCODINGS.has(value.encoding), `${value.name}: secret encoding is invalid.`);
  invariant(
    typeof value.comment === "string" && value.comment.length >= 20 && value.comment.length <= 160,
    `${value.name}: secret comment is invalid.`,
  );
  return value;
}

export function verifyPrivateAiPrerequisiteSpec(spec) {
  invariant(spec?.schemaVersion === "azylgo.cloudflare.private-ai-prerequisites.v1",
    "Cloudflare private-AI prerequisite schema is invalid.");
  invariant(spec.apiRoot === API_ROOT, "Cloudflare private-AI prerequisite API root is invalid.");
  invariant(spec.accountId === "1838cabc3da8f0c0a3cc1df697d60ec3"
    && ACCOUNT_ID.test(spec.accountId), "Cloudflare production account is invalid.");
  invariant(spec.zoneName === "azylgo.pl", "Cloudflare production zone is invalid.");
  invariant(spec.secretsStoreIdEnvironment === "AZYLGO_SECRETS_STORE_ID",
    "Cloudflare Secrets Store source is invalid.");

  exactKeys(spec.gcpDnsAuthorization, [
    "certificateHostname", "path", "projectId", "record", "region", "schemaVersion",
  ], "GCP DNS-authorization source is invalid.");
  invariant(spec.gcpDnsAuthorization.path
    === "private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
  "GCP DNS-authorization path is invalid.");
  invariant(spec.gcpDnsAuthorization.schemaVersion
    === "azylgo.gcp.cloudflare-dns-authorization.v1"
    && spec.gcpDnsAuthorization.projectId === "azylgo-private-ai-20260831"
    && spec.gcpDnsAuthorization.region === "europe-west4"
    && spec.gcpDnsAuthorization.certificateHostname === "private-ai-origin.azylgo.pl",
  "GCP DNS-authorization identity is invalid.");
  assert.deepEqual(spec.gcpDnsAuthorization.record, {
    type: "CNAME",
    ttl: 1,
    proxied: false,
    comment: "GCP Certificate Manager validation only; not an AzylGo origin route",
  });

  invariant(Array.isArray(spec.secrets) && spec.secrets.length === 3,
    "Cloudflare private-AI prerequisite secret set is invalid.");
  const definitions = spec.secrets.map(exactSecretDefinition);
  assert.deepEqual(definitions.map(({ name }) => name), [
    "azylgo-normalized-pdf-callback-hmac",
    "azylgo-audit-hmac-key",
    "azylgo-internal-notification-hmac",
  ]);
  assert.deepEqual(definitions.map(({ encoding }) => encoding), [
    "base64-prefix-standard-32-bytes",
    "base64url-unpadded-32-bytes-as-text",
    "base64url-unpadded-32-bytes-as-text",
  ]);

  invariant(spec.r2?.bucket === "azylgo-derivatives-eu"
    && spec.r2?.jurisdiction === "eu", "Cloudflare private-AI R2 identity is invalid.");
  exactLifecycleRule(spec.r2.lifecycleRule);
  assert.deepEqual(spec.excludedAuthorities, [
    "secrets-store-creation-or-deletion",
    "existing-secret-overwrite-or-rotation",
    "worker-tunnel-or-vpc-service-deployment",
    "traffic-origin-or-certificate-routing",
    "gcp-resource-mutation",
    "unrelated-dns-records",
    "unrelated-r2-buckets",
  ]);
  return spec;
}

export function verifyGcpDnsAuthorization(value, spec) {
  verifyPrivateAiPrerequisiteSpec(spec);
  exactKeys(value, [
    "certificateHostname", "projectId", "publicOriginRouteCreated", "record", "region",
    "schemaVersion", "validationOnly",
  ], "Tracked GCP DNS-authorization contract is invalid.");
  const expected = spec.gcpDnsAuthorization;
  invariant(value.schemaVersion === expected.schemaVersion
    && value.projectId === expected.projectId
    && value.region === expected.region
    && exactDnsName(value.certificateHostname, "GCP certificate hostname")
      === expected.certificateHostname,
  "Tracked GCP DNS-authorization identity is invalid.");
  invariant(value.validationOnly === true && value.publicOriginRouteCreated === false,
    "GCP DNS authorization must be validation-only with no public origin route.");
  exactKeys(value.record, ["data", "name", "type"],
    "Tracked GCP DNS-authorization record is invalid.");
  invariant(value.record.type === "CNAME", "GCP DNS authorization must be CNAME.");
  const rawName = String(value.record.name || "");
  const name = exactDnsName(rawName, "GCP DNS-authorization record name");
  const exactSuffix = `.${expected.certificateHostname}`;
  const authorizationLabel = name.endsWith(exactSuffix)
    ? name.slice(0, -exactSuffix.length)
    : "";
  invariant(rawName === rawName.trim().toLowerCase()
    && (rawName === name || rawName === `${name}.`)
    && /^_acme-challenge_[a-z0-9]+$/.test(authorizationLabel),
    "GCP DNS authorization is outside the exact certificate-hostname validation namespace.");
  const data = exactDnsName(value.record.data, "GCP DNS-authorization record target");
  invariant(data.endsWith(".authorize.certificatemanager.goog"),
    "GCP DNS authorization is not a Certificate Manager target.");
  return Object.freeze({
    schemaVersion: value.schemaVersion,
    projectId: value.projectId,
    region: value.region,
    certificateHostname: expected.certificateHostname,
    record: Object.freeze({ type: "CNAME", name, data }),
    validationOnly: true,
    publicOriginRouteCreated: false,
  });
}

export async function loadPrivateAiPrerequisiteSpec() {
  return verifyPrivateAiPrerequisiteSpec(JSON.parse(await readFile(SPEC_URL, "utf8")));
}

export async function loadTrackedGcpDnsAuthorization(spec) {
  const source = new URL(`../../${spec.gcpDnsAuthorization.path}`, SPEC_URL);
  return verifyGcpDnsAuthorization(JSON.parse(await readFile(source, "utf8")), spec);
}

export function buildPrivateAiPrerequisitePlan({ spec, secretsStoreId, gcpDnsAuthorization }) {
  verifyPrivateAiPrerequisiteSpec(spec);
  const gcp = verifyGcpDnsAuthorization(gcpDnsAuthorization, spec);
  const plan = {
    schemaVersion: "azylgo.cloudflare.private-ai-prerequisite-plan.v1",
    accountId: spec.accountId,
    zoneName: spec.zoneName,
    secretsStoreId: exactStoreId(secretsStoreId),
    secrets: clone(spec.secrets),
    r2: clone(spec.r2),
    certificateDnsAuthorization: {
      certificateHostname: gcp.certificateHostname,
      inputDigest: sha256(canonicalJson(gcp)),
      record: {
        ...clone(gcp.record),
        ttl: spec.gcpDnsAuthorization.record.ttl,
        proxied: false,
        comment: spec.gcpDnsAuthorization.record.comment,
      },
      validationOnly: true,
      publicOriginRouteCreated: false,
    },
    excludedAuthorities: clone(spec.excludedAuthorities),
  };
  return Object.freeze({ ...plan, planDigest: sha256(canonicalJson(plan)) });
}

function planDigestIsValid(plan) {
  const base = clone(plan);
  const digest = base?.planDigest;
  delete base.planDigest;
  return PLAN_DIGEST.test(String(digest || "")) && digest === sha256(canonicalJson(base));
}

function cloudflareFailure(operation, response, payload) {
  const codes = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map(({ code }) => Number(code))
    .filter(Number.isInteger)
    .slice(0, 3);
  const parts = [];
  if (Number.isInteger(response?.status)) parts.push(`HTTP ${response.status}`);
  if (codes.length) parts.push(`codes ${codes.join(",")}`);
  return new Error(`Cloudflare ${operation} failed${parts.length ? ` (${parts.join("; ")})` : ""}.`);
}

async function boundedJson(response, operation) {
  if (!response?.body || typeof response.body.getReader !== "function") {
    throw cloudflareFailure(operation, response);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error(`Cloudflare ${operation} returned an oversized response.`);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("oversized")) throw error;
    throw cloudflareFailure(operation, response);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
    return text ? JSON.parse(text) : null;
  } catch {
    throw cloudflareFailure(operation, response);
  } finally {
    bytes.fill(0);
  }
}

function createCloudflareClient({
  token,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  const auth = resolvePrivateAiPrerequisiteCloudflareAuth({ token, apiEmail, globalApiKey });
  invariant(typeof fetchImpl === "function", "Cloudflare fetch implementation is invalid.");
  const audit = [];
  const request = async (method, requestPath, {
    body,
    headers,
    operation,
    allow404 = false,
  } = {}) => {
    invariant(["GET", "POST", "PUT", "DELETE"].includes(method),
      "Cloudflare request method is invalid.");
    audit.push({ method, path: requestPath.split("?")[0] });
    let response;
    try {
      response = await fetchImpl(`${API_ROOT}${requestPath}`, {
        method,
        redirect: "error",
        headers: {
          ...(headers ?? {}),
          accept: "application/json",
          ...auth.headers,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw cloudflareFailure(operation);
    }
    const payload = await boundedJson(response, operation);
    if (allow404 && response.status === 404) return { notFound: true, result: null };
    if (!response.ok || payload?.success !== true || !Object.hasOwn(payload, "result")) {
      throw cloudflareFailure(operation, response, payload);
    }
    return payload;
  };
  return { request, audit };
}

async function readAll(client, rawPath, operation) {
  const values = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const separator = rawPath.includes("?") ? "&" : "?";
    const payload = await client.request("GET", `${rawPath}${separator}page=${page}&per_page=100`, {
      operation: `${operation}:page-${page}`,
    });
    invariant(Array.isArray(payload.result), `Cloudflare ${operation} list is invalid.`);
    values.push(...payload.result);
    const totalPages = payload.result_info?.total_pages;
    if (totalPages === undefined) {
      invariant(payload.result.length < 100, `Cloudflare ${operation} pagination is indeterminate.`);
      return values;
    }
    invariant(Number.isInteger(totalPages) && totalPages >= 1 && totalPages <= MAX_PAGES,
      `Cloudflare ${operation} pagination exceeds the verifier bound.`);
    invariant(Number(payload.result_info?.page) === page,
      `Cloudflare ${operation} pagination changed during verification.`);
    if (page === totalPages) return values;
  }
  throw new Error(`Cloudflare ${operation} pagination exceeded the verifier bound.`);
}

function exactSecretIdentity(secret, definition, storeId, { allowDeleted = false } = {}) {
  invariant(RESOURCE_ID.test(String(secret?.id || "")), `${definition.name}: secret ID is invalid.`);
  invariant(secret.name === definition.name && secret.store_id === storeId,
    `${definition.name}: secret identity changed.`);
  const statuses = allowDeleted ? ["active", "pending", "deleted"] : ["active", "pending"];
  invariant(statuses.includes(secret.status), `${definition.name}: secret status is invalid.`);
  return secret;
}

function secretDefinitionExact(secret, definition) {
  return canonicalJson([...(secret.scopes ?? [])].sort())
      === canonicalJson([...definition.scopes].sort())
    && secret.comment === definition.comment;
}

function exactLifecycleRules(result) {
  invariant(result && typeof result === "object" && !Array.isArray(result)
    && Array.isArray(result.rules), "Cloudflare derivatives lifecycle response is invalid.");
  for (const rule of result.rules) {
    invariant(rule && typeof rule === "object" && !Array.isArray(rule)
      && typeof rule.id === "string" && rule.id.length >= 1 && rule.id.length <= 255,
    "Cloudflare derivatives lifecycle rule is invalid.");
  }
  return clone(result.rules);
}

function desiredLifecycleRules(currentRules, plan) {
  const target = plan.r2.lifecycleRule;
  const indexes = currentRules
    .map((rule, index) => (rule?.id === target.id ? index : -1))
    .filter((index) => index >= 0);
  invariant(indexes.length <= 1, "Cloudflare derivatives lifecycle rule identity is ambiguous.");
  const desired = clone(currentRules);
  if (indexes.length === 1) desired[indexes[0]] = clone(target);
  else desired.push(clone(target));
  return desired;
}

function lifecycleStatus(currentRules, plan) {
  const matches = currentRules.filter((rule) => rule?.id === plan.r2.lifecycleRule.id);
  invariant(matches.length <= 1, "Cloudflare derivatives lifecycle rule identity is ambiguous.");
  return matches.length === 1
    && canonicalJson(matches[0]) === canonicalJson(plan.r2.lifecycleRule)
    ? "exact-existing"
    : "missing-or-drifted";
}

function exactR2Bucket(value, plan) {
  invariant(value?.name === plan.r2.bucket && value?.jurisdiction === plan.r2.jurisdiction,
    "Cloudflare derivatives bucket is not the exact EU-jurisdiction bucket.");
  return { name: value.name, jurisdiction: value.jurisdiction };
}

function exactZone(value, plan) {
  invariant(RESOURCE_ID.test(String(value?.id || ""))
    && value.name === plan.zoneName && value.status === "active",
  "Cloudflare production zone identity is invalid.");
  invariant(value.account?.id == null || value.account.id === plan.accountId,
    "Cloudflare production zone account is invalid.");
  return { id: value.id, name: value.name };
}

async function readProductionZone(client, plan) {
  const query = new URLSearchParams({ name: plan.zoneName, status: "active" });
  query.append("account.id", plan.accountId);
  const zones = await readAll(client, `/zones?${query}`, "private-ai-production-zone");
  invariant(zones.length === 1, "Cloudflare production zone is missing or ambiguous.");
  return exactZone(zones[0], plan);
}

async function readPublicOriginRecords(client, plan, zoneId) {
  const hostname = plan.certificateDnsAuthorization.certificateHostname;
  const query = new URLSearchParams({ "name.exact": hostname });
  const records = await readAll(
    client,
    `/zones/${zoneId}/dns_records?${query}`,
    "private-ai-public-origin-absence",
  );
  for (const record of records) {
    invariant(exactDnsName(record?.name, "Private-AI public origin record name") === hostname,
      "Cloudflare exact-name DNS query returned an unrelated hostname.");
  }
  return records;
}

export async function readPrivateAiPublicOriginAbsence({
  plan,
  token,
  zoneToken,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  invariant(planDigestIsValid(plan), "Cloudflare private-AI prerequisite plan digest is invalid.");
  const client = createCloudflareClient({
    token: zoneToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const zone = await readProductionZone(client, plan);
  const records = await readPublicOriginRecords(client, plan, zone.id);
  const blockers = records.length ? ["PUBLIC_ORIGIN_DNS_RECORD_PRESENT"] : [];
  return Object.freeze({
    plan,
    publicOrigin: {
      hostname: plan.certificateDnsAuthorization.certificateHostname,
      status: records.length ? "blocked-existing-record" : "absent",
      recordCount: records.length,
    },
    blockers,
    apiAudit: client.audit,
  });
}

function exactDnsRecord(value, plan) {
  const target = plan.certificateDnsAuthorization.record;
  invariant(RESOURCE_ID.test(String(value?.id || ""))
    && value.type === "CNAME"
    && exactDnsName(value.name, "Certificate DNS record name") === target.name
    && exactDnsName(value.content, "Certificate DNS record target") === target.data
    && value.proxied === false
    && Number(value.ttl) === target.ttl,
  "Certificate Manager DNS authorization conflicts with an existing DNS record.");
  return { id: value.id, name: target.name };
}

async function readR2State(client, plan) {
  const headers = { "cf-r2-jurisdiction": plan.r2.jurisdiction };
  const base = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(plan.r2.bucket)}`;
  const bucket = await client.request("GET", base, {
    operation: "private-ai-derivatives-bucket", headers, allow404: true,
  });
  if (bucket.notFound) {
    return { exists: false, lifecycle: "missing-bucket", lifecycleRules: [] };
  }
  exactR2Bucket(bucket.result, plan);
  const lifecycle = await client.request("GET", `${base}/lifecycle`, {
    operation: "private-ai-derivatives-lifecycle", headers,
  });
  const lifecycleRules = exactLifecycleRules(lifecycle.result);
  return {
    exists: true,
    lifecycle: lifecycleStatus(lifecycleRules, plan),
    lifecycleRules,
  };
}

export async function readPrivateAiPrerequisiteState({
  plan,
  token,
  accountToken,
  zoneToken,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  invariant(planDigestIsValid(plan), "Cloudflare private-AI prerequisite plan digest is invalid.");
  const accountClient = createCloudflareClient({
    token: accountToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const zoneClient = createCloudflareClient({
    token: zoneToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const [store, listedSecrets, zone, r2] = await Promise.all([
    accountClient.request("GET",
      `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}`,
      { operation: "private-ai-prerequisite-store" }),
    readAll(accountClient,
      `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets`,
      "private-ai-prerequisite-secrets"),
    readProductionZone(zoneClient, plan),
    readR2State(accountClient, plan),
  ]);
  invariant(store.result?.id === plan.secretsStoreId,
    "Cloudflare prerequisite Secrets Store identity changed.");
  invariant(store.result?.account_id == null || store.result.account_id === plan.accountId,
    "Cloudflare prerequisite Secrets Store account changed.");
  const dnsQuery = new URLSearchParams({
    "name.exact": plan.certificateDnsAuthorization.record.name,
  });
  const [records, publicOriginRecords] = await Promise.all([
    readAll(zoneClient, `/zones/${zone.id}/dns_records?${dnsQuery}`,
      "private-ai-certificate-dns-authorization"),
    readPublicOriginRecords(zoneClient, plan, zone.id),
  ]);
  invariant(records.length <= 1,
    "Certificate Manager DNS-authorization name is occupied by ambiguous records.");

  const blockers = [];
  if (publicOriginRecords.length) blockers.push("PUBLIC_ORIGIN_DNS_RECORD_PRESENT");
  const secrets = [];
  for (const definition of plan.secrets) {
    const matches = listedSecrets.filter(
      (secret) => secret?.name === definition.name && secret?.status !== "deleted",
    );
    invariant(matches.length <= 1, `${definition.name}: secret identity is ambiguous.`);
    if (!matches.length) {
      secrets.push({ name: definition.name, status: "missing" });
      continue;
    }
    const secret = exactSecretIdentity(matches[0], definition, plan.secretsStoreId);
    if (!secretDefinitionExact(secret, definition)) {
      blockers.push(`SECRET_DEFINITION_DRIFT:${definition.name}`);
      secrets.push({ id: secret.id, name: definition.name, status: "conflict" });
    } else {
      secrets.push({ id: secret.id, name: definition.name, status: secret.status });
      if (secret.status !== "active") blockers.push(`SECRET_NOT_ACTIVE:${definition.name}`);
    }
  }

  let dnsRecord = null;
  if (records.length === 1) {
    try {
      dnsRecord = exactDnsRecord(records[0], plan);
    } catch {
      blockers.push("CERTIFICATE_DNS_AUTHORIZATION_CONFLICT");
    }
  }
  return Object.freeze({
    plan,
    store: { id: plan.secretsStoreId, status: "exact-existing" },
    secrets,
    r2,
    dns: {
      zoneId: zone.id,
      record: dnsRecord,
      status: dnsRecord ? "exact-existing" : (records.length ? "conflict" : "missing"),
    },
    publicOrigin: {
      hostname: plan.certificateDnsAuthorization.certificateHostname,
      status: publicOriginRecords.length ? "blocked-existing-record" : "absent",
      recordCount: publicOriginRecords.length,
    },
    blockers,
    changesNeeded: secrets.some(({ status }) => status === "missing")
      || !r2.exists || r2.lifecycle !== "exact-existing" || !dnsRecord,
    apiAudit: [
      ...accountClient.audit.map((entry) => ({ ...entry, scope: "account" })),
      ...zoneClient.audit.map((entry) => ({ ...entry, scope: "zone" })),
    ],
  });
}

function planResourceEvidence(plan) {
  return {
    secretsStore: { idDigest: sha256(plan.secretsStoreId), status: "existing-required" },
    secrets: plan.secrets.map(({ name, encoding }) => ({ name, encoding })),
    r2: {
      bucket: plan.r2.bucket,
      jurisdiction: plan.r2.jurisdiction,
      lifecycleRuleId: plan.r2.lifecycleRule.id,
      abortIncompleteMultipartAfterSeconds: 86_400,
      lifecycleRuleDigest: sha256(canonicalJson(plan.r2.lifecycleRule)),
    },
    certificateDnsAuthorization: {
      zone: plan.zoneName,
      type: "CNAME",
      name: plan.certificateDnsAuthorization.record.name,
      targetDigest: sha256(plan.certificateDnsAuthorization.record.data),
      ttl: 1,
      proxied: false,
      inputDigest: plan.certificateDnsAuthorization.inputDigest,
      validationOnly: true,
      publicOriginRouteCreated: false,
    },
    publicOrigin: {
      hostname: plan.certificateDnsAuthorization.certificateHostname,
      requiredStatus: "absent",
      allRecordTypesChecked: true,
    },
  };
}

export function privateAiPrerequisitePlanEvidence(plan, publicOriginState) {
  invariant(planDigestIsValid(plan), "Cloudflare private-AI prerequisite plan digest is invalid.");
  invariant(publicOriginState?.plan?.planDigest === plan.planDigest
    && publicOriginState.apiAudit.every(({ method }) => method === "GET"),
  "Cloudflare private-AI plan requires a live GET-only public-origin check.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-private-ai-prerequisite-plan",
    result: publicOriginState.blockers.length ? "blocked" : "pass",
    planDigest: plan.planDigest,
    resources: {
      ...planResourceEvidence(plan),
      publicOrigin: {
        ...planResourceEvidence(plan).publicOrigin,
        status: publicOriginState.publicOrigin.status,
        recordCount: publicOriginState.publicOrigin.recordCount,
      },
    },
    blockers: [...publicOriginState.blockers],
    api: {
      readOnly: true,
      methods: ["GET"],
      requestCount: publicOriginState.apiAudit.length,
    },
    excludedAuthorities: [...plan.excludedAuthorities],
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export function privateAiPrerequisitePreflightEvidence(state) {
  invariant(state.apiAudit.every(({ method }) => method === "GET"),
    "Cloudflare private-AI prerequisite preflight was not read-only.");
  const result = state.blockers.length
    ? "blocked"
    : (state.changesNeeded ? "ready-to-provision" : "pass");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-private-ai-prerequisite-preflight",
    result,
    planDigest: state.plan.planDigest,
    resources: {
      ...planResourceEvidence(state.plan),
      secrets: state.secrets.map(({ name, status }) => ({ name, status })),
      r2: {
        ...planResourceEvidence(state.plan).r2,
        status: state.r2.exists ? state.r2.lifecycle : "missing",
        currentLifecycleDigest: sha256(canonicalJson(state.r2.lifecycleRules)),
      },
      certificateDnsAuthorization: {
        ...planResourceEvidence(state.plan).certificateDnsAuthorization,
        status: state.dns.status,
      },
      publicOrigin: {
        ...planResourceEvidence(state.plan).publicOrigin,
        status: state.publicOrigin.status,
        recordCount: state.publicOrigin.recordCount,
      },
    },
    blockers: [...state.blockers],
    api: { readOnly: true, methods: ["GET"], requestCount: state.apiAudit.length },
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function encodeSecretValue(definition, generated) {
  invariant(generated instanceof Uint8Array && generated.byteLength === 32,
    `${definition.name}: random source did not return exactly 32 bytes.`);
  const bytes = Buffer.from(generated);
  try {
    if (definition.encoding === "base64-prefix-standard-32-bytes") {
      const value = `base64:${bytes.toString("base64")}`;
      invariant(/^base64:[A-Za-z0-9+/]{43}=$/.test(value),
        `${definition.name}: generated callback encoding is invalid.`);
      return value;
    }
    invariant(definition.encoding === "base64url-unpadded-32-bytes-as-text",
      `${definition.name}: unsupported secret encoding.`);
    const value = bytes.toString("base64url");
    invariant(/^[A-Za-z0-9_-]{43}$/.test(value),
      `${definition.name}: generated HMAC encoding is invalid.`);
    return value;
  } finally {
    bytes.fill(0);
    if (Buffer.isBuffer(generated)) generated.fill(0);
  }
}

function generateMissingSecretValues(plan, state, randomBytesImpl) {
  invariant(typeof randomBytesImpl === "function", "Cloudflare prerequisite random source is invalid.");
  const values = new Map();
  for (const definition of plan.secrets) {
    const current = state.secrets.find(({ name }) => name === definition.name);
    if (current?.status !== "missing") continue;
    values.set(definition.name, encodeSecretValue(definition, randomBytesImpl(32)));
  }
  invariant(new Set(values.values()).size === values.size,
    "Cloudflare prerequisite independent random values collided.");
  return values;
}

async function confirmSecrets({ plan, client, expectedNames, sleepImpl, delaysMs }) {
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    const listed = await readAll(client,
      `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets`,
      "private-ai-prerequisite-secret-confirmation");
    const active = [];
    for (const name of expectedNames) {
      const definition = plan.secrets.find((item) => item.name === name);
      const matches = listed.filter((secret) => secret?.name === name && secret?.status !== "deleted");
      invariant(matches.length <= 1, `${name}: secret identity is ambiguous after creation.`);
      if (matches.length === 1) {
        const secret = exactSecretIdentity(matches[0], definition, plan.secretsStoreId);
        invariant(secretDefinitionExact(secret, definition), `${name}: created secret definition drifted.`);
        if (secret.status === "active") active.push(name);
      }
    }
    if (active.length === expectedNames.length) return;
    if (attempt === delaysMs.length) break;
    await sleepImpl(delaysMs[attempt]);
  }
  throw new Error("Cloudflare private-AI secret writes did not become active in time.");
}

function newProvisionJournal(plan, sourceSha) {
  return {
    schemaVersion: 1,
    kind: "azylgo-cloudflare-private-ai-prerequisite-journal",
    sourceSha: exactSourceSha(sourceSha),
    planDigest: plan.planDigest,
    accountId: plan.accountId,
    secretsStoreId: plan.secretsStoreId,
    createdSecrets: [],
    r2: {
      bucketCreated: false,
      lifecycleMutationAttempted: false,
      previousRules: null,
      previousRulesDigest: null,
      desiredRules: null,
      desiredRulesDigest: null,
    },
    dns: { created: false, zoneId: null, recordId: null },
  };
}

function journalDigest(journal) {
  const value = clone(journal);
  delete value.journalDigest;
  return sha256(canonicalJson(value));
}

function finalizeJournal(journal) {
  return Object.freeze({ ...clone(journal), journalDigest: journalDigest(journal) });
}

function exactJournal(value, plan, sourceSha) {
  invariant(value?.schemaVersion === 1
    && value.kind === "azylgo-cloudflare-private-ai-prerequisite-journal"
    && value.sourceSha === exactSourceSha(sourceSha)
    && value.planDigest === plan.planDigest
    && value.accountId === plan.accountId
    && value.secretsStoreId === plan.secretsStoreId
    && Array.isArray(value.createdSecrets)
    && value.r2 && value.dns,
  "Cloudflare private-AI prerequisite rollback journal does not match the exact plan.");
  invariant(value.journalDigest === journalDigest(value),
    "Cloudflare private-AI prerequisite rollback journal digest is invalid.");
  const seen = new Set();
  for (const item of value.createdSecrets) {
    invariant(RESOURCE_ID.test(String(item?.id || ""))
      && plan.secrets.some(({ name }) => name === item.name)
      && !seen.has(item.name), "Cloudflare prerequisite rollback secret identity is invalid.");
    seen.add(item.name);
  }
  invariant(typeof value.r2.bucketCreated === "boolean"
    && typeof value.r2.lifecycleMutationAttempted === "boolean",
  "Cloudflare private-AI R2 rollback journal is invalid.");
  if (value.r2.lifecycleMutationAttempted) {
    invariant(Array.isArray(value.r2.previousRules) && Array.isArray(value.r2.desiredRules)
      && value.r2.previousRulesDigest === sha256(canonicalJson(value.r2.previousRules))
      && value.r2.desiredRulesDigest === sha256(canonicalJson(value.r2.desiredRules)),
    "Cloudflare private-AI lifecycle rollback snapshots are invalid.");
  }
  invariant(typeof value.dns.created === "boolean", "Cloudflare private-AI DNS journal is invalid.");
  if (value.dns.created) {
    invariant(RESOURCE_ID.test(String(value.dns.zoneId || ""))
      && RESOURCE_ID.test(String(value.dns.recordId || "")),
    "Cloudflare private-AI DNS rollback identity is invalid.");
  }
  return value;
}

export function verifyPrivateAiPrerequisiteRollbackSourceMetadata({
  run,
  artifact,
  sourceRunId,
  sourceRunAttempt,
  sourceSha,
  artifactId,
}) {
  exactSourceSha(sourceSha);
  invariant(NUMERIC_ID.test(String(sourceRunId || ""))
    && /^[1-9][0-9]{0,5}$/.test(String(sourceRunAttempt || ""))
    && NUMERIC_ID.test(String(artifactId || "")),
  "Cloudflare private-AI rollback source identifiers are invalid.");
  const allowedWorkflowPaths = new Set([
    PREREQUISITES_WORKFLOW,
    `${PREREQUISITES_WORKFLOW}@main`,
    `${PREREQUISITES_WORKFLOW}@refs/heads/main`,
  ]);
  invariant(String(run?.id) === String(sourceRunId)
    && String(run?.run_attempt) === String(sourceRunAttempt)
    && run.event === "workflow_dispatch"
    && run.head_branch === "main"
    && run.head_sha === sourceSha
    && allowedWorkflowPaths.has(run.path)
    && run.status === "completed"
    && ["success", "failure", "cancelled"].includes(run.conclusion),
  "Cloudflare private-AI rollback source run identity is invalid.");
  const artifactName = `private-ai-cloudflare-prerequisites-${sourceRunId}-${sourceRunAttempt}`;
  invariant(String(artifact?.id) === String(artifactId)
    && artifact.name === artifactName
    && artifact.expired === false
    && String(artifact.workflow_run?.id) === String(sourceRunId)
    && artifact.workflow_run?.head_branch === "main"
    && artifact.workflow_run?.head_sha === sourceSha,
  "Cloudflare private-AI rollback source artifact identity is invalid.");
  return Object.freeze({
    workflow: PREREQUISITES_WORKFLOW,
    sourceRunId: String(sourceRunId),
    sourceRunAttempt: String(sourceRunAttempt),
    sourceSha,
    sourceConclusion: run.conclusion,
    artifactId: String(artifactId),
    artifactName,
  });
}

export function verifyPrivateAiPrerequisiteRollbackArtifact({
  artifactNames,
  provisionEvidence,
  journal,
  sourceMetadata,
  planDigest,
  confirmationDigest,
  accountId,
  secretsStoreId,
}) {
  assert.deepEqual([...artifactNames].sort(), ["provision.json", "rollback-journal.json"],
    "Cloudflare private-AI rollback source artifact contents are invalid.");
  exactSourceSha(sourceMetadata?.sourceSha);
  invariant(PLAN_DIGEST.test(String(planDigest || ""))
    && confirmationDigest === journal?.journalDigest
    && journal?.schemaVersion === 1
    && journal.kind === "azylgo-cloudflare-private-ai-prerequisite-journal"
    && journal.sourceSha === sourceMetadata.sourceSha
    && journal.planDigest === planDigest
    && journal.accountId === accountId
    && journal.secretsStoreId === secretsStoreId
    && journal.journalDigest === journalDigest(journal),
  "Cloudflare private-AI rollback journal binding is invalid.");
  const success = provisionEvidence?.kind === "azylgo-cloudflare-private-ai-prerequisite-provision"
    && provisionEvidence.result === "pass";
  const failure = provisionEvidence?.kind === "azylgo-cloudflare-private-ai-prerequisite-failure"
    && provisionEvidence.result === "failed" && provisionEvidence.action === "provision";
  invariant((success || failure)
    && provisionEvidence.schemaVersion === 1
    && provisionEvidence.sourceSha === sourceMetadata.sourceSha
    && provisionEvidence.planDigest === planDigest
    && provisionEvidence.journalDigest === journal.journalDigest
    && provisionEvidence.rollbackConfirmationDigest === journal.journalDigest
    && provisionEvidence.sensitiveValuesRecorded === false
    && provisionEvidence.rawCloudflarePayloadRecorded === false
    && (success
      ? ["success", "cancelled"].includes(sourceMetadata.sourceConclusion)
      : ["failure", "cancelled"].includes(sourceMetadata.sourceConclusion)),
  "Cloudflare private-AI rollback provision evidence binding is invalid.");
  return Object.freeze({
    ...sourceMetadata,
    planDigest,
    journalDigest: journal.journalDigest,
    provisionEvidenceKind: provisionEvidence.kind,
  });
}

async function readCurrentLifecycle(plan, client, operation) {
  const payload = await client.request("GET",
    `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(plan.r2.bucket)}/lifecycle`, {
      operation,
      headers: { "cf-r2-jurisdiction": plan.r2.jurisdiction },
    });
  return exactLifecycleRules(payload.result);
}

async function putLifecycle(plan, client, rules, operation) {
  await client.request("PUT",
    `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(plan.r2.bucket)}/lifecycle`, {
      operation,
      headers: { "cf-r2-jurisdiction": plan.r2.jurisdiction },
      body: { rules },
    });
}

async function confirmAbsent(client, requestPath, operation, delaysMs, sleepImpl, headers) {
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    const current = await client.request("GET", requestPath, { operation, allow404: true, headers });
    if (current.notFound || current.result?.status === "deleted") return;
    if (attempt === delaysMs.length) break;
    await sleepImpl(delaysMs[attempt]);
  }
  throw new Error(`Cloudflare ${operation} did not converge in time.`);
}

export async function rollbackPrivateAiPrerequisites({
  plan,
  token,
  accountToken,
  zoneToken,
  apiEmail,
  globalApiKey,
  journal: rawJournal,
  sourceSha,
  fetchImpl = globalThis.fetch,
  sleepImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  confirmationDelaysMs = [250, 500, 1_000, 2_000],
}) {
  const journal = exactJournal(rawJournal, plan, sourceSha);
  const accountClient = createCloudflareClient({
    token: accountToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const zoneClient = createCloudflareClient({
    token: zoneToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const deleted = { dns: false, secrets: [], r2Bucket: false };
  let lifecycle = "not-changed-by-run";

  if (journal.dns.created) {
    const requestPath = `/zones/${journal.dns.zoneId}/dns_records/${journal.dns.recordId}`;
    const current = await zoneClient.request("GET", requestPath, {
      operation: "rollback-private-ai-dns-identity", allow404: true,
    });
    if (!current.notFound) {
      exactDnsRecord(current.result, plan);
      await zoneClient.request("DELETE", requestPath, { operation: "rollback-private-ai-dns-delete" });
      await confirmAbsent(zoneClient, requestPath, "rollback-private-ai-dns-confirmation",
        confirmationDelaysMs, sleepImpl);
      deleted.dns = true;
    }
  }

  for (const item of [...journal.createdSecrets].reverse()) {
    const definition = plan.secrets.find(({ name }) => name === item.name);
    const requestPath = `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}`
      + `/secrets/${item.id}`;
    const current = await accountClient.request("GET", requestPath, {
      operation: `rollback-private-ai-secret-identity:${item.name}`, allow404: true,
    });
    if (current.notFound || current.result?.status === "deleted") {
      deleted.secrets.push({ name: item.name, status: "already-absent" });
      continue;
    }
    const secret = exactSecretIdentity(current.result, definition, plan.secretsStoreId,
      { allowDeleted: true });
    invariant(secretDefinitionExact(secret, definition),
      `${item.name}: secret changed after provision; refusing unsafe rollback.`);
    await accountClient.request("DELETE", requestPath, {
      operation: `rollback-private-ai-secret-delete:${item.name}`,
    });
    await confirmAbsent(accountClient, requestPath, `rollback-private-ai-secret-confirmation:${item.name}`,
      confirmationDelaysMs, sleepImpl);
    deleted.secrets.push({ name: item.name, status: "deleted" });
  }

  const bucketBase = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(plan.r2.bucket)}`;
  const r2Headers = { "cf-r2-jurisdiction": plan.r2.jurisdiction };
  if (journal.r2.bucketCreated) {
    const current = await accountClient.request("GET", bucketBase, {
      operation: "rollback-private-ai-r2-identity", headers: r2Headers, allow404: true,
    });
    if (!current.notFound) {
      exactR2Bucket(current.result, plan);
      if (journal.r2.lifecycleMutationAttempted) {
        const rules = await readCurrentLifecycle(plan, accountClient,
          "rollback-private-ai-r2-lifecycle-identity");
        invariant(sha256(canonicalJson(rules)) === journal.r2.desiredRulesDigest,
          "Cloudflare private-AI R2 lifecycle changed after provision; refusing bucket deletion.");
      }
      await accountClient.request("DELETE", bucketBase, {
        operation: "rollback-private-ai-r2-delete", headers: r2Headers,
      });
      await confirmAbsent(accountClient, bucketBase, "rollback-private-ai-r2-confirmation",
        confirmationDelaysMs, sleepImpl, r2Headers);
      deleted.r2Bucket = true;
    }
    lifecycle = "removed-with-created-bucket";
  } else if (journal.r2.lifecycleMutationAttempted) {
    const currentRules = await readCurrentLifecycle(plan, accountClient,
      "rollback-private-ai-lifecycle-identity");
    const currentDigest = sha256(canonicalJson(currentRules));
    if (currentDigest === journal.r2.previousRulesDigest) {
      lifecycle = "exact-prior-existing";
    } else {
      invariant(currentDigest === journal.r2.desiredRulesDigest,
        "Cloudflare private-AI lifecycle changed after provision; refusing unsafe rollback.");
      await putLifecycle(plan, accountClient, journal.r2.previousRules,
        "rollback-private-ai-lifecycle-restore");
      const restored = await readCurrentLifecycle(plan, accountClient,
        "rollback-private-ai-lifecycle-confirmation");
      invariant(sha256(canonicalJson(restored)) === journal.r2.previousRulesDigest,
        "Cloudflare private-AI lifecycle rollback did not restore the exact prior policy.");
      lifecycle = "exact-prior-restored";
    }
  }

  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-private-ai-prerequisite-rollback",
    result: "pass",
    sourceSha: journal.sourceSha,
    planDigest: plan.planDigest,
    journalDigest: journal.journalDigest,
    resources: {
      dns: { name: plan.certificateDnsAuthorization.record.name, deleted: deleted.dns },
      secrets: deleted.secrets,
      r2: { bucket: plan.r2.bucket, bucketDeleted: deleted.r2Bucket, lifecycle },
    },
    preservedAuthorities: [...plan.excludedAuthorities],
    api: {
      methods: [...new Set([...accountClient.audit, ...zoneClient.audit]
        .map(({ method }) => method))].sort(),
      requestCount: accountClient.audit.length + zoneClient.audit.length,
    },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function provisionEvidence(plan, initial, finalState, journal, apiAudit) {
  const createdNames = new Set(journal.createdSecrets.map(({ name }) => name));
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-private-ai-prerequisite-provision",
    result: "pass",
    sourceSha: journal.sourceSha,
    planDigest: plan.planDigest,
    journalDigest: journal.journalDigest,
    rollbackConfirmationDigest: journal.journalDigest,
    resources: {
      secrets: finalState.secrets.map(({ name }) => ({
        name,
        status: createdNames.has(name) ? "created-active" : "reused-active",
      })),
      r2: {
        bucket: plan.r2.bucket,
        status: journal.r2.bucketCreated ? "created-eu" : "reused-eu",
        lifecycle: journal.r2.lifecycleMutationAttempted ? "updated-exact" : "reused-exact",
        priorLifecycleDigest: sha256(canonicalJson(initial.r2.lifecycleRules)),
        activeLifecycleDigest: sha256(canonicalJson(finalState.r2.lifecycleRules)),
      },
      certificateDnsAuthorization: {
        type: "CNAME",
        name: plan.certificateDnsAuthorization.record.name,
        status: journal.dns.created ? "created-exact" : "reused-exact",
        proxied: false,
        validationOnly: true,
      },
    },
    preservedAuthorities: [...plan.excludedAuthorities],
    api: {
      methods: [...new Set(apiAudit.map(({ method }) => method))].sort(),
      requestCount: apiAudit.length,
    },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function provisionPrivateAiPrerequisites({
  plan,
  token,
  accountToken,
  zoneToken,
  apiEmail,
  globalApiKey,
  confirmationDigest,
  sourceSha,
  fetchImpl = globalThis.fetch,
  randomBytesImpl = randomBytes,
  sleepImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  confirmationDelaysMs = [250, 500, 1_000, 2_000],
}) {
  invariant(confirmationDigest === plan.planDigest,
    "Cloudflare private-AI prerequisite confirmation does not match the exact plan digest.");
  exactSourceSha(sourceSha);
  const initial = await readPrivateAiPrerequisiteState({
    plan, token, accountToken, zoneToken, apiEmail, globalApiKey, fetchImpl,
  });
  invariant(initial.blockers.length === 0,
    `Cloudflare private-AI prerequisite provision is blocked: ${initial.blockers.join(", ")}.`);
  const accountClient = createCloudflareClient({
    token: accountToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const zoneClient = createCloudflareClient({
    token: zoneToken ?? token, apiEmail, globalApiKey, fetchImpl,
  });
  const journal = newProvisionJournal(plan, sourceSha);
  const values = generateMissingSecretValues(plan, initial, randomBytesImpl);
  try {
    const r2Headers = { "cf-r2-jurisdiction": plan.r2.jurisdiction };
    const bucketBase = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(plan.r2.bucket)}`;
    let currentRules = clone(initial.r2.lifecycleRules);
    if (!initial.r2.exists) {
      const created = await accountClient.request("POST", `/accounts/${plan.accountId}/r2/buckets`, {
        operation: "create-private-ai-derivatives-bucket",
        headers: r2Headers,
        body: { name: plan.r2.bucket },
      });
      exactR2Bucket(created.result, plan);
      journal.r2.bucketCreated = true;
      const confirmed = await accountClient.request("GET", bucketBase, {
        operation: "confirm-private-ai-derivatives-bucket", headers: r2Headers,
      });
      exactR2Bucket(confirmed.result, plan);
      currentRules = [];
    }

    const targetLifecycleStatus = lifecycleStatus(currentRules, plan);
    if (targetLifecycleStatus !== "exact-existing") {
      const desiredRules = desiredLifecycleRules(currentRules, plan);
      journal.r2.lifecycleMutationAttempted = true;
      journal.r2.previousRules = clone(currentRules);
      journal.r2.previousRulesDigest = sha256(canonicalJson(currentRules));
      journal.r2.desiredRules = clone(desiredRules);
      journal.r2.desiredRulesDigest = sha256(canonicalJson(desiredRules));
      await putLifecycle(plan, accountClient, desiredRules, "put-private-ai-derivatives-lifecycle");
      const confirmedRules = await readCurrentLifecycle(plan, accountClient,
        "confirm-private-ai-derivatives-lifecycle");
      invariant(sha256(canonicalJson(confirmedRules)) === journal.r2.desiredRulesDigest,
        "Cloudflare private-AI derivatives lifecycle did not converge.");
    }

    const missing = plan.secrets.filter(({ name }) => values.has(name));
    if (missing.length) {
      const created = await accountClient.request("POST",
        `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets`, {
          operation: "create-private-ai-prerequisite-secrets",
          body: missing.map((definition) => ({
            name: definition.name,
            scopes: definition.scopes,
            comment: definition.comment,
            value: values.get(definition.name),
          })),
        });
      invariant(Array.isArray(created.result) && created.result.length === missing.length,
        "Cloudflare private-AI secret create response is invalid.");
      for (const definition of missing) {
        const matches = created.result.filter(({ name }) => name === definition.name);
        invariant(matches.length === 1, `${definition.name}: create response is missing or ambiguous.`);
        const secret = exactSecretIdentity(matches[0], definition, plan.secretsStoreId);
        invariant(secretDefinitionExact(secret, definition),
          `${definition.name}: created secret definition is invalid.`);
        journal.createdSecrets.push({ id: secret.id, name: secret.name });
      }
      values.clear();
      await confirmSecrets({
        plan,
        client: accountClient,
        expectedNames: missing.map(({ name }) => name),
        sleepImpl,
        delaysMs: confirmationDelaysMs,
      });
    }

    if (!initial.dns.record) {
      const target = plan.certificateDnsAuthorization.record;
      const created = await zoneClient.request("POST", `/zones/${initial.dns.zoneId}/dns_records`, {
        operation: "create-private-ai-certificate-dns-authorization",
        body: {
          type: "CNAME",
          name: target.name,
          content: target.data,
          ttl: target.ttl,
          proxied: false,
          comment: target.comment,
        },
      });
      const record = exactDnsRecord(created.result, plan);
      journal.dns = { created: true, zoneId: initial.dns.zoneId, recordId: record.id };
    }

    const finalState = await readPrivateAiPrerequisiteState({
      plan, token, accountToken, zoneToken, apiEmail, globalApiKey, fetchImpl,
    });
    invariant(finalState.blockers.length === 0 && !finalState.changesNeeded
      && finalState.secrets.every(({ status }) => status === "active")
      && finalState.r2.exists && finalState.r2.lifecycle === "exact-existing"
      && finalState.dns.status === "exact-existing",
    "Cloudflare private-AI prerequisites did not converge to the exact active state.");
    const finalJournal = finalizeJournal(journal);
    return Object.freeze({
      evidence: provisionEvidence(plan, initial, finalState, finalJournal,
        [
          ...initial.apiAudit,
          ...accountClient.audit.map((entry) => ({ ...entry, scope: "account" })),
          ...zoneClient.audit.map((entry) => ({ ...entry, scope: "zone" })),
          ...finalState.apiAudit,
        ]),
      journal: finalJournal,
    });
  } catch (error) {
    values.clear();
    const failure = error instanceof Error ? error : new Error(String(error));
    const finalJournal = finalizeJournal(journal);
    failure.provisionJournal = finalJournal;
    try {
      failure.rollbackEvidence = await rollbackPrivateAiPrerequisites({
        plan,
        token,
        accountToken,
        zoneToken,
        apiEmail,
        globalApiKey,
        journal: finalJournal,
        sourceSha,
        fetchImpl,
        sleepImpl,
        confirmationDelaysMs,
      });
    } catch (rollbackError) {
      failure.rollbackFailure = rollbackError instanceof Error
        ? rollbackError.message
        : "Cloudflare private-AI prerequisite rollback failed.";
    }
    throw failure;
  } finally {
    values.clear();
  }
}

export async function checkPrivateAiPrerequisites({
  plan, token, accountToken, zoneToken, apiEmail, globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  const state = await readPrivateAiPrerequisiteState({
    plan, token, accountToken, zoneToken, apiEmail, globalApiKey, fetchImpl,
  });
  const evidence = privateAiPrerequisitePreflightEvidence(state);
  invariant(evidence.result === "pass", "Cloudflare private-AI prerequisites are not exact and active.");
  return Object.freeze({
    ...evidence,
    kind: "azylgo-cloudflare-private-ai-prerequisite-check",
  });
}

function parseArgs(args) {
  invariant(args.length >= 1, "Cloudflare private-AI prerequisite action is required.");
  const action = args[0];
  invariant(["plan", "preflight", "provision", "check", "rollback"].includes(action),
    "Cloudflare private-AI prerequisite action is invalid.");
  const values = {};
  const allowed = new Set([
    "--confirm", "--evidence-out", "--journal", "--journal-out", "--source-sha",
  ]);
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    invariant(allowed.has(flag) && value && !value.startsWith("--"),
      "Cloudflare private-AI prerequisite arguments are invalid.");
    invariant(values[flag] === undefined, `${flag} was provided more than once.`);
    values[flag] = value;
  }
  invariant(values["--evidence-out"], "--evidence-out is required.");
  if (action === "provision") {
    invariant(values["--confirm"] && values["--journal-out"] && values["--source-sha"],
      "provision requires --confirm, --journal-out and --source-sha.");
  }
  if (action === "rollback") {
    invariant(values["--confirm"] && values["--journal"] && values["--source-sha"],
      "rollback requires --confirm, --journal and --source-sha.");
  }
  return { action, values };
}

async function writeNewJson(filePath, value, forbiddenValues = []) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  for (const forbidden of forbiddenValues) {
    if (typeof forbidden === "string" && forbidden.length) {
      invariant(!serialized.includes(forbidden),
        "Refusing to write a Cloudflare authentication value into evidence or journal.");
    }
  }
  await writeFile(path.resolve(filePath), serialized, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

function safeFailureEvidence(plan, action, error, sourceSha) {
  const journal = action === "provision" ? error?.provisionJournal : null;
  return {
    schemaVersion: 1,
    kind: "azylgo-cloudflare-private-ai-prerequisite-failure",
    result: "failed",
    action,
    sourceSha: SOURCE_SHA.test(String(sourceSha || "")) ? sourceSha : null,
    planDigest: plan.planDigest,
    journalDigest: journal?.journalDigest ?? null,
    rollbackConfirmationDigest: journal?.journalDigest ?? null,
    error: error instanceof Error ? error.message : "Cloudflare private-AI prerequisite action failed.",
    rollback: error?.rollbackEvidence?.result ?? (error?.rollbackFailure ? "failed-closed" : "not-required"),
    rollbackFailure: error?.rollbackFailure ?? null,
    resources: planResourceEvidence(plan),
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  };
}

export async function main(
  args = process.argv.slice(2),
  { environment = process.env, fetchImpl = globalThis.fetch } = {},
) {
  const { action, values } = parseArgs(args);
  const spec = await loadPrivateAiPrerequisiteSpec();
  const gcpDnsAuthorization = await loadTrackedGcpDnsAuthorization(spec);
  const plan = buildPrivateAiPrerequisitePlan({
    spec,
    secretsStoreId: environment[spec.secretsStoreIdEnvironment],
    gcpDnsAuthorization,
  });
  const sourceSha = action === "provision" || action === "rollback"
    ? exactSourceSha(values["--source-sha"])
    : null;
  const apiEmail = environment.CLOUDFLARE_EMAIL_SENDING_API_EMAIL;
  const globalApiKey = environment.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY;
  const forbiddenAuthValues = [
    environment.CLOUDFLARE_API_TOKEN,
    environment.CLOUDFLARE_ACCOUNT_API_TOKEN,
    environment.CLOUDFLARE_ZONE_API_TOKEN,
    apiEmail,
    typeof apiEmail === "string" ? apiEmail.trim().toLowerCase() : "",
    globalApiKey,
  ];
  let evidence;
  try {
    const accountToken = environment.CLOUDFLARE_ACCOUNT_API_TOKEN
      || environment.CLOUDFLARE_API_TOKEN;
    const zoneToken = environment.CLOUDFLARE_ZONE_API_TOKEN
      || environment.CLOUDFLARE_API_TOKEN;
    if (action === "plan") {
      evidence = privateAiPrerequisitePlanEvidence(
        plan,
        await readPrivateAiPublicOriginAbsence({
          plan, zoneToken, apiEmail, globalApiKey, fetchImpl,
        }),
      );
    } else {
      if (action === "preflight") {
        evidence = privateAiPrerequisitePreflightEvidence(
          await readPrivateAiPrerequisiteState({
            plan, accountToken, zoneToken, apiEmail, globalApiKey, fetchImpl,
          }),
        );
      } else if (action === "provision") {
        const result = await provisionPrivateAiPrerequisites({
          plan,
          accountToken,
          zoneToken,
          apiEmail,
          globalApiKey,
          confirmationDigest: values["--confirm"],
          sourceSha,
          fetchImpl,
        });
        evidence = result.evidence;
        await writeNewJson(values["--journal-out"], result.journal, forbiddenAuthValues);
      } else if (action === "check") {
        evidence = await checkPrivateAiPrerequisites({
          plan, accountToken, zoneToken, apiEmail, globalApiKey, fetchImpl,
        });
      } else {
        const journal = JSON.parse(await readFile(path.resolve(values["--journal"]), "utf8"));
        invariant(values["--confirm"] === journal.journalDigest
          && PLAN_DIGEST.test(values["--confirm"]),
        "Cloudflare private-AI rollback confirmation does not match the exact journal digest.");
        evidence = await rollbackPrivateAiPrerequisites({
          plan,
          accountToken,
          zoneToken,
          apiEmail,
          globalApiKey,
          journal,
          sourceSha,
          fetchImpl,
        });
      }
    }
    await writeNewJson(values["--evidence-out"], evidence, forbiddenAuthValues);
    console.log(JSON.stringify({
      ok: evidence.result === "pass" || evidence.result === "ready-to-provision",
      action,
      result: evidence.result,
      planDigest: plan.planDigest,
      evidenceWritten: true,
      sensitiveValuesRecorded: false,
    }));
    if (evidence.result === "blocked") process.exitCode = 1;
  } catch (error) {
    if (action === "provision" && error?.provisionJournal) {
      try {
        await writeNewJson(values["--journal-out"], error.provisionJournal, forbiddenAuthValues);
      } catch {
        // Evidence and journals are write-once. Never overwrite prior release evidence.
      }
    }
    try {
      await writeNewJson(values["--evidence-out"],
        safeFailureEvidence(plan, action, error, sourceSha), forbiddenAuthValues);
    } catch {
      // The primary error remains authoritative when the write-once evidence path already exists.
    }
    throw error;
  }
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : "Cloudflare private-AI prerequisite action failed.",
      rollback: error?.rollbackEvidence?.result ?? (error?.rollbackFailure ? "failed-closed" : "not-required"),
      sensitiveValuesRecorded: false,
    }));
    process.exitCode = 1;
  });
}

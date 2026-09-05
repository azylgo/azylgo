#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  buildFullReleasePrerequisitePlan,
  loadFullReleasePrerequisiteSpec,
  readFullReleasePrerequisiteState,
} from "./manage-cloudflare-full-release-prerequisites.mjs";

const SPEC_URL = new URL("../infra/cloudflare/full-control-plane.release.json", import.meta.url);
const MANIFEST_URL = new URL("../infra/cloudflare/resource-manifest.json", import.meta.url);
const RELEASE_URL = new URL("../release.json", import.meta.url);
const DRIZZLE_URL = new URL("../drizzle/", import.meta.url);
const TRACKED_GCP_DNS_AUTHORIZATION_URL = new URL(
  "../private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
  import.meta.url,
);
const API_ROOT = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID = /^[a-f0-9]{32}$/;
const RESOURCE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const PLAN_DIGEST = /^[a-f0-9]{64}$/;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const DNS_LABEL = "(?:_[a-z0-9_](?:[a-z0-9_-]{0,60}[a-z0-9_])?|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)";
const DNS_LABELS = new RegExp(`^(?=.{1,253}$)${DNS_LABEL}(?:\\.${DNS_LABEL})*$`);
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 30_000;
const APPLICATION_MIGRATIONS = Object.freeze([
  "0027_dossier_core_and_legacy_links.sql",
  "0028_dossier_documents_and_provenance.sql",
  "0029_dossier_processing_and_candidates.sql",
  "0030_dossier_evidence_proceedings_and_deadlines.sql",
  "0031_dossier_iam_grants_and_audit.sql",
  "0032_dossier_reviews_and_collaboration.sql",
  "0033_dossier_drafts_exports_and_submissions.sql",
  "0034_dossier_privacy_retention_and_deletion.sql",
  "0035_dossier_governance_and_operations.sql",
  "0036_dossier_integrity_guards.sql",
  "0037_dossier_admin_exports_and_delivery.sql",
  "0038_dossier_document_assembly.sql",
  "0039_dossier_grounded_drafting.sql",
  "0040_dossier_document_packages_and_translation.sql",
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function clone(value) {
  return structuredClone(value);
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

function exactToken(value) {
  const result = String(value || "");
  invariant(result === result.trim() && result.length >= 20 && result.length <= 4_096
    && /^[A-Za-z0-9._~+/=-]+$/.test(result) && !/[\r\n\0]/.test(result),
  "CLOUDFLARE_API_TOKEN is invalid.");
  return result;
}

function exactGlobalApiEmail(value) {
  const result = String(value || "").trim().toLowerCase();
  invariant(result.length <= 254 && EMAIL.test(result) && !/[\r\n\0]/.test(result),
    "Cloudflare Global API Key email is invalid.");
  return result;
}

function exactGlobalApiKey(value) {
  const result = String(value || "");
  invariant(result === result.trim() && result.length >= 20 && result.length <= 4_096
    && /^[A-Za-z0-9._~+/=-]+$/.test(result) && !/[\r\n\0]/.test(result),
  "Cloudflare Global API Key is invalid.");
  return result;
}

export function resolveCloudflareAuth({ token, apiEmail, globalApiKey }) {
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
  invariant(RESOURCE_ID.test(result), "AZYLGO_SECRETS_STORE_ID is invalid.");
  return result;
}

function exactEmail(value) {
  const result = String(value || "").trim().toLowerCase();
  invariant(result.length <= 254 && EMAIL.test(result) && !result.includes("*"),
    "AZYLGO_STAFF_ACCESS_EMAIL must be one exact email address.");
  return result;
}

function exactDnsName(value, label) {
  const result = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  invariant(DNS_LABELS.test(result), `${label} is not an exact DNS name.`);
  return result;
}

function exactId(value, label) {
  const result = String(value || "").trim();
  invariant(RESOURCE_ID.test(result) || UUID.test(result), `${label} is invalid.`);
  return result;
}

function exactBookmark(value, label = "D1 Time Travel bookmark") {
  const result = String(value || "").trim();
  invariant(/^[A-Za-z0-9_-]{20,256}$/.test(result), `${label} is invalid.`);
  return result;
}

function sameJson(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

export function verifyFullControlPlaneSpec(spec) {
  invariant(spec?.schemaVersion === "azylgo.cloudflare.full-control-plane.v1",
    "Cloudflare full control-plane schema is invalid.");
  invariant(spec.apiRoot === API_ROOT, "Cloudflare full control-plane API root is invalid.");
  invariant(spec.accountId === "1838cabc3da8f0c0a3cc1df697d60ec3"
    && ACCOUNT_ID.test(spec.accountId), "Cloudflare production account is invalid.");
  invariant(spec.zoneName === "azylgo.pl", "Cloudflare production zone is invalid.");
  invariant(spec.resourceManifest === "resource-manifest.json"
    && spec.releasePrerequisites === "full-release-prerequisites.release.json",
  "Cloudflare full control-plane authority references are invalid.");
  assert.deepEqual(spec.applicationD1, {
    name: "azylgo-portal-eu",
    jurisdiction: "eu",
    readReplication: "disabled",
    idEnvironment: "AZYLGO_CORE_D1_ID",
    schemaVersion: "0040",
    reviewedMigrations: [...APPLICATION_MIGRATIONS],
    authority: "existing-core-database",
  });
  assert.deepEqual(spec.d1, {
    name: "azylgo-audit-eu",
    jurisdiction: "eu",
    readReplication: "disabled",
  });
  invariant(Array.isArray(spec.r2) && spec.r2.length === 3,
    "Cloudflare managed R2 bucket set is invalid.");
  assert.deepEqual(spec.r2.map(({ name }) => name), [
    "azylgo-derivatives-eu", "azylgo-exports-eu", "azylgo-audit-archive-eu",
  ]);
  for (const bucket of spec.r2) {
    invariant(bucket.jurisdiction === "eu" && bucket.publicAccess === false,
      `${bucket.name}: R2 boundary is invalid.`);
  }
  assert.deepEqual(spec.r2[2].objectLockRule, {
    id: "retain-all-audit-objects-indefinitely",
    enabled: true,
    prefix: "",
    condition: { type: "Indefinite" },
  });
  invariant(spec.r2[0].lifecycleAuthority === "private-ai-prerequisites.release.json",
    "Cloudflare derivatives lifecycle authority is invalid.");
  assert.deepEqual(spec.r2[0].lifecycleRule, {
    id: "abort-incomplete-multipart-after-24-hours",
    enabled: true,
    conditions: { prefix: "" },
    abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 86_400 } },
  });
  invariant(spec.queuesAuthority === "resource-manifest.json#queues",
    "Cloudflare Queue authority is invalid.");
  assert.deepEqual(spec.access.application, {
    name: "AzylGo staff",
    domain: "staff.azylgo.pl",
    type: "self_hosted",
    sessionDuration: "8h",
    appLauncherVisible: false,
    allowAuthenticateViaWarp: false,
    autoRedirectToIdentity: true,
  });
  assert.deepEqual(spec.access.identityProvider, { type: "onetimepin", requireExactlyOne: true });
  assert.deepEqual(spec.access.policy, {
    name: "Allow exact AzylGo staff identity",
    decision: "allow",
    precedence: 1,
    protectedIdentityEnvironment: "AZYLGO_STAFF_ACCESS_EMAIL",
    includeRule: "exact-email-only",
    exclude: [],
    require: [],
  });
  assert.deepEqual(spec.access.forbiddenRules, [
    "everyone", "email_domain", "email_list", "any_valid_service_token", "bypass", "non_identity",
  ]);
  assert.deepEqual(spec.certificateDnsAuthorization, {
    authority: "private-ai-prerequisites.release.json",
    sourcePath: "private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
    sourceSha256: "544fd662f12263b3391e61ceadf3998848c17c59142c2d26b80d9a446101f901",
    inputSchemaVersion: "azylgo.gcp.cloudflare-dns-authorization.v1",
    projectId: "azylgo-private-ai-20260831",
    region: "europe-west4",
    certificateHostname: "private-ai-origin.azylgo.pl",
    recordType: "CNAME",
    ttl: 1,
    proxied: false,
    validationOnly: true,
    publicOriginRouteCreated: false,
  });
  assert.deepEqual(spec.d1RestoreDrill, {
    temporaryDatabasePrefix: "azylgo-audit-restore-drill",
    jurisdiction: "eu",
    sentinelTable: "azylgo_restore_drill_sentinel",
    sentinelKey: "baseline",
    mutatedValue: "mutated",
    restoredValue: "original",
    productionDatabaseRestoreAllowed: false,
    cleanupRequired: true,
  });
  assert.deepEqual(spec.evidence, {
    rawProviderPayloads: false,
    secretValues: false,
    protectedIdentityPlaintext: false,
    writeOnce: true,
  });
  assert.deepEqual(spec.excludedAuthorities, [
    "existing-core-d1-schema-and-migrations",
    "existing-originals-bucket",
    "intake-pii-key-rotation",
    "private-ai-prerequisite-secrets-lifecycle-and-dns",
    "private-ai-tunnel-and-vpc-service",
    "worker-deployment",
    "worker-queue-consumer-and-producer-bindings",
    "email-sender",
  ]);
  return spec;
}

function verifyResourceManifest(manifest) {
  invariant(manifest?.schemaVersion === 1 && manifest.dataBoundary === "eu",
    "Cloudflare resource manifest is invalid.");
  invariant(manifest.origins?.staff === "staff.azylgo.pl"
    && manifest.origins?.staffAccessRequired === true,
  "Cloudflare staff origin boundary is invalid.");
  invariant(Array.isArray(manifest.queues) && manifest.queues.length === 4,
    "Cloudflare Queue manifest must contain exactly four primary queues.");
  const names = new Set();
  for (const queue of manifest.queues) {
    invariant(/^[a-z][a-z0-9-]{2,62}$/.test(queue.name)
      && /^[a-z][a-z0-9-]{2,62}$/.test(queue.dlq)
      && queue.name !== queue.dlq && !names.has(queue.name) && !names.has(queue.dlq),
    "Cloudflare Queue or DLQ identity is invalid or duplicated.");
    names.add(queue.name);
    names.add(queue.dlq);
  }
  invariant(Array.isArray(manifest.r2), "Cloudflare R2 resource manifest is invalid.");
  const expectedR2 = [
    { name: "azylgo-derivatives-eu", lifecycle: 86_400 },
    { name: "azylgo-exports-eu" },
    { name: "azylgo-audit-archive-eu", objectLock: true },
  ];
  for (const expected of expectedR2) {
    const matches = manifest.r2.filter(({ name }) => name === expected.name);
    invariant(matches.length === 1 && matches[0].jurisdiction === "eu"
      && matches[0].publicAccess === false,
    `${expected.name}: R2 manifest identity or EU boundary is invalid.`);
    if (expected.lifecycle) {
      invariant(matches[0].abortIncompleteMultipartUploadsAfterSeconds === expected.lifecycle,
        `${expected.name}: R2 manifest lifecycle is invalid.`);
    }
    if (expected.objectLock) {
      invariant(matches[0].objectLock === true,
        `${expected.name}: R2 manifest object-lock requirement is invalid.`);
    }
  }
  const required = manifest.requiredControlPlaneGates;
  invariant(Array.isArray(required)
    && required.includes("cloudflare-access-policy-staff")
    && required.includes("d1-backup-and-restore-drill")
    && required.includes("queue-and-dlq-created"),
  "Cloudflare resource manifest is missing a required control-plane gate.");
  return manifest;
}

export function verifyGcpDnsAuthorization(value, spec) {
  const expected = spec.certificateDnsAuthorization;
  invariant(value?.schemaVersion === expected.inputSchemaVersion,
    "GCP certificate DNS-authorization schema is invalid.");
  assert.deepEqual(Object.keys(value).sort(), [
    "certificateHostname", "projectId", "publicOriginRouteCreated", "record", "region",
    "schemaVersion", "validationOnly",
  ]);
  invariant(value.projectId === expected.projectId && value.region === expected.region,
    "GCP certificate DNS-authorization project or region is invalid.");
  invariant(exactDnsName(value.certificateHostname, "GCP certificate hostname")
    === expected.certificateHostname, "GCP certificate hostname is invalid.");
  invariant(value.validationOnly === true && value.publicOriginRouteCreated === false,
    "GCP certificate DNS authorization must be validation-only with no public origin route.");
  assert.deepEqual(Object.keys(value.record ?? {}).sort(), ["data", "name", "type"]);
  invariant(value.record.type === "CNAME", "GCP certificate DNS authorization must be CNAME.");
  const name = exactDnsName(value.record.name, "GCP certificate DNS record name");
  const data = exactDnsName(value.record.data, "GCP certificate DNS record data");
  invariant(name.startsWith("_acme-challenge") && name.endsWith(`.${spec.zoneName}`),
    "GCP certificate DNS record is outside the validation namespace.");
  invariant(data.endsWith(".authorize.certificatemanager.goog"),
    "GCP certificate DNS record target is not a Certificate Manager authorization target.");
  return Object.freeze({
    schemaVersion: value.schemaVersion,
    projectId: value.projectId,
    region: value.region,
    certificateHostname: value.certificateHostname,
    record: Object.freeze({ type: "CNAME", name, data }),
    validationOnly: true,
    publicOriginRouteCreated: false,
  });
}

export function buildFullControlPlanePlan({
  spec,
  resourceManifest,
  prerequisiteSpec,
  applicationD1Id,
  secretsStoreId,
  protectedIdentity,
  gcpDnsAuthorization,
}) {
  verifyFullControlPlaneSpec(spec);
  verifyResourceManifest(resourceManifest);
  const gcp = verifyGcpDnsAuthorization(gcpDnsAuthorization, spec);
  const email = exactEmail(protectedIdentity);
  const prerequisitePlan = buildFullReleasePrerequisitePlan({
    spec: prerequisiteSpec,
    secretsStoreId: exactStoreId(secretsStoreId),
  });
  invariant(sameJson(spec.r2[0].lifecycleRule, prerequisitePlan.sourcePlan.r2.lifecycleRule),
    "Cloudflare derivatives lifecycle authorities disagree.");
  const queues = resourceManifest.queues.flatMap((queue) => [
    { name: queue.name, role: "primary", dlq: queue.dlq, payload: queue.payload },
    { name: queue.dlq, role: "dead-letter", primary: queue.name },
  ]);
  const base = {
    schemaVersion: "azylgo.cloudflare.full-control-plane-plan.v1",
    accountId: spec.accountId,
    zoneName: spec.zoneName,
    applicationD1: {
      ...clone(spec.applicationD1),
      id: exactId(applicationD1Id, "AZYLGO_CORE_D1_ID"),
    },
    d1: clone(spec.d1),
    r2: clone(spec.r2),
    queues,
    access: {
      application: clone(spec.access.application),
      identityProvider: clone(spec.access.identityProvider),
      policy: {
        ...clone(spec.access.policy),
        protectedIdentity: email,
        protectedIdentityDigest: sha256(email),
      },
    },
    certificateDnsAuthorization: {
      ...clone(spec.certificateDnsAuthorization),
      inputDigest: sha256(canonicalJson(gcp)),
      record: clone(gcp.record),
    },
    d1RestoreDrill: clone(spec.d1RestoreDrill),
    prerequisitePlan,
    evidence: clone(spec.evidence),
    excludedAuthorities: clone(spec.excludedAuthorities),
  };
  return Object.freeze({ ...base, planDigest: sha256(canonicalJson(base)) });
}

export async function loadFullControlPlaneInputs({
  applicationD1Id,
  secretsStoreId,
  protectedIdentity,
  gcpDnsAuthorizationPath,
}) {
  invariant(gcpDnsAuthorizationPath, "--gcp-dns-authorization is required.");
  const expectedGcpPath = path.resolve(fileURLToPath(TRACKED_GCP_DNS_AUTHORIZATION_URL));
  invariant(path.resolve(gcpDnsAuthorizationPath) === expectedGcpPath,
    "GCP DNS authorization must be the exact tracked repository contract.");
  const gcpStat = await lstat(expectedGcpPath);
  invariant(gcpStat.isFile() && !gcpStat.isSymbolicLink(),
    "Tracked GCP DNS authorization must be one regular file.");
  const [spec, resourceManifest, prerequisiteSpec, gcpRaw, release] = await Promise.all([
    readFile(SPEC_URL, "utf8").then(JSON.parse),
    readFile(MANIFEST_URL, "utf8").then(JSON.parse),
    loadFullReleasePrerequisiteSpec(),
    readFile(expectedGcpPath, "utf8"),
    readFile(RELEASE_URL, "utf8").then(JSON.parse),
  ]);
  verifyFullControlPlaneSpec(spec);
  invariant(release?.schemaVersion === spec.applicationD1.schemaVersion,
    "Release schema does not match the full control-plane application D1 contract.");
  invariant(sha256(gcpRaw) === spec.certificateDnsAuthorization.sourceSha256,
    "Tracked GCP DNS authorization digest does not match the reviewed contract.");
  await Promise.all(spec.applicationD1.reviewedMigrations.map(async (file) => {
    const url = new URL(file, DRIZZLE_URL);
    const stat = await lstat(fileURLToPath(url));
    invariant(stat.isFile() && !stat.isSymbolicLink(),
      `${file}: reviewed application migration is missing or not a regular file.`);
  }));
  const gcpDnsAuthorization = JSON.parse(gcpRaw);
  return {
    spec,
    resourceManifest: verifyResourceManifest(resourceManifest),
    prerequisiteSpec,
    gcpDnsAuthorization: verifyGcpDnsAuthorization(gcpDnsAuthorization, spec),
    plan: buildFullControlPlanePlan({
      spec,
      resourceManifest,
      prerequisiteSpec,
      applicationD1Id,
      secretsStoreId,
      protectedIdentity,
      gcpDnsAuthorization,
    }),
  };
}

function cloudflareFailure(operation, response, payload) {
  const codes = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map(({ code }) => Number(code)).filter(Number.isInteger).slice(0, 3);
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
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    bytes.fill(0);
    return text ? JSON.parse(text) : null;
  } catch (error) {
    if (error instanceof Error && error.message.includes("oversized")) throw error;
    throw cloudflareFailure(operation, response);
  }
}

function createCloudflareClient({
  token,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  const auth = resolveCloudflareAuth({ token, apiEmail, globalApiKey });
  invariant(typeof fetchImpl === "function", "Cloudflare fetch implementation is invalid.");
  const audit = [];
  const request = async (method, requestPath, {
    body, headers, operation, allow404 = false,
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

async function readAll(client, rawPath, operation, { singlePage = false } = {}) {
  if (singlePage) {
    const payload = await client.request("GET", rawPath, { operation });
    invariant(Array.isArray(payload.result), `Cloudflare ${operation} list is invalid.`);
    const info = payload.result_info;
    if (info !== undefined) {
      invariant(info && typeof info === "object" && !Array.isArray(info),
        `Cloudflare ${operation} pagination is invalid.`);
      for (const field of ["count", "page", "per_page", "total_count", "total_pages"]) {
        invariant(info[field] === undefined
          || (Number.isInteger(info[field]) && info[field] >= 0),
        `Cloudflare ${operation} pagination is invalid.`);
      }
      invariant((info.page === undefined || info.page === 1)
        && (info.total_pages === undefined || info.total_pages <= 1)
        && (info.count === undefined || info.count === payload.result.length)
        && (info.total_count === undefined || info.total_count === payload.result.length),
      `Cloudflare ${operation} single-page response is incomplete.`);
    }
    return payload.result;
  }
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
    if (totalPages === 0) {
      invariant(page === 1 && payload.result.length === 0
        && Number(payload.result_info?.page) === 1
        && (payload.result_info.count === undefined || payload.result_info.count === 0)
        && (payload.result_info.total_count === undefined || payload.result_info.total_count === 0),
      `Cloudflare ${operation} empty pagination is inconsistent.`);
      return values;
    }
    invariant(Number.isInteger(totalPages) && totalPages >= 1 && totalPages <= MAX_PAGES
      && Number(payload.result_info?.page) === page,
    `Cloudflare ${operation} pagination is invalid or exceeds the verifier bound.`);
    if (page === totalPages) return values;
  }
  throw new Error(`Cloudflare ${operation} pagination exceeded the verifier bound.`);
}

function exactD1Database(value, definition, {
  expectedId,
  requireReadReplication = false,
  requireJurisdiction = true,
} = {}) {
  const id = exactId(value?.uuid, `${definition.name} D1 database ID`);
  invariant(value.name === definition.name,
    `${definition.name}: existing D1 database has a conflicting name.`);
  const jurisdiction = String(value.jurisdiction || "").toLowerCase();
  const reportedJurisdiction = ["eu", "us", "fedramp"].includes(jurisdiction)
    ? jurisdiction : jurisdiction ? "unrecognized" : "not-reported";
  invariant(jurisdiction === definition.jurisdiction
    || (!requireJurisdiction && !jurisdiction),
  `${definition.name}: D1 jurisdiction must be ${definition.jurisdiction}; reported ${reportedJurisdiction}.`);
  if (expectedId) {
    invariant(id.toLowerCase() === exactId(expectedId, `${definition.name} expected D1 database ID`).toLowerCase(),
      `${definition.name}: D1 database ID does not match its exact release input.`);
  }
  invariant(value.version === undefined || value.version === "production",
    `${definition.name}: D1 database does not support the required production Time Travel backend.`);
  const mode = value.read_replication?.mode;
  const reportedMode = ["auto", "disabled"].includes(mode) ? mode
    : mode === undefined ? "not-reported" : "unrecognized";
  invariant(
    requireReadReplication ? mode === definition.readReplication
      : (mode === undefined || mode === definition.readReplication),
    `${definition.name}: D1 read replication must be disabled; reported ${reportedMode}.`,
  );
  return {
    id,
    name: value.name,
    jurisdiction: jurisdiction || null,
    version: value.version ?? "production",
    readReplication: mode ?? null,
  };
}

function exactR2Bucket(value, definition) {
  invariant(value?.name === definition.name
    && String(value.jurisdiction || "").toLowerCase() === definition.jurisdiction,
  `${definition.name}: existing R2 bucket has a conflicting identity or jurisdiction.`);
  return { name: value.name, jurisdiction: definition.jurisdiction };
}

function exactManagedDomain(value, definition) {
  invariant(value && typeof value === "object" && typeof value.enabled === "boolean",
    `${definition.name}: R2 managed-domain state is invalid.`);
  return { enabled: value.enabled };
}

function exactCustomDomains(value, definition) {
  invariant(value && typeof value === "object" && Array.isArray(value.domains),
    `${definition.name}: R2 custom-domain collection is invalid.`);
  const seen = new Set();
  return value.domains.map((item) => {
    const domain = exactDnsName(item?.domain, `${definition.name} custom domain`);
    invariant(typeof item.enabled === "boolean" && !seen.has(domain),
      `${definition.name}: R2 custom-domain state is invalid or ambiguous.`);
    seen.add(domain);
    return { domain, enabled: item.enabled };
  }).sort((left, right) => left.domain.localeCompare(right.domain));
}

function exactLockRules(value, definition) {
  invariant(value && typeof value === "object" && Array.isArray(value.rules),
    `${definition.name}: R2 object-lock response is invalid.`);
  return clone(value.rules);
}

function desiredLockRules(current, definition) {
  const target = definition.objectLockRule;
  invariant(target, `${definition.name}: object-lock authority is missing.`);
  const indexes = current.map((rule, index) => rule?.id === target.id ? index : -1)
    .filter((index) => index >= 0);
  invariant(indexes.length <= 1, `${definition.name}: object-lock rule identity is ambiguous.`);
  const desired = clone(current);
  if (indexes.length === 1) desired[indexes[0]] = clone(target);
  else desired.push(clone(target));
  return desired;
}

function exactQueue(value, expectedName) {
  invariant(value?.queue_name === expectedName,
    `${expectedName}: existing Queue has a conflicting identity.`);
  return { id: exactId(value.queue_id, `${expectedName} Queue ID`), name: expectedName };
}

function desiredAccessApplicationBody(plan, idpId) {
  const app = plan.access.application;
  return {
    name: app.name,
    domain: app.domain,
    type: app.type,
    session_duration: app.sessionDuration,
    app_launcher_visible: app.appLauncherVisible,
    allow_authenticate_via_warp: app.allowAuthenticateViaWarp,
    auto_redirect_to_identity: app.autoRedirectToIdentity,
    allowed_idps: [idpId],
  };
}

function exactAccessApplication(value, plan, idpId) {
  const expected = desiredAccessApplicationBody(plan, idpId);
  const actual = {
    name: value?.name,
    domain: value?.domain,
    type: value?.type,
    session_duration: value?.session_duration,
    app_launcher_visible: value?.app_launcher_visible,
    allow_authenticate_via_warp: value?.allow_authenticate_via_warp,
    auto_redirect_to_identity: value?.auto_redirect_to_identity,
    allowed_idps: [...(value?.allowed_idps ?? [])].sort(),
  };
  expected.allowed_idps.sort();
  invariant(sameJson(actual, expected),
    "staff.azylgo.pl: existing Access application conflicts with the exact fail-closed plan.");
  const id = exactId(value.id, "AzylGo staff Access application ID");
  const aud = String(value.aud || "").trim();
  invariant(/^[A-Za-z0-9_-]{20,128}$/.test(aud), "AzylGo staff Access application AUD is invalid.");
  return { id, aud, ...actual };
}

function desiredAccessPolicyBody(plan) {
  return {
    name: plan.access.policy.name,
    decision: "allow",
    precedence: 1,
    include: [{ email: { email: plan.access.policy.protectedIdentity } }],
    exclude: [],
    require: [],
  };
}

function exactAccessPolicy(value, plan) {
  const expected = desiredAccessPolicyBody(plan);
  const actual = {
    name: value?.name,
    decision: value?.decision,
    precedence: value?.precedence,
    include: clone(value?.include ?? []),
    exclude: clone(value?.exclude ?? []),
    require: clone(value?.require ?? []),
  };
  invariant(sameJson(actual, expected),
    "staff.azylgo.pl: Access policy is not the one exact-email allow policy.");
  const serialized = canonicalJson(actual);
  for (const forbidden of plan.access.forbiddenRules ?? []) {
    invariant(!serialized.includes(`\"${forbidden}\"`),
      `staff.azylgo.pl: Access policy contains forbidden rule ${forbidden}.`);
  }
  return { id: exactId(value.id, "AzylGo staff Access policy ID"), name: value.name };
}

function exactOrganization(value) {
  const authDomain = exactDnsName(value?.auth_domain, "Cloudflare Access team domain");
  invariant(authDomain.endsWith(".cloudflareaccess.com"),
    "Cloudflare Access team domain is invalid.");
  return { authDomain };
}

function exactDnsRecord(value, plan) {
  const target = plan.certificateDnsAuthorization.record;
  invariant(value?.type === "CNAME"
    && exactDnsName(value.name, "Certificate DNS record name") === target.name
    && exactDnsName(value.content, "Certificate DNS record target") === target.data
    && value.proxied === false
    && Number(value.ttl) === 1,
  "Certificate Manager DNS authorization conflicts with an existing DNS record.");
  return { id: exactId(value.id, "Certificate DNS record ID"), name: target.name };
}

function planDigestIsValid(plan) {
  const base = clone(plan);
  const digest = base.planDigest;
  delete base.planDigest;
  return PLAN_DIGEST.test(String(digest || "")) && digest === sha256(canonicalJson(base));
}

async function readR2State(client, plan, definition) {
  const headers = { "cf-r2-jurisdiction": definition.jurisdiction };
  const base = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(definition.name)}`;
  const metadata = await client.request("GET", base, {
    operation: `r2-bucket:${definition.name}`, headers, allow404: true,
  });
  if (metadata.notFound) return { name: definition.name, exists: false };
  exactR2Bucket(metadata.result, definition);
  const [managed, custom, lock] = await Promise.all([
    client.request("GET", `${base}/domains/managed`, {
      operation: `r2-managed-domain:${definition.name}`, headers,
    }),
    client.request("GET", `${base}/domains/custom`, {
      operation: `r2-custom-domains:${definition.name}`, headers,
    }),
    definition.objectLockRule
      ? client.request("GET", `${base}/lock`, {
          operation: `r2-object-lock:${definition.name}`, headers,
        })
      : Promise.resolve(null),
  ]);
  const managedDomain = exactManagedDomain(managed.result, definition);
  const customDomains = exactCustomDomains(custom.result, definition);
  const lockRules = lock ? exactLockRules(lock.result, definition) : null;
  const desiredRules = lockRules ? desiredLockRules(lockRules, definition) : null;
  return {
    name: definition.name,
    exists: true,
    jurisdiction: "eu",
    managedDomain,
    customDomains,
    lockRules,
    lockExact: lockRules ? sameJson(lockRules, desiredRules) : true,
  };
}

export async function readFullControlPlaneState({
  plan,
  token,
  apiEmail,
  globalApiKey,
  accessToken,
  fetchImpl = globalThis.fetch,
}) {
  invariant(planDigestIsValid(plan), "Cloudflare full control-plane plan digest is invalid.");
  const client = createCloudflareClient({ token, apiEmail, globalApiKey, fetchImpl });
  const accessClient = accessToken
    ? createCloudflareClient({ token: accessToken, fetchImpl })
    : client;
  const accountBase = `/accounts/${plan.accountId}`;
  const zoneQuery = new URLSearchParams({ name: plan.zoneName, status: "active" });
  zoneQuery.append("account.id", plan.accountId);
  const [d1List, queueList, apps, idps, organization, zones, r2] = await Promise.all([
    readAll(client, `${accountBase}/d1/database`, "d1-databases"),
    readAll(client, `${accountBase}/queues`, "queues", { singlePage: true }),
    readAll(accessClient, `${accountBase}/access/apps`, "access-applications"),
    readAll(accessClient, `${accountBase}/access/identity_providers`, "access-identity-providers"),
    accessClient.request("GET", `${accountBase}/access/organizations`, { operation: "access-organization" }),
    readAll(client, `/zones?${zoneQuery}`, "production-zones"),
    Promise.all(plan.r2.map((definition) => readR2State(client, plan, definition))),
  ]);

  const d1Matches = d1List.filter(({ name }) => name === plan.d1.name);
  invariant(d1Matches.length <= 1, `${plan.d1.name}: D1 database identity is ambiguous.`);
  let d1 = null;
  if (d1Matches.length) {
    const listed = exactD1Database(d1Matches[0], plan.d1, { requireJurisdiction: false });
    const detail = await client.request("GET",
      `${accountBase}/d1/database/${listed.id}`, { operation: "audit-d1-database" });
    d1 = exactD1Database(detail.result, plan.d1, {
      expectedId: listed.id,
      requireReadReplication: true,
    });
  }
  const applicationD1Collisions = d1List.filter(({ name, uuid }) => (
    name === plan.applicationD1.name
    || String(uuid || "").toLowerCase() === plan.applicationD1.id.toLowerCase()
  ));
  invariant(applicationD1Collisions.length === 1,
    `${plan.applicationD1.name}: exact external application D1 database is missing or ambiguous.`);
  const listedApplicationD1 = exactD1Database(applicationD1Collisions[0], plan.applicationD1, {
    expectedId: plan.applicationD1.id,
    requireJurisdiction: false,
  });
  const applicationD1Detail = await client.request("GET",
    `${accountBase}/d1/database/${listedApplicationD1.id}`, {
      operation: "application-d1-database",
    });
  const applicationD1 = exactD1Database(applicationD1Detail.result, plan.applicationD1, {
    expectedId: plan.applicationD1.id,
    requireReadReplication: true,
  });

  const queues = [];
  for (const expected of plan.queues) {
    const matches = queueList.filter(({ queue_name: name }) => name === expected.name);
    invariant(matches.length <= 1, `${expected.name}: Queue identity is ambiguous.`);
    queues.push(matches.length ? exactQueue(matches[0], expected.name) : { name: expected.name, id: null });
  }

  const otp = idps.filter(({ type }) => type === "onetimepin");
  invariant(otp.length === 1, "Cloudflare Access requires exactly one existing One-Time PIN identity provider.");
  const idpId = exactId(otp[0].id, "Cloudflare One-Time PIN identity provider ID");
  const collisions = apps.filter((app) => app?.domain === plan.access.application.domain
    || app?.name === plan.access.application.name);
  invariant(collisions.length <= 1, "AzylGo staff Access application identity is ambiguous.");
  let accessApplication = null;
  let accessPolicies = [];
  if (collisions.length) {
    accessApplication = exactAccessApplication(collisions[0], plan, idpId);
    const policies = await readAll(accessClient,
      `${accountBase}/access/apps/${accessApplication.id}/policies`, "access-application-policies");
    invariant(policies.length <= 1,
      "staff.azylgo.pl: Access must have exactly one deny-by-default application policy.");
    accessPolicies = policies.map((policy) => exactAccessPolicy(policy, plan));
  }
  const accessOrganization = exactOrganization(organization.result);

  invariant(zones.length === 1, "Cloudflare production zone is missing or ambiguous.");
  const zoneId = exactId(zones[0].id, "Cloudflare production zone ID");
  invariant(zones[0].name === plan.zoneName && zones[0].status === "active",
    "Cloudflare production zone identity is invalid.");
  const dnsQuery = new URLSearchParams({
    name: plan.certificateDnsAuthorization.record.name,
    per_page: "100",
  });
  const dnsPayload = await client.request("GET", `/zones/${zoneId}/dns_records?${dnsQuery}`, {
    operation: "certificate-dns-authorization",
  });
  invariant(Array.isArray(dnsPayload.result), "Cloudflare certificate DNS record list is invalid.");
  invariant(dnsPayload.result.length <= 1,
    "Certificate Manager DNS authorization name is occupied by ambiguous records.");
  const dnsRecord = dnsPayload.result.length ? exactDnsRecord(dnsPayload.result[0], plan) : null;

  const derivatives = r2.find(({ name }) => name === plan.prerequisitePlan.sourcePlan.r2.bucket);
  invariant(derivatives, "External derivatives R2 prerequisite is missing from the release plan.");
  const prerequisites = await readFullReleasePrerequisiteState({
    plan: plan.prerequisitePlan,
    token,
    apiEmail,
    globalApiKey,
    fetchImpl,
  });

  const blockers = [];
  if (!dnsRecord) blockers.push("EXTERNAL_CERTIFICATE_DNS_AUTHORIZATION_NOT_EXACT");
  if (!derivatives.exists
    || derivatives.managedDomain?.enabled === true
    || derivatives.customDomains?.some(({ enabled }) => enabled)
    || derivatives.lockExact === false) {
    blockers.push("EXTERNAL_DERIVATIVES_R2_BOUNDARY_NOT_EXACT");
  }
  if (prerequisites.blockers.length) blockers.push(...prerequisites.blockers);
  const ownedR2 = r2.filter(({ name }) => name !== derivatives.name);
  const changesNeeded = !d1
    || ownedR2.some((bucket) => !bucket.exists
      || bucket.managedDomain?.enabled === true
      || bucket.customDomains?.some(({ enabled }) => enabled)
      || bucket.lockExact === false)
    || queues.some(({ id }) => !id)
    || !accessApplication
    || accessPolicies.length !== 1;

  return Object.freeze({
    plan,
    applicationD1,
    d1,
    r2,
    queues,
    access: {
      idpId,
      organization: accessOrganization,
      application: accessApplication,
      policies: accessPolicies,
    },
    dns: { zoneId, record: dnsRecord },
    prerequisites,
    blockers,
    changesNeeded,
    apiAudit: [
      ...client.audit,
      ...(accessClient === client ? [] : accessClient.audit),
      ...(prerequisites?.apiAudit ?? []),
    ],
  });
}

function nonSecretResourceSummary(plan) {
  return {
    applicationD1: {
      name: plan.applicationD1.name,
      jurisdiction: plan.applicationD1.jurisdiction,
      readReplication: plan.applicationD1.readReplication,
      idEnvironment: plan.applicationD1.idEnvironment,
      schemaVersion: plan.applicationD1.schemaVersion,
      reviewedMigrations: [...plan.applicationD1.reviewedMigrations],
      authority: plan.applicationD1.authority,
    },
    d1: { name: plan.d1.name, jurisdiction: "eu" },
    r2: plan.r2.map(({ name, jurisdiction, objectLockRule }) => ({
      name, jurisdiction, publicAccess: false,
      ...(objectLockRule ? { objectLock: "all-prefix-indefinite" } : {}),
      ...(name === "azylgo-derivatives-eu"
        ? { abortIncompleteMultipartUploadsAfterSeconds: 86_400 } : {}),
    })),
    queues: plan.queues.map(({ name, role }) => ({ name, role })),
    access: {
      domain: plan.access.application.domain,
      idp: "onetimepin",
      policy: "one-exact-email-allow",
      protectedIdentityDigest: plan.access.policy.protectedIdentityDigest,
    },
    certificateDnsAuthorization: {
      authority: plan.certificateDnsAuthorization.authority,
      sourcePath: plan.certificateDnsAuthorization.sourcePath,
      sourceSha256: plan.certificateDnsAuthorization.sourceSha256,
      name: plan.certificateDnsAuthorization.record.name,
      type: "CNAME",
      targetDigest: sha256(plan.certificateDnsAuthorization.record.data),
      proxied: false,
      validationOnly: true,
      publicOriginRouteCreated: false,
      inputDigest: plan.certificateDnsAuthorization.inputDigest,
    },
    releasePrerequisitePlanDigest: plan.prerequisitePlan.planDigest,
  };
}

export function fullControlPlanePlanEvidence(plan) {
  invariant(planDigestIsValid(plan), "Cloudflare full control-plane plan digest is invalid.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-plan",
    result: "pass",
    planDigest: plan.planDigest,
    resources: nonSecretResourceSummary(plan),
    excludedAuthorities: [...plan.excludedAuthorities],
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export function fullControlPlanePreflightEvidence(state) {
  invariant(state.apiAudit.every(({ method }) => method === "GET"),
    "Cloudflare full control-plane preflight was not read-only.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-preflight",
    result: state.blockers.length ? "blocked" : (state.changesNeeded ? "ready-to-provision" : "pass"),
    planDigest: state.plan.planDigest,
    resources: {
      ...nonSecretResourceSummary(state.plan),
      current: {
        applicationD1: "exact-existing-external",
        d1: state.d1 ? "exact-existing" : "missing",
        r2: state.r2.map((bucket) => ({
          name: bucket.name,
          status: bucket.exists ? "existing" : "missing",
          publicAccess: bucket.exists
            ? (bucket.managedDomain.enabled || bucket.customDomains.some(({ enabled }) => enabled)
                ? "enabled-must-disable" : "disabled")
            : "pending-create",
          objectLock: bucket.lockRules
            ? (bucket.lockExact ? "exact-existing" : "missing-or-drifted") : "not-applicable",
        })),
        queues: state.queues.map(({ name, id }) => ({ name, status: id ? "exact-existing" : "missing" })),
        access: state.access.application && state.access.policies.length === 1
          ? "exact-existing" : "missing",
        certificateDnsAuthorization: state.dns.record ? "exact-existing" : "missing",
        releasePrerequisites: state.prerequisites
          ? (state.prerequisites.changesNeeded ? "missing-or-drifted" : "exact-existing")
          : "pending-derivatives-bucket",
      },
    },
    blockers: [...state.blockers],
    api: { readOnly: true, methods: ["GET"], requestCount: state.apiAudit.length },
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function exactD1QueryResult(payload, operation) {
  invariant(Array.isArray(payload?.result) && payload.result.length === 1,
    `Cloudflare ${operation} D1 query response is invalid.`);
  const result = payload.result[0];
  invariant(result?.success === true, `Cloudflare ${operation} D1 query did not succeed.`);
  return result;
}

async function d1Query(client, plan, databaseId, sql, params, operation) {
  const payload = await client.request("POST",
    `/accounts/${plan.accountId}/d1/database/${databaseId}/query`, {
      operation,
      body: { sql, params },
    });
  return exactD1QueryResult(payload, operation);
}

function exactSentinelValue(result, expected, operation) {
  invariant(Array.isArray(result.results) && result.results.length === 1
    && result.results[0]?.value === expected,
  `Cloudflare ${operation} did not return the exact D1 restore-drill sentinel.`);
}

export async function runD1RestoreDrill({
  plan,
  token,
  apiEmail,
  globalApiKey,
  runId,
  fetchImpl = globalThis.fetch,
  sleepImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  confirmationDelaysMs = [250, 500, 1_000, 2_000],
}) {
  invariant(planDigestIsValid(plan), "Cloudflare full control-plane plan digest is invalid.");
  const exactRunId = String(runId || "").trim().toLowerCase();
  invariant(/^[a-z0-9][a-z0-9-]{0,23}$/.test(exactRunId),
    "D1 restore-drill run ID must be a short exact non-secret identifier.");
  const drill = plan.d1RestoreDrill;
  invariant(drill.productionDatabaseRestoreAllowed === false && drill.cleanupRequired === true,
    "D1 restore-drill plan is unsafe.");
  const databaseName = `${drill.temporaryDatabasePrefix}-${exactRunId}`;
  invariant(databaseName !== plan.d1.name && databaseName.length <= 64,
    "D1 restore-drill database identity is invalid.");
  const client = createCloudflareClient({ token, apiEmail, globalApiKey, fetchImpl });
  let databaseId = null;
  let cleanupStatus = "not-created";
  let primaryFailure = null;
  let evidence = null;
  try {
    const existing = await readAll(client, `/accounts/${plan.accountId}/d1/database`,
      "d1-restore-drill-preflight");
    invariant(existing.every(({ name }) => name !== databaseName),
      "D1 restore-drill temporary database already exists; refusing ambiguous ownership.");
    const created = await client.request("POST", `/accounts/${plan.accountId}/d1/database`, {
      operation: "d1-restore-drill-create",
      body: { name: databaseName, jurisdiction: "eu" },
    });
    invariant(created.result?.name === databaseName
      && String(created.result?.jurisdiction || "").toLowerCase() === "eu",
    "D1 restore-drill database was not created in the EU jurisdiction.");
    databaseId = exactId(created.result.uuid, "D1 restore-drill database ID");

    const table = drill.sentinelTable;
    invariant(/^[a-z][a-z0-9_]{2,63}$/.test(table), "D1 restore-drill table is invalid.");
    await d1Query(client, plan, databaseId,
      `CREATE TABLE ${table} (key TEXT PRIMARY KEY, value TEXT NOT NULL)`, [],
      "d1-restore-drill-create-schema");
    await d1Query(client, plan, databaseId,
      `INSERT INTO ${table} (key, value) VALUES (?1, ?2)`,
      [drill.sentinelKey, drill.restoredValue], "d1-restore-drill-insert-sentinel");
    const bookmarkPayload = await client.request("GET",
      `/accounts/${plan.accountId}/d1/database/${databaseId}/time_travel/bookmark`, {
        operation: "d1-restore-drill-bookmark",
      });
    const bookmark = exactBookmark(bookmarkPayload.result?.bookmark);
    await d1Query(client, plan, databaseId,
      `UPDATE ${table} SET value = ?1 WHERE key = ?2`,
      [drill.mutatedValue, drill.sentinelKey], "d1-restore-drill-mutate-sentinel");
    const mutated = await d1Query(client, plan, databaseId,
      `SELECT value FROM ${table} WHERE key = ?1`, [drill.sentinelKey],
      "d1-restore-drill-verify-mutation");
    exactSentinelValue(mutated, drill.mutatedValue, "d1-restore-drill-verify-mutation");
    const query = new URLSearchParams({ bookmark });
    const restored = await client.request("POST",
      `/accounts/${plan.accountId}/d1/database/${databaseId}/time_travel/restore?${query}`, {
        operation: "d1-restore-drill-restore",
      });
    exactBookmark(restored.result?.bookmark, "D1 restored bookmark");
    exactBookmark(restored.result?.previous_bookmark, "D1 pre-restore bookmark");

    let restoreConfirmed = false;
    for (let attempt = 0; attempt <= confirmationDelaysMs.length; attempt += 1) {
      const selected = await d1Query(client, plan, databaseId,
        `SELECT value FROM ${table} WHERE key = ?1`, [drill.sentinelKey],
        `d1-restore-drill-verify-restore-${attempt + 1}`);
      if (Array.isArray(selected.results) && selected.results.length === 1
        && selected.results[0]?.value === drill.restoredValue) {
        restoreConfirmed = true;
        break;
      }
      if (attempt === confirmationDelaysMs.length) break;
      await sleepImpl(confirmationDelaysMs[attempt]);
    }
    invariant(restoreConfirmed, "D1 Time Travel restore did not recover the exact sentinel in time.");
    evidence = {
      schemaVersion: 1,
      kind: "azylgo-cloudflare-d1-restore-drill",
      result: "pass",
      planDigest: plan.planDigest,
      database: {
        temporary: true,
        productionDatabaseTouched: false,
        jurisdiction: "eu",
        identityDigest: sha256(`${databaseName}:${databaseId}`),
      },
      gates: {
        schemaCreated: true,
        sentinelWritten: true,
        bookmarkCaptured: true,
        mutationVerified: true,
        timeTravelRestoreExecuted: true,
        sentinelRecovered: true,
      },
      sensitiveValuesRecorded: false,
      rawCloudflarePayloadRecorded: false,
    };
  } catch (error) {
    primaryFailure = error instanceof Error ? error : new Error(String(error));
  } finally {
    if (databaseId) {
      try {
        const current = await client.request("GET",
          `/accounts/${plan.accountId}/d1/database/${databaseId}`, {
            operation: "d1-restore-drill-cleanup-identity", allow404: true,
          });
        if (!current.notFound) {
          invariant(current.result?.uuid === databaseId && current.result?.name === databaseName
            && String(current.result?.jurisdiction || "").toLowerCase() === "eu",
          "D1 restore-drill cleanup identity changed; refusing unsafe deletion.");
          await client.request("DELETE", `/accounts/${plan.accountId}/d1/database/${databaseId}`, {
            operation: "d1-restore-drill-cleanup-delete",
          });
        }
        cleanupStatus = "deleted";
      } catch (cleanupError) {
        cleanupStatus = "failed";
        if (primaryFailure) {
          primaryFailure.cleanupFailure = "D1 restore-drill temporary database cleanup failed.";
        } else {
          primaryFailure = cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError));
        }
      }
    }
  }
  if (primaryFailure) {
    primaryFailure.d1RestoreDrill = {
      result: "failed",
      productionDatabaseTouched: false,
      cleanup: cleanupStatus,
    };
    throw primaryFailure;
  }
  return Object.freeze({
    ...evidence,
    cleanup: { required: true, result: cleanupStatus },
    api: {
      methods: [...new Set(client.audit.map(({ method }) => method))].sort(),
      requestCount: client.audit.length,
    },
  });
}

function newProvisionJournal(plan) {
  return {
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-journal",
    planDigest: plan.planDigest,
    accountId: plan.accountId,
    d1: { createAttempted: false, created: false, id: null },
    r2: plan.r2.map(({ name }) => ({
      name,
      createAttempted: false,
      created: false,
      managedDomain: null,
      customDomains: [],
      objectLock: null,
    })),
    queues: [],
    access: { application: null, policy: null },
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

function exactCreateJournalItem(value, label, { applicationId = false } = {}) {
  if (value === null) return null;
  invariant(value?.createAttempted === true && typeof value.created === "boolean",
    `${label} create journal is invalid.`);
  if (value.created) exactId(value.id, `${label} created ID`);
  else invariant(value.id === null, `${label} unconfirmed create journal cannot carry an ID.`);
  if (applicationId) exactId(value.applicationId, `${label} application ID`);
  return value;
}

function exactMutationSnapshot(value, label) {
  if (value === null) return null;
  invariant(value && typeof value === "object"
    && value.previousDigest === sha256(canonicalJson(value.previous))
    && value.desiredDigest === sha256(canonicalJson(value.desired)),
  `${label} mutation snapshot is invalid.`);
  return value;
}

function exactJournal(value, plan) {
  invariant(value?.schemaVersion === 1
    && value.kind === "azylgo-cloudflare-full-control-plane-journal"
    && value.planDigest === plan.planDigest
    && value.accountId === plan.accountId
    && Array.isArray(value.r2) && Array.isArray(value.queues)
    && value.access && typeof value.access === "object"
    && value.journalDigest === journalDigest(value),
  "Cloudflare full control-plane rollback journal is invalid or belongs to another plan.");
  invariant(typeof value.d1?.createAttempted === "boolean"
    && typeof value.d1?.created === "boolean"
    && (!value.d1.created || value.d1.createAttempted)
    && (!value.d1.created || RESOURCE_ID.test(String(value.d1.id || ""))),
  "Cloudflare full control-plane D1 journal is invalid.");
  invariant(value.r2.length === plan.r2.length
    && value.r2.every((item, index) => (
      item?.name === plan.r2[index].name
      && typeof item.createAttempted === "boolean"
      && typeof item.created === "boolean"
      && Array.isArray(item.customDomains)
      && (!item.created || item.createAttempted)
    )),
  "Cloudflare full control-plane R2 journal is invalid.");
  for (const item of value.r2) {
    exactMutationSnapshot(item.managedDomain, `${item.name} managed-domain`);
    exactMutationSnapshot(item.objectLock, `${item.name} object-lock`);
    for (const custom of item.customDomains) {
      exactDnsName(custom?.domain, `${item.name} custom-domain journal`);
      exactMutationSnapshot(custom, `${item.name} custom-domain`);
    }
  }
  const externalR2Name = plan.prerequisitePlan.sourcePlan.r2.bucket;
  const externalR2 = value.r2.find(({ name }) => name === externalR2Name);
  invariant(externalR2
    && externalR2.createAttempted === false
    && externalR2.created === false
    && externalR2.managedDomain === null
    && externalR2.objectLock === null
    && externalR2.customDomains.length === 0,
  "Cloudflare full control-plane journal must not claim mutations for external private-AI R2.");
  const queueNames = value.queues.map(({ name }) => name);
  invariant(value.queues.every((item) => (
    item?.createAttempted === true
    && typeof item.created === "boolean"
    && plan.queues.some(({ name }) => name === item.name)
    && (!item.created || RESOURCE_ID.test(String(item.id || "")))
    && (item.created || item.id === null)
  )), "Cloudflare full control-plane Queue journal is invalid.");
  invariant(new Set(queueNames).size === queueNames.length,
    "Cloudflare full control-plane Queue journal contains duplicate identities.");
  exactCreateJournalItem(value.access.application, "Cloudflare Access application");
  exactCreateJournalItem(value.access.policy, "Cloudflare Access policy", { applicationId: true });
  if (value.access.application?.created && value.access.policy) {
    invariant(value.access.policy.applicationId === value.access.application.id,
      "Cloudflare Access policy journal is not bound to the created application identity.");
  }
  return value;
}

function mutationSnapshot(previous, desired) {
  return {
    previous: clone(previous),
    previousDigest: sha256(canonicalJson(previous)),
    desired: clone(desired),
    desiredDigest: sha256(canonicalJson(desired)),
  };
}

async function createD1IfMissing({ client, plan, initial, journal, journalCheckpoint }) {
  if (initial.d1) return;
  journal.d1.createAttempted = true;
  await journalCheckpoint(finalizeJournal(journal));
  const payload = await client.request("POST", `/accounts/${plan.accountId}/d1/database`, {
    operation: "create-audit-d1-eu",
    body: {
      name: plan.d1.name,
      jurisdiction: plan.d1.jurisdiction,
      read_replication: { mode: plan.d1.readReplication },
    },
  });
  const created = exactD1Database(payload.result, plan.d1);
  journal.d1 = { createAttempted: true, created: true, id: created.id };
  await journalCheckpoint(finalizeJournal(journal));
}

async function putManagedDomain(client, plan, definition, enabled, operation) {
  const base = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(definition.name)}`;
  const payload = await client.request("PUT", `${base}/domains/managed`, {
    operation,
    headers: { "cf-r2-jurisdiction": "eu" },
    body: { enabled },
  });
  invariant(payload.result?.enabled === enabled,
    `${definition.name}: R2 managed-domain mutation did not converge.`);
}

async function putCustomDomain(client, plan, definition, domain, enabled, operation) {
  const base = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(definition.name)}`;
  const payload = await client.request("PUT",
    `${base}/domains/custom/${encodeURIComponent(domain)}`, {
      operation,
      headers: { "cf-r2-jurisdiction": "eu" },
      body: { enabled },
    });
  invariant(exactDnsName(payload.result?.domain, `${definition.name} custom domain`) === domain
    && payload.result?.enabled === enabled,
  `${definition.name}: R2 custom-domain mutation did not converge.`);
}

async function putLockRules(client, plan, definition, rules, operation) {
  const base = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(definition.name)}`;
  await client.request("PUT", `${base}/lock`, {
    operation,
    headers: { "cf-r2-jurisdiction": "eu" },
    body: { rules },
  });
}

async function configureR2({ client, plan, initial, journal, journalCheckpoint }) {
  const externalBucket = plan.prerequisitePlan.sourcePlan.r2.bucket;
  for (const definition of plan.r2) {
    const prior = initial.r2.find(({ name }) => name === definition.name);
    const item = journal.r2.find(({ name }) => name === definition.name);
    invariant(prior && item, `${definition.name}: R2 journal identity is missing.`);
    if (definition.name === externalBucket) {
      invariant(prior.exists
        && prior.managedDomain?.enabled === false
        && prior.customDomains?.every(({ enabled }) => enabled === false),
      `${definition.name}: external private-AI prerequisite is not exact.`);
      continue;
    }
    let current = prior;
    if (!prior.exists) {
      item.createAttempted = true;
      await journalCheckpoint(finalizeJournal(journal));
      const created = await client.request("POST", `/accounts/${plan.accountId}/r2/buckets`, {
        operation: `create-r2-bucket:${definition.name}`,
        headers: { "cf-r2-jurisdiction": "eu" },
        body: { name: definition.name },
      });
      exactR2Bucket(created.result, definition);
      item.created = true;
      await journalCheckpoint(finalizeJournal(journal));
      current = await readR2State(client, plan, definition);
      invariant(current.exists, `${definition.name}: created R2 bucket is not readable.`);
    }
    if (current.managedDomain.enabled) {
      item.managedDomain = mutationSnapshot({ enabled: true }, { enabled: false });
      await journalCheckpoint(finalizeJournal(journal));
      await putManagedDomain(client, plan, definition, false,
        `disable-r2-managed-domain:${definition.name}`);
    }
    for (const domain of current.customDomains.filter(({ enabled }) => enabled)) {
      item.customDomains.push({
        domain: domain.domain,
        ...mutationSnapshot({ enabled: true }, { enabled: false }),
      });
      await journalCheckpoint(finalizeJournal(journal));
      await putCustomDomain(client, plan, definition, domain.domain, false,
        `disable-r2-custom-domain:${definition.name}`);
    }
    if (definition.objectLockRule) {
      const desired = desiredLockRules(current.lockRules, definition);
      if (!sameJson(current.lockRules, desired)) {
        item.objectLock = mutationSnapshot(current.lockRules, desired);
        await journalCheckpoint(finalizeJournal(journal));
        await putLockRules(client, plan, definition, desired,
          `put-r2-object-lock:${definition.name}`);
        const confirmed = await readR2State(client, plan, definition);
        invariant(sameJson(confirmed.lockRules, desired),
          `${definition.name}: R2 object-lock mutation did not converge.`);
      }
    }
  }
}

async function createQueuesIfMissing({ client, plan, initial, journal, journalCheckpoint }) {
  for (const definition of plan.queues) {
    const current = initial.queues.find(({ name }) => name === definition.name);
    invariant(current, `${definition.name}: Queue preflight state is missing.`);
    if (current.id) continue;
    const attempted = { createAttempted: true, created: false, id: null, name: definition.name };
    journal.queues.push(attempted);
    await journalCheckpoint(finalizeJournal(journal));
    const created = await client.request("POST", `/accounts/${plan.accountId}/queues`, {
      operation: `create-queue:${definition.name}`,
      body: { queue_name: definition.name },
    });
    const queue = exactQueue(created.result, definition.name);
    attempted.created = true;
    attempted.id = queue.id;
    await journalCheckpoint(finalizeJournal(journal));
  }
}

async function configureAccess({ client, plan, initial, journal, journalCheckpoint }) {
  let application = initial.access.application;
  if (!application) {
    journal.access.application = { createAttempted: true, created: false, id: null };
    await journalCheckpoint(finalizeJournal(journal));
    const created = await client.request("POST", `/accounts/${plan.accountId}/access/apps`, {
      operation: "create-staff-access-application",
      body: desiredAccessApplicationBody(plan, initial.access.idpId),
    });
    application = exactAccessApplication(created.result, plan, initial.access.idpId);
    journal.access.application = { createAttempted: true, created: true, id: application.id };
    await journalCheckpoint(finalizeJournal(journal));
  }
  if (initial.access.policies.length === 0) {
    journal.access.policy = {
      createAttempted: true,
      created: false,
      id: null,
      applicationId: application.id,
    };
    await journalCheckpoint(finalizeJournal(journal));
    const created = await client.request("POST",
      `/accounts/${plan.accountId}/access/apps/${application.id}/policies`, {
        operation: "create-staff-access-policy",
        body: desiredAccessPolicyBody(plan),
      });
    const policy = exactAccessPolicy(created.result, plan);
    journal.access.policy = {
      createAttempted: true,
      created: true,
      id: policy.id,
      applicationId: application.id,
    };
    await journalCheckpoint(finalizeJournal(journal));
  }
}

function provisionEvidence(plan, initial, finalState, journal, drillEvidence, apiAudit) {
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-provision",
    result: "pass",
    planDigest: plan.planDigest,
    journalDigest: journal.journalDigest,
    rollbackConfirmationDigest: journal.journalDigest,
    resources: {
      ...nonSecretResourceSummary(plan),
      outputs: {
        AZYLGO_CORE_D1_ID: finalState.applicationD1.id,
        AZYLGO_AUDIT_D1_ID: finalState.d1.id,
        AZYLGO_SECRETS_STORE_ID: plan.prerequisitePlan.secretsStoreId,
        AZYLGO_ACCESS_APPLICATION_AUD: finalState.access.application.aud,
        AZYLGO_ACCESS_TEAM_DOMAIN: finalState.access.organization.authDomain,
        AZYLGO_CLOUDFLARE_ZONE_ID: finalState.dns.zoneId,
        queueIds: Object.fromEntries(finalState.queues.map(({ name, id }) => [name, id])),
      },
      mutations: {
        d1Created: journal.d1.created,
        r2Created: journal.r2.filter(({ created }) => created).map(({ name }) => name),
        queuesCreated: journal.queues.map(({ name }) => name),
        accessApplicationCreated: journal.access.application?.created === true,
        accessPolicyCreated: journal.access.policy?.created === true,
        externalPrivateAiPrerequisitesChanged: false,
        certificateDnsAuthorizationCreated: false,
      },
    },
    d1RestoreDrill: drillEvidence ?? {
      result: "not-repeated-idempotent-exact-state",
      productionDatabaseTouched: false,
    },
    api: {
      methods: [...new Set(apiAudit.map(({ method }) => method))].sort(),
      requestCount: apiAudit.length,
      initialPreflightReadOnly: initial.apiAudit.every(({ method }) => method === "GET"),
    },
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function provisionFullControlPlane({
  plan,
  token,
  apiEmail,
  globalApiKey,
  accessToken,
  confirmationDigest,
  runId,
  fetchImpl = globalThis.fetch,
  sleepImpl,
  confirmationDelaysMs,
  journalCheckpoint = async () => {},
}) {
  invariant(confirmationDigest === plan.planDigest,
    "Cloudflare full control-plane confirmation does not match the exact plan digest.");
  const initial = await readFullControlPlaneState({
    plan, token, apiEmail, globalApiKey, accessToken, fetchImpl,
  });
  invariant(initial.blockers.length === 0,
    `Cloudflare full control-plane provision is blocked: ${initial.blockers.join(", ")}.`);
  const client = createCloudflareClient({ token, apiEmail, globalApiKey, fetchImpl });
  const accessClient = accessToken
    ? createCloudflareClient({ token: accessToken, fetchImpl })
    : client;
  const journal = newProvisionJournal(plan);
  let drillEvidence = null;
  try {
    invariant(typeof journalCheckpoint === "function",
      "Cloudflare full control-plane journal checkpoint writer is invalid.");
    await journalCheckpoint(finalizeJournal(journal));
    if (initial.changesNeeded) {
      drillEvidence = await runD1RestoreDrill({
        plan, token, apiEmail, globalApiKey, runId, fetchImpl,
        ...(sleepImpl ? { sleepImpl } : {}),
        ...(confirmationDelaysMs ? { confirmationDelaysMs } : {}),
      });
    }
    await createD1IfMissing({ client, plan, initial, journal, journalCheckpoint });
    await configureR2({ client, plan, initial, journal, journalCheckpoint });

    await createQueuesIfMissing({ client, plan, initial, journal, journalCheckpoint });
    await configureAccess({ client: accessClient, plan, initial, journal, journalCheckpoint });

    const finalState = await readFullControlPlaneState({
      plan, token, apiEmail, globalApiKey, accessToken, fetchImpl,
    });
    invariant(finalState.blockers.length === 0 && finalState.changesNeeded === false,
      "Cloudflare full control-plane did not converge to the exact final state.");
    const finalJournal = finalizeJournal(journal);
    await journalCheckpoint(finalJournal);
    return Object.freeze({
      evidence: provisionEvidence(
        plan,
        initial,
        finalState,
        finalJournal,
        drillEvidence,
        [
          ...initial.apiAudit,
          ...client.audit,
          ...(accessClient === client ? [] : accessClient.audit),
          ...finalState.apiAudit,
        ],
      ),
      journal: finalJournal,
    });
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    const finalJournal = finalizeJournal(journal);
    try {
      await journalCheckpoint(finalJournal);
    } catch (checkpointError) {
      failure.journalCheckpointFailure = checkpointError instanceof Error
        ? checkpointError.message : "Cloudflare full control-plane journal checkpoint failed.";
    }
    failure.provisionJournal = finalJournal;
    try {
      failure.rollbackEvidence = await rollbackFullControlPlane({
        plan, token, apiEmail, globalApiKey, accessToken, journal: finalJournal, fetchImpl,
        ...(sleepImpl ? { sleepImpl } : {}),
        ...(confirmationDelaysMs ? { confirmationDelaysMs } : {}),
      });
    } catch (rollbackError) {
      failure.rollbackFailure = rollbackError instanceof Error
        ? rollbackError.message : "Cloudflare full control-plane rollback failed.";
    }
    throw failure;
  }
}

async function rollbackAccess(client, plan, journal, deleted) {
  const policy = journal.access.policy;
  if (policy?.created) {
    const application = await client.request("GET",
      `/accounts/${plan.accountId}/access/apps/${policy.applicationId}`, {
        operation: "rollback-access-policy-application-identity",
      });
    const idps = await readAll(client, `/accounts/${plan.accountId}/access/identity_providers`,
      "rollback-access-policy-idps");
    const otp = idps.filter(({ type }) => type === "onetimepin");
    invariant(otp.length === 1,
      "Rollback cannot prove the exact One-Time PIN identity provider for the policy application.");
    exactAccessApplication(application.result, plan,
      exactId(otp[0].id, "Rollback policy One-Time PIN identity provider ID"));
    const current = await client.request("GET",
      `/accounts/${plan.accountId}/access/apps/${policy.applicationId}/policies/${policy.id}`, {
        operation: "rollback-access-policy-identity", allow404: true,
      });
    if (!current.notFound) {
      exactAccessPolicy(current.result, plan);
      await client.request("DELETE",
        `/accounts/${plan.accountId}/access/apps/${policy.applicationId}/policies/${policy.id}`, {
          operation: "rollback-access-policy-delete",
        });
      deleted.accessPolicy = true;
    }
  }
  const application = journal.access.application;
  if (application?.created) {
    const current = await client.request("GET",
      `/accounts/${plan.accountId}/access/apps/${application.id}`, {
        operation: "rollback-access-application-identity", allow404: true,
      });
    if (!current.notFound) {
      const idps = await readAll(client, `/accounts/${plan.accountId}/access/identity_providers`,
        "rollback-access-idps");
      const otp = idps.filter(({ type }) => type === "onetimepin");
      invariant(otp.length === 1, "Rollback cannot prove the exact One-Time PIN identity provider.");
      exactAccessApplication(current.result, plan,
        exactId(otp[0].id, "Rollback One-Time PIN identity provider ID"));
      await client.request("DELETE", `/accounts/${plan.accountId}/access/apps/${application.id}`, {
        operation: "rollback-access-application-delete",
      });
      deleted.accessApplication = true;
    }
  }
}

async function rollbackQueues(client, plan, journal, deleted) {
  for (const item of [...journal.queues].reverse()) {
    invariant(item?.createAttempted === true
      && typeof item.created === "boolean"
      && plan.queues.some(({ name }) => name === item.name),
      "Rollback Queue journal identity is invalid.");
    if (!item.created) continue;
    const current = await client.request("GET",
      `/accounts/${plan.accountId}/queues/${item.id}`, {
        operation: `rollback-queue-identity:${item.name}`, allow404: true,
      });
    if (current.notFound) continue;
    exactQueue(current.result, item.name);
    await client.request("DELETE", `/accounts/${plan.accountId}/queues/${item.id}`, {
      operation: `rollback-queue-delete:${item.name}`,
    });
    deleted.queues.push(item.name);
  }
}

async function rollbackMutationSnapshot({ current, snapshot, restore, label }) {
  const digest = sha256(canonicalJson(current));
  if (digest === snapshot.previousDigest) return "exact-prior-existing";
  invariant(digest === snapshot.desiredDigest,
    `${label} changed after provision; refusing an unsafe rollback.`);
  await restore(snapshot.previous);
  return "exact-prior-restored";
}

async function rollbackR2(client, plan, journal, deleted, restored) {
  for (const item of [...journal.r2].reverse()) {
    const definition = plan.r2.find(({ name }) => name === item.name);
    invariant(definition, "Rollback R2 journal identity is invalid.");
    const headers = { "cf-r2-jurisdiction": "eu" };
    const base = `/accounts/${plan.accountId}/r2/buckets/${encodeURIComponent(item.name)}`;
    if (item.created) {
      const current = await client.request("GET", base, {
        operation: `rollback-r2-identity:${item.name}`, headers, allow404: true,
      });
      if (!current.notFound) {
        exactR2Bucket(current.result, definition);
        await client.request("DELETE", base, {
          operation: `rollback-r2-delete:${item.name}`, headers,
        });
        deleted.r2.push(item.name);
      }
      continue;
    }
    if (item.objectLock) {
      const current = await client.request("GET", `${base}/lock`, {
        operation: `rollback-r2-lock-identity:${item.name}`, headers,
      });
      const rules = exactLockRules(current.result, definition);
      restored.r2.push({
        name: item.name,
        authority: "object-lock",
        status: await rollbackMutationSnapshot({
          current: rules,
          snapshot: item.objectLock,
          label: `${item.name} object lock`,
          restore: (previous) => putLockRules(client, plan, definition, previous,
            `rollback-r2-lock:${item.name}`),
        }),
      });
    }
    for (const custom of [...item.customDomains].reverse()) {
      const current = await client.request("GET",
        `${base}/domains/custom/${encodeURIComponent(custom.domain)}`, {
          operation: `rollback-r2-custom-domain-identity:${item.name}`, headers,
        });
      const value = {
        enabled: current.result?.enabled,
      };
      invariant(typeof value.enabled === "boolean"
        && exactDnsName(current.result?.domain, `${item.name} custom domain`) === custom.domain,
      `${item.name}: rollback custom-domain state is invalid.`);
      restored.r2.push({
        name: item.name,
        authority: `custom-domain:${custom.domain}`,
        status: await rollbackMutationSnapshot({
          current: value,
          snapshot: custom,
          label: `${item.name} custom domain ${custom.domain}`,
          restore: (previous) => putCustomDomain(client, plan, definition, custom.domain,
            previous.enabled, `rollback-r2-custom-domain:${item.name}`),
        }),
      });
    }
    if (item.managedDomain) {
      const current = await client.request("GET", `${base}/domains/managed`, {
        operation: `rollback-r2-managed-domain-identity:${item.name}`, headers,
      });
      const value = exactManagedDomain(current.result, definition);
      restored.r2.push({
        name: item.name,
        authority: "managed-domain",
        status: await rollbackMutationSnapshot({
          current: value,
          snapshot: item.managedDomain,
          label: `${item.name} managed domain`,
          restore: (previous) => putManagedDomain(client, plan, definition, previous.enabled,
            `rollback-r2-managed-domain:${item.name}`),
        }),
      });
    }
  }
}

async function rollbackD1(client, plan, journal, deleted) {
  if (!journal.d1?.created) return;
  const current = await client.request("GET",
    `/accounts/${plan.accountId}/d1/database/${journal.d1.id}`, {
      operation: "rollback-audit-d1-identity", allow404: true,
    });
  if (current.notFound) return;
  exactD1Database(current.result, plan.d1);
  await client.request("DELETE",
    `/accounts/${plan.accountId}/d1/database/${journal.d1.id}`, {
      operation: "rollback-audit-d1-delete",
    });
  deleted.d1 = true;
}

export async function rollbackFullControlPlane({
  plan,
  token,
  apiEmail,
  globalApiKey,
  accessToken,
  journal: rawJournal,
  fetchImpl = globalThis.fetch,
}) {
  const journal = exactJournal(rawJournal, plan);
  const client = createCloudflareClient({ token, apiEmail, globalApiKey, fetchImpl });
  const accessClient = accessToken
    ? createCloudflareClient({ token: accessToken, fetchImpl })
    : client;
  const deleted = {
    accessPolicy: false,
    accessApplication: false,
    queues: [],
    r2: [],
    d1: false,
    externalPrivateAiPrerequisites: false,
  };
  const restored = { r2: [] };
  await rollbackAccess(accessClient, plan, journal, deleted);
  await rollbackQueues(client, plan, journal, deleted);
  await rollbackR2(client, plan, journal, deleted, restored);
  await rollbackD1(client, plan, journal, deleted);
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-rollback",
    result: "pass",
    planDigest: plan.planDigest,
    journalDigest: journal.journalDigest,
    deleted,
    restored,
    preservedAuthorities: [...plan.excludedAuthorities],
    api: {
      methods: [...new Set([
        ...client.audit,
        ...(accessClient === client ? [] : accessClient.audit),
      ].map(({ method }) => method))].sort(),
      requestCount: client.audit.length + (accessClient === client ? 0 : accessClient.audit.length),
    },
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function checkFullControlPlane({
  plan,
  token,
  apiEmail,
  globalApiKey,
  accessToken,
  fetchImpl = globalThis.fetch,
}) {
  const state = await readFullControlPlaneState({
    plan, token, apiEmail, globalApiKey, accessToken, fetchImpl,
  });
  const preflight = fullControlPlanePreflightEvidence(state);
  invariant(preflight.result === "pass", "Cloudflare full control-plane is not exact and active.");
  return Object.freeze({
    ...preflight,
    kind: "azylgo-cloudflare-full-control-plane-check",
    outputs: {
      AZYLGO_CORE_D1_ID: state.applicationD1.id,
      AZYLGO_AUDIT_D1_ID: state.d1.id,
      AZYLGO_SECRETS_STORE_ID: plan.prerequisitePlan.secretsStoreId,
      AZYLGO_ACCESS_APPLICATION_AUD: state.access.application.aud,
      AZYLGO_ACCESS_TEAM_DOMAIN: state.access.organization.authDomain,
      AZYLGO_CLOUDFLARE_ZONE_ID: state.dns.zoneId,
      queueIds: Object.fromEntries(state.queues.map(({ name, id }) => [name, id])),
    },
    manualOrHistoricalAttestations: [
      "d1RestoreDrillPassed",
      "emailSenderVerified",
      "workerBindingsResolvedAfterDeployment",
    ],
  });
}

function parseArgs(args) {
  invariant(args.length >= 1, "Cloudflare full control-plane action is required.");
  const action = args[0];
  invariant(["plan", "preflight", "provision", "check", "drill", "rollback"].includes(action),
    "Cloudflare full control-plane action is invalid.");
  const values = {};
  const allowed = new Set([
    "--gcp-dns-authorization", "--confirm", "--evidence-out", "--journal", "--journal-out",
    "--run-id",
  ]);
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    invariant(allowed.has(flag) && value && !value.startsWith("--"),
      "Cloudflare full control-plane arguments are invalid.");
    invariant(values[flag] === undefined, `${flag} was provided more than once.`);
    values[flag] = value;
  }
  invariant(values["--gcp-dns-authorization"], "--gcp-dns-authorization is required.");
  invariant(values["--evidence-out"], "--evidence-out is required.");
  if (["provision", "drill"].includes(action)) {
    invariant(values["--confirm"] && values["--run-id"],
      `${action} requires --confirm and --run-id.`);
  }
  if (action === "provision") {
    invariant(values["--journal-out"], "provision requires --journal-out.");
  }
  if (action === "rollback") {
    invariant(values["--confirm"] && values["--journal"],
      "rollback requires --confirm and --journal.");
  }
  return { action, values };
}

async function writeNewEvidence(filePath, value, forbiddenValues = []) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  invariant(!serialized.includes("\"protectedIdentity\"")
    && !serialized.includes("\"rawCloudflarePayload\""),
  "Refusing to write sensitive Cloudflare evidence fields.");
  for (const forbidden of forbiddenValues) {
    if (typeof forbidden === "string" && forbidden.length) {
      invariant(!serialized.includes(forbidden),
        "Refusing to write a protected Cloudflare value into evidence.");
    }
  }
  await writeFile(path.resolve(filePath), serialized, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

async function writeJournalCheckpoint(filePath, value, forbiddenValues = []) {
  const resolved = path.resolve(filePath);
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  for (const forbidden of forbiddenValues) {
    if (typeof forbidden === "string" && forbidden.length) {
      invariant(!serialized.includes(forbidden),
        "Refusing to write a protected Cloudflare value into the rollback journal.");
    }
  }
  try {
    const stat = await lstat(resolved);
    invariant(stat.isFile() && !stat.isSymbolicLink(),
      "Cloudflare rollback journal checkpoint target is not one regular file.");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await writeFile(resolved, serialized, { encoding: "utf8", flag: "w", mode: 0o600 });
}

async function readExactJournal(filePath, plan) {
  return exactJournal(JSON.parse(await readFile(path.resolve(filePath), "utf8")), plan);
}

export async function main(
  args = process.argv.slice(2),
  { environment = process.env, fetchImpl = globalThis.fetch } = {},
) {
  const { action, values } = parseArgs(args);
  const { plan } = await loadFullControlPlaneInputs({
    applicationD1Id: environment.AZYLGO_CORE_D1_ID,
    secretsStoreId: environment.AZYLGO_SECRETS_STORE_ID,
    protectedIdentity: environment.AZYLGO_STAFF_ACCESS_EMAIL,
    gcpDnsAuthorizationPath: values["--gcp-dns-authorization"],
  });
  const auth = {
    token: environment.CLOUDFLARE_API_TOKEN,
    apiEmail: environment.CLOUDFLARE_EMAIL_SENDING_API_EMAIL,
    globalApiKey: environment.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY,
  };
  const accessAuth = {
    accessToken: environment.CLOUDFLARE_ACCESS_API_TOKEN,
  };
  const forbiddenAuthValues = [
    auth.token,
    auth.apiEmail,
    typeof auth.apiEmail === "string" ? auth.apiEmail.trim().toLowerCase() : "",
    auth.globalApiKey,
    accessAuth.accessToken,
  ];
  let evidence;
  let journal = null;
  if (action === "plan") {
    evidence = fullControlPlanePlanEvidence(plan);
  } else if (action === "preflight") {
    evidence = fullControlPlanePreflightEvidence(await readFullControlPlaneState({
      plan, ...auth, ...accessAuth, fetchImpl,
    }));
  } else if (action === "provision") {
    const forbiddenJournalValues = [
      plan.access.policy.protectedIdentity,
      ...forbiddenAuthValues,
    ];
    const result = await provisionFullControlPlane({
      plan,
      ...auth,
      ...accessAuth,
      confirmationDigest: values["--confirm"],
      runId: values["--run-id"],
      fetchImpl,
      journalCheckpoint: (currentJournal) => writeJournalCheckpoint(
        values["--journal-out"],
        currentJournal,
        forbiddenJournalValues,
      ),
    });
    evidence = result.evidence;
    journal = result.journal;
  } else if (action === "check") {
    evidence = await checkFullControlPlane({
      plan, ...auth, ...accessAuth, fetchImpl,
    });
  } else if (action === "drill") {
    invariant(values["--confirm"] === plan.planDigest,
      "D1 restore drill confirmation does not match the exact plan digest.");
    evidence = await runD1RestoreDrill({
      plan,
      ...auth,
      runId: values["--run-id"],
      fetchImpl,
    });
  } else {
    const currentJournal = await readExactJournal(values["--journal"], plan);
    invariant(values["--confirm"] === currentJournal.journalDigest,
      "Rollback confirmation does not match the exact journal digest.");
    evidence = await rollbackFullControlPlane({
      plan,
      ...auth,
      ...accessAuth,
      journal: currentJournal,
      fetchImpl,
    });
  }
  const forbiddenEvidenceValues = [
    plan.access.policy.protectedIdentity,
    ...forbiddenAuthValues,
  ];
  await writeNewEvidence(values["--evidence-out"], evidence, forbiddenEvidenceValues);
  if (journal) {
    await writeJournalCheckpoint(values["--journal-out"], journal, forbiddenEvidenceValues);
  }
  console.log(JSON.stringify({
    ok: evidence.result === "pass" || evidence.result === "ready-to-provision",
    action,
    result: evidence.result,
    planDigest: plan.planDigest,
    evidenceWritten: true,
    journalWritten: Boolean(journal),
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawCloudflarePayloadRecorded: false,
  }));
  if (!["pass", "ready-to-provision"].includes(evidence.result)) process.exitCode = 1;
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      rollback: error?.rollbackEvidence?.result ?? "not-available",
      rollbackFailure: error?.rollbackFailure ?? null,
      d1RestoreDrill: error?.d1RestoreDrill ?? null,
      sensitiveValuesRecorded: false,
      protectedIdentityPlaintextRecorded: false,
      rawCloudflarePayloadRecorded: false,
    }));
    process.exitCode = 1;
  });
}

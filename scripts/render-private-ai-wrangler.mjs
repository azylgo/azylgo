#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { observeWranglerRunner } from "./wrangler-runner-diagnostics.mjs";

const GIT_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ACCOUNT_ID = /^[a-f0-9]{32}$/;
const SERVICE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const STORE_ID = /^[a-f0-9]{32}$/;
const VERSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const RESOURCE_ID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i;
const PRIVATE_IPV4 = /^(?:10\.(?:\d{1,3}\.){2}\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;
const WORKER_NAME = "azylgo-private-ai-eu";
const PROFILE_ID = "gcp-cloud-run-europe-west4-split-l4-v1";
const PRIVATE_AI_APPLICATION_PROFILE = "S1-sealed-document-analysis";
const ORIGIN_HOSTNAME = "private-ai-origin.azylgo.pl";
const DEPLOY_CONFIRMATION = "DEPLOY_PRIVATE_AI_CLOUDFLARE_WORKER";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const MAX_API_PAGES = 100;
const API_PAGE_SIZE = 50;
export const PRIVATE_AI_COLD_START_SMOKE_TIMEOUT_MS = 8 * 60_000;
export const PRIVATE_AI_SMOKE_REQUEST_TIMEOUT_MS = 95_000;
const ACTIVATION_EVIDENCE_KEYS = Object.freeze([
  "licenseReviewDigest",
  "sbomDigest",
  "containerSignatureDigest",
  "syntheticEvalDigest",
  "noEgressTestDigest",
  "recoveryExerciseDigest",
  "dpiaApprovalDigest",
  "independentReviewDigest",
]);
const REQUIRED_MODELS = Object.freeze([
  ["ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6"],
  ["document-translation", "google/madlad400-3b-mt"],
  ["multilingual-retrieval", "BAAI/bge-m3"],
  ["structured-reasoning", "openai/gpt-oss-20b"],
  ["grounded-drafting", "openai/gpt-oss-20b"],
]);

function fail(code) {
  throw new Error(code);
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${canonicalJson(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256Canonical(value) {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

function exactKeys(value, expected) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...expected].sort());
}

function add(blockers, condition, code) {
  if (condition) blockers.push(code);
}

function validateTemplate(template) {
  if (template?.name !== WORKER_NAME
    || template.main !== "../../worker/model-eval-entry.ts"
    || template.compatibility_date !== "2026-09-01"
    || !Array.isArray(template.compatibility_flags)
    || canonicalJson(template.compatibility_flags) !== canonicalJson(["nodejs_compat"])
    || template.workers_dev !== false
    || template.preview_urls !== false
    || !exactKeys(template.vars, [
      "PRIVATE_AI_MODE",
      "PRIVATE_AI_PROVIDER",
      "PRIVATE_AI_RUNTIME_HOST",
      "PRIVATE_AI_RUNTIME_HTTPS_PORT",
      "PRIVATE_AI_VPC_TLS_MODE",
      "PRIVATE_AI_MAX_CIPHERTEXT_BYTES",
      "PRIVATE_AI_RELEASE_STATE",
      "PRIVATE_AI_PROFILE_STATE",
      "PRIVATE_AI_SOURCE_SHA",
      "PRIVATE_AI_MANIFEST_SHA256",
      "PRIVATE_AI_BOUNDARY_SHA256",
      "PRIVATE_AI_PROFILE_SHA256",
      "PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256",
      "PRIVATE_AI_RELEASE_TAG",
    ])
    || template.vars.PRIVATE_AI_MODE !== "inference-only"
    || template.vars.PRIVATE_AI_PROVIDER !== "self-hosted-eu"
    || template.vars.PRIVATE_AI_RUNTIME_HOST !== ORIGIN_HOSTNAME
    || template.vars.PRIVATE_AI_RUNTIME_HTTPS_PORT !== "8443"
    || template.vars.PRIVATE_AI_VPC_TLS_MODE !== "verify_full"
    || template.vars.PRIVATE_AI_MAX_CIPHERTEXT_BYTES !== "201326592"
    || canonicalJson(template.version_metadata) !== canonicalJson({ binding: "CF_VERSION_METADATA" })
    || canonicalJson(template.vpc_services) !== canonicalJson([
      { binding: "PRIVATE_AI_RUNTIME", service_id: "__PRIVATE_AI_VPC_SERVICE_ID__" },
    ])
    || canonicalJson(template.secrets_store_secrets) !== canonicalJson([{
      binding: "PRIVATE_AI_TUNNEL_HMAC_SECRET",
      store_id: "__SECRETS_STORE_ID__",
      secret_name: "azylgo-private-ai-tunnel-hmac",
    }])) {
    fail("PRIVATE_AI_WRANGLER_TEMPLATE_INVALID");
  }
  for (const forbidden of [
    "ai", "assets", "containers", "d1_databases", "durable_objects", "hyperdrive",
    "images", "queues", "r2_buckets", "routes", "services", "triggers", "workflows",
  ]) {
    if (Object.hasOwn(template, forbidden)) fail(`PRIVATE_AI_WRANGLER_FORBIDDEN_BINDING:${forbidden}`);
  }
  return template;
}

function activationBlockers(manifest, boundary, profile) {
  const blockers = [];
  add(blockers, manifest?.schemaVersion !== "azylgo.private-ai.manifest.v1", "MANIFEST_SCHEMA_INVALID");
  add(blockers, manifest?.status !== "production-active", "MANIFEST_NOT_PRODUCTION_ACTIVE");
  add(blockers, manifest?.activation?.allowed !== true, "MANIFEST_ACTIVATION_NOT_ALLOWED");
  add(blockers, !Array.isArray(manifest?.activation?.blockers)
    || manifest.activation.blockers.length !== 0, "MANIFEST_ACTIVATION_BLOCKERS_REMAIN");
  const evidence = manifest?.activation?.evidence;
  add(blockers, !exactKeys(evidence, ACTIVATION_EVIDENCE_KEYS), "MANIFEST_ACTIVATION_EVIDENCE_SCHEMA_INVALID");
  for (const key of ACTIVATION_EVIDENCE_KEYS) {
    add(blockers, !SHA256.test(evidence?.[key] ?? ""), `MANIFEST_ACTIVATION_EVIDENCE_INVALID:${key}`);
  }
  add(blockers, manifest?.dataBoundary?.hosting !== "self-hosted-eu-private-network"
    || manifest?.dataBoundary?.publicInbound !== false
    || manifest?.dataBoundary?.runtimeEgress !== "deny-all"
    || canonicalJson(manifest?.dataBoundary?.hostedAiProvidersAllowedForDossierContent) !== "[]",
  "MANIFEST_DATA_BOUNDARY_INVALID");
  add(blockers, manifest?.trainingPolicy?.currentMode !== "inference-only"
    || manifest?.trainingPolicy?.runtimeTrainingAllowed !== false
    || manifest?.trainingPolicy?.dossierContentMayBecomeTrainingData !== false,
  "MANIFEST_TRAINING_POLICY_INVALID");
  add(blockers, manifest?.deploymentProfile?.profileId !== PROFILE_ID
    || manifest?.deploymentProfile?.platform !== "gcp-cloud-run"
    || manifest?.deploymentProfile?.region !== "europe-west4"
    || manifest?.deploymentProfile?.ingress !== "internal"
    || manifest?.deploymentProfile?.defaultUrlEnabled !== false
    || !SHA256.test(manifest?.deploymentProfile?.evidenceDigest ?? ""),
  "MANIFEST_DEPLOYMENT_PROFILE_INVALID");

  const models = Array.isArray(manifest?.models) ? manifest.models : [];
  add(blockers, models.length !== REQUIRED_MODELS.length, "MANIFEST_MODEL_SET_INVALID");
  for (let index = 0; index < REQUIRED_MODELS.length; index += 1) {
    const [role, modelId] = REQUIRED_MODELS[index];
    const model = models[index];
    add(blockers, model?.role !== role || model?.modelId !== modelId
      || !/^[a-f0-9]{40,64}$/.test(model?.artifact?.revision ?? "")
      || !SHA256.test(model?.artifact?.sha256 ?? "")
      || typeof model?.runtime?.version !== "string" || model.runtime.version.length < 1
      || typeof model?.runtime?.executionDevice !== "string"
      || !Number.isSafeInteger(model?.runtime?.gpuResidentMiB),
    `MANIFEST_MODEL_INVALID:${role}`);
  }

  add(blockers, boundary?.schemaVersion !== 1
    || boundary?.releaseMode !== "inference-only"
    || boundary?.trainingAllowed !== false
    || boundary?.deploymentReady !== true
    || boundary?.runtime?.jurisdiction !== "eu"
    || boundary?.runtime?.egress !== "default-deny"
    || boundary?.runtime?.state !== "provisioned"
    || boundary?.dataPolicy?.externalAiAllowed !== false
    || boundary?.dataPolicy?.realDossierEvaluationAllowed !== true
    || boundary?.dataPolicy?.privateAiApplicationProfile !== PRIVATE_AI_APPLICATION_PROFILE
    || !SHA256.test(boundary?.dataPolicy?.governanceApprovalSha256 ?? "")
    || !SHA256.test(boundary?.dataPolicy?.privacyPolicySha256 ?? "")
    || boundary?.dataPolicy?.syntheticEvaluationRequired !== true
    || !Array.isArray(boundary?.blockingGates)
    || boundary.blockingGates.length !== 0,
  "CLOUDFLARE_BOUNDARY_NOT_READY");
  const boundaryModels = Array.isArray(boundary?.models) ? boundary.models : [];
  add(blockers, boundaryModels.length !== models.length, "CLOUDFLARE_BOUNDARY_MODEL_SET_INVALID");
  for (let index = 0; index < Math.min(boundaryModels.length, models.length); index += 1) {
    add(blockers, boundaryModels[index]?.id !== models[index]?.modelId
      || boundaryModels[index]?.upstreamRevision !== models[index]?.artifact?.revision
      || boundaryModels[index]?.artifactDigest !== models[index]?.artifact?.sha256,
    `CLOUDFLARE_BOUNDARY_MODEL_MISMATCH:${index}`);
  }

  add(blockers, profile?.schemaVersion !== "azylgo.private-ai.deployment-profile.v1"
    || profile?.profileId !== PROFILE_ID
    || profile?.status !== "release-approved"
    || profile?.region !== "europe-west4"
    || profile?.network?.publicInbound !== false
    || profile?.network?.originHostname !== ORIGIN_HOSTNAME
    || profile?.network?.originHttpsPort !== 8443
    || profile?.network?.originTlsVerification !== "verify_full"
    || profile?.network?.runtimeEgress !== "all-traffic-through-private-vpc-with-deny-default"
    || profile?.storage?.plaintextPersistentStorageAllowed !== false
    || profile?.activation?.allowed !== true
    || !Array.isArray(profile?.activation?.blockers)
    || profile.activation.blockers.length !== 0,
  "DEPLOYMENT_PROFILE_NOT_RELEASE_APPROVED");
  add(blockers, manifest?.deploymentProfile?.profileId !== profile?.profileId,
    "MANIFEST_PROFILE_ID_MISMATCH");
  return [...new Set(blockers)].sort();
}

export function buildPrivateAiWorkerPlan({
  template,
  manifest,
  boundary,
  profile,
  sourceSha,
  vpcServiceId,
  secretsStoreId,
}) {
  validateTemplate(template);
  if (!GIT_SHA.test(sourceSha ?? "")) fail("PRIVATE_AI_SOURCE_SHA_INVALID");
  if (!SERVICE_ID.test(vpcServiceId ?? "")) fail("PRIVATE_AI_VPC_SERVICE_ID_INVALID");
  if (!STORE_ID.test(secretsStoreId ?? "")) fail("PRIVATE_AI_SECRETS_STORE_ID_INVALID");
  const blockers = activationBlockers(manifest, boundary, profile);
  const content = {
    schemaVersion: "azylgo.private-ai.cloudflare-worker-plan.v1",
    workerName: WORKER_NAME,
    sourceSha,
    vpcServiceId,
    secretsStoreId,
    manifestSha256: sha256Canonical(manifest),
    boundarySha256: sha256Canonical(boundary),
    profileSha256: sha256Canonical(profile),
    activationEvidenceSha256: sha256Canonical(manifest?.activation?.evidence ?? null),
    templateSha256: sha256Canonical(template),
    routeFree: true,
    workersDevDisabled: true,
    previewUrlsDisabled: true,
    vpcTlsVerification: "verify_full",
    activationEligible: blockers.length === 0,
    blockers,
  };
  return Object.freeze({ ...content, planDigest: sha256Canonical(content) });
}

export function renderPrivateAiWrangler({
  template,
  plan,
  confirmPlanDigest,
  confirmSourceSha,
  confirmManifestSha256,
  confirmBoundarySha256,
  confirmProfileSha256,
  confirmPhrase,
}) {
  validateTemplate(template);
  if (plan?.activationEligible !== true || !Array.isArray(plan?.blockers) || plan.blockers.length !== 0) {
    fail("PRIVATE_AI_ACTIVATION_BLOCKED");
  }
  const confirmations = [
    [confirmPlanDigest, plan.planDigest, "PRIVATE_AI_PLAN_DIGEST_MISMATCH"],
    [confirmSourceSha, plan.sourceSha, "PRIVATE_AI_SOURCE_SHA_MISMATCH"],
    [confirmManifestSha256, plan.manifestSha256, "PRIVATE_AI_MANIFEST_SHA256_MISMATCH"],
    [confirmBoundarySha256, plan.boundarySha256, "PRIVATE_AI_BOUNDARY_SHA256_MISMATCH"],
    [confirmProfileSha256, plan.profileSha256, "PRIVATE_AI_PROFILE_SHA256_MISMATCH"],
    [confirmPhrase, DEPLOY_CONFIRMATION, "PRIVATE_AI_DEPLOY_CONFIRMATION_MISMATCH"],
  ];
  for (const [actual, expected, code] of confirmations) {
    if (actual !== expected) fail(code);
  }
  const config = structuredClone(template);
  Object.assign(config.vars, {
    PRIVATE_AI_RELEASE_STATE: "production-active",
    PRIVATE_AI_PROFILE_STATE: "release-approved",
    PRIVATE_AI_SOURCE_SHA: plan.sourceSha,
    PRIVATE_AI_MANIFEST_SHA256: plan.manifestSha256,
    PRIVATE_AI_BOUNDARY_SHA256: plan.boundarySha256,
    PRIVATE_AI_PROFILE_SHA256: plan.profileSha256,
    PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256: plan.activationEvidenceSha256,
    PRIVATE_AI_RELEASE_TAG: `private-ai-${plan.sourceSha}`,
  });
  config.vpc_services = [{ binding: "PRIVATE_AI_RUNTIME", service_id: plan.vpcServiceId }];
  config.secrets_store_secrets = [{
    binding: "PRIVATE_AI_TUNNEL_HMAC_SECRET",
    store_id: plan.secretsStoreId,
    secret_name: "azylgo-private-ai-tunnel-hmac",
  }];
  if (canonicalJson(config).includes("__PRIVATE_AI_") || canonicalJson(config).includes("__SECRETS_")) {
    fail("PRIVATE_AI_WRANGLER_PLACEHOLDER_REMAINS");
  }
  return config;
}

function isPrivateIpv4(value) {
  if (!PRIVATE_IPV4.test(value ?? "")) return false;
  return value.split(".").map(Number).every((octet) => octet >= 0 && octet <= 255);
}

export function verifyPrivateAiVpcService(service, expectedServiceId) {
  if (!SERVICE_ID.test(expectedServiceId ?? "")
    || service?.service_id !== expectedServiceId
    || service?.name !== "azylgo-private-ai-runtime"
    || service?.type !== "http"
    || service?.https_port !== 8443
    || !(service?.http_port === null || service?.http_port === undefined)
    || canonicalJson(service?.tls_settings) !== canonicalJson({ cert_verification_mode: "verify_full" })
    || !isPrivateIpv4(service?.host?.ipv4)
    || !SERVICE_ID.test(service?.host?.network?.tunnel_id ?? "")
    || !Object.hasOwn(service?.host ?? {}, "ipv4")
    || !Object.hasOwn(service?.host ?? {}, "network")
    || !Object.keys(service?.host ?? {}).every((key) =>
      ["hostname", "ipv4", "ipv6", "network", "resolver_network"].includes(key))
    || service?.host?.hostname != null
    || service?.host?.ipv6 != null
    || service?.host?.resolver_network != null
    || !exactKeys(service?.host?.network, ["tunnel_id"])) {
    fail("PRIVATE_AI_LIVE_VPC_SERVICE_INVALID");
  }
  return Object.freeze({ serviceId: expectedServiceId, tls: "verify_full", httpsPort: 8443 });
}

async function readBoundedJson(response, maximumBytes = 64 * 1024) {
  const declaredRaw = response.headers.get("content-length");
  if (declaredRaw !== null && (!/^\d{1,8}$/.test(declaredRaw) || Number(declaredRaw) > maximumBytes)) {
    fail("PRIVATE_AI_CLOUDFLARE_RESPONSE_TOO_LARGE");
  }
  if (!response.body) fail("PRIVATE_AI_CLOUDFLARE_RESPONSE_MISSING");
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximumBytes) {
      await reader.cancel();
      fail("PRIVATE_AI_CLOUDFLARE_RESPONSE_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    fail("PRIVATE_AI_CLOUDFLARE_RESPONSE_INVALID");
  } finally {
    bytes.fill(0);
  }
}

export async function verifyLivePrivateAiVpcService({
  accountId,
  serviceId,
  token,
  fetcher = fetch,
}) {
  if (!ACCOUNT_ID.test(accountId ?? "")) fail("CLOUDFLARE_ACCOUNT_ID_INVALID");
  if (!SERVICE_ID.test(serviceId ?? "")) fail("PRIVATE_AI_VPC_SERVICE_ID_INVALID");
  if (typeof token !== "string" || token.length < 20 || token.length > 2048) {
    fail("CLOUDFLARE_API_TOKEN_UNAVAILABLE");
  }
  const response = await fetcher(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/connectivity/directory/services/${serviceId}`,
    {
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) fail(`PRIVATE_AI_VPC_LOOKUP_HTTP_${response.status}`);
  const envelope = await readBoundedJson(response);
  if (envelope?.success !== true || canonicalJson(envelope?.errors) !== "[]") {
    fail("PRIVATE_AI_VPC_LOOKUP_FAILED");
  }
  return verifyPrivateAiVpcService(envelope.result, serviceId);
}

function requireCloudflareCredentials(accountId, token) {
  if (!ACCOUNT_ID.test(accountId ?? "")) fail("CLOUDFLARE_ACCOUNT_ID_INVALID");
  if (typeof token !== "string" || token.length < 20 || token.length > 2048) {
    fail("CLOUDFLARE_API_TOKEN_UNAVAILABLE");
  }
}

async function discardBody(response) {
  if (response.body) await response.body.cancel();
}

async function cloudflareApiRequest({
  accountId,
  token,
  path,
  method = "GET",
  body,
  allowNotFound = false,
  fetcher = fetch,
}) {
  requireCloudflareCredentials(accountId, token);
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\\")) {
    fail("PRIVATE_AI_CLOUDFLARE_API_PATH_INVALID");
  }
  const headers = { authorization: `Bearer ${token}` };
  const init = {
    method,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await fetcher(`${CLOUDFLARE_API}${path}`, init);
  if (allowNotFound && response.status === 404) {
    await discardBody(response);
    return null;
  }
  if (!response.ok) {
    await discardBody(response);
    fail(`PRIVATE_AI_CLOUDFLARE_API_HTTP_${response.status}`);
  }
  const envelope = await readBoundedJson(response, 256 * 1024);
  if (envelope?.success !== true || !Object.hasOwn(envelope, "result")
    || (envelope.errors != null && (!Array.isArray(envelope.errors) || envelope.errors.length !== 0))) {
    const operation = path.includes("/deployments") ? "DEPLOYMENTS"
      : path.includes("/workers/domains") ? "DOMAINS"
        : path.includes("/workers/routes") ? "ROUTES" : path.startsWith("/zones?") ? "ZONES" : "OTHER";
    const codes = Array.isArray(envelope?.errors)
      ? envelope.errors.map((error) => error.code).filter(Number.isInteger).join("_") : "";
    const errorsKind = envelope?.errors == null ? "NULL_OR_ABSENT"
      : Array.isArray(envelope.errors) ? "ARRAY" : "OTHER";
    fail(`PRIVATE_AI_CLOUDFLARE_API_FAILED_${operation}_SUCCESS_${envelope?.success === true ? "TRUE" : "ABSENT_OR_FALSE"}_RESULT_${Object.hasOwn(envelope ?? {}, "result") ? "YES" : "NO"}_ERRORS_${errorsKind}_CODES_${codes || "NONE"}`);
  }
  return envelope;
}

async function paginatedCloudflareArray(input, path, code) {
  const output = [];
  for (let page = 1; page <= MAX_API_PAGES; page += 1) {
    const url = new URL(path, CLOUDFLARE_API);
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", String(API_PAGE_SIZE));
    const envelope = await cloudflareApiRequest({
      ...input,
      path: `${url.pathname}${url.search}`,
    });
    if (!Array.isArray(envelope?.result)) fail(code);
    output.push(...envelope.result);
    const info = envelope.result_info;
    if (info !== undefined) {
      if (!Number.isSafeInteger(info?.page) || info.page !== page
        || !Number.isSafeInteger(info?.total_pages) || info.total_pages < page
        || info.total_pages > MAX_API_PAGES
        || !Number.isSafeInteger(info?.total_count) || info.total_count < output.length) {
        fail("PRIVATE_AI_CLOUDFLARE_PAGINATION_INVALID");
      }
      if (page === info.total_pages) {
        if (output.length !== info.total_count) fail("PRIVATE_AI_CLOUDFLARE_PAGINATION_DRIFT");
        return output;
      }
    } else if (envelope.result.length < API_PAGE_SIZE) {
      return output;
    } else {
      fail("PRIVATE_AI_CLOUDFLARE_PAGINATION_UNPROVEN");
    }
  }
  fail("PRIVATE_AI_CLOUDFLARE_PAGINATION_LIMIT");
}

// Workers domain/route inventories use SinglePage in Cloudflare's current SDK.
async function singlePageCloudflareArray(input, path, code) {
  const envelope = await cloudflareApiRequest({ ...input, path });
  if (!Array.isArray(envelope.result)) fail(code);
  const info = envelope.result_info;
  if (info != null) {
    if (typeof info !== "object" || Array.isArray(info)) fail(code);
    for (const key of ["count", "total_count"]) {
      if (info[key] !== undefined && info[key] !== envelope.result.length) fail(code);
    }
    if ((info.page !== undefined && info.page !== 1)
      || (info.total_pages !== undefined && (!Number.isSafeInteger(info.total_pages)
        || info.total_pages < 0 || info.total_pages > 1))) fail(code);
  }
  return envelope.result;
}

function normalizeDeployment(value) {
  if (!VERSION_ID.test(value?.id ?? "") || value.strategy !== "percentage"
    || !Array.isArray(value.versions) || value.versions.length < 1 || value.versions.length > 2) {
    fail("PRIVATE_AI_DEPLOYMENT_INVALID");
  }
  const versions = value.versions.map((item) => {
    if (!VERSION_ID.test(item?.version_id ?? "") || typeof item?.percentage !== "number"
      || !Number.isFinite(item.percentage) || item.percentage < 0.01 || item.percentage > 100) {
      fail("PRIVATE_AI_DEPLOYMENT_VERSION_INVALID");
    }
    return { versionId: item.version_id.toLowerCase(), percentage: item.percentage };
  }).sort((left, right) => left.versionId.localeCompare(right.versionId));
  if (new Set(versions.map((item) => item.versionId)).size !== versions.length
    || Math.abs(versions.reduce((sum, item) => sum + item.percentage, 0) - 100) > 0.000001) {
    fail("PRIVATE_AI_DEPLOYMENT_PERCENTAGE_INVALID");
  }
  return Object.freeze({ id: value.id.toLowerCase(), versions });
}

async function currentDeployment(input) {
  const envelope = await cloudflareApiRequest({
    ...input,
    path: `/accounts/${input.accountId}/workers/scripts/${WORKER_NAME}/deployments`,
    allowNotFound: true,
  });
  if (envelope === null) return { scriptExists: false, deployment: null };
  const deployments = envelope?.result?.deployments;
  if (!Array.isArray(deployments) || deployments.length === 0) {
    fail("PRIVATE_AI_ACTIVE_DEPLOYMENT_MISSING");
  }
  // Cloudflare documents deployments[0] as the active deployment.
  return { scriptExists: true, deployment: normalizeDeployment(deployments[0]) };
}

async function listAccountZones(input) {
  const zones = await paginatedCloudflareArray(
    input,
    `/zones?account.id=${input.accountId}`,
    "PRIVATE_AI_ZONE_INVENTORY_INVALID",
  );
  if (!zones.some((zone) => zone?.name === "azylgo.pl")) fail("PRIVATE_AI_PRODUCTION_ZONE_NOT_VISIBLE");
  const ids = zones.map((zone) => {
    if (!ACCOUNT_ID.test(zone?.id ?? "") || zone?.account?.id !== input.accountId) {
      fail("PRIVATE_AI_ZONE_INVENTORY_INVALID");
    }
    return zone.id.toLowerCase();
  }).sort();
  if (new Set(ids).size !== ids.length) fail("PRIVATE_AI_ZONE_INVENTORY_DUPLICATE");
  return ids;
}

async function listWorkerRoutes(input, zoneIds) {
  const matches = [];
  for (const zoneId of zoneIds) {
    const routes = await singlePageCloudflareArray(
      input,
      `/zones/${zoneId}/workers/routes`,
      "PRIVATE_AI_ROUTE_INVENTORY_INVALID",
    );
    for (const route of routes) {
      if (route?.script !== WORKER_NAME) continue;
      if (!RESOURCE_ID.test(route?.id ?? "")) fail("PRIVATE_AI_ROUTE_ID_INVALID");
      matches.push({ zoneId, routeId: route.id.toLowerCase() });
    }
  }
  return matches.sort((left, right) => canonicalJson(left).localeCompare(canonicalJson(right)));
}

async function listWorkerCustomDomains(input) {
  const domains = await singlePageCloudflareArray(
    input,
    `/accounts/${input.accountId}/workers/domains`,
    "PRIVATE_AI_DOMAIN_INVENTORY_INVALID",
  );
  const productionDomains = [];
  for (const domain of domains) {
    if (domain?.service !== WORKER_NAME) continue;
    const environment = domain.environment;
    const production = environment === undefined || environment === null
      || environment === "production";
    if (!production) {
      if (typeof environment !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(environment)) {
        fail("PRIVATE_AI_DOMAIN_ENVIRONMENT_AMBIGUOUS");
      }
      continue;
    }
    if (!RESOURCE_ID.test(domain?.id ?? "")) fail("PRIVATE_AI_DOMAIN_ID_INVALID");
    productionDomains.push({ domainId: domain.id.toLowerCase() });
  }
  return productionDomains.sort((left, right) => left.domainId.localeCompare(right.domainId));
}

async function workerSubdomainState(input, scriptExists) {
  if (!scriptExists) return null;
  const envelope = await cloudflareApiRequest({
    ...input,
    path: `/accounts/${input.accountId}/workers/scripts/${WORKER_NAME}/subdomain`,
  });
  if (typeof envelope?.result?.enabled !== "boolean"
    || typeof envelope?.result?.previews_enabled !== "boolean") {
    fail("PRIVATE_AI_SUBDOMAIN_STATE_INVALID");
  }
  return {
    enabled: envelope.result.enabled,
    previewsEnabled: envelope.result.previews_enabled,
  };
}

function stateContent(value) {
  return {
    workerName: WORKER_NAME,
    scriptExists: value.scriptExists,
    deployment: value.deployment,
    zoneInventorySha256: value.zoneInventorySha256,
    routeRefs: value.routeRefs,
    customDomainRefs: value.customDomainRefs,
    subdomain: value.subdomain,
  };
}

function stateEvidence(value) {
  const content = stateContent(value);
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.cloudflare-live-state.v1",
    ...content,
    stateDigest: sha256Canonical(content),
  });
}

function assertRouteFreeState(state) {
  if (state?.workerName !== WORKER_NAME || !Array.isArray(state?.routeRefs)
    || !Array.isArray(state?.customDomainRefs) || state.routeRefs.length !== 0
    || state.customDomainRefs.length !== 0
    || (state.subdomain !== null
      && (state.subdomain.enabled !== false || state.subdomain.previewsEnabled !== false))) {
    fail("PRIVATE_AI_PUBLIC_SURFACE_DRIFT");
  }
  return state;
}

export function verifyPrivateAiLiveStateDocument(state) {
  if (state?.schemaVersion !== "azylgo.private-ai.cloudflare-live-state.v1"
    || state.workerName !== WORKER_NAME || typeof state.scriptExists !== "boolean"
    || !SHA256.test(state.zoneInventorySha256 ?? "") || !SHA256.test(state.stateDigest ?? "")
    || !Array.isArray(state.routeRefs) || !Array.isArray(state.customDomainRefs)
    || (state.scriptExists && state.deployment === null)
    || (!state.scriptExists && state.deployment !== null)
    || sha256Canonical(stateContent(state)) !== state.stateDigest) {
    fail("PRIVATE_AI_LIVE_STATE_DOCUMENT_INVALID");
  }
  if (state.deployment !== null) normalizeDeployment({
    id: state.deployment.id,
    strategy: "percentage",
    versions: state.deployment.versions.map((item) => ({
      version_id: item.versionId,
      percentage: item.percentage,
    })),
  });
  for (const route of state.routeRefs) {
    if (!ACCOUNT_ID.test(route?.zoneId ?? "") || !RESOURCE_ID.test(route?.routeId ?? "")) {
      fail("PRIVATE_AI_LIVE_STATE_DOCUMENT_INVALID");
    }
  }
  for (const domain of state.customDomainRefs) {
    if (!RESOURCE_ID.test(domain?.domainId ?? "")) fail("PRIVATE_AI_LIVE_STATE_DOCUMENT_INVALID");
  }
  if (state.subdomain !== null && (typeof state.subdomain?.enabled !== "boolean"
    || typeof state.subdomain?.previewsEnabled !== "boolean")) {
    fail("PRIVATE_AI_LIVE_STATE_DOCUMENT_INVALID");
  }
  return state;
}

export async function capturePrivateAiLiveState({
  accountId,
  token,
  routesToken = token,
  fetcher = fetch,
}) {
  const input = { accountId, token, fetcher };
  requireCloudflareCredentials(accountId, token);
  requireCloudflareCredentials(accountId, routesToken);
  const [deploymentState, zoneIds, customDomainRefs] = await Promise.all([
    currentDeployment(input),
    listAccountZones(input),
    listWorkerCustomDomains(input),
  ]);
  const [routeRefs, subdomain] = await Promise.all([
    listWorkerRoutes({ ...input, token: routesToken }, zoneIds),
    workerSubdomainState(input, deploymentState.scriptExists),
  ]);
  return stateEvidence({
    ...deploymentState,
    zoneInventorySha256: sha256Canonical(zoneIds),
    routeRefs,
    customDomainRefs,
    subdomain,
  });
}

export async function enforcePrivateAiRouteFree({
  accountId,
  token,
  phase,
  fetcher = fetch,
}) {
  if (phase !== "predeploy" && phase !== "postdeploy" && phase !== "rollback") {
    fail("PRIVATE_AI_ROUTE_FREE_PHASE_INVALID");
  }
  const input = { accountId, token, fetcher };
  const before = await capturePrivateAiLiveState(input);
  const deletedRouteRefs = [];
  const deletedDomainRefs = [];
  for (const route of before.routeRefs) {
    await cloudflareApiRequest({
      ...input,
      method: "DELETE",
      path: `/zones/${route.zoneId}/workers/routes/${route.routeId}`,
    });
    deletedRouteRefs.push(route);
  }
  for (const domain of before.customDomainRefs) {
    await cloudflareApiRequest({
      ...input,
      method: "DELETE",
      path: `/accounts/${accountId}/workers/domains/${domain.domainId}`,
    });
    deletedDomainRefs.push(domain);
  }
  if (before.scriptExists) {
    await cloudflareApiRequest({
      ...input,
      method: "DELETE",
      path: `/accounts/${accountId}/workers/scripts/${WORKER_NAME}/subdomain`,
    });
  }
  const after = assertRouteFreeState(await capturePrivateAiLiveState(input));
  const mutation = Object.freeze({
    schemaVersion: "azylgo.private-ai.cloudflare-public-surface-mutation.v1",
    phase,
    workerName: WORKER_NAME,
    beforeStateDigest: before.stateDigest,
    afterStateDigest: after.stateDigest,
    subdomainDisableAttempted: before.scriptExists,
    deletedRouteRefs,
    deletedDomainRefs,
  });
  return Object.freeze({ before, after, mutation: {
    ...mutation,
    mutationDigest: sha256Canonical(mutation),
  } });
}

async function workerVersionIdentity(input, versionId) {
  if (!VERSION_ID.test(versionId ?? "")) fail("PRIVATE_AI_VERSION_ID_INVALID");
  const envelope = await cloudflareApiRequest({
    ...input,
    path: `/accounts/${input.accountId}/workers/scripts/${WORKER_NAME}/versions/${versionId}`,
  });
  const result = envelope?.result;
  const annotations = result?.metadata?.annotations ?? result?.annotations;
  if (result?.id?.toLowerCase() !== versionId.toLowerCase()
    || typeof annotations?.["workers/tag"] !== "string") {
    fail("PRIVATE_AI_VERSION_IDENTITY_INVALID");
  }
  return Object.freeze({ id: versionId.toLowerCase(), tag: annotations["workers/tag"] });
}

function exactDeploymentVersions(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

export async function capturePrivateAiPostdeploy({
  accountId,
  token,
  sourceSha,
  prestate,
  fetcher = fetch,
}) {
  if (!GIT_SHA.test(sourceSha ?? "")) fail("PRIVATE_AI_SOURCE_SHA_INVALID");
  verifyPrivateAiLiveStateDocument(prestate);
  assertRouteFreeState(prestate);
  const routeFree = await enforcePrivateAiRouteFree({
    accountId, token, phase: "postdeploy", fetcher,
  });
  const state = routeFree.after;
  if (!state.scriptExists || state.deployment === null
    || state.deployment.versions.length !== 1
    || state.deployment.versions[0].percentage !== 100
    || (prestate.scriptExists && state.deployment.id === prestate.deployment.id)) {
    fail("PRIVATE_AI_POSTDEPLOYMENT_IDENTITY_INVALID");
  }
  const input = { accountId, token, fetcher };
  const version = await workerVersionIdentity(input, state.deployment.versions[0].versionId);
  if (version.tag !== `private-ai-${sourceSha}`) fail("PRIVATE_AI_POSTDEPLOYMENT_TAG_MISMATCH");
  const poststate = Object.freeze({
    schemaVersion: "azylgo.private-ai.cloudflare-postdeploy.v1",
    sourceSha,
    workerName: WORKER_NAME,
    deploymentId: state.deployment.id,
    version,
    routeFreeStateDigest: state.stateDigest,
    predeploymentId: prestate.deployment?.id ?? null,
  });
  return Object.freeze({ state, mutation: routeFree.mutation, poststate: {
    ...poststate,
    postdeployDigest: sha256Canonical(poststate),
  } });
}

export function verifyPrivateAiPostdeployDocument(value) {
  const content = {
    schemaVersion: value?.schemaVersion,
    sourceSha: value?.sourceSha,
    workerName: value?.workerName,
    deploymentId: value?.deploymentId,
    version: value?.version,
    routeFreeStateDigest: value?.routeFreeStateDigest,
    predeploymentId: value?.predeploymentId,
  };
  if (content.schemaVersion !== "azylgo.private-ai.cloudflare-postdeploy.v1"
    || !GIT_SHA.test(content.sourceSha ?? "") || content.workerName !== WORKER_NAME
    || !VERSION_ID.test(content.deploymentId ?? "") || !VERSION_ID.test(content.version?.id ?? "")
    || content.version?.tag !== `private-ai-${content.sourceSha}`
    || !SHA256.test(content.routeFreeStateDigest ?? "")
    || !(content.predeploymentId === null || VERSION_ID.test(content.predeploymentId))
    || value?.postdeployDigest !== sha256Canonical(content)) {
    fail("PRIVATE_AI_POSTDEPLOY_DOCUMENT_INVALID");
  }
  return value;
}

function deploymentApiBody(deployment) {
  return {
    strategy: "percentage",
    versions: deployment.versions.map((item) => ({
      version_id: item.versionId,
      percentage: item.percentage,
    })),
    annotations: {
      "workers/message": "AzylGo private AI automatic rollback to exact predeploy versions",
      "workers/triggered_by": "rollback",
    },
  };
}

async function currentReleaseVersion(input, state) {
  if (!state.scriptExists || state.deployment === null
    || state.deployment.versions.length !== 1 || state.deployment.versions[0].percentage !== 100) {
    return null;
  }
  return workerVersionIdentity(input, state.deployment.versions[0].versionId);
}

export async function rollbackPrivateAiRelease({
  accountId,
  token,
  sourceSha,
  prestate,
  fetcher = fetch,
}) {
  if (!GIT_SHA.test(sourceSha ?? "")) fail("PRIVATE_AI_SOURCE_SHA_INVALID");
  verifyPrivateAiLiveStateDocument(prestate);
  assertRouteFreeState(prestate);
  const input = { accountId, token, fetcher };
  const routeFree = await enforcePrivateAiRouteFree({
    accountId, token, phase: "rollback", fetcher,
  });
  const current = routeFree.after;
  if (prestate.scriptExists) {
    if (!current.scriptExists || current.deployment === null || prestate.deployment === null) {
      fail("PRIVATE_AI_ROLLBACK_TARGET_UNAVAILABLE");
    }
    if (current.deployment.id === prestate.deployment.id
      || exactDeploymentVersions(current.deployment.versions, prestate.deployment.versions)) {
      const evidence = {
        schemaVersion: "azylgo.private-ai.cloudflare-rollback.v1",
        status: "no-release-mutation",
        workerName: WORKER_NAME,
        sourceSha,
        predeploymentId: prestate.deployment.id,
        observedDeploymentId: current.deployment.id,
        restoredDeploymentId: current.deployment.id,
        restoredVersions: current.deployment.versions,
        publicSurfaceStateDigest: current.stateDigest,
      };
      return Object.freeze({ ...evidence, rollbackDigest: sha256Canonical(evidence) });
    }
    const releaseVersion = await currentReleaseVersion(input, current);
    if (releaseVersion?.tag !== `private-ai-${sourceSha}`) {
      fail("PRIVATE_AI_ROLLBACK_REFUSES_FOREIGN_DEPLOYMENT");
    }
    const envelope = await cloudflareApiRequest({
      ...input,
      method: "POST",
      path: `/accounts/${accountId}/workers/scripts/${WORKER_NAME}/deployments`,
      body: deploymentApiBody(prestate.deployment),
    });
    const restoredDeployment = normalizeDeployment(envelope?.result);
    if (!exactDeploymentVersions(restoredDeployment.versions, prestate.deployment.versions)) {
      fail("PRIVATE_AI_ROLLBACK_RESPONSE_MISMATCH");
    }
    const verified = assertRouteFreeState(await capturePrivateAiLiveState(input));
    if (!verified.scriptExists || verified.deployment === null
      || verified.deployment.id !== restoredDeployment.id
      || !exactDeploymentVersions(verified.deployment.versions, prestate.deployment.versions)) {
      fail("PRIVATE_AI_ROLLBACK_VERIFICATION_FAILED");
    }
    const evidence = {
      schemaVersion: "azylgo.private-ai.cloudflare-rollback.v1",
      status: "restored-exact-predeployment-versions",
      workerName: WORKER_NAME,
      sourceSha,
      predeploymentId: prestate.deployment.id,
      observedDeploymentId: current.deployment.id,
      restoredDeploymentId: restoredDeployment.id,
      restoredVersions: restoredDeployment.versions,
      publicSurfaceStateDigest: verified.stateDigest,
    };
    return Object.freeze({ ...evidence, rollbackDigest: sha256Canonical(evidence) });
  }

  if (!current.scriptExists) {
    const evidence = {
      schemaVersion: "azylgo.private-ai.cloudflare-rollback.v1",
      status: "no-release-mutation",
      workerName: WORKER_NAME,
      sourceSha,
      predeploymentId: null,
      observedDeploymentId: null,
      restoredDeploymentId: null,
      restoredVersions: [],
      publicSurfaceStateDigest: current.stateDigest,
    };
    return Object.freeze({ ...evidence, rollbackDigest: sha256Canonical(evidence) });
  }
  const releaseVersion = await currentReleaseVersion(input, current);
  if (releaseVersion?.tag !== `private-ai-${sourceSha}`) {
    fail("PRIVATE_AI_FIRST_DEPLOY_DELETE_REFUSES_FOREIGN_WORKER");
  }
  await cloudflareApiRequest({
    ...input,
    method: "DELETE",
    path: `/accounts/${accountId}/workers/scripts/${WORKER_NAME}`,
  });
  const verified = assertRouteFreeState(await capturePrivateAiLiveState(input));
  if (verified.scriptExists) fail("PRIVATE_AI_FIRST_DEPLOY_DELETE_VERIFICATION_FAILED");
  const evidence = {
    schemaVersion: "azylgo.private-ai.cloudflare-rollback.v1",
    status: "deleted-exact-first-deploy-worker",
    workerName: WORKER_NAME,
    sourceSha,
    predeploymentId: null,
    observedDeploymentId: current.deployment.id,
    restoredDeploymentId: null,
    restoredVersions: [],
    publicSurfaceStateDigest: verified.stateDigest,
  };
  return Object.freeze({ ...evidence, rollbackDigest: sha256Canonical(evidence) });
}

function smokeWorkerSource({ versionId, manifestSha256 }) {
  return `const VERSION_ID = ${JSON.stringify(versionId)};
const MANIFEST_SHA256 = ${JSON.stringify(manifestSha256)};
const SHA256 = /^[a-f0-9]{64}$/;

async function boundedJson(response) {
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    if (response.body) await response.body.cancel();
    throw new Error("INVALID_CAPABILITY");
  }
  if (!response.body) throw new Error("INVALID_CAPABILITY");
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 32768) {
      await reader.cancel();
      throw new Error("INVALID_CAPABILITY");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  finally { bytes.fill(0); }
}

function validCapability(value) {
  const encryption = value?.inputEncryption;
  const jwk = encryption?.publicKeyJwk;
  return value?.schemaVersion === "azylgo.private-ai.capability.v1"
    && value?.protocolVersion === "private-ai-runtime-v1"
    && value?.available === true
    && value?.mode === "inference-only"
    && value?.trainingAllowed === false
    && value?.acceptsDossierContent === true
    && value?.transportProfile === "private-tunnel-hmac"
    && value?.manifestDigest === MANIFEST_SHA256
    && SHA256.test(value?.deploymentDigest ?? "")
    && encryption?.keyAlgorithm === "RSA-OAEP-256"
    && encryption?.contentAlgorithm === "A256GCM"
    && Number.isSafeInteger(encryption?.maximumCiphertextBytes)
    && encryption.maximumCiphertextBytes >= 1048576
    && encryption.maximumCiphertextBytes <= 536870912
    && typeof encryption?.keyId === "string"
    && jwk?.kty === "RSA" && jwk?.alg === "RSA-OAEP-256" && jwk?.use === "enc"
    && jwk?.kid === encryption.keyId && typeof jwk?.n === "string" && typeof jwk?.e === "string";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.hostname !== "127.0.0.1" || url.pathname !== "/release-smoke"
      || url.search || url.hash) return new Response(null, { status: 404 });
    try {
      const response = await env.PRIVATE_AI_SERVICE.fetch(new Request(
        "https://private-ai.internal/v1/capabilities",
        { headers: {
          "cache-control": "private, no-store, max-age=0",
          "Cloudflare-Workers-Version-Overrides": ${JSON.stringify(`${WORKER_NAME}="${versionId}"`)},
        } },
      ));
      if (response.status !== 200 || response.headers.get("x-azylgo-worker-version") !== VERSION_ID) {
        if (response.body) await response.body.cancel();
        return new Response(null, { status: 503 });
      }
      if (!validCapability(await boundedJson(response))) return new Response(null, { status: 503 });
      return new Response(null, {
        status: 204,
        headers: {
          "cache-control": "private, no-store, max-age=0",
          "x-azylgo-smoke-result": "capability-ready",
          "x-azylgo-worker-version": VERSION_ID,
        },
      });
    } catch { return new Response(null, { status: 503 }); }
  },
};
`;
}

export function buildPrivateAiServiceSmokeRunner({ versionId, manifestSha256 }) {
  if (!VERSION_ID.test(versionId ?? "")) fail("PRIVATE_AI_VERSION_ID_INVALID");
  if (!SHA256.test(manifestSha256 ?? "")) fail("PRIVATE_AI_MANIFEST_SHA256_INVALID");
  return Object.freeze({
    config: {
      name: "azylgo-private-ai-release-smoke-local",
      main: "./smoke-entry.mjs",
      compatibility_date: "2026-08-06",
      workers_dev: false,
      preview_urls: false,
      services: [{ binding: "PRIVATE_AI_SERVICE", service: WORKER_NAME, remote: true }],
    },
    source: smokeWorkerSource({ versionId: versionId.toLowerCase(), manifestSha256 }),
  });
}

async function availableLoopbackPort() {
  const server = createServer();
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const address = server.address();
  await new Promise((accept, reject) => server.close((error) => error ? reject(error) : accept()));
  if (!address || typeof address === "string" || !Number.isSafeInteger(address.port)) {
    fail("PRIVATE_AI_SMOKE_PORT_UNAVAILABLE");
  }
  return address.port;
}

function waitForChildExit(child, milliseconds) {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((accept) => {
    const timer = setTimeout(accept, milliseconds);
    child.once("exit", () => { clearTimeout(timer); accept(); });
  });
}

export async function runPrivateAiServiceSmoke({
  wranglerPath,
  tempDir,
  plan,
  poststate,
  token,
  fetcher = fetch,
  spawnImpl = spawn,
}) {
  if (plan?.schemaVersion !== "azylgo.private-ai.cloudflare-worker-plan.v1"
    || plan.activationEligible !== true || !SHA256.test(plan.manifestSha256 ?? "")) {
    fail("PRIVATE_AI_SMOKE_PLAN_INVALID");
  }
  verifyPrivateAiPostdeployDocument(poststate);
  if (poststate.sourceSha !== plan.sourceSha) fail("PRIVATE_AI_SMOKE_SOURCE_MISMATCH");
  if (typeof token !== "string" || token.length < 20 || token.length > 2048) {
    fail("CLOUDFLARE_API_TOKEN_UNAVAILABLE");
  }
  const directory = resolve(tempDir);
  await mkdir(directory, { recursive: false, mode: 0o700 });
  const runner = buildPrivateAiServiceSmokeRunner({
    versionId: poststate.version.id,
    manifestSha256: plan.manifestSha256,
  });
  const entryPath = resolve(directory, "smoke-entry.mjs");
  const configPath = resolve(directory, "wrangler.jsonc");
  await Promise.all([
    writeFile(entryPath, runner.source, { encoding: "utf8", flag: "wx", mode: 0o600 }),
    writeFile(configPath, JSON.stringify(runner.config, null, 2) + "\n", {
      encoding: "utf8", flag: "wx", mode: 0o600,
    }),
  ]);
  const port = await availableLoopbackPort();
  const child = spawnImpl(process.execPath, [
    resolve(wranglerPath), "dev", "--config", configPath,
    "--ip", "127.0.0.1", "--port", String(port),
    "--log-level", "error", "--show-interactive-dev-session=false",
  ], {
    cwd: directory,
    env: {
      ...process.env,
      CLOUDFLARE_API_TOKEN: token,
      WRANGLER_LOG_PATH: resolve(directory, "wrangler.log"),
      NO_COLOR: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const runnerDiagnostic = observeWranglerRunner(child);
  let verified = false;
  try {
    const deadline = Date.now() + PRIVATE_AI_COLD_START_SMOKE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        process.stderr.write(`${JSON.stringify({ kind: "wrangler-startup", ...runnerDiagnostic() })}\n`);
        fail("PRIVATE_AI_SMOKE_RUNNER_EXITED");
      }
      try {
        const response = await fetcher(`http://127.0.0.1:${port}/release-smoke`, {
          redirect: "error",
          signal: AbortSignal.timeout(PRIVATE_AI_SMOKE_REQUEST_TIMEOUT_MS),
        });
        const version = response.headers.get("x-azylgo-worker-version");
        const result = response.headers.get("x-azylgo-smoke-result");
        await discardBody(response);
        if (response.status === 204 && version === poststate.version.id
          && result === "capability-ready") {
          verified = true;
          break;
        }
        if (response.status !== 503) fail("PRIVATE_AI_SERVICE_SMOKE_REJECTED");
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("PRIVATE_AI_")) throw error;
      }
      await new Promise((accept) => setTimeout(accept, 750));
    }
    if (!verified) fail("PRIVATE_AI_SERVICE_SMOKE_TIMEOUT");
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await waitForChildExit(child, 5_000);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  const evidence = {
    schemaVersion: "azylgo.private-ai.cloudflare-service-smoke.v1",
    status: "verified",
    workerName: WORKER_NAME,
    sourceSha: poststate.sourceSha,
    deploymentId: poststate.deploymentId,
    versionId: poststate.version.id,
    versionTag: poststate.version.tag,
    manifestSha256: plan.manifestSha256,
    routeFreeStateDigest: poststate.routeFreeStateDigest,
    transport: "local-wrangler-remote-service-binding",
    publicTargetUrlUsed: false,
    capabilityStatus: 204,
  };
  return Object.freeze({ ...evidence, smokeDigest: sha256Canonical(evidence) });
}

function parseArguments(values, allowed) {
  if (values.length % 2 !== 0) fail("USAGE");
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    const flag = values[index];
    const value = values[index + 1];
    if (!flag?.startsWith("--") || !value) fail("USAGE");
    const key = flag.slice(2);
    if (!allowed.includes(key) || Object.hasOwn(result, key)) fail("USAGE");
    result[key] = value;
  }
  if (allowed.some((key) => !Object.hasOwn(result, key))) fail("USAGE");
  return result;
}

async function readJson(path, code) {
  try {
    return JSON.parse(await readFile(resolve(path), "utf8"));
  } catch {
    fail(code);
  }
}

async function writeExclusive(path, value) {
  await writeFile(resolve(path), JSON.stringify(value, null, 2) + "\n", {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

function safeFailureCode(error) {
  const value = error instanceof Error ? error.message : "UNKNOWN";
  return /^[A-Z][A-Z0-9_:.-]{0,159}$/.test(value) ? value : "UNKNOWN";
}

async function writeFailureEvidence(path, phase, error) {
  const evidence = {
    schemaVersion: "azylgo.private-ai.cloudflare-operation-failure.v1",
    phase,
    workerName: WORKER_NAME,
    status: "failed",
    code: safeFailureCode(error),
  };
  try {
    await writeExclusive(path, { ...evidence, failureDigest: sha256Canonical(evidence) });
  } catch {
    // Preserve the original fail-closed error. Evidence writes never weaken it.
  }
}

async function loadPlanInputs(args) {
  const [template, manifest, boundary, profile] = await Promise.all([
    readJson(args.template, "PRIVATE_AI_WRANGLER_TEMPLATE_JSON_INVALID"),
    readJson(args.manifest, "PRIVATE_AI_MANIFEST_JSON_INVALID"),
    readJson(args.boundary, "PRIVATE_AI_BOUNDARY_JSON_INVALID"),
    readJson(args.profile, "PRIVATE_AI_PROFILE_JSON_INVALID"),
  ]);
  return {
    template,
    plan: buildPrivateAiWorkerPlan({
      template,
      manifest,
      boundary,
      profile,
      sourceSha: args["source-sha"].toLowerCase(),
      vpcServiceId: args["vpc-service-id"].toLowerCase(),
      secretsStoreId: args["secrets-store-id"].toLowerCase(),
    }),
  };
}

const PLAN_ARGS = [
  "template", "manifest", "boundary", "profile", "source-sha", "vpc-service-id",
  "secrets-store-id", "output",
];
const RENDER_ARGS = [
  ...PLAN_ARGS,
  "confirm-plan-digest", "confirm-source-sha", "confirm-manifest-sha256",
  "confirm-boundary-sha256", "confirm-profile-sha256", "confirm-phrase",
];

export async function main(values = process.argv.slice(2)) {
  const [operation, ...rest] = values;
  if (operation === "plan") {
    const args = parseArguments(rest, PLAN_ARGS);
    const { plan } = await loadPlanInputs(args);
    await writeExclusive(args.output, plan);
    process.stdout.write(JSON.stringify({
      status: "planned",
      activationEligible: plan.activationEligible,
      blockerCount: plan.blockers.length,
      planDigest: plan.planDigest,
    }) + "\n");
    return;
  }
  if (operation === "render") {
    const args = parseArguments(rest, RENDER_ARGS);
    const { template, plan } = await loadPlanInputs(args);
    const config = renderPrivateAiWrangler({
      template,
      plan,
      confirmPlanDigest: args["confirm-plan-digest"],
      confirmSourceSha: args["confirm-source-sha"].toLowerCase(),
      confirmManifestSha256: args["confirm-manifest-sha256"].toLowerCase(),
      confirmBoundarySha256: args["confirm-boundary-sha256"].toLowerCase(),
      confirmProfileSha256: args["confirm-profile-sha256"].toLowerCase(),
      confirmPhrase: args["confirm-phrase"],
    });
    await writeExclusive(args.output, config);
    process.stdout.write(JSON.stringify({
      status: "rendered",
      workerName: WORKER_NAME,
      sourceSha: plan.sourceSha,
      planDigest: plan.planDigest,
    }) + "\n");
    return;
  }
  if (operation === "verify-live-vpc") {
    const args = parseArguments(rest, ["account-id", "vpc-service-id"]);
    const result = await verifyLivePrivateAiVpcService({
      accountId: args["account-id"].toLowerCase(),
      serviceId: args["vpc-service-id"].toLowerCase(),
      token: process.env.CLOUDFLARE_API_TOKEN,
    });
    process.stdout.write(JSON.stringify({ status: "verified", ...result }) + "\n");
    return;
  }
  if (operation === "prepare-live") {
    const args = parseArguments(rest, ["account-id", "output-state", "output-mutation"]);
    try {
      const result = await enforcePrivateAiRouteFree({
        accountId: args["account-id"].toLowerCase(),
        token: process.env.CLOUDFLARE_API_TOKEN,
        phase: "predeploy",
      });
      await writeExclusive(args["output-state"], result.after);
      await writeExclusive(args["output-mutation"], result.mutation);
      process.stdout.write(JSON.stringify({
        status: "prepared",
        workerName: WORKER_NAME,
        scriptExists: result.after.scriptExists,
        deploymentId: result.after.deployment?.id ?? null,
        routeFreeStateDigest: result.after.stateDigest,
      }) + "\n");
    } catch (error) {
      await writeFailureEvidence(args["output-mutation"], "predeploy-public-surface", error);
      throw error;
    }
    return;
  }
  if (operation === "verify-postdeploy") {
    const args = parseArguments(rest, [
      "account-id", "source-sha", "prestate", "output-state", "output-mutation",
      "output-poststate",
    ]);
    try {
      const prestate = verifyPrivateAiLiveStateDocument(await readJson(
        args.prestate,
        "PRIVATE_AI_PREDEPLOY_STATE_JSON_INVALID",
      ));
      const result = await capturePrivateAiPostdeploy({
        accountId: args["account-id"].toLowerCase(),
        token: process.env.CLOUDFLARE_API_TOKEN,
        sourceSha: args["source-sha"].toLowerCase(),
        prestate,
      });
      await writeExclusive(args["output-state"], result.state);
      await writeExclusive(args["output-mutation"], result.mutation);
      await writeExclusive(args["output-poststate"], result.poststate);
      process.stdout.write(JSON.stringify({
        status: "postdeploy-verified",
        workerName: WORKER_NAME,
        deploymentId: result.poststate.deploymentId,
        versionId: result.poststate.version.id,
        routeFreeStateDigest: result.state.stateDigest,
      }) + "\n");
    } catch (error) {
      await writeFailureEvidence(args["output-mutation"], "postdeploy-public-surface", error);
      throw error;
    }
    return;
  }
  if (operation === "service-smoke") {
    const args = parseArguments(rest, ["wrangler-path", "temp-dir", "plan", "poststate", "output"]);
    try {
      const [plan, poststate] = await Promise.all([
        readJson(args.plan, "PRIVATE_AI_SMOKE_PLAN_JSON_INVALID"),
        readJson(args.poststate, "PRIVATE_AI_POSTDEPLOY_JSON_INVALID"),
      ]);
      const evidence = await runPrivateAiServiceSmoke({
        wranglerPath: args["wrangler-path"],
        tempDir: args["temp-dir"],
        plan,
        poststate,
        token: process.env.CLOUDFLARE_API_TOKEN,
      });
      await writeExclusive(args.output, evidence);
      process.stdout.write(JSON.stringify({
        status: "service-smoke-verified",
        workerName: WORKER_NAME,
        versionId: evidence.versionId,
        smokeDigest: evidence.smokeDigest,
      }) + "\n");
    } catch (error) {
      await writeFailureEvidence(args.output, "production-service-binding-smoke", error);
      throw error;
    }
    return;
  }
  if (operation === "rollback-live") {
    const args = parseArguments(rest, ["account-id", "source-sha", "prestate", "output"]);
    try {
      const prestate = verifyPrivateAiLiveStateDocument(await readJson(
        args.prestate,
        "PRIVATE_AI_PREDEPLOY_STATE_JSON_INVALID",
      ));
      const evidence = await rollbackPrivateAiRelease({
        accountId: args["account-id"].toLowerCase(),
        token: process.env.CLOUDFLARE_API_TOKEN,
        sourceSha: args["source-sha"].toLowerCase(),
        prestate,
      });
      await writeExclusive(args.output, evidence);
      process.stdout.write(JSON.stringify({
        status: evidence.status,
        workerName: WORKER_NAME,
        rollbackDigest: evidence.rollbackDigest,
      }) + "\n");
    } catch (error) {
      await writeFailureEvidence(args.output, "rollback", error);
      throw error;
    }
    return;
  }
  fail("USAGE");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    process.stderr.write(JSON.stringify({
      status: "failed",
      code: error instanceof Error ? error.message : "UNKNOWN",
    }) + "\n");
    process.exitCode = 2;
  });
}

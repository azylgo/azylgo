#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const TEMPORARY_NON_EU_APPROVAL =
  "I_APPROVE_TEMPORARY_NON_EU_DATA_RESIDENCY";
export const EXPECTED_ACCOUNT_ID = "1838cabc3da8f0c0a3cc1df697d60ec3";
export const EXPECTED_D1_DATABASE_ID =
  "8461e55b-993f-4800-b973-d34a3bf7979e";
export const EXPECTED_D1_DATABASE_NAME = "azylgo-portal";
export const EXPECTED_R2_BUCKET_NAME = "azylgo-documents";
export const EXPECTED_WORKER_NAME = "azylgo";
export const EXPECTED_PRODUCTION_HOSTNAMES = [
  "azylgo.pl",
  "app.azylgo.pl",
  "admin.azylgo.pl",
];
export const REQUIRED_WORKER_SECRETS = [
  "AUTH_EMAIL_FROM",
  "BETTER_AUTH_SECRET",
  "BREVO_API_KEY",
  "INTAKE_R2_S3_ACCESS_KEY_ID",
  "INTAKE_R2_S3_SECRET_ACCESS_KEY",
];
export const EXPECTED_R2_CORS = {
  origins: ["https://app.azylgo.pl", "https://azylgo.pl"],
  methods: ["PUT"],
  headers: [
    "content-type",
    "if-none-match",
    "x-amz-meta-capture",
    "x-amz-meta-owner-binding",
    "x-amz-meta-upload",
    "x-amz-meta-upload-nonce",
  ],
  exposeHeaders: ["etag"],
  maxAgeSeconds: 900,
};
export const EXPECTED_MULTIPART_ABORT_SECONDS = 24 * 60 * 60;
export const EXPECTED_DATA_RESIDENCY_MODE =
  "temporary-non-eu-owner-approved";
export const EXPECTED_PROCESSING_MODE = "deferred";
export const EXPECTED_SECRETS_STORE_PERMISSION_ATTESTATION =
  "account-secrets-store-edit:verified";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const REQUIRED_FEATURE_FLAGS = {
  AZYLGO_INTAKE_R1_ENABLED: "true",
  AZYLGO_REVIEW_UI_ENABLED: "false",
  AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
};

function fail(message) {
  throw new Error("Temporary production gate failed: " + message);
}

function normalizedString(value, label, pattern) {
  const normalized = String(value || "").trim();
  if (!pattern.test(normalized)) fail(label + " is missing or invalid.");
  return normalized;
}

function sortedUnique(values) {
  return [...new Set(values)].sort((left, right) =>
    left.localeCompare(right, "en"));
}

function exactJson(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

export function assertApprovalPhrase(value) {
  if (String(value || "") !== TEMPORARY_NON_EU_APPROVAL) {
    fail("the exact temporary non-EU owner approval phrase is absent.");
  }
  return true;
}

export function assertSecretsStorePermissionAttestation(value) {
  if (String(value || "") !== EXPECTED_SECRETS_STORE_PERMISSION_ATTESTATION) {
    fail("Account Secrets Store Edit permission has not been externally verified.");
  }
  return true;
}

export function assertPiiSecretStoreConfig(config) {
  const bindings = Array.isArray(config?.secrets_store_secrets)
    ? config.secrets_store_secrets
    : [];
  if (
    bindings.length !== 1
    || bindings[0]?.binding !== "INTAKE_PII_KEY_CURRENT"
    || !/^[a-f0-9]{32}$/i.test(String(bindings[0]?.store_id || ""))
    || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(
      String(bindings[0]?.secret_name || ""),
    )
  ) {
    fail("INTAKE_PII_KEY_CURRENT must be one concrete Secrets Store binding.");
  }

  const keyId = String(config?.vars?.INTAKE_PII_KEY_ID || "");
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) {
    fail("INTAKE_PII_KEY_ID must be a declared non-secret key identifier.");
  }

  const declaredWorkerSecrets = Array.isArray(config?.secrets?.required)
    ? config.secrets.required.map(String)
    : [];
  const keyMaterialNames = [
    "INTAKE_PII_KEY_CURRENT",
    "INTAKE_PII_KEY_PREVIOUS",
  ];
  if (
    keyMaterialNames.some((name) => declaredWorkerSecrets.includes(name))
    || keyMaterialNames.some((name) => Object.hasOwn(config?.vars || {}, name))
  ) {
    fail("PII key material must never be stored in vars or ordinary Worker secrets.");
  }

  return {
    storeId: bindings[0].store_id,
    secretName: bindings[0].secret_name,
    keyId,
  };
}

export function validateTemporaryProductionConfig(
  config,
  { requireResources = true } = {},
) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    fail("Wrangler configuration is not an object.");
  }
  if (config.name !== EXPECTED_WORKER_NAME) {
    fail("the Worker name must remain azylgo.");
  }
  if (config.workers_dev !== false) fail("workers_dev must be false.");
  if (config.preview_urls !== false) fail("preview_urls must be false.");

  const routes = Array.isArray(config.routes) ? config.routes : [];
  const hostnames = sortedUnique(routes.map((route) =>
    route?.custom_domain === true
      ? String(route.pattern || "").trim().toLowerCase()
      : "").filter(Boolean));
  const expectedHostnames = [...EXPECTED_PRODUCTION_HOSTNAMES].sort();
  if (
    routes.length !== EXPECTED_PRODUCTION_HOSTNAMES.length
    || !exactJson(hostnames, expectedHostnames)
  ) {
    fail("routes must contain only the three branded production domains.");
  }
  if (config.route !== undefined) {
    fail("the singular route setting must not bypass the branded-domain list.");
  }

  if (
    config.services !== undefined
    && (!Array.isArray(config.services) || config.services.length !== 0)
  ) {
    fail("temporary production must not bind a processor or scheduler service.");
  }
  if (config.images?.binding !== "IMAGES") {
    fail("the IMAGES binding is required.");
  }

  for (const [name, expected] of Object.entries(REQUIRED_FEATURE_FLAGS)) {
    if (config.vars?.[name] !== expected) fail(name + " must be " + expected + ".");
  }
  if (
    config.vars?.AZYLGO_DATA_RESIDENCY_MODE
      !== EXPECTED_DATA_RESIDENCY_MODE
  ) {
    fail("the explicit temporary non-EU data-residency marker is missing.");
  }
  if (config.vars?.AZYLGO_PROCESSING_MODE !== EXPECTED_PROCESSING_MODE) {
    fail("processing must remain deferred.");
  }
  if (config.vars?.INTAKE_R2_JURISDICTION !== "default") {
    fail("the temporary signer must explicitly use the default R2 endpoint.");
  }

  const buildSha = String(config.vars?.AZYLGO_BUILD_SHA || "").toLowerCase();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(buildSha)) {
    fail("AZYLGO_BUILD_SHA must identify the exact release commit.");
  }

  for (const name of REQUIRED_WORKER_SECRETS) {
    if (Object.hasOwn(config.vars || {}, name)) {
      fail(name + " must not be stored in plaintext vars.");
    }
  }
  if (config.secrets !== undefined) {
    fail("the generated deployment config must not contain secret declarations.");
  }

  const queueProducers = Array.isArray(config.queues?.producers)
    ? config.queues.producers
    : [];
  const queueConsumers = Array.isArray(config.queues?.consumers)
    ? config.queues.consumers
    : [];
  if (queueProducers.length || queueConsumers.length || config.queues !== undefined) {
    fail("Queue bindings are not allowed in the temporary release.");
  }
  if (config.ai !== undefined) {
    fail("Workers AI is not allowed in the temporary release.");
  }
  if (config.triggers !== undefined) {
    fail("Cron and other global triggers are not allowed in the temporary release.");
  }
  for (const name of [
    "workflows",
    "containers",
    "durable_objects",
    "dispatch_namespaces",
    "pipelines",
    "vectorize",
    "hyperdrive",
  ]) {
    if (config[name] !== undefined) {
      fail(name + " bindings are not allowed in the temporary release.");
    }
  }

  let pii = { storeId: "", secretName: "", keyId: "" };
  if (requireResources) {
    const databases = Array.isArray(config.d1_databases)
      ? config.d1_databases
      : [];
    const database = databases[0];
    if (
      databases.length !== 1
      || database?.binding !== "DB"
      || database?.database_id !== EXPECTED_D1_DATABASE_ID
      || database?.database_name !== EXPECTED_D1_DATABASE_NAME
    ) {
      fail("the DB binding must identify only the existing temporary D1 database.");
    }

    const buckets = Array.isArray(config.r2_buckets)
      ? config.r2_buckets
      : [];
    const bucket = buckets[0];
    if (
      buckets.length !== 1
      || bucket?.binding !== "BUCKET"
      || bucket?.bucket_name !== EXPECTED_R2_BUCKET_NAME
      || Object.hasOwn(bucket || {}, "jurisdiction")
    ) {
      fail("the BUCKET binding must identify the default R2 bucket without a jurisdiction override.");
    }

    if (
      config.vars?.INTAKE_R2_ACCOUNT_ID !== EXPECTED_ACCOUNT_ID
      || config.vars?.INTAKE_R2_BUCKET_NAME !== EXPECTED_R2_BUCKET_NAME
    ) {
      fail("the direct R2 signer must use only the known account and bucket.");
    }
    pii = assertPiiSecretStoreConfig(config);
  }

  return {
    hostnames,
    dataResidency: EXPECTED_DATA_RESIDENCY_MODE,
    processing: EXPECTED_PROCESSING_MODE,
    piiKeyBinding: requireResources ? "secrets_store" : "not-checked",
    pii,
  };
}

export function assertTemporaryD1(database) {
  if (
    database?.uuid !== EXPECTED_D1_DATABASE_ID
    || database?.name !== EXPECTED_D1_DATABASE_NAME
    || String(database?.jurisdiction || "").toLowerCase() === "eu"
  ) {
    fail("the selected D1 database is not the exact approved temporary resource.");
  }
  return true;
}

export function assertDefaultR2Inventory(
  { defaultBuckets, euBuckets },
  bucketName = EXPECTED_R2_BUCKET_NAME,
) {
  const defaults = (Array.isArray(defaultBuckets) ? defaultBuckets : [])
    .filter((bucket) => bucket?.name === bucketName);
  const euMatches = (Array.isArray(euBuckets) ? euBuckets : [])
    .filter((bucket) => bucket?.name === bucketName);
  if (
    defaults.length !== 1
    || String(defaults[0]?.jurisdiction || "default").toLowerCase() === "eu"
  ) {
    fail("the exact approved default-jurisdiction R2 bucket was not found.");
  }
  if (euMatches.length) {
    fail("a same-named EU bucket creates an ambiguous temporary target.");
  }
  return defaults[0];
}

export function assertPrivateR2({ managedDomain, customDomains }) {
  if (managedDomain?.enabled !== false) {
    fail("the R2-managed r2.dev public domain must be disabled.");
  }
  const enabledCustomDomains = (Array.isArray(customDomains)
    ? customDomains
    : []).filter((domain) => domain?.enabled === true);
  if (enabledCustomDomains.length) {
    fail("the intake R2 bucket must not expose an enabled custom domain.");
  }
  return true;
}

export function assertR2CorsPolicy(config) {
  const rules = Array.isArray(config?.rules) ? config.rules : [];
  if (rules.length !== 1) {
    fail("the intake R2 bucket must have exactly one CORS rule.");
  }
  const rule = rules[0] || {};
  const origins = sortedUnique((rule.allowed?.origins || [])
    .map((value) => String(value).toLowerCase()));
  const methods = sortedUnique((rule.allowed?.methods || [])
    .map((value) => String(value).toUpperCase()));
  const headers = sortedUnique((rule.allowed?.headers || [])
    .map((value) => String(value).toLowerCase()));
  const exposeHeaders = sortedUnique((rule.exposeHeaders || [])
    .map((value) => String(value).toLowerCase()));
  if (
    !exactJson(origins, EXPECTED_R2_CORS.origins)
    || !exactJson(methods, EXPECTED_R2_CORS.methods)
    || !exactJson(headers, EXPECTED_R2_CORS.headers)
    || !exactJson(exposeHeaders, EXPECTED_R2_CORS.exposeHeaders)
    || rule.maxAgeSeconds !== EXPECTED_R2_CORS.maxAgeSeconds
  ) {
    fail("the R2 CORS policy must be exact for branded signed PUT uploads.");
  }
  return true;
}

export function assertR2MultipartLifecycle(config) {
  const rules = Array.isArray(config?.rules) ? config.rules : [];
  if (rules.length !== 1) {
    fail("the intake R2 bucket must have exactly one lifecycle rule.");
  }
  const rule = rules[0] || {};
  const additionalTransitions = Object.keys(rule).filter((key) =>
    key !== "abortMultipartUploadsTransition"
    && /delete|expire|transition/i.test(key));
  if (additionalTransitions.length) {
    fail("the lifecycle must not delete completed objects or change storage class.");
  }
  if (
    rule.enabled !== true
    || String(rule.conditions?.prefix ?? "") !== ""
    || String(
      rule.abortMultipartUploadsTransition?.condition?.type || "",
    ).toLowerCase() !== "age"
    || rule.abortMultipartUploadsTransition?.condition?.maxAge
      !== EXPECTED_MULTIPART_ABORT_SECONDS
  ) {
    fail("incomplete multipart uploads must be aborted at exactly 24 hours.");
  }
  return true;
}

export function assertWorkerSubdomainDisabled(settings) {
  if (settings?.enabled !== false || settings?.previews_enabled !== false) {
    fail("workers.dev and Worker preview URLs must both be disabled.");
  }
  return true;
}

export function assertWorkerBindings({
  bindings,
  secretNames,
  expectedStoreId,
  expectedSecretName,
  expectedPiiKeyId,
  expectedBuildSha,
}) {
  const list = Array.isArray(bindings) ? bindings : [];
  const required = [
    ["ASSETS", "assets"],
    ["IMAGES", "images"],
    ["DB", "d1"],
    ["BUCKET", "r2_bucket"],
    ["INTAKE_PII_KEY_CURRENT", "secrets_store_secret"],
  ];
  const missing = required.filter(([name, type]) =>
    !list.some((binding) => binding?.name === name && binding?.type === type));
  if (missing.length) {
    fail("deployed bindings are missing: "
      + missing.map(([name, type]) => name + ":" + type).join(", ")
      + ".");
  }

  const forbiddenTypes = new Set([
    "ai",
    "queue",
    "service",
    "durable_object_namespace",
    "workflow",
    "dispatch_namespace",
    "vectorize",
    "hyperdrive",
  ]);
  const forbidden = list.filter((binding) =>
    forbiddenTypes.has(String(binding?.type || ""))
    || String(binding?.name || "").startsWith("INTAKE_PROCESSING_")
    || String(binding?.name || "") === "INTAKE_PII_KEY_PREVIOUS");
  if (forbidden.length) {
    fail("processor, scheduler, AI, Queue, or background bindings are present.");
  }

  const database = list.find((binding) => binding?.name === "DB");
  if ((database?.id ?? database?.database_id) !== EXPECTED_D1_DATABASE_ID) {
    fail("the deployed DB binding is not the approved temporary database.");
  }
  const bucket = list.find((binding) => binding?.name === "BUCKET");
  if (bucket?.bucket_name !== EXPECTED_R2_BUCKET_NAME) {
    fail("the deployed BUCKET binding is not the approved temporary bucket.");
  }

  const pii = list.find((binding) =>
    binding?.name === "INTAKE_PII_KEY_CURRENT");
  if (
    pii?.store_id !== expectedStoreId
    || pii?.secret_name !== expectedSecretName
  ) {
    fail("the deployed PII key does not match the protected Secrets Store reference.");
  }

  const expectedVars = {
    AZYLGO_INTAKE_R1_ENABLED: "true",
    AZYLGO_REVIEW_UI_ENABLED: "false",
    AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
    AZYLGO_DATA_RESIDENCY_MODE: EXPECTED_DATA_RESIDENCY_MODE,
    AZYLGO_PROCESSING_MODE: EXPECTED_PROCESSING_MODE,
    INTAKE_R2_ACCOUNT_ID: EXPECTED_ACCOUNT_ID,
    INTAKE_R2_BUCKET_NAME: EXPECTED_R2_BUCKET_NAME,
    INTAKE_R2_JURISDICTION: "default",
    INTAKE_PII_KEY_ID: expectedPiiKeyId,
    AZYLGO_BUILD_SHA: expectedBuildSha,
  };
  for (const [name, expected] of Object.entries(expectedVars)) {
    const binding = list.find((candidate) =>
      candidate?.name === name && candidate?.type === "plain_text");
    if (binding?.text !== expected) {
      fail("deployed variable " + name + " is missing or invalid.");
    }
  }

  const names = Array.isArray(secretNames) ? secretNames : [];
  const missingSecrets = REQUIRED_WORKER_SECRETS.filter((name) =>
    !names.includes(name));
  if (missingSecrets.length) {
    fail("production Worker secrets are missing: "
      + missingSecrets.join(", ") + ".");
  }
  if (
    names.includes("INTAKE_PII_KEY_CURRENT")
    || names.includes("INTAKE_PII_KEY_PREVIOUS")
  ) {
    fail("PII key material is present as an ordinary Worker secret.");
  }
  return true;
}

export function assertActiveWorkerDeployment(
  { deployments, version },
  expectedSha,
) {
  const sha = String(expectedSha || "").trim().toLowerCase();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) {
    fail("the expected deployed commit SHA is missing or invalid.");
  }
  const list = Array.isArray(deployments)
    ? deployments
    : Array.isArray(deployments?.deployments)
      ? deployments.deployments
      : [];
  const active = [...list].sort((left, right) =>
    String(right?.created_on || "").localeCompare(
      String(left?.created_on || ""),
    ))[0];
  const versions = Array.isArray(active?.versions) ? active.versions : [];
  if (
    versions.length !== 1
    || versions[0]?.percentage !== 100
    || !versions[0]?.version_id
  ) {
    fail("the active deployment is not one exact 100% Worker version.");
  }
  const versionId = String(versions[0].version_id);
  if (String(version?.id || "") !== versionId) {
    fail("the active version metadata does not match the deployment.");
  }
  const annotations = version?.annotations || version?.metadata?.annotations || {};
  if (
    String(annotations["workers/tag"] || "").trim().toLowerCase() !== sha
  ) {
    fail("the active Worker tag does not match the exact release commit.");
  }
  return { versionId, sha };
}

function cloudflareError(status, payload) {
  const details = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map((error) => [error?.code, error?.message]
      .filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return "Cloudflare API request failed (" + status + ")"
    + (details ? ": " + details : ".");
}

async function cloudflareRequest(path, { token, headers = {} } = {}) {
  const response = await fetch(CLOUDFLARE_API_ROOT + path, {
    headers: {
      accept: "application/json",
      authorization: "Bearer " + token,
      ...headers,
    },
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    fail("a Cloudflare API response exceeded the safe size limit.");
  }
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      fail("Cloudflare returned non-JSON data with HTTP " + response.status + ".");
    }
  }
  if (!response.ok || payload.success === false) {
    throw new Error(cloudflareError(response.status, payload));
  }
  return payload.result;
}

function bucketList(result) {
  return Array.isArray(result?.buckets) ? result.buckets : [];
}

async function verifySecretsStoreSecret({
  token,
  account,
  storeId,
  secretName,
}) {
  const query = new URLSearchParams({ name: secretName, per_page: "100" });
  const result = await cloudflareRequest(
    "/accounts/" + account + "/secrets_store/stores/"
      + encodeURIComponent(storeId) + "/secrets?" + query,
    { token },
  );
  const secrets = Array.isArray(result)
    ? result
    : Array.isArray(result?.secrets)
      ? result.secrets
      : [];
  const matches = secrets.filter((secret) =>
    secret?.name === secretName
    && secret?.status === "active"
    && Array.isArray(secret?.scopes)
    && secret.scopes.includes("workers"));
  if (matches.length !== 1) {
    fail("the active PII key was not verified in Secrets Store with workers scope.");
  }
}

async function verifyCloudflareState({
  token,
  config,
  secretStoreId,
  piiSecretName,
  postDeploy,
  expectedDeploySha,
}) {
  const account = encodeURIComponent(EXPECTED_ACCOUNT_ID);
  const database = await cloudflareRequest(
    "/accounts/" + account + "/d1/database/"
      + encodeURIComponent(EXPECTED_D1_DATABASE_ID),
    { token },
  );
  assertTemporaryD1(database);

  const [defaultResult, euResult] = await Promise.all([
    cloudflareRequest(
      "/accounts/" + account + "/r2/buckets?name_contains="
        + encodeURIComponent(EXPECTED_R2_BUCKET_NAME) + "&per_page=1000",
      { token, headers: { "cf-r2-jurisdiction": "default" } },
    ),
    cloudflareRequest(
      "/accounts/" + account + "/r2/buckets?name_contains="
        + encodeURIComponent(EXPECTED_R2_BUCKET_NAME) + "&per_page=1000",
      { token, headers: { "cf-r2-jurisdiction": "eu" } },
    ),
  ]);
  assertDefaultR2Inventory({
    defaultBuckets: bucketList(defaultResult),
    euBuckets: bucketList(euResult),
  });

  const bucketPath = "/accounts/" + account + "/r2/buckets/"
    + encodeURIComponent(EXPECTED_R2_BUCKET_NAME);
  const defaultHeaders = { "cf-r2-jurisdiction": "default" };
  const [managedDomain, customDomains, cors, lifecycle] = await Promise.all([
    cloudflareRequest(bucketPath + "/domains/managed", {
      token,
      headers: defaultHeaders,
    }),
    cloudflareRequest(bucketPath + "/domains/custom", {
      token,
      headers: defaultHeaders,
    }),
    cloudflareRequest(bucketPath + "/cors", {
      token,
      headers: defaultHeaders,
    }),
    cloudflareRequest(bucketPath + "/lifecycle", {
      token,
      headers: defaultHeaders,
    }),
  ]);
  assertPrivateR2({
    managedDomain,
    customDomains: customDomains?.domains,
  });
  assertR2CorsPolicy(cors);
  assertR2MultipartLifecycle(lifecycle);

  await verifySecretsStoreSecret({
    token,
    account,
    storeId: secretStoreId,
    secretName: piiSecretName,
  });

  const script = encodeURIComponent(EXPECTED_WORKER_NAME);
  const workerSecrets = await cloudflareRequest(
    "/accounts/" + account + "/workers/scripts/" + script + "/secrets",
    { token },
  );
  const secretNames = (Array.isArray(workerSecrets) ? workerSecrets : [])
    .map((secret) => secret?.name)
    .filter(Boolean);
  const missingSecrets = REQUIRED_WORKER_SECRETS.filter((name) =>
    !secretNames.includes(name));
  if (missingSecrets.length) {
    fail("production Worker secrets are missing: "
      + missingSecrets.join(", ") + ".");
  }
  const piiWorkerSecrets = [
    "INTAKE_PII_KEY_CURRENT",
    "INTAKE_PII_KEY_PREVIOUS",
  ].filter((name) => secretNames.includes(name));
  if (piiWorkerSecrets.length) {
    fail("PII key material exists as an ordinary Worker secret: "
      + piiWorkerSecrets.join(", ") + ".");
  }

  if (!postDeploy) {
    return {
      database: EXPECTED_D1_DATABASE_ID,
      bucket: EXPECTED_R2_BUCKET_NAME,
      dataResidency: EXPECTED_DATA_RESIDENCY_MODE,
      processing: EXPECTED_PROCESSING_MODE,
      piiEncryptionKey: "secrets_store_current_verified",
      requiredSecretsPresent: REQUIRED_WORKER_SECRETS,
    };
  }

  const [settings, subdomain, schedules, deployments, productionDomains] =
    await Promise.all([
      cloudflareRequest(
        "/accounts/" + account + "/workers/scripts/" + script + "/settings",
        { token },
      ),
      cloudflareRequest(
        "/accounts/" + account + "/workers/scripts/" + script + "/subdomain",
        { token },
      ),
      cloudflareRequest(
        "/accounts/" + account + "/workers/scripts/" + script + "/schedules",
        { token },
      ),
      cloudflareRequest(
        "/accounts/" + account + "/workers/scripts/" + script + "/deployments",
        { token },
      ),
      Promise.all(EXPECTED_PRODUCTION_HOSTNAMES.map(async (hostname) => {
        const query = new URLSearchParams({ hostname, per_page: "100" });
        const domains = await cloudflareRequest(
          "/accounts/" + account + "/workers/domains?" + query,
          { token },
        );
        const list = Array.isArray(domains)
          ? domains
          : Array.isArray(domains?.domains)
            ? domains.domains
            : [];
        const matches = list.filter((domain) =>
          domain?.hostname === hostname
          && domain?.service === EXPECTED_WORKER_NAME);
        if (matches.length !== 1) {
          fail(hostname + " is not mapped exactly to the production Worker.");
        }
        return { hostname, service: EXPECTED_WORKER_NAME };
      })),
    ]);

  assertWorkerBindings({
    bindings: settings?.bindings,
    secretNames,
    expectedStoreId: secretStoreId,
    expectedSecretName: piiSecretName,
    expectedPiiKeyId: config.vars.INTAKE_PII_KEY_ID,
    expectedBuildSha: expectedDeploySha,
  });
  assertWorkerSubdomainDisabled(subdomain);
  const scheduleList = Array.isArray(schedules?.schedules)
    ? schedules.schedules
    : [];
  if (scheduleList.length) {
    fail("the production Worker has global Cron triggers.");
  }

  const deploymentList = Array.isArray(deployments)
    ? deployments
    : Array.isArray(deployments?.deployments)
      ? deployments.deployments
      : [];
  const newestDeployment = [...deploymentList].sort((left, right) =>
    String(right?.created_on || "").localeCompare(
      String(left?.created_on || ""),
    ))[0];
  const versionId = newestDeployment?.versions?.[0]?.version_id;
  if (!versionId) fail("the active Worker version could not be resolved.");
  const version = await cloudflareRequest(
    "/accounts/" + account + "/workers/scripts/" + script
      + "/versions/" + encodeURIComponent(versionId),
    { token },
  );
  const deployment = assertActiveWorkerDeployment(
    { deployments, version },
    expectedDeploySha,
  );

  return {
    config: validateTemporaryProductionConfig(config),
    database: EXPECTED_D1_DATABASE_ID,
    bucket: EXPECTED_R2_BUCKET_NAME,
    dataResidency: EXPECTED_DATA_RESIDENCY_MODE,
    processing: EXPECTED_PROCESSING_MODE,
    productionDomains,
    deployment,
  };
}

async function loadConfig(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    fail("cannot read a JSON-compatible Wrangler config at " + path + ": "
      + (error instanceof Error ? error.message : String(error)));
  }
}

function cliValue(argv, name, fallback) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
}

export async function main(argv = process.argv.slice(2)) {
  const configOnly = argv.includes("--config-only");
  const postDeploy = argv.includes("--post-deploy");
  assertApprovalPhrase(process.env.AZYLGO_TEMPORARY_NON_EU_APPROVAL);
  assertSecretsStorePermissionAttestation(
    process.env.AZYLGO_SECRETS_STORE_DEPLOY_PERMISSION_VERIFIED,
  );

  const configPath = resolve(cliValue(argv, "--config", "wrangler.jsonc"));
  const config = await loadConfig(configPath);
  const configResult = validateTemporaryProductionConfig(config);

  if (configOnly) {
    console.log(JSON.stringify({
      config: configResult,
      networkChecks: "not-run",
    }));
    return;
  }

  const token = normalizedString(
    process.env.CLOUDFLARE_API_TOKEN,
    "CLOUDFLARE_API_TOKEN",
    /^\S+$/,
  );
  const accountId = normalizedString(
    process.env.CLOUDFLARE_ACCOUNT_ID,
    "CLOUDFLARE_ACCOUNT_ID",
    /^[a-f0-9]{32}$/i,
  );
  const databaseId = normalizedString(
    process.env.CLOUDFLARE_D1_DATABASE_ID,
    "CLOUDFLARE_D1_DATABASE_ID",
    /^[a-f0-9-]{32,64}$/i,
  );
  const databaseName = normalizedString(
    process.env.CLOUDFLARE_D1_DATABASE_NAME,
    "CLOUDFLARE_D1_DATABASE_NAME",
    /^[A-Za-z0-9_-]{1,64}$/,
  );
  const bucketName = normalizedString(
    process.env.CLOUDFLARE_R2_BUCKET_NAME,
    "CLOUDFLARE_R2_BUCKET_NAME",
    /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/,
  );
  const workerName = normalizedString(
    process.env.CLOUDFLARE_WORKER_NAME,
    "CLOUDFLARE_WORKER_NAME",
    /^[A-Za-z0-9_-]{1,64}$/,
  );
  const secretStoreId = normalizedString(
    process.env.CLOUDFLARE_SECRETS_STORE_ID,
    "CLOUDFLARE_SECRETS_STORE_ID",
    /^[a-f0-9]{32}$/i,
  );
  const piiSecretName = normalizedString(
    process.env.INTAKE_PII_KEY_CURRENT_SECRET_NAME,
    "INTAKE_PII_KEY_CURRENT_SECRET_NAME",
    /^[^\s\u0000-\u001F\u007F]{1,128}$/,
  );

  const expected = [
    [accountId, EXPECTED_ACCOUNT_ID, "Cloudflare account"],
    [databaseId, EXPECTED_D1_DATABASE_ID, "D1 database"],
    [databaseName, EXPECTED_D1_DATABASE_NAME, "D1 database name"],
    [bucketName, EXPECTED_R2_BUCKET_NAME, "R2 bucket"],
    [workerName, EXPECTED_WORKER_NAME, "Worker"],
  ];
  for (const [actual, value, label] of expected) {
    if (actual !== value) fail(label + " is not the approved temporary target.");
  }

  const cloudflare = await verifyCloudflareState({
    token,
    config,
    secretStoreId,
    piiSecretName,
    postDeploy,
    expectedDeploySha: process.env.AZYLGO_EXPECTED_DEPLOY_SHA,
  });
  console.log(JSON.stringify({
    config: configResult,
    cloudflare,
    phase: postDeploy ? "post-deploy" : "pre-deploy",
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

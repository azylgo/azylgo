#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const EXPECTED_DLS_ATTESTATION = "enterprise-dls:regional-services-eu:cmb-eu";
export const EXPECTED_RECONCILE_ARM_ATTESTATION =
  "eu-do-alarm:intake-processing-reconcile-r1:armed-and-healthy";
export const EXPECTED_PROCESSOR_PROVISIONING_ATTESTATION =
  "intake-processor-eu:immutable-image-deployed-and-verified";
export const EXPECTED_PRODUCTION_HOSTNAMES = ["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"];
export const EXPECTED_INTERNAL_WORKERS = {
  processor: "azylgo-intake-processing-eu",
  scheduler: "azylgo-intake-processing-reconcile-eu",
};
export const EXPECTED_MAIN_SERVICE_BINDINGS = [
  { binding: "INTAKE_PROCESSING_SCHEDULER", service: "azylgo-intake-processing-reconcile-eu" },
  { binding: "INTAKE_PROCESSING_SERVICE", service: "azylgo-intake-processing-eu" },
];
export const REQUIRED_WORKER_SECRETS = [
  "AUTH_EMAIL_FROM",
  "BETTER_AUTH_SECRET",
  "BREVO_API_KEY",
  "INTAKE_R2_S3_ACCESS_KEY_ID",
  "INTAKE_R2_S3_SECRET_ACCESS_KEY",
];
export const REQUIRED_PII_SECRET_STORE_BINDINGS = ["INTAKE_PII_KEY_CURRENT"];
export const EXPECTED_R2_CORS = {
  origins: ["https://app.azylgo.pl", "https://azylgo.pl"],
  methods: ["PUT"],
  headers: ["content-type", "if-none-match", "x-amz-meta-upload"],
  exposeHeaders: ["etag"],
  maxAgeSeconds: 900,
};
export const EXPECTED_MULTIPART_ABORT_SECONDS = 24 * 60 * 60;

const MAX_RESPONSE_BYTES = 1024 * 1024;
const REQUIRED_FEATURE_FLAGS = {
  AZYLGO_INTAKE_R1_ENABLED: "true",
  AZYLGO_ADMIN_UI_ENABLED: "true",
  AZYLGO_REVIEW_UI_ENABLED: "false",
  AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
};

function fail(message) {
  throw new Error(`Production gate failed: ${message}`);
}

function normalizedString(value, label, pattern) {
  const normalized = String(value || "").trim();
  if (!pattern.test(normalized)) fail(`${label} is missing or invalid.`);
  return normalized;
}

function sortedUnique(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right, "en"));
}

export function assertDataLocalizationAttestation(value) {
  if (String(value || "").trim() !== EXPECTED_DLS_ATTESTATION) {
    fail(
      "the protected production environment has not attested Enterprise DLS, Regional Services EU, and CMB EU.",
    );
  }
  return true;
}

export function assertReconcileSchedulerAttestation(value) {
  if (String(value || "").trim() !== EXPECTED_RECONCILE_ARM_ATTESTATION) {
    fail("the EU reconciliation scheduler has not been manually armed and health-verified.");
  }
  return true;
}

export function assertProcessorProvisioningInputs({
  baseImage,
  debianSnapshot,
  processorImage,
  attestation,
}) {
  const immutableImagePattern = /^[^\s@]+@sha256:[a-f0-9]{64}$/i;
  if (!immutableImagePattern.test(String(baseImage || "").trim())) {
    fail("the processor BASE_IMAGE is not an immutable digest-pinned image reference.");
  }
  if (!/^\d{8}T\d{6}Z$/.test(String(debianSnapshot || "").trim())) {
    fail("the processor Debian snapshot is not an explicit UTC snapshot timestamp.");
  }
  if (!immutableImagePattern.test(String(processorImage || "").trim())) {
    fail("the deployed processor image is not an immutable digest-pinned image reference.");
  }
  if (String(attestation || "").trim() !== EXPECTED_PROCESSOR_PROVISIONING_ATTESTATION) {
    fail("the immutable EU processor image has not been externally provisioned and verified.");
  }
  return true;
}

export function assertPiiSecretStoreConfig(config) {
  const bindings = Array.isArray(config?.secrets_store_secrets)
    ? config.secrets_store_secrets
    : [];
  const allowedNames = new Set(["INTAKE_PII_KEY_CURRENT", "INTAKE_PII_KEY_PREVIOUS"]);
  if (bindings.some((binding) => !allowedNames.has(binding?.binding))) {
    fail("only the declared intake PII keys may use Secrets Store bindings.");
  }
  const current = bindings.filter((binding) => binding?.binding === "INTAKE_PII_KEY_CURRENT");
  if (
    current.length !== 1
    || !/^[a-f0-9]{32}$/i.test(String(current[0]?.store_id || ""))
    || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(String(current[0]?.secret_name || ""))
  ) {
    fail("INTAKE_PII_KEY_CURRENT must be one concrete Secrets Store binding.");
  }
  const keyId = String(config?.vars?.INTAKE_PII_KEY_ID || "");
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) {
    fail("INTAKE_PII_KEY_ID must be a declared non-secret key identifier.");
  }

  const previous = bindings.filter((binding) => binding?.binding === "INTAKE_PII_KEY_PREVIOUS");
  const previousKeyId = String(config?.vars?.INTAKE_PII_PREVIOUS_KEY_ID || "");
  const hasPreviousBinding = previous.length > 0;
  const hasPreviousKeyId = previousKeyId.length > 0;
  if (hasPreviousBinding !== hasPreviousKeyId || previous.length > 1) {
    fail("the previous PII Secrets Store binding and key ID must be configured together.");
  }
  if (hasPreviousBinding) {
    if (
      !/^[a-f0-9]{32}$/i.test(String(previous[0]?.store_id || ""))
      || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(String(previous[0]?.secret_name || ""))
      || !/^[A-Za-z0-9_-]{1,32}$/.test(previousKeyId)
      || previousKeyId === keyId
      || (
        previous[0].store_id === current[0].store_id
        && previous[0].secret_name === current[0].secret_name
      )
    ) {
      fail("the previous PII key rotation binding is invalid.");
    }
  }
  return bindings.map((binding) => binding.binding);
}

export function validateProductionConfig(
  config,
  { requireResources = false, requireSecretDeclarations = true } = {},
) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    fail("Wrangler configuration is not an object.");
  }
  if (config.workers_dev !== false) fail("workers_dev must be false.");
  if (config.preview_urls !== false) fail("preview_urls must be false.");

  const routes = Array.isArray(config.routes) ? config.routes : [];
  const routeHostnames = sortedUnique(routes.map((route) => (
    route && route.custom_domain === true ? String(route.pattern || "").trim().toLowerCase() : ""
  )).filter(Boolean));
  if (
    routes.length !== EXPECTED_PRODUCTION_HOSTNAMES.length
    || JSON.stringify(routeHostnames) !== JSON.stringify([...EXPECTED_PRODUCTION_HOSTNAMES].sort())
  ) {
    fail("routes must contain only the admin.azylgo.pl, app.azylgo.pl and azylgo.pl custom domains.");
  }
  if (config.route !== undefined) fail("the singular route setting must not bypass the branded-domain list.");

  const services = (Array.isArray(config.services) ? config.services : [])
    .map((binding) => ({ binding: binding?.binding, service: binding?.service }))
    .sort((left, right) => String(left.binding).localeCompare(String(right.binding), "en"));
  if (JSON.stringify(services) !== JSON.stringify(EXPECTED_MAIN_SERVICE_BINDINGS)) {
    fail("the main Worker must bind only the EU intake processor and EU reconciliation scheduler.");
  }
  if (config.images?.binding !== "IMAGES") {
    fail("the main Worker must declare the IMAGES binding used by the vinext optimizer.");
  }

  for (const [name, expected] of Object.entries(REQUIRED_FEATURE_FLAGS)) {
    if (config.vars?.[name] !== expected) fail(`${name} must be ${expected}.`);
  }

  const declaredSecrets = sortedUnique(
    Array.isArray(config.secrets?.required) ? config.secrets.required.map(String) : [],
  );
  const missingSecrets = REQUIRED_WORKER_SECRETS.filter((name) => !declaredSecrets.includes(name));
  if (requireSecretDeclarations && missingSecrets.length) {
    fail(`required Worker secrets are not declared: ${missingSecrets.join(", ")}.`);
  }
  const plaintextSecrets = REQUIRED_WORKER_SECRETS.filter((name) => Object.hasOwn(config.vars || {}, name));
  if (plaintextSecrets.length) {
    fail(`secret names must not be stored in vars: ${plaintextSecrets.join(", ")}.`);
  }
  const piiKeyMaterialNames = ["INTAKE_PII_KEY_CURRENT", "INTAKE_PII_KEY_PREVIOUS"];
  const piiAsWorkerSecrets = piiKeyMaterialNames.filter((name) => declaredSecrets.includes(name));
  const piiAsPlaintext = piiKeyMaterialNames.filter((name) => Object.hasOwn(config.vars || {}, name));
  if (piiAsWorkerSecrets.length || piiAsPlaintext.length) {
    fail("PII key material must use Secrets Store bindings, never Worker secrets or vars.");
  }

  const queueProducers = Array.isArray(config.queues?.producers) ? config.queues.producers : [];
  const queueConsumers = Array.isArray(config.queues?.consumers) ? config.queues.consumers : [];
  if (queueProducers.length || queueConsumers.length) {
    fail("global Queue bindings are not allowed for intake data.");
  }
  if (config.ai !== undefined) fail("Workers AI is not allowed in Intake R1 production.");
  if (Array.isArray(config.triggers?.crons) && config.triggers.crons.length) {
    fail("Cron triggers are not allowed to carry or initiate intake data processing in this release.");
  }

  if (requireResources) {
    const databases = Array.isArray(config.d1_databases) ? config.d1_databases : [];
    const database = databases.find((binding) => binding?.binding === "DB");
    if (databases.length !== 1 || !database?.database_id || !database?.database_name) {
      fail("exactly one declared DB D1 binding is required.");
    }
    const buckets = Array.isArray(config.r2_buckets) ? config.r2_buckets : [];
    const bucket = buckets.find((binding) => binding?.binding === "BUCKET");
    if (
      buckets.length !== 1
      || !bucket?.bucket_name
      || String(bucket.jurisdiction || "").toLowerCase() !== "eu"
    ) {
      fail("exactly one declared private BUCKET R2 binding with jurisdiction eu is required.");
    }
    if (config.vars?.INTAKE_R2_ACCOUNT_ID === undefined || config.vars?.INTAKE_R2_BUCKET_NAME === undefined) {
      fail("direct R2 account and bucket settings must be declared in the generated production config.");
    }
    assertPiiSecretStoreConfig(config);
  }

  return {
    hostnames: routeHostnames,
    requiredSecrets: declaredSecrets.filter((name) => REQUIRED_WORKER_SECRETS.includes(name)),
    piiKeyBinding: requireResources ? "secrets_store" : "required_in_generated_config",
    adminEnabled: true,
    reviewEnabled: false,
    postReviewEnabled: false,
  };
}

export function assertEuD1(database, { databaseId, databaseName }) {
  if (
    database?.uuid !== databaseId
    || database?.name !== databaseName
    || String(database?.jurisdiction || "").toLowerCase() !== "eu"
  ) {
    fail("the selected existing D1 database is not the expected EU-jurisdiction resource.");
  }
  return true;
}

export function assertEuR2Inventory({ euBuckets, defaultBuckets }, bucketName) {
  const euMatches = (Array.isArray(euBuckets) ? euBuckets : []).filter((bucket) => bucket?.name === bucketName);
  const defaultMatches = (Array.isArray(defaultBuckets) ? defaultBuckets : [])
    .filter((bucket) => bucket?.name === bucketName);
  if (defaultMatches.length) {
    fail("a same-named default-jurisdiction R2 bucket exists and must not be used for intake.");
  }
  if (
    euMatches.length !== 1
    || String(euMatches[0]?.jurisdiction || "").toLowerCase() !== "eu"
  ) {
    fail("the expected existing R2 bucket was not uniquely verified in the EU jurisdiction.");
  }
  return euMatches[0];
}

export function assertPrivateR2({ managedDomain, customDomains }) {
  if (managedDomain?.enabled !== false) fail("the R2-managed r2.dev public domain must be disabled.");
  const enabledCustomDomains = (Array.isArray(customDomains) ? customDomains : [])
    .filter((domain) => domain?.enabled === true);
  if (enabledCustomDomains.length) fail("the intake R2 bucket must not expose an enabled custom domain.");
  return true;
}
export function assertR2CorsPolicy(config) {
  const rules = Array.isArray(config?.rules) ? config.rules : [];
  if (rules.length !== 1) fail("the intake R2 bucket must have exactly one production CORS rule.");
  const rule = rules[0] || {};
  const origins = sortedUnique((rule.allowed?.origins || []).map((value) => String(value).toLowerCase()));
  const methods = sortedUnique((rule.allowed?.methods || []).map((value) => String(value).toUpperCase()));
  const headers = sortedUnique((rule.allowed?.headers || []).map((value) => String(value).toLowerCase()));
  const exposeHeaders = sortedUnique((rule.exposeHeaders || []).map((value) => String(value).toLowerCase()));
  if (
    JSON.stringify(origins) !== JSON.stringify(EXPECTED_R2_CORS.origins)
    || JSON.stringify(methods) !== JSON.stringify(EXPECTED_R2_CORS.methods)
    || JSON.stringify(headers) !== JSON.stringify(EXPECTED_R2_CORS.headers)
    || JSON.stringify(exposeHeaders) !== JSON.stringify(EXPECTED_R2_CORS.exposeHeaders)
    || rule.maxAgeSeconds !== EXPECTED_R2_CORS.maxAgeSeconds
  ) {
    fail("the intake R2 CORS policy must be exact for the two branded origins and signed PUT headers.");
  }
  return true;
}

export function assertR2MultipartLifecycle(config) {
  const rules = Array.isArray(config?.rules) ? config.rules : [];
  if (rules.length !== 1) {
    fail("the intake R2 bucket must have exactly one lifecycle rule.");
  }
  const rule = rules[0] || {};
  const additionalTransitions = Object.keys(rule).filter((key) => (
    key !== "abortMultipartUploadsTransition"
    && /delete|expire|transition/i.test(key)
  ));
  if (additionalTransitions.length) {
    fail("the intake R2 lifecycle must not delete completed objects or add storage transitions.");
  }
  if (
    rule?.enabled !== true
    || String(rule?.conditions?.prefix ?? "") !== ""
    || String(rule?.abortMultipartUploadsTransition?.condition?.type || "").toLowerCase() !== "age"
    || rule?.abortMultipartUploadsTransition?.condition?.maxAge !== EXPECTED_MULTIPART_ABORT_SECONDS
  ) {
    fail("the intake R2 bucket must abort all incomplete multipart uploads at exactly 24 hours.");
  }
  return true;
}

export function assertRegionalServices(hostname, regionalHostname) {
  if (
    String(regionalHostname?.hostname || "").toLowerCase() !== hostname
    || String(regionalHostname?.region_key || "").toLowerCase() !== "eu"
  ) {
    fail(`${hostname} is not verified as a Regional Services EU hostname.`);
  }
  return true;
}

export function assertCustomerMetadataBoundary(config) {
  if (
    String(config?.regions || "").toLowerCase() !== "eu"
    || config?.allow_out_of_region_access !== false
  ) {
    fail("Customer Metadata Boundary must be EU with out-of-region access disabled.");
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
  expectedVars = {},
  expectedPiiCurrent,
  expectedPiiPrevious,
  expectedResources,
}) {
  const list = Array.isArray(bindings) ? bindings : [];
  const requiredBindings = [
    ["ASSETS", "assets"],
    ["IMAGES", "images"],
    ["DB", "d1"],
    ["BUCKET", "r2_bucket"],
    ["INTAKE_PII_KEY_CURRENT", "secrets_store_secret"],
    ["INTAKE_PROCESSING_SCHEDULER", "service"],
    ["INTAKE_PROCESSING_SERVICE", "service"],
  ];
  const missingBindings = requiredBindings.filter(([name, type]) => (
    !list.some((binding) => binding?.name === name && binding?.type === type)
  ));
  if (missingBindings.length) {
    fail(`production bindings are missing: ${missingBindings.map(([name, type]) => `${name}:${type}`).join(", ")}.`);
  }
  if (expectedResources) {
    const database = list.find((binding) => binding?.name === "DB");
    const bucket = list.find((binding) => binding?.name === "BUCKET");
    if ((database?.id ?? database?.database_id) !== expectedResources.databaseId) {
      fail("deployed DB binding does not match the protected EU database.");
    }
    if (bucket?.bucket_name !== expectedResources.bucketName) {
      fail("deployed BUCKET binding does not match the protected EU bucket.");
    }
  }
  for (const expected of EXPECTED_MAIN_SERVICE_BINDINGS) {
    const binding = list.find((candidate) => candidate?.name === expected.binding);
    if (binding?.type !== "service" || binding?.service !== expected.service) {
      fail(`deployed service binding ${expected.binding} is missing or invalid.`);
    }
  }
  if (list.some((binding) => binding?.type === "ai")) {
    fail("Workers AI is bound to Intake R1 production.");
  }
  const plainText = new Map(list
    .filter((binding) => binding?.type === "plain_text" && typeof binding?.name === "string")
    .map((binding) => [binding.name, String(binding.text ?? "")]));
  for (const [name, expected] of Object.entries({ ...REQUIRED_FEATURE_FLAGS, ...expectedVars })) {
    if (plainText.get(name) !== expected) fail(`deployed variable ${name} is missing or invalid.`);
  }
  if (expectedPiiCurrent) {
    const binding = list.find((candidate) => candidate?.name === "INTAKE_PII_KEY_CURRENT");
    if (
      binding?.type !== "secrets_store_secret"
      || binding?.store_id !== expectedPiiCurrent.storeId
      || binding?.secret_name !== expectedPiiCurrent.secretName
    ) {
      fail("the deployed current PII key does not match the protected Secrets Store reference.");
    }
  }
  const names = new Set(Array.isArray(secretNames) ? secretNames : []);
  const missingSecrets = REQUIRED_WORKER_SECRETS.filter((name) => !names.has(name));
  if (missingSecrets.length) fail(`production Worker secrets are missing: ${missingSecrets.join(", ")}.`);
  if (names.has("INTAKE_PII_KEY_CURRENT") || names.has("INTAKE_PII_KEY_PREVIOUS")) {
    fail("PII key material is configured as an ordinary Worker secret.");
  }
  const previousPii = list.filter((binding) => binding?.name === "INTAKE_PII_KEY_PREVIOUS");
  if (expectedPiiPrevious) {
    if (
      previousPii.length !== 1
      || previousPii[0]?.type !== "secrets_store_secret"
      || previousPii[0]?.store_id !== expectedPiiPrevious.storeId
      || previousPii[0]?.secret_name !== expectedPiiPrevious.secretName
    ) {
      fail("the deployed previous PII key does not match the protected Secrets Store reference.");
    }
  } else if (previousPii.length) {
    fail("an undeclared previous PII key binding is present in production.");
  }
  const queueBindings = list.filter((binding) => String(binding?.type || "").toLowerCase().includes("queue"));
  if (queueBindings.length) fail("global Queue bindings are present on the production Worker.");
  return true;
}

export function assertInternalWorkerSettings({
  processorBindings,
  schedulerBindings,
  databaseId,
  bucketName,
  secretStoreId,
  piiCurrentSecretName,
  piiKeyId,
  piiPreviousSecretName,
  piiPreviousKeyId,
}) {
  const processor = Array.isArray(processorBindings) ? processorBindings : [];
  const scheduler = Array.isArray(schedulerBindings) ? schedulerBindings : [];
  const processorAllowed = new Map([
    ["INTAKE_PROCESSOR", "durable_object_namespace"],
    ["DB", "d1"],
    ["BUCKET", "r2_bucket"],
    ["INTAKE_PII_KEY_CURRENT", "secrets_store_secret"],
    ["INTAKE_PII_KEY_ID", "plain_text"],
    ["INTAKE_PROCESSOR_VERSION", "plain_text"],
    ...(piiPreviousSecretName ? [
      ["INTAKE_PII_KEY_PREVIOUS", "secrets_store_secret"],
      ["INTAKE_PII_PREVIOUS_KEY_ID", "plain_text"],
    ] : []),
  ]);
  const schedulerAllowed = new Map([
    ["INTAKE_PROCESSING_RECONCILE_SCHEDULER", "durable_object_namespace"],
    ["INTAKE_PROCESSING_SERVICE", "service"],
  ]);
  const assertExactBindings = (bindings, allowed, label) => {
    if (bindings.length !== allowed.size) {
      fail(`${label} bindings are not the exact reviewed set.`);
    }
    const names = new Set();
    for (const binding of bindings) {
      if (
        typeof binding?.name !== "string"
        || names.has(binding.name)
        || allowed.get(binding.name) !== binding.type
      ) {
        fail(`${label} bindings are not the exact reviewed set.`);
      }
      names.add(binding.name);
    }
  };
  assertExactBindings(processor, processorAllowed, "the EU processor");
  assertExactBindings(scheduler, schedulerAllowed, "the constant-only reconciliation scheduler");
  const processorBinding = (name, type) => processor.find(
    (binding) => binding?.name === name && binding?.type === type,
  );
  const schedulerBinding = (name, type) => scheduler.find(
    (binding) => binding?.name === name && binding?.type === type,
  );
  const processorDo = processorBinding("INTAKE_PROCESSOR", "durable_object_namespace");
  if (processorDo?.class_name !== "IntakeProcessorContainer") {
    fail("the EU processor container Durable Object binding is missing or invalid.");
  }
  const database = processorBinding("DB", "d1");
  if ((database?.id ?? database?.database_id) !== databaseId) {
    fail("the EU processor DB binding does not match production.");
  }
  if (processorBinding("BUCKET", "r2_bucket")?.bucket_name !== bucketName) {
    fail("the EU processor R2 binding does not match production.");
  }
  const pii = processorBinding("INTAKE_PII_KEY_CURRENT", "secrets_store_secret");
  if (pii?.store_id !== secretStoreId || pii?.secret_name !== piiCurrentSecretName) {
    fail("the EU processor PII key binding does not match production.");
  }
  const keyId = processorBinding("INTAKE_PII_KEY_ID", "plain_text");
  if (keyId?.text !== piiKeyId) fail("the EU processor PII key ID does not match production.");
  const processorVersion = processorBinding("INTAKE_PROCESSOR_VERSION", "plain_text");
  if (processorVersion?.text !== "intake-r1") {
    fail("the EU processor release marker is missing or invalid.");
  }
  const previousPiiBindings = processor.filter(
    (binding) => binding?.name === "INTAKE_PII_KEY_PREVIOUS",
  );
  const previousKeyIdBindings = processor.filter(
    (binding) => binding?.name === "INTAKE_PII_PREVIOUS_KEY_ID",
  );
  if (piiPreviousSecretName) {
    if (
      previousPiiBindings.length !== 1
      || previousPiiBindings[0]?.type !== "secrets_store_secret"
      || previousPiiBindings[0]?.store_id !== secretStoreId
      || previousPiiBindings[0]?.secret_name !== piiPreviousSecretName
      || previousKeyIdBindings.length !== 1
      || previousKeyIdBindings[0]?.type !== "plain_text"
      || previousKeyIdBindings[0]?.text !== piiPreviousKeyId
    ) {
      fail("the EU processor previous PII key rotation pair does not match production.");
    }
  } else if (previousPiiBindings.length || previousKeyIdBindings.length) {
    fail("the EU processor has an undeclared previous PII key rotation binding.");
  }

  const schedulerDo = schedulerBinding(
    "INTAKE_PROCESSING_RECONCILE_SCHEDULER",
    "durable_object_namespace",
  );
  if (schedulerDo?.class_name !== "IntakeProcessingReconcileScheduler") {
    fail("the EU reconciliation scheduler Durable Object binding is missing or invalid.");
  }
  const downstream = schedulerBinding("INTAKE_PROCESSING_SERVICE", "service");
  if (downstream?.service !== EXPECTED_INTERNAL_WORKERS.processor) {
    fail("the reconciliation scheduler downstream service binding is missing or invalid.");
  }
  return true;
}

export function assertActiveWorkerDeployment({ deployments, version }, expectedSha) {
  const sha = String(expectedSha || "").trim().toLowerCase();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) {
    fail("the expected deployed commit SHA is missing or invalid.");
  }
  const list = Array.isArray(deployments)
    ? deployments
    : (Array.isArray(deployments?.deployments) ? deployments.deployments : []);
  const active = list[0];
  const activeVersions = Array.isArray(active?.versions) ? active.versions : [];
  if (
    activeVersions.length !== 1
    || activeVersions[0]?.percentage !== 100
    || !activeVersions[0]?.version_id
  ) {
    fail("the active Worker deployment is not one exact 100% version.");
  }
  const activeVersionId = String(activeVersions[0].version_id);
  if (String(version?.id || "") !== activeVersionId) {
    fail("the active Worker version metadata does not match the deployment.");
  }
  const annotations = version?.annotations || version?.metadata?.annotations || {};
  if (String(annotations?.["workers/tag"] || "").trim().toLowerCase() !== sha) {
    fail("the active Worker version tag does not match the exact release commit SHA.");
  }
  return { versionId: activeVersionId, sha };
}
function cloudflareError(status, payload) {
  const details = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map((error) => [error?.code, error?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function cloudflareRequest(path, { token, headers = {} } = {}) {
  const response = await fetch(`${CLOUDFLARE_API_ROOT}${path}`, {
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...headers,
    },
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) fail("Cloudflare API response exceeded the safe size limit.");
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      fail(`Cloudflare returned non-JSON data with HTTP ${response.status}.`);
    }
  }
  if (!response.ok || payload.success === false) throw new Error(cloudflareError(response.status, payload));
  return payload.result;
}

function bucketList(result) {
  return Array.isArray(result?.buckets) ? result.buckets : [];
}

async function verifyCloudflareState({
  token,
  accountId,
  databaseId,
  databaseName,
  bucketName,
  zoneName,
  workerName,
  secretStoreId,
  piiCurrentSecretName,
  piiKeyId,
  piiPreviousSecretName,
  piiPreviousKeyId,
  postDeploy,
  expectedDeploySha,
}) {
  const account = encodeURIComponent(accountId);
  const database = await cloudflareRequest(
    `/accounts/${account}/d1/database/${encodeURIComponent(databaseId)}`,
    { token },
  );
  assertEuD1(database, { databaseId, databaseName });

  const [euResult, defaultResult] = await Promise.all([
    cloudflareRequest(
      `/accounts/${account}/r2/buckets?name_contains=${encodeURIComponent(bucketName)}&per_page=1000`,
      { token, headers: { "cf-r2-jurisdiction": "eu" } },
    ),
    cloudflareRequest(
      `/accounts/${account}/r2/buckets?name_contains=${encodeURIComponent(bucketName)}&per_page=1000`,
      { token, headers: { "cf-r2-jurisdiction": "default" } },
    ),
  ]);
  assertEuR2Inventory({ euBuckets: bucketList(euResult), defaultBuckets: bucketList(defaultResult) }, bucketName);

  const bucketApiPath = `/accounts/${account}/r2/buckets/${encodeURIComponent(bucketName)}`;
  const bucketPath = `${bucketApiPath}/domains`;
  const [managedDomain, customDomainResult, cors, lifecycle] = await Promise.all([
    cloudflareRequest(`${bucketPath}/managed`, {
      token,
      headers: { "cf-r2-jurisdiction": "eu" },
    }),
    cloudflareRequest(`${bucketPath}/custom`, {
      token,
      headers: { "cf-r2-jurisdiction": "eu" },
    }),
    cloudflareRequest(`${bucketApiPath}/cors`, {
      token,
      headers: { "cf-r2-jurisdiction": "eu" },
    }),
    cloudflareRequest(`${bucketApiPath}/lifecycle`, {
      token,
      headers: { "cf-r2-jurisdiction": "eu" },
    }),
  ]);
  assertPrivateR2({ managedDomain, customDomains: customDomainResult?.domains });
  assertR2CorsPolicy(cors);
  assertR2MultipartLifecycle(lifecycle);

  const zoneQuery = new URLSearchParams({ name: zoneName, status: "active", per_page: "50" });
  const zones = await cloudflareRequest(`/zones?${zoneQuery}`, { token });
  const exactZones = (Array.isArray(zones) ? zones : [])
    .filter((zone) => zone?.name === zoneName && zone?.status === "active");
  if (exactZones.length !== 1 || !exactZones[0]?.id) fail(`expected one active ${zoneName} zone.`);
  const zoneId = encodeURIComponent(exactZones[0].id);

  const regionalStates = await Promise.all(EXPECTED_PRODUCTION_HOSTNAMES.map(async (hostname) => {
    const state = await cloudflareRequest(
      `/zones/${zoneId}/addressing/regional_hostnames/${encodeURIComponent(hostname)}`,
      { token },
    );
    assertRegionalServices(hostname, state);
    return { hostname, region: "eu" };
  }));

  const cmb = await cloudflareRequest(`/accounts/${account}/logs/control/cmb/config`, { token });
  assertCustomerMetadataBoundary(cmb);

  const internalStates = await Promise.all(Object.entries(EXPECTED_INTERNAL_WORKERS).map(
    async ([role, service]) => {
      const script = encodeURIComponent(service);
      const domainQuery = new URLSearchParams({ service, per_page: "100" });
      const [settings, subdomain, schedules, domains] = await Promise.all([
        cloudflareRequest(`/accounts/${account}/workers/scripts/${script}/settings`, { token }),
        cloudflareRequest(`/accounts/${account}/workers/scripts/${script}/subdomain`, { token }),
        cloudflareRequest(`/accounts/${account}/workers/scripts/${script}/schedules`, { token }),
        cloudflareRequest(`/accounts/${account}/workers/domains?${domainQuery}`, { token }),
      ]);
      assertWorkerSubdomainDisabled(subdomain);
      const scheduleList = Array.isArray(schedules?.schedules) ? schedules.schedules : [];
      if (scheduleList.length) fail(`${role} internal Worker has a global Cron trigger.`);
      const domainList = Array.isArray(domains)
        ? domains
        : (Array.isArray(domains?.domains) ? domains.domains : []);
      if (domainList.some((domain) => domain?.service === service)) {
        fail(`${role} internal Worker has a public custom domain.`);
      }
      return { role, service, bindings: settings?.bindings };
    },
  ));
  const zoneRoutes = await cloudflareRequest(`/zones/${zoneId}/workers/routes`, { token });
  const routeList = Array.isArray(zoneRoutes)
    ? zoneRoutes
    : (Array.isArray(zoneRoutes?.routes) ? zoneRoutes.routes : []);
  for (const { role, service } of internalStates) {
    if (routeList.some((route) => route?.script === service)) {
      fail(`${role} internal Worker has a public zone route.`);
    }
  }
  assertInternalWorkerSettings({
    processorBindings: internalStates.find((state) => state.role === "processor")?.bindings,
    schedulerBindings: internalStates.find((state) => state.role === "scheduler")?.bindings,
    databaseId,
    bucketName,
    secretStoreId,
    piiCurrentSecretName,
    piiKeyId,
    piiPreviousSecretName,
    piiPreviousKeyId,
  });
  async function verifyPiiStoreSecret(secretName, label) {
    const secretQuery = new URLSearchParams({ name: secretName, per_page: "100" });
    const storeSecrets = await cloudflareRequest(
      `/accounts/${account}/secrets_store/stores/${encodeURIComponent(secretStoreId)}/secrets?${secretQuery}`,
      { token },
    );
    const secretList = Array.isArray(storeSecrets)
      ? storeSecrets
      : (Array.isArray(storeSecrets?.secrets) ? storeSecrets.secrets : []);
    const matches = secretList.filter((secret) => (
      secret?.name === secretName
      && secret?.status === "active"
      && Array.isArray(secret?.scopes)
      && secret.scopes.includes("workers")
    ));
    if (matches.length !== 1) {
      fail(`the active ${label} PII encryption key was not verified in Secrets Store with workers scope.`);
    }
  }
  await verifyPiiStoreSecret(piiCurrentSecretName, "current");
  if (piiPreviousSecretName) await verifyPiiStoreSecret(piiPreviousSecretName, "previous");

  const secrets = await cloudflareRequest(
    `/accounts/${account}/workers/scripts/${encodeURIComponent(workerName)}/secrets`,
    { token },
  );
  const secretNames = (Array.isArray(secrets) ? secrets : []).map((secret) => secret?.name).filter(Boolean);
  const missingSecrets = REQUIRED_WORKER_SECRETS.filter((name) => !secretNames.includes(name));
  if (missingSecrets.length) fail(`production Worker secrets are missing: ${missingSecrets.join(", ")}.`);

  if (postDeploy) {
    const script = encodeURIComponent(workerName);
    const [settings, subdomain, schedules, deployments, productionDomains] = await Promise.all([
      cloudflareRequest(
        `/accounts/${account}/workers/scripts/${script}/settings`,
        { token },
      ),
      cloudflareRequest(
        `/accounts/${account}/workers/scripts/${script}/subdomain`,
        { token },
      ),
      cloudflareRequest(
        `/accounts/${account}/workers/scripts/${script}/schedules`,
        { token },
      ),
      cloudflareRequest(`/accounts/${account}/workers/scripts/${script}/deployments`, { token }),
      Promise.all(EXPECTED_PRODUCTION_HOSTNAMES.map(async (hostname) => {
        const query = new URLSearchParams({ hostname, per_page: "100" });
        const domains = await cloudflareRequest(`/accounts/${account}/workers/domains?${query}`, { token });
        const domainList = Array.isArray(domains)
          ? domains
          : (Array.isArray(domains?.domains) ? domains.domains : []);
        const matches = domainList.filter((domain) => domain?.hostname === hostname);
        if (matches.length !== 1 || matches[0]?.service !== workerName) {
          fail(`${hostname} is not mapped exactly to the deployed production Worker.`);
        }
        return { hostname, service: workerName };
      })),
    ]);
    assertWorkerBindings({
      bindings: settings?.bindings,
      secretNames,
      expectedVars: {
        INTAKE_R2_ACCOUNT_ID: accountId,
        INTAKE_R2_BUCKET_NAME: bucketName,
        INTAKE_PII_KEY_ID: piiKeyId,
        ...(piiPreviousKeyId ? { INTAKE_PII_PREVIOUS_KEY_ID: piiPreviousKeyId } : {}),
      },
      expectedPiiCurrent: { storeId: secretStoreId, secretName: piiCurrentSecretName },
      expectedPiiPrevious: piiPreviousSecretName
        ? { storeId: secretStoreId, secretName: piiPreviousSecretName }
        : undefined,
      expectedResources: { databaseId, bucketName },
    });
    assertWorkerSubdomainDisabled(subdomain);
    const scheduleList = Array.isArray(schedules?.schedules) ? schedules.schedules : [];
    if (scheduleList.length) fail("production Worker has global Cron triggers configured.");
    const deploymentList = Array.isArray(deployments)
      ? deployments
      : (Array.isArray(deployments?.deployments) ? deployments.deployments : []);
    const activeVersionId = deploymentList[0]?.versions?.[0]?.version_id;
    if (!activeVersionId) fail("the active Worker version could not be resolved.");
    const version = await cloudflareRequest(
      `/accounts/${account}/workers/scripts/${script}/versions/${encodeURIComponent(activeVersionId)}`,
      { token },
    );
    const deployed = assertActiveWorkerDeployment({ deployments, version }, expectedDeploySha);
    return {
      database: { name: databaseName, jurisdiction: "eu" },
      bucket: {
        name: bucketName,
        jurisdiction: "eu",
        public: false,
        cors: "exact_branded_put_only",
        abortIncompleteMultipartAfterSeconds: EXPECTED_MULTIPART_ABORT_SECONDS,
      },
      regionalServices: regionalStates,
      productionDomains,
      customerMetadataBoundary: { region: "eu", outOfRegionAccess: false },
      requiredSecretsPresent: REQUIRED_WORKER_SECRETS,
      piiEncryptionKey: piiPreviousSecretName
        ? "secrets_store_current_and_previous_verified"
        : "secrets_store_current_verified",
      workerSubdomain: "disabled",
      deployment: deployed,
    };
  }

  return {
    database: { name: databaseName, jurisdiction: "eu" },
    bucket: {
      name: bucketName,
      jurisdiction: "eu",
      public: false,
      cors: "exact_branded_put_only",
      abortIncompleteMultipartAfterSeconds: EXPECTED_MULTIPART_ABORT_SECONDS,
    },
    regionalServices: regionalStates,
    customerMetadataBoundary: { region: "eu", outOfRegionAccess: false },
    requiredSecretsPresent: REQUIRED_WORKER_SECRETS,
    piiEncryptionKey: piiPreviousSecretName
      ? "secrets_store_current_and_previous_verified"
      : "secrets_store_current_verified",
    workerSubdomain: "checked_after_deploy",
  };
}

async function loadConfig(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    fail(`cannot read a JSON-compatible Wrangler config at ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function cliValue(argv, name, fallback) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
}

export async function main(argv = process.argv.slice(2)) {
  const configOnly = argv.includes("--config-only");
  const postDeploy = argv.includes("--post-deploy");
  const configPath = resolve(cliValue(argv, "--config", "wrangler.jsonc"));
  const config = await loadConfig(configPath);
  const configResult = validateProductionConfig(config, {
    requireResources: !configOnly,
    requireSecretDeclarations: configOnly,
  });
  if (configOnly) {
    console.log(JSON.stringify({ config: configResult, networkChecks: "not-run" }));
    return;
  }

  assertDataLocalizationAttestation(process.env.AZYLGO_CF_EU_DATA_LOCALIZATION_VERIFIED);
  assertReconcileSchedulerAttestation(process.env.AZYLGO_RECONCILE_SCHEDULER_ARM_VERIFIED);
  assertProcessorProvisioningInputs({
    baseImage: process.env.INTAKE_PROCESSOR_BASE_IMAGE,
    debianSnapshot: process.env.INTAKE_PROCESSOR_DEBIAN_SNAPSHOT,
    processorImage: process.env.INTAKE_PROCESSOR_IMAGE_URI,
    attestation: process.env.AZYLGO_INTAKE_PROCESSOR_DEPLOYMENT_VERIFIED,
  });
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
    /^[a-zA-Z0-9_-]{1,64}$/,
  );
  const bucketName = normalizedString(
    process.env.CLOUDFLARE_R2_BUCKET_NAME,
    "CLOUDFLARE_R2_BUCKET_NAME",
    /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/,
  );
  const zoneName = normalizedString(
    process.env.CLOUDFLARE_ZONE_NAME,
    "CLOUDFLARE_ZONE_NAME",
    /^[a-z0-9.-]+$/,
  );
  const workerName = normalizedString(
    process.env.CLOUDFLARE_WORKER_NAME,
    "CLOUDFLARE_WORKER_NAME",
    /^[a-zA-Z0-9_-]{1,128}$/,
  );
  const secretStoreId = normalizedString(
    process.env.CLOUDFLARE_SECRETS_STORE_ID,
    "CLOUDFLARE_SECRETS_STORE_ID",
    /^[a-f0-9]{32}$/i,
  );
  const piiCurrentSecretName = normalizedString(
    process.env.INTAKE_PII_KEY_CURRENT_SECRET_NAME,
    "INTAKE_PII_KEY_CURRENT_SECRET_NAME",
    /^[^\s\u0000-\u001F\u007F]{1,128}$/,
  );
  const piiKeyId = normalizedString(
    process.env.INTAKE_PII_KEY_ID,
    "INTAKE_PII_KEY_ID",
    /^[A-Za-z0-9_-]{1,32}$/,
  );
  const rawPreviousSecretName = String(process.env.INTAKE_PII_KEY_PREVIOUS_SECRET_NAME || "").trim();
  const rawPreviousKeyId = String(process.env.INTAKE_PII_PREVIOUS_KEY_ID || "").trim();
  if (Boolean(rawPreviousSecretName) !== Boolean(rawPreviousKeyId)) {
    fail("the protected previous PII secret name and key ID must be configured together.");
  }
  const piiPreviousSecretName = rawPreviousSecretName
    ? normalizedString(
      rawPreviousSecretName,
      "INTAKE_PII_KEY_PREVIOUS_SECRET_NAME",
      /^[^\s\u0000-\u001F\u007F]{1,128}$/,
    )
    : undefined;
  const piiPreviousKeyId = rawPreviousKeyId
    ? normalizedString(rawPreviousKeyId, "INTAKE_PII_PREVIOUS_KEY_ID", /^[A-Za-z0-9_-]{1,32}$/)
    : undefined;
  if (piiPreviousSecretName === piiCurrentSecretName || piiPreviousKeyId === piiKeyId) {
    fail("current and previous PII key references must be distinct.");
  }
  const token = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (!token) fail("CLOUDFLARE_API_TOKEN is missing.");
  const expectedDeploySha = postDeploy
    ? normalizedString(
      process.env.AZYLGO_EXPECTED_DEPLOY_SHA,
      "AZYLGO_EXPECTED_DEPLOY_SHA",
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i,
    ).toLowerCase()
    : undefined;

  const boundDatabase = config.d1_databases?.find((binding) => binding?.binding === "DB");
  const boundBucket = config.r2_buckets?.find((binding) => binding?.binding === "BUCKET");
  if (boundDatabase?.database_id !== databaseId || boundDatabase?.database_name !== databaseName) {
    fail("generated DB binding does not match the protected production resource identifiers.");
  }
  if (boundBucket?.bucket_name !== bucketName || config.vars?.INTAKE_R2_BUCKET_NAME !== bucketName) {
    fail("generated BUCKET binding does not match the direct-upload bucket setting.");
  }
  if (config.vars?.INTAKE_R2_ACCOUNT_ID !== accountId) {
    fail("generated direct-upload account setting does not match the production account.");
  }
  const currentPiiBinding = config.secrets_store_secrets
    ?.find((binding) => binding?.binding === "INTAKE_PII_KEY_CURRENT");
  if (
    currentPiiBinding?.store_id !== secretStoreId
    || currentPiiBinding?.secret_name !== piiCurrentSecretName
    || config.vars?.INTAKE_PII_KEY_ID !== piiKeyId
  ) {
    fail("generated PII key bindings do not match the protected production identifiers.");
  }
  const previousPiiBinding = config.secrets_store_secrets
    ?.find((binding) => binding?.binding === "INTAKE_PII_KEY_PREVIOUS");
  if (piiPreviousSecretName) {
    if (
      previousPiiBinding?.store_id !== secretStoreId
      || previousPiiBinding?.secret_name !== piiPreviousSecretName
      || config.vars?.INTAKE_PII_PREVIOUS_KEY_ID !== piiPreviousKeyId
    ) {
      fail("generated previous PII key binding does not match the protected production identifiers.");
    }
  } else if (previousPiiBinding || config.vars?.INTAKE_PII_PREVIOUS_KEY_ID !== undefined) {
    fail("generated config contains an undeclared previous PII key.");
  }

  const cloudflare = await verifyCloudflareState({
    token,
    accountId,
    databaseId,
    databaseName,
    bucketName,
    zoneName,
    workerName,
    secretStoreId,
    piiCurrentSecretName,
    piiKeyId,
    piiPreviousSecretName,
    piiPreviousKeyId,
    postDeploy,
    expectedDeploySha,
  });
  console.log(JSON.stringify({ config: configResult, cloudflare, phase: postDeploy ? "post-deploy" : "pre-deploy" }));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

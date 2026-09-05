import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FULL_WORKER_ORDER } from "./cloudflare-full-worker-release.mjs";
import { retainedCabinetWorkers } from "./cloudflare-retained-cabinet.mjs";

const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const AUDIT_LOCK_BUCKET_NAME = "azylgo-audit-archive-eu";
// The private AI Worker is an external prerequisite: it is not rendered, deployed
// or rolled back by the full-cabinet release scripts, but other managed Workers
// hold live service bindings to it and the resource manifest still lists it.
const EXTERNAL_PRIVATE_AI_WORKER = "azylgo-private-ai-eu";
const DERIVATIVES_BUCKET_NAME = "azylgo-derivatives-eu";
const DERIVATIVES_MULTIPART_ABORT_SECONDS = 24 * 60 * 60;
const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const DATABASE_ID_PATTERN = /^[a-f0-9-]{32,64}$/i;
const VERSION_ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const WORKER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,63}$/;
const RESOURCE_BINDING_TYPES = new Set(["d1", "queue", "r2_bucket", "service", "vpc_service"]);

export const REQUIRED_EVIDENCE = Object.freeze([
  "accessPolicyActive",
  "r2PublicAccessDisabled",
  "r2EuJurisdictionVerified",
  "derivativesMultipartAbortLifecycleActive",
  "auditObjectLockActive",
  "emailSenderVerified",
  "queuesAndDlqsCreated",
  "d1RestoreDrillPassed",
  "serviceBindingsResolved",
]);

export const MANUAL_OR_HISTORICAL_ATTESTATIONS = Object.freeze([
  "accessPolicyActive",
  "emailSenderVerified",
  "d1RestoreDrillPassed",
]);

export const LIVE_RECHECKED_ATTESTATIONS = Object.freeze([
  "r2PublicAccessDisabled",
  "r2EuJurisdictionVerified",
  "derivativesMultipartAbortLifecycleActive",
  "auditObjectLockActive",
  "queuesAndDlqsCreated",
  "serviceBindingsResolved",
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function requireAuditLockTopology(r2, label) {
  const lockedBuckets = r2.filter(({ objectLock }) => objectLock === true);
  invariant(
    lockedBuckets.length === 1 && lockedBuckets[0]?.name === AUDIT_LOCK_BUCKET_NAME,
    `${label} must require one all-object lock on ${AUDIT_LOCK_BUCKET_NAME}.`,
  );
}

function requireDerivativeMultipartLifecycle(r2, label) {
  const lifecycleBuckets = r2.filter(({ abortIncompleteMultipartUploadsAfterSeconds }) => (
    abortIncompleteMultipartUploadsAfterSeconds !== undefined
  ));
  invariant(
    lifecycleBuckets.length === 1
      && lifecycleBuckets[0]?.name === DERIVATIVES_BUCKET_NAME
      && lifecycleBuckets[0]?.abortIncompleteMultipartUploadsAfterSeconds
        === DERIVATIVES_MULTIPART_ABORT_SECONDS,
    `${label} must require a 24-hour all-prefix incomplete multipart abort lifecycle on ${DERIVATIVES_BUCKET_NAME}.`,
  );
}

function exactRelease(value, label = "Release SHA") {
  const release = String(value || "").trim().toLowerCase();
  invariant(/^[a-f0-9]{40}$/.test(release), `${label} is invalid.`);
  return release;
}

function exactWorkerName(value, label = "Worker name") {
  const worker = String(value || "").trim();
  invariant(WORKER_NAME_PATTERN.test(worker), `${label} is invalid.`);
  return worker;
}

function exactToken(value) {
  const token = String(value || "");
  invariant(
    token === token.trim()
      && token.length >= 8
      && token.length <= 4096
      && /^[A-Za-z0-9._~+/=-]+$/.test(token)
      && !/[\r\n\0]/.test(token),
    "Cloudflare API token is invalid.",
  );
  return token;
}

function exactAccountId(value) {
  const accountId = String(value || "").trim().toLowerCase();
  invariant(ACCOUNT_ID_PATTERN.test(accountId), "CLOUDFLARE_ACCOUNT_ID is invalid.");
  return accountId;
}

function exactDatabaseId(value, label = "D1 database ID") {
  const databaseId = String(value || "").trim().toLowerCase();
  invariant(DATABASE_ID_PATTERN.test(databaseId), `${label} is invalid.`);
  return databaseId;
}

function exactResourceName(value, label) {
  const name = String(value || "").trim();
  invariant(
    name.length >= 1
      && name.length <= 128
      && /^[A-Za-z0-9._-]+$/.test(name),
    `${label} is invalid.`,
  );
  return name;
}

function sorted(values) {
  return [...values].sort((left, right) => left.localeCompare(right));
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function verifyDataBoundaryEvidence(file, { expectedRelease } = {}) {
  const evidence = JSON.parse(await readFile(file, "utf8"));
  invariant(evidence?.schemaVersion === 1, "Control-plane evidence schema is invalid.");
  const release = exactRelease(evidence.release, "Control-plane evidence release SHA");
  invariant(
    /^\d{4}-\d{2}-\d{2}T/.test(String(evidence.checkedAt || "")),
    "Control-plane evidence timestamp is invalid.",
  );
  for (const gate of REQUIRED_EVIDENCE) {
    invariant(evidence[gate] === true, `${gate} must be attested.`);
  }
  if (expectedRelease !== undefined) {
    invariant(
      release === exactRelease(expectedRelease, "Expected release SHA"),
      "Control-plane evidence does not belong to the requested release.",
    );
  }
  return Object.freeze({
    release,
    gates: REQUIRED_EVIDENCE.length,
    attestationOnly: [...MANUAL_OR_HISTORICAL_ATTESTATIONS],
    liveRecheckRequired: [...LIVE_RECHECKED_ATTESTATIONS],
  });
}

function routePattern(config) {
  const routes = Array.isArray(config.routes) ? config.routes : [];
  invariant(routes.length <= 1, `${config.name}: route topology is invalid.`);
  if (routes.length === 0) return null;
  invariant(
    routes[0]?.custom_domain === true
      && typeof routes[0]?.pattern === "string"
      && routes[0].pattern.length > 0,
    `${config.name}: custom-domain route is invalid.`,
  );
  return routes[0].pattern;
}

function expectedBindings(config) {
  const bindings = [];
  for (const binding of config.d1_databases ?? []) {
    bindings.push({
      name: exactResourceName(binding?.binding, `${config.name} D1 binding`),
      type: "d1",
      target: exactDatabaseId(binding?.database_id, `${config.name} D1 binding ID`),
    });
  }
  for (const binding of config.r2_buckets ?? []) {
    invariant(binding?.jurisdiction === "eu", `${config.name}: every R2 binding must be EU-jurisdictional.`);
    bindings.push({
      name: exactResourceName(binding?.binding, `${config.name} R2 binding`),
      type: "r2_bucket",
      target: exactResourceName(binding?.bucket_name, `${config.name} R2 bucket`),
      jurisdiction: "eu",
    });
  }
  for (const binding of config.queues?.producers ?? []) {
    bindings.push({
      name: exactResourceName(binding?.binding, `${config.name} Queue binding`),
      type: "queue",
      target: exactResourceName(binding?.queue, `${config.name} Queue`),
    });
  }
  for (const binding of config.services ?? []) {
    bindings.push({
      name: exactResourceName(binding?.binding, `${config.name} service binding`),
      type: "service",
      target: exactWorkerName(binding?.service, `${config.name} service target`),
    });
  }
  for (const binding of config.vpc_services ?? []) {
    bindings.push({
      name: exactResourceName(binding?.binding, `${config.name} VPC binding`),
      type: "vpc_service",
      target: exactResourceName(binding?.service_id, `${config.name} VPC service ID`),
    });
  }
  invariant(
    new Set(bindings.map(({ name }) => name)).size === bindings.length,
    `${config.name}: resource binding names are not unique.`,
  );
  return bindings.sort((left, right) => (
    left.type.localeCompare(right.type) || left.name.localeCompare(right.name)
  ));
}

function expectedWorker(config, { expectedRelease, isPublic }) {
  const name = exactWorkerName(config?.name);
  invariant(config.workers_dev === false, `${name}: workers.dev must be disabled.`);
  invariant(config.preview_urls === false, `${name}: preview URLs must be disabled.`);
  invariant(
    config.vars?.AZYLGO_BUILD_SHA === expectedRelease,
    `${name}: rendered build identity does not match the release.`,
  );
  const route = routePattern(config);
  invariant(isPublic ? route !== null : route === null, `${name}: public route policy is invalid.`);
  return Object.freeze({ name, isPublic, route, bindings: expectedBindings(config) });
}

function addDatabase(databaseMap, nameToId, binding, worker) {
  if (binding.type !== "d1") return;
  const source = worker.config.d1_databases.find((item) => item?.binding === binding.name);
  const name = exactResourceName(source?.database_name, `${worker.name} D1 database name`);
  const existing = databaseMap.get(binding.target);
  invariant(!existing || existing.name === name, "A D1 database ID maps to conflicting names.");
  const existingId = nameToId.get(name);
  invariant(!existingId || existingId === binding.target, "A D1 database name maps to conflicting IDs.");
  databaseMap.set(binding.target, Object.freeze({ id: binding.target, name }));
  nameToId.set(name, binding.target);
}

function buildQueueTopology(manifest, workersWithConfig) {
  const queues = [];
  const manifestQueues = Array.isArray(manifest.queues) ? manifest.queues : [];
  invariant(manifestQueues.length > 0, "Queue manifest is empty.");
  for (const item of manifestQueues) {
    const name = exactResourceName(item?.name, "Queue manifest name");
    const dlq = exactResourceName(item?.dlq, `${name} DLQ`);
    const consumers = [];
    const producers = [];
    for (const worker of workersWithConfig) {
      for (const consumer of worker.config.queues?.consumers ?? []) {
        if (consumer?.queue !== name) continue;
        invariant(consumer.dead_letter_queue === dlq, `${name}: rendered DLQ does not match the manifest.`);
        consumers.push(worker.name);
      }
      for (const producer of worker.config.queues?.producers ?? []) {
        if (producer?.queue === name) producers.push(worker.name);
      }
    }
    invariant(consumers.length === 1, `${name}: exactly one Worker consumer is required.`);
    invariant(producers.length >= 1, `${name}: at least one Worker producer is required.`);
    queues.push(Object.freeze({
      name,
      dlq,
      consumer: consumers[0],
      producers: sorted(new Set(producers)),
    }));
  }
  const allNames = queues.flatMap(({ name, dlq }) => [name, dlq]);
  invariant(new Set(allNames).size === allNames.length, "Queue and DLQ names are not unique.");
  return queues.sort((left, right) => left.name.localeCompare(right.name));
}

export function buildExpectedLiveTopology({ manifest, privateConfigs, apexConfig, expectedRelease }) {
  const release = exactRelease(expectedRelease, "Expected release SHA");
  invariant(manifest?.schemaVersion === 1, "Resource manifest schema is invalid.");
  invariant(manifest.dataBoundary === "eu", "Resource manifest data boundary must be EU.");
  const manifestWorkers = Array.isArray(manifest.workers) ? manifest.workers : [];
  invariant(
    manifestWorkers.length === FULL_WORKER_ORDER.length + 1,
    "Resource manifest Worker set must be the seven managed Workers plus the external private-ai prerequisite.",
  );
  const publicPolicy = new Map();
  for (const item of manifestWorkers) {
    const name = exactWorkerName(item?.name, "Resource manifest Worker name");
    invariant(!publicPolicy.has(name), "Resource manifest Worker names are not unique.");
    invariant(typeof item.public === "boolean", `${name}: public policy is missing.`);
    publicPolicy.set(name, item.public);
  }

  invariant(Array.isArray(privateConfigs), "Rendered full-release Worker configs are invalid.");
  invariant(privateConfigs.length === FULL_WORKER_ORDER.length, "Rendered full-release Worker config set is incomplete.");
  const workersWithConfig = [];
  for (const config of privateConfigs) {
    const name = exactWorkerName(config?.name);
    invariant(publicPolicy.has(name), `${name}: rendered Worker is outside the resource manifest.`);
    const worker = expectedWorker(config, { expectedRelease: release, isPublic: publicPolicy.get(name) });
    workersWithConfig.push({ ...worker, config });
  }
  const managedNames = new Set(workersWithConfig.map(({ name }) => name));
  invariant(managedNames.size === workersWithConfig.length, "Rendered Worker names are not unique.");
  const omittedFromRender = [...publicPolicy.keys()].filter((name) => !managedNames.has(name));
  invariant(
    omittedFromRender.length === 1 && omittedFromRender[0] === EXTERNAL_PRIVATE_AI_WORKER,
    "The resource manifest may only omit the external private-ai Worker from the rendered managed set.",
  );
  invariant(
    publicPolicy.get(EXTERNAL_PRIVATE_AI_WORKER) === false,
    "The external private-ai Worker must not be public in the resource manifest.",
  );

  const apex = expectedWorker(apexConfig, { expectedRelease: release, isPublic: true });
  invariant(apex.name === "azylgo", "Apex Worker name is invalid.");
  invariant(apex.route === manifest.origins?.public, "Apex Worker route does not match the resource manifest.");
  const staff = workersWithConfig.find(({ name }) => name === "azylgo-staff");
  invariant(staff?.route === manifest.origins?.staff, "Staff Worker route does not match the resource manifest.");
  const workers = [...workersWithConfig, { ...apex, config: apexConfig }];
  invariant(new Set(workers.map(({ name }) => name)).size === workers.length, "Production Worker names are not unique.");
  const workerNames = new Set(workers.map(({ name }) => name));
  const knownServiceBindingTargets = new Set([...workerNames, EXTERNAL_PRIVATE_AI_WORKER]);
  invariant(
    workers.every(({ bindings }) => bindings
      .filter(({ type }) => type === "service")
      .every(({ target }) => knownServiceBindingTargets.has(target))),
    "Rendered service bindings must target this exact production Worker set or the external private-ai prerequisite.",
  );

  const r2 = (Array.isArray(manifest.r2) ? manifest.r2 : []).map((bucket) => {
    const name = exactResourceName(bucket?.name, "R2 manifest bucket");
    invariant(bucket.jurisdiction === "eu", `${name}: R2 manifest jurisdiction must be EU.`);
    invariant(bucket.publicAccess === false, `${name}: R2 manifest public access must be disabled.`);
    const abortIncompleteMultipartUploadsAfterSeconds =
      bucket.abortIncompleteMultipartUploadsAfterSeconds;
    if (name === DERIVATIVES_BUCKET_NAME) {
      invariant(
        abortIncompleteMultipartUploadsAfterSeconds === DERIVATIVES_MULTIPART_ABORT_SECONDS,
        `${name}: reviewed 24-hour incomplete multipart lifecycle is required.`,
      );
    } else {
      invariant(
        abortIncompleteMultipartUploadsAfterSeconds === undefined,
        `${name}: unexpected incomplete multipart lifecycle authority.`,
      );
    }
    return Object.freeze({
      name,
      objectLock: bucket.objectLock === true,
      ...(abortIncompleteMultipartUploadsAfterSeconds === undefined
        ? {}
        : { abortIncompleteMultipartUploadsAfterSeconds }),
    });
  });
  invariant(r2.length > 0, "R2 resource manifest is empty.");
  invariant(new Set(r2.map(({ name }) => name)).size === r2.length, "R2 manifest bucket names are not unique.");
  requireAuditLockTopology(r2, "R2 resource manifest");
  requireDerivativeMultipartLifecycle(r2, "R2 resource manifest");
  const boundBuckets = new Set(workers.flatMap(({ bindings }) => (
    bindings.filter(({ type }) => type === "r2_bucket").map(({ target }) => target)
  )));
  invariant(
    sameJson(sorted(boundBuckets), sorted(r2.map(({ name }) => name))),
    "Rendered R2 bindings do not exactly match the resource manifest.",
  );

  const databaseMap = new Map();
  const databaseNameToId = new Map();
  for (const worker of workers) {
    for (const binding of worker.bindings) addDatabase(databaseMap, databaseNameToId, binding, worker);
  }
  invariant(databaseMap.size > 0, "Rendered production topology contains no D1 databases.");

  const queues = buildQueueTopology(manifest, workers);
  const boundQueueNames = new Set(workers.flatMap(({ bindings }) => (
    bindings.filter(({ type }) => type === "queue").map(({ target }) => target)
  )));
  invariant(
    sameJson(sorted(boundQueueNames), sorted(queues.map(({ name }) => name))),
    "Rendered Queue bindings do not exactly match the resource manifest.",
  );

  return Object.freeze({
    release,
    workers: workers.map(({ name, isPublic, route, bindings }) => (
      Object.freeze({ name, isPublic, route, bindings })
    )),
    r2: r2.sort((left, right) => left.name.localeCompare(right.name)),
    d1: [...databaseMap.values()].sort((left, right) => left.name.localeCompare(right.name)),
    queues,
  });
}

export async function loadExpectedLiveTopology({ manifestPath, configDir, apexConfigPath, expectedRelease }) {
  const [manifest, apexConfig, ...privateConfigs] = await Promise.all([
    readFile(manifestPath, "utf8").then(JSON.parse),
    readFile(apexConfigPath, "utf8").then(JSON.parse),
    ...FULL_WORKER_ORDER.map((file) => readFile(path.join(configDir, file), "utf8").then(JSON.parse)),
  ]);
  return buildExpectedLiveTopology({ manifest, privateConfigs, apexConfig, expectedRelease });
}

function cloudflareError(operation, response, payload) {
  const codes = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map((error) => Number(error?.code))
    .filter(Number.isInteger)
    .slice(0, 3);
  const details = [];
  if (Number.isInteger(response?.status)) details.push(`HTTP ${response.status}`);
  if (codes.length > 0) details.push(`codes ${codes.join(",")}`);
  return new Error(`Cloudflare read-only probe ${operation} failed${details.length ? ` (${details.join("; ")})` : ""}.`);
}

async function cloudflareGet({ fetchImpl, token, path: requestPath, operation, extraHeaders, requestCounter }) {
  requestCounter.count += 1;
  let response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_ROOT}${requestPath}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        ...(extraHeaders ?? {}),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw cloudflareError(operation);
  }
  let text;
  try {
    text = await response.text();
  } catch {
    throw cloudflareError(operation, response);
  }
  invariant(
    new TextEncoder().encode(text).byteLength <= MAX_RESPONSE_BYTES,
    `Cloudflare read-only probe ${operation} returned an oversized response.`,
  );
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw cloudflareError(operation, response);
  }
  if (!response.ok || payload?.success !== true || !Object.hasOwn(payload, "result")) {
    throw cloudflareError(operation, response, payload);
  }
  return payload;
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function normalizeLiveResourceBinding(binding) {
  const type = String(binding?.type || "");
  const name = String(binding?.name || "");
  if (!RESOURCE_BINDING_TYPES.has(type)) return null;
  let target = "";
  if (type === "d1") target = String(binding?.database_id || binding?.id || "").toLowerCase();
  if (type === "r2_bucket") target = String(binding?.bucket_name || "");
  if (type === "queue") target = String(binding?.queue_name || "");
  if (type === "service") target = String(binding?.service || "");
  if (type === "vpc_service") target = String(binding?.service_id || "");
  return {
    name,
    type,
    target,
    ...(type === "r2_bucket" ? { jurisdiction: String(binding?.jurisdiction || "").toLowerCase() } : {}),
  };
}

function deploymentRecords(payload) {
  // Cloudflare returns result.deployments; older recorded fixtures use result[].
  return Array.isArray(payload.result) ? payload.result : payload.result?.deployments;
}

function validateActiveWorkerVersion(worker, deploymentPayload, versionPayload, subdomainPayload, release) {
  const deployments = deploymentRecords(deploymentPayload);
  invariant(Array.isArray(deployments) && deployments.length > 0, `${worker.name}: active deployment is missing.`);
  const ordered = deployments.map((deployment) => ({
    deployment,
    timestamp: Date.parse(String(deployment?.created_on || "")),
  }));
  invariant(ordered.every(({ timestamp }) => Number.isFinite(timestamp)), `${worker.name}: deployment timestamps are invalid.`);
  ordered.sort((left, right) => right.timestamp - left.timestamp);
  const activeVersions = ordered[0].deployment?.versions;
  invariant(
    Array.isArray(activeVersions)
      && activeVersions.length === 1
      && activeVersions[0]?.percentage === 100
      && VERSION_ID_PATTERN.test(String(activeVersions[0]?.version_id || "")),
    `${worker.name}: production must serve exactly one Worker version at 100%.`,
  );
  const versionId = activeVersions[0].version_id;
  invariant(versionPayload.result?.id === versionId, `${worker.name}: active Worker version ID changed during verification.`);
  const bindings = versionPayload.result?.resources?.bindings;
  invariant(Array.isArray(bindings), `${worker.name}: active Worker version bindings are invalid.`);
  const buildBindings = bindings.filter(({ name }) => name === "AZYLGO_BUILD_SHA");
  invariant(
    buildBindings.length === 1
      && buildBindings[0]?.type === "plain_text"
      && buildBindings[0]?.text === release,
    `${worker.name}: active Worker version does not contain the requested release SHA.`,
  );
  invariant(
    bindings.every((binding) => binding?.type !== "ai" && binding?.name !== "AI"),
    `${worker.name}: active Worker version contains a forbidden external AI binding.`,
  );
  const deployedResources = bindings
    .map(normalizeLiveResourceBinding)
    .filter(Boolean)
    .sort((left, right) => left.type.localeCompare(right.type) || left.name.localeCompare(right.name));
  invariant(
    sameJson(deployedResources, worker.bindings),
    `${worker.name}: active Worker resource bindings do not match the rendered release.`,
  );
  invariant(
    subdomainPayload.result?.enabled === false
      && subdomainPayload.result?.previews_enabled === false,
    `${worker.name}: workers.dev or preview public access is enabled.`,
  );
}

async function verifyWorker({ worker, accountId, token, fetchImpl, requestCounter, release, expectedVersionId }) {
  const base = `/accounts/${encodeURIComponent(accountId)}`
    + `/workers/scripts/${encodeURIComponent(worker.name)}`;
  const deploymentPayload = await cloudflareGet({
    fetchImpl,
    token,
    path: `${base}/deployments`,
    operation: `worker-deployments:${worker.name}`,
    requestCounter,
  });
  const deployments = deploymentRecords(deploymentPayload);
  invariant(Array.isArray(deployments) && deployments.length > 0, `${worker.name}: active deployment is missing.`);
  const newest = [...deployments].sort((left, right) => (
    Date.parse(String(right?.created_on || "")) - Date.parse(String(left?.created_on || ""))
  ))[0];
  const versions = newest?.versions;
  invariant(
    Array.isArray(versions) && versions.length === 1 && VERSION_ID_PATTERN.test(String(versions[0]?.version_id || "")),
    `${worker.name}: active deployment cannot be resolved safely.`,
  );
  const versionId = versions[0].version_id;
  if (expectedVersionId) invariant(versionId === expectedVersionId, `${worker.name}: retained version changed.`);
  const [versionPayload, subdomainPayload] = await Promise.all([
    cloudflareGet({
      fetchImpl,
      token,
      path: `${base}/versions/${encodeURIComponent(versionId)}`,
      operation: `worker-version:${worker.name}`,
      requestCounter,
    }),
    cloudflareGet({
      fetchImpl,
      token,
      path: `${base}/subdomain`,
      operation: `worker-subdomain:${worker.name}`,
      requestCounter,
    }),
  ]);
  validateActiveWorkerVersion(worker, deploymentPayload, versionPayload, subdomainPayload, release);
}

async function verifyR2Bucket({ bucket, accountId, token, fetchImpl, requestCounter }) {
  const base = `/accounts/${encodeURIComponent(accountId)}`
    + `/r2/buckets/${encodeURIComponent(bucket.name)}`;
  const headers = { "cf-r2-jurisdiction": "eu" };
  const [metadata, managed, custom, lock, lifecycle] = await Promise.all([
    cloudflareGet({ fetchImpl, token, path: base, operation: `r2-bucket:${bucket.name}`, extraHeaders: headers, requestCounter }),
    cloudflareGet({ fetchImpl, token, path: `${base}/domains/managed`, operation: `r2-managed-domain:${bucket.name}`, extraHeaders: headers, requestCounter }),
    cloudflareGet({ fetchImpl, token, path: `${base}/domains/custom`, operation: `r2-custom-domains:${bucket.name}`, extraHeaders: headers, requestCounter }),
    bucket.objectLock ? cloudflareGet({
      fetchImpl,
      token,
      path: `${base}/lock`,
      operation: `r2-object-lock:${bucket.name}`,
      extraHeaders: headers,
      requestCounter,
    }) : Promise.resolve(null),
    bucket.abortIncompleteMultipartUploadsAfterSeconds === undefined
      ? Promise.resolve(null)
      : cloudflareGet({
          fetchImpl,
          token,
          path: `${base}/lifecycle`,
          operation: `r2-lifecycle:${bucket.name}`,
          extraHeaders: headers,
          requestCounter,
        }),
  ]);
  invariant(
    metadata.result?.name === bucket.name
      && String(metadata.result?.jurisdiction || "").toLowerCase() === "eu",
    `${bucket.name}: live R2 identity or EU jurisdiction is invalid.`,
  );
  invariant(managed.result?.enabled === false, `${bucket.name}: live r2.dev public access is enabled.`);
  const customDomains = custom.result?.domains;
  invariant(
    Array.isArray(customDomains) && customDomains.every((domain) => domain?.enabled === false),
    `${bucket.name}: live R2 custom-domain public access is enabled or indeterminate.`,
  );
  if (bucket.objectLock) {
    const rules = lock?.result?.rules;
    invariant(
      Array.isArray(rules)
        && rules.some((rule) => (
          rule?.enabled === true
          && (rule?.prefix === undefined || rule.prefix === "")
          && new Set(["Age", "Date", "Indefinite"]).has(rule?.condition?.type)
        )),
      `${bucket.name}: live all-object R2 lock is not active.`,
    );
  }
  if (bucket.abortIncompleteMultipartUploadsAfterSeconds !== undefined) {
    const rules = lifecycle?.result?.rules;
    invariant(
      Array.isArray(rules)
        && rules.some((rule) => (
          rule?.enabled === true
          && rule?.conditions?.prefix === ""
          && rule?.abortMultipartUploadsTransition?.condition?.type === "Age"
          && rule?.abortMultipartUploadsTransition?.condition?.maxAge
            === bucket.abortIncompleteMultipartUploadsAfterSeconds
        )),
      `${bucket.name}: live 24-hour all-prefix incomplete multipart abort lifecycle is not active.`,
    );
  }
}

async function verifyD1Database({ database, accountId, token, fetchImpl, requestCounter }) {
  const payload = await cloudflareGet({
    fetchImpl,
    token,
    path: `/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(database.id)}`,
    operation: `d1-database:${database.name}`,
    requestCounter,
  });
  invariant(
    String(payload.result?.uuid || "").toLowerCase() === database.id
      && payload.result?.name === database.name
      && String(payload.result?.jurisdiction || "").toLowerCase() === "eu",
    `${database.name}: live D1 identity or EU jurisdiction is invalid.`,
  );
}

async function readAllQueues({ accountId, token, fetchImpl, requestCounter }) {
  const payload = await cloudflareGet({
    fetchImpl,
    token,
    path: `/accounts/${encodeURIComponent(accountId)}/queues`,
    operation: "queue-list",
    requestCounter,
  });
  invariant(Array.isArray(payload.result), "Cloudflare Queue list is invalid.");
  const info = payload.result_info;
  if (info !== undefined) {
    invariant(info && typeof info === "object" && !Array.isArray(info),
      "Cloudflare Queue pagination is invalid.");
    for (const field of ["count", "page", "per_page", "total_count", "total_pages"]) {
      invariant(info[field] === undefined
        || (Number.isInteger(info[field]) && info[field] >= 0),
      "Cloudflare Queue pagination is invalid.");
    }
    invariant((info.page === undefined || info.page === 1)
      && (info.total_pages === undefined || info.total_pages <= 1)
      && (info.count === undefined || info.count === payload.result.length)
      && (info.total_count === undefined || info.total_count === payload.result.length),
    "Cloudflare Queue single-page response is incomplete.");
  }
  return payload.result;
}

function verifyQueues(expected, live) {
  for (const queue of expected) {
    const matches = live.filter((item) => item?.queue_name === queue.name);
    invariant(matches.length === 1, `${queue.name}: live Queue identity is missing or ambiguous.`);
    const item = matches[0];
    invariant(/^[A-Za-z0-9_-]{8,64}$/.test(String(item?.queue_id || "")), `${queue.name}: live Queue ID is invalid.`);
    const rawConsumers = item.consumers;
    invariant(
      Array.isArray(rawConsumers) && rawConsumers.every((consumer) => consumer?.type === "worker"),
      `${queue.name}: live Queue contains an unsupported consumer.`,
    );
    invariant(
      rawConsumers.every((consumer) => consumer.script === undefined
        || consumer.script_name === undefined || consumer.script === consumer.script_name),
      `${queue.name}: live Queue consumer identity is ambiguous.`,
    );
    const consumers = rawConsumers
      .map((consumer) => ({
        // Live list/consumer endpoints use script; the published API model also
        // permits script_name. Both still have to match the exact owned Worker.
        script: String(consumer?.script ?? consumer?.script_name ?? ""),
        dlq: String(consumer?.dead_letter_queue || ""),
      }))
      .sort((left, right) => left.script.localeCompare(right.script));
    invariant(
      sameJson(consumers, [{ script: queue.consumer, dlq: queue.dlq }]),
      `${queue.name}: live Queue consumer or DLQ topology is invalid.`,
    );
    const rawProducers = item.producers;
    invariant(
      Array.isArray(rawProducers) && rawProducers.every((producer) => producer?.type === "worker"),
      `${queue.name}: live Queue contains an unsupported producer.`,
    );
    const producers = sorted(rawProducers
      .map((producer) => String(producer?.script || "")));
    invariant(sameJson(producers, queue.producers), `${queue.name}: live Queue producer ownership is invalid.`);
    const dlqMatches = live.filter((candidate) => candidate?.queue_name === queue.dlq);
    invariant(dlqMatches.length === 1, `${queue.dlq}: live DLQ identity is missing or ambiguous.`);
    invariant(
      /^[A-Za-z0-9_-]{8,64}$/.test(String(dlqMatches[0]?.queue_id || "")),
      `${queue.dlq}: live DLQ ID is invalid.`,
    );
  }
}

export async function verifyLiveCloudflareDataBoundary({ topology, accountId, token, fetchImpl = globalThis.fetch, retainedWorkers = new Map() }) {
  const exactAccount = exactAccountId(accountId);
  const exactApiToken = exactToken(token);
  invariant(topology && typeof topology === "object", "Expected live topology is invalid.");
  const release = exactRelease(topology.release, "Expected topology release SHA");
  invariant(Array.isArray(topology.workers) && topology.workers.length > 0, "Expected Worker topology is empty.");
  invariant(Array.isArray(topology.r2) && topology.r2.length > 0, "Expected R2 topology is empty.");
  requireAuditLockTopology(topology.r2, "Expected R2 topology");
  requireDerivativeMultipartLifecycle(topology.r2, "Expected R2 topology");
  invariant(Array.isArray(topology.d1) && topology.d1.length > 0, "Expected D1 topology is empty.");
  invariant(Array.isArray(topology.queues) && topology.queues.length > 0, "Expected Queue topology is empty.");
  const requestCounter = { count: 0 };
  await mapWithConcurrency(topology.r2, 4, (bucket) => verifyR2Bucket({
    bucket, accountId: exactAccount, token: exactApiToken, fetchImpl, requestCounter,
  }));
  await mapWithConcurrency(topology.d1, 4, (database) => verifyD1Database({
    database, accountId: exactAccount, token: exactApiToken, fetchImpl, requestCounter,
  }));
  const liveQueues = await readAllQueues({
    accountId: exactAccount, token: exactApiToken, fetchImpl, requestCounter,
  });
  verifyQueues(topology.queues, liveQueues);
  await mapWithConcurrency(topology.workers, 4, (worker) => verifyWorker({
    worker, accountId: exactAccount, token: exactApiToken, fetchImpl, requestCounter,
    release: retainedWorkers.get(worker.name)?.buildSha ?? release,
    expectedVersionId: retainedWorkers.get(worker.name)?.versionId,
  }));

  return Object.freeze({
    schemaVersion: 2,
    kind: "azylgo-cloudflare-live-data-boundary",
    result: "pass",
    release,
    gates: Object.freeze({
      accountScopedResourceOwnership: true,
      r2EuJurisdiction: true,
      r2PublicAccessDisabled: true,
      derivativesMultipartAbortLifecycleActive: true,
      auditObjectLockActive: true,
      d1EuJurisdiction: true,
      queuesAndDlqsResolved: true,
      activeWorkerReleaseSha: retainedWorkers.size === 0,
      ...(retainedWorkers.size ? { retainedWorkersRuntimeSourceUnchanged: true } : {}),
      activeWorkerBindingsResolved: true,
      workersDevAndPreviewsDisabled: true,
    }),
    resources: Object.freeze({
      workers: topology.workers.length,
      r2Buckets: topology.r2.length,
      d1Databases: topology.d1.length,
      queuesAndDlqs: topology.queues.length * 2,
    }),
    retainedWorkers: [...retainedWorkers.values()].map(({ worker, buildSha, versionId }) => ({ worker, buildSha, versionId })),
    manualOrHistoricalAttestations: [...MANUAL_OR_HISTORICAL_ATTESTATIONS],
    api: Object.freeze({ readOnly: true, method: "GET", requestCount: requestCounter.count }),
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function parseArgs(args) {
  const parsed = { live: false };
  const valueFlags = new Map([
    ["--evidence", "evidence"],
    ["--expected-release", "expectedRelease"],
    ["--manifest", "manifestPath"],
    ["--config-dir", "configDir"],
    ["--apex-config", "apexConfigPath"],
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--live") {
      invariant(parsed.live === false, "--live was provided more than once.");
      parsed.live = true;
      continue;
    }
    const key = valueFlags.get(flag);
    invariant(key, "Unknown data-boundary verifier argument.");
    invariant(parsed[key] === undefined, `${flag} was provided more than once.`);
    const value = args[index + 1];
    invariant(value && !value.startsWith("--"), `${flag} requires a value.`);
    parsed[key] = value;
    index += 1;
  }
  invariant(parsed.evidence, "--evidence is required.");
  invariant(parsed.expectedRelease, "--expected-release is required.");
  if (parsed.live) {
    invariant(parsed.manifestPath, "--manifest is required in live mode.");
    invariant(parsed.configDir, "--config-dir is required in live mode.");
    invariant(parsed.apexConfigPath, "--apex-config is required in live mode.");
  }
  return parsed;
}

export async function main(args = process.argv.slice(2), { environment = process.env, fetchImpl = globalThis.fetch } = {}) {
  const options = parseArgs(args);
  const attestation = await verifyDataBoundaryEvidence(options.evidence, {
    expectedRelease: options.expectedRelease,
  });
  if (!options.live) {
    console.log(JSON.stringify({ ok: true, source: "reviewed-attestation", ...attestation }));
    return;
  }
  const topology = await loadExpectedLiveTopology({
    manifestPath: options.manifestPath,
    configDir: options.configDir,
    apexConfigPath: options.apexConfigPath,
    expectedRelease: options.expectedRelease,
  });
  const evidence = await verifyLiveCloudflareDataBoundary({
    topology,
    accountId: environment.CLOUDFLARE_ACCOUNT_ID,
    token: environment.CLOUDFLARE_API_TOKEN,
    fetchImpl,
    retainedWorkers: retainedCabinetWorkers(environment),
  });
  console.log(JSON.stringify({ ok: true, attestationValidated: true, ...evidence }));
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

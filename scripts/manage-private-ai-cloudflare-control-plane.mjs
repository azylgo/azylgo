#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, open, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  verifyPrivateAiVpcReleaseSpec,
  verifyPrivateAiVpcService,
} from "./verify-private-ai-vpc-service.mjs";

const API_ROOT = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID = /^[a-f0-9]{32}$/;
const STORE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SECRET_ID = /^[a-f0-9]{32}$/i;
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const HMAC_BINDING_COMMENT_PREFIX = "azylgo.private-ai.tunnel-hmac.v1 sha256=";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 30_000;
const CONTROL_SPEC_URL = new URL(
  "../infra/cloudflare/private-ai-control-plane.release.json",
  import.meta.url,
);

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

function exactAccountId(value) {
  const result = String(value || "").trim().toLowerCase();
  invariant(ACCOUNT_ID.test(result), "CLOUDFLARE_ACCOUNT_ID is invalid.");
  return result;
}

function exactStoreId(value) {
  const result = String(value || "").trim();
  invariant(STORE_ID.test(result), "AZYLGO_SECRETS_STORE_ID is invalid.");
  return result;
}

function isPrivateIpv4(value) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
  const octets = value.split(".").map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
}

function exactPrivateIpv4(value) {
  const result = String(value || "").trim();
  invariant(isPrivateIpv4(result), "AZYLGO_PRIVATE_AI_ORIGIN_IPV4 must be one exact RFC1918 address.");
  return result;
}

function exactToken(value) {
  const result = String(value || "");
  invariant(
    result === result.trim()
      && result.length >= 20
      && result.length <= 4096
      && /^[A-Za-z0-9._~+/=-]+$/.test(result)
      && !/[\r\n\0]/.test(result),
    "CLOUDFLARE_API_TOKEN is invalid.",
  );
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

export function resolvePrivateAiControlPlaneCloudflareAuth({ token, apiEmail, globalApiKey }) {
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

function exactSecretValue(value, name) {
  const encoded = String(value || "");
  invariant(BASE64URL_32.test(encoded), `${name} must be canonical base64url for exactly 32 bytes.`);
  const decoded = Buffer.from(encoded, "base64url");
  try {
    invariant(decoded.byteLength === 32 && decoded.toString("base64url") === encoded,
      `${name} must be canonical base64url for exactly 32 bytes.`);
  } finally {
    decoded.fill(0);
  }
  return encoded;
}

function exactSecretDefinition(value, managed) {
  const expectedKeys = managed
    ? ["comment", "name", "scopes", "valueEnvironment"]
    : ["name", "scopes"];
  assert.deepEqual(Object.keys(value).sort(), expectedKeys);
  invariant(/^[a-z][a-z0-9-]{2,127}$/.test(value.name), "Secret name is invalid.");
  assert.deepEqual(value.scopes, ["workers"]);
  if (managed) {
    invariant(/^[A-Z][A-Z0-9_]{2,127}$/.test(value.valueEnvironment), "Secret value environment name is invalid.");
    invariant(typeof value.comment === "string" && value.comment.length >= 10 && value.comment.length <= 200,
      "Secret comment is invalid.");
  }
  return value;
}

export function verifyPrivateAiControlPlaneSpec(controlSpec, vpcSpec) {
  verifyPrivateAiVpcReleaseSpec(vpcSpec);
  invariant(controlSpec?.schemaVersion === "azylgo.private-ai.cloudflare-control-plane.v1",
    "Private AI Cloudflare control-plane schema is invalid.");
  invariant(controlSpec.apiRoot === API_ROOT, "Private AI Cloudflare API root is invalid.");
  assert.deepEqual(controlSpec.tunnel, {
    name: "azylgo-private-ai-eu",
    type: "cfd_tunnel",
    configSource: "cloudflare",
    transport: "quic",
    minimumConnectorVersion: "2025.7.0",
    publicIngress: [{ service: "http_status:404" }],
    tokenDestination: {
      provider: "runtime-secret-manager",
      secretId: "azylgo-cloudflare-tunnel-token",
      version: "numeric-required",
    },
  });
  invariant(controlSpec.vpcServiceSpec === "private-ai-vpc-service.release.json",
    "Private AI VPC release-spec link is invalid.");
  invariant(controlSpec.secretsStore?.idEnvironment === "AZYLGO_SECRETS_STORE_ID",
    "Private AI Secrets Store ID source is invalid.");
  const managed = controlSpec.secretsStore.managedSecrets.map((secret) => exactSecretDefinition(secret, true));
  const prerequisites = controlSpec.secretsStore.releasePrerequisites
    .map((secret) => exactSecretDefinition(secret, false));
  assert.deepEqual(managed.map(({ name }) => name), [
    "azylgo-private-ai-tunnel-hmac",
  ]);
  invariant(managed[0].comment === HMAC_BINDING_COMMENT_PREFIX,
    "Private AI HMAC binding comment contract changed.");
  assert.deepEqual(prerequisites.map(({ name }) => name), [
    "azylgo-intake-pii-current",
    "azylgo-normalized-pdf-callback-hmac",
    "azylgo-audit-hmac-key",
    "azylgo-internal-notification-hmac",
  ]);
  assert.deepEqual(controlSpec.r2LifecyclePrerequisite, {
    bucket: "azylgo-derivatives-eu",
    jurisdiction: "eu",
    rule: {
      id: "abort-incomplete-multipart-after-24-hours",
      enabled: true,
      conditions: { prefix: "" },
      abortMultipartUploadsTransition: {
        condition: { type: "Age", maxAge: 86_400 },
      },
    },
  });
  assert.deepEqual(controlSpec.productionOutputs, {
    vpcServiceId: "AZYLGO_PRIVATE_AI_VPC_SERVICE_ID",
    secretsStoreId: "AZYLGO_SECRETS_STORE_ID",
  });
  assert.deepEqual(controlSpec.requiredAuthority, {
    membershipRoles: ["Connectivity Directory Admin"],
    apiTokenCapabilities: [
      "Cloudflare One Connectors Read",
      "Cloudflare One Connectors Write",
      "Secrets Store Read",
      "Secrets Store Write",
      "Workers R2 Storage Read",
    ],
    productionDeployRoles: ["Connectivity Directory Bind", "Workers Scripts Write"],
  });
  return { controlSpec, vpcSpec };
}

export async function loadPrivateAiControlPlaneSpecs() {
  const controlSpec = JSON.parse(await readFile(CONTROL_SPEC_URL, "utf8"));
  const vpcSpecUrl = new URL(`../infra/cloudflare/${controlSpec.vpcServiceSpec}`, import.meta.url);
  const vpcSpec = JSON.parse(await readFile(vpcSpecUrl, "utf8"));
  return verifyPrivateAiControlPlaneSpec(controlSpec, vpcSpec);
}

export function buildPrivateAiControlPlanePlan({
  controlSpec,
  vpcSpec,
  accountId,
  secretsStoreId,
  originIpv4,
}) {
  verifyPrivateAiControlPlaneSpec(controlSpec, vpcSpec);
  const plan = {
    schemaVersion: "azylgo.private-ai.cloudflare-control-plane-plan.v1",
    accountId: exactAccountId(accountId),
    secretsStoreId: exactStoreId(secretsStoreId),
    origin: {
      ipv4: exactPrivateIpv4(originIpv4),
      requestHostname: vpcSpec.workerRequestHostname,
      requiredCertificateSan: vpcSpec.certificate.requiredSan,
      httpsPort: vpcSpec.httpsPort,
      tlsVerification: vpcSpec.certificate.verificationMode,
    },
    tunnel: structuredClone(controlSpec.tunnel),
    vpcService: {
      name: vpcSpec.serviceName,
      type: vpcSpec.type,
      httpPort: null,
      httpsPort: vpcSpec.httpsPort,
      tlsSettings: { certVerificationMode: vpcSpec.certificate.verificationMode },
    },
    secrets: {
      managed: structuredClone(controlSpec.secretsStore.managedSecrets),
      prerequisites: structuredClone(controlSpec.secretsStore.releasePrerequisites),
    },
    r2LifecyclePrerequisite: structuredClone(controlSpec.r2LifecyclePrerequisite),
    productionOutputs: structuredClone(controlSpec.productionOutputs),
    requiredAuthority: structuredClone(controlSpec.requiredAuthority),
  };
  return Object.freeze({ ...plan, planDigest: sha256(canonicalJson(plan)) });
}

function cloudflareFailure(operation, response, payload) {
  const codes = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map(({ code }) => Number(code))
    .filter(Number.isInteger)
    .slice(0, 3);
  const details = [];
  if (Number.isInteger(response?.status)) details.push(`HTTP ${response.status}`);
  if (codes.length) details.push(`codes ${codes.join(",")}`);
  return new Error(`Cloudflare ${operation} failed${details.length ? ` (${details.join("; ")})` : ""}.`);
}

async function boundedJson(response, operation) {
  const declaredLength = Number(response?.headers?.get("content-length"));
  invariant(!Number.isFinite(declaredLength) || declaredLength <= MAX_RESPONSE_BYTES,
    `Cloudflare ${operation} returned an oversized response.`);
  invariant(response?.body && typeof response.body.getReader === "function",
    `Cloudflare ${operation} returned no response body.`);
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
  } catch {
    throw cloudflareFailure(operation, response);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text ? JSON.parse(text) : null;
  } catch {
    throw cloudflareFailure(operation, response);
  } finally {
    bytes.fill(0);
  }
}

function createCloudflareClient({
  plan,
  token,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  const auth = resolvePrivateAiControlPlaneCloudflareAuth({ token, apiEmail, globalApiKey });
  invariant(typeof fetchImpl === "function", "Cloudflare fetch implementation is invalid.");
  const audit = [];
  const request = async (method, requestPath, {
    body,
    headers,
    operation,
    allow404 = false,
    allowEmptySuccess = false,
  } = {}) => {
    invariant(["GET", "POST", "PUT", "DELETE"].includes(method), "Cloudflare request method is invalid.");
    if (allowEmptySuccess) {
      const prefix = `/accounts/${plan.accountId}/connectivity/directory/services/`;
      const serviceId = requestPath.startsWith(prefix) ? requestPath.slice(prefix.length) : "";
      invariant(method === "DELETE" && UUID.test(serviceId) && !serviceId.includes("?")
        && requestPath === `${prefix}${serviceId}`,
      "Empty Cloudflare success is allowed only for one exact VPC Service DELETE endpoint.");
    }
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
    if (allowEmptySuccess && response.status === 204) {
      invariant(response.ok && response.body === null,
        `Cloudflare ${operation} returned a non-empty 204 response.`);
      return { emptySuccess: true, result: null };
    }
    const payload = await boundedJson(response, operation);
    if (allow404 && response.status === 404) return { notFound: true, result: null };
    if (!response.ok || payload?.success !== true || !Object.hasOwn(payload, "result")) {
      throw cloudflareFailure(operation, response, payload);
    }
    return payload;
  };
  return { accountId: plan.accountId, request, audit };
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

function verifyTunnel(tunnel, plan, { requireHealthy }) {
  invariant(UUID.test(String(tunnel?.id || "")), "Private AI Tunnel ID is invalid.");
  invariant(tunnel.account_tag === plan.accountId, "Private AI Tunnel account changed.");
  invariant(tunnel.name === plan.tunnel.name, "Private AI Tunnel name changed.");
  invariant(tunnel.config_src === plan.tunnel.configSource, "Private AI Tunnel must be remotely managed.");
  invariant(tunnel.tun_type === plan.tunnel.type, "Private AI Tunnel type changed.");
  invariant(tunnel.deleted_at == null, "Private AI Tunnel is deleted.");
  if (requireHealthy) invariant(tunnel.status === "healthy", "Private AI Tunnel is not healthy.");
  return tunnel;
}

function verifyTunnelConfiguration(configuration, tunnelId, plan) {
  invariant(configuration && typeof configuration === "object" && !Array.isArray(configuration),
    "Private AI Tunnel configuration is invalid.");
  invariant(configuration.account_id == null || configuration.account_id === plan.accountId,
    "Private AI Tunnel configuration account changed.");
  invariant(configuration.tunnel_id == null || configuration.tunnel_id === tunnelId,
    "Private AI Tunnel configuration identity changed.");
  invariant(configuration.source == null || configuration.source === "cloudflare",
    "Private AI Tunnel configuration source changed.");
  const config = configuration.config;
  invariant(config && typeof config === "object" && !Array.isArray(config),
    "Private AI Tunnel configuration payload is invalid.");
  invariant(Object.keys(config).every((key) => ["ingress", "warp-routing"].includes(key)),
    "Private AI Tunnel configuration contains an unexpected capability.");
  if (Object.hasOwn(config, "warp-routing")) {
    assert.deepEqual(config["warp-routing"], { enabled: false },
      "Private AI Tunnel must not enable WARP routing.");
  }
  assert.deepEqual(config.ingress, plan.tunnel.publicIngress,
    "Private AI Tunnel must contain only a terminal 404 rule and no public hostname.");
  return configuration;
}

function verifyVpcService(service, tunnelId, plan) {
  const serviceId = String(service?.service_id || "");
  verifyPrivateAiVpcService(service, serviceId);
  invariant(service.name === plan.vpcService.name, "Private AI VPC Service name changed.");
  invariant(service.host.ipv4 === plan.origin.ipv4, "Private AI VPC Service origin IPv4 changed.");
  invariant(service.host.network.tunnel_id === tunnelId, "Private AI VPC Service Tunnel changed.");
  invariant(service.https_port === plan.origin.httpsPort, "Private AI VPC Service HTTPS port changed.");
  invariant(service.tls_settings?.cert_verification_mode === plan.origin.tlsVerification,
    "Private AI VPC Service TLS verification changed.");
  return service;
}

function exactSecret(secret, definition, storeId) {
  invariant(SECRET_ID.test(String(secret?.id || "")), `${definition.name}: Secrets Store ID is invalid.`);
  invariant(secret.name === definition.name, `${definition.name}: Secrets Store name changed.`);
  invariant(secret.store_id === storeId, `${definition.name}: Secrets Store ownership changed.`);
  assert.deepEqual([...(secret.scopes ?? [])].sort(), [...definition.scopes].sort(),
    `${definition.name}: Secrets Store scope changed.`);
  invariant(["active", "pending"].includes(secret.status), `${definition.name}: Secrets Store status is invalid.`);
  return secret;
}

function managedSecretMaterials(plan, environment, { required = false } = {}) {
  const materials = new Map();
  for (const definition of plan.secrets.managed) {
    const rawValue = environment?.[definition.valueEnvironment];
    if (rawValue == null || rawValue === "") {
      invariant(!required, `${definition.valueEnvironment} is required to prove the managed-secret binding.`);
      continue;
    }
    const value = exactSecretValue(rawValue, definition.valueEnvironment);
    const valueSha256 = sha256(value);
    materials.set(definition.name, Object.freeze({
      value,
      valueSha256,
      comment: `${definition.comment}${valueSha256}`,
    }));
  }
  return materials;
}

function hasExactLifecycle(lifecycle, plan) {
  const rules = lifecycle?.rules;
  invariant(Array.isArray(rules), "Derivatives lifecycle response is invalid.");
  return rules.some((rule) => canonicalJson(rule) === canonicalJson(plan.r2LifecyclePrerequisite.rule));
}

export async function readPrivateAiControlPlaneState({
  plan,
  token,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
  requireHealthyTunnel = false,
  environment = process.env,
  managedSecretBindings = null,
}) {
  const effectiveManagedSecretBindings = managedSecretBindings
    ?? managedSecretMaterials(plan, environment, { required: false });
  const client = createCloudflareClient({ plan, token, apiEmail, globalApiKey, fetchImpl });
  const tunnelQuery = new URLSearchParams({
    is_deleted: "false",
    name: plan.tunnel.name,
  });
  const [tunnels, services, store, secrets, bucket, lifecycle] = await Promise.all([
    readAll(client, `/accounts/${plan.accountId}/cfd_tunnel?${tunnelQuery}`, "private-ai-tunnels"),
    readAll(client, `/accounts/${plan.accountId}/connectivity/directory/services?type=http`, "private-ai-vpc-services"),
    client.request("GET", `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}`, {
      operation: "private-ai-secrets-store",
    }),
    readAll(
      client,
      `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets`,
      "private-ai-secrets",
    ),
    client.request("GET", `/accounts/${plan.accountId}/r2/buckets/${plan.r2LifecyclePrerequisite.bucket}`, {
      operation: "private-ai-derivatives-bucket",
      headers: { "cf-r2-jurisdiction": plan.r2LifecyclePrerequisite.jurisdiction },
    }),
    client.request(
      "GET",
      `/accounts/${plan.accountId}/r2/buckets/${plan.r2LifecyclePrerequisite.bucket}/lifecycle`,
      {
        operation: "private-ai-derivatives-lifecycle",
        headers: { "cf-r2-jurisdiction": plan.r2LifecyclePrerequisite.jurisdiction },
      },
    ),
  ]);

  const exactTunnels = tunnels.filter((tunnel) => tunnel?.name === plan.tunnel.name && tunnel?.deleted_at == null);
  invariant(exactTunnels.length <= 1, "Private AI Tunnel identity is ambiguous.");
  const tunnel = exactTunnels[0] ? verifyTunnel(exactTunnels[0], plan, { requireHealthy: requireHealthyTunnel }) : null;
  let tunnelConfiguration = null;
  if (tunnel) {
    const payload = await client.request(
      "GET",
      `/accounts/${plan.accountId}/cfd_tunnel/${tunnel.id}/configurations`,
      { operation: "private-ai-tunnel-configuration" },
    );
    tunnelConfiguration = verifyTunnelConfiguration(payload.result, tunnel.id, plan);
  }

  const exactServices = services.filter((service) => service?.name === plan.vpcService.name);
  invariant(exactServices.length <= 1, "Private AI VPC Service identity is ambiguous.");
  invariant(!exactServices.length || tunnel, "Private AI VPC Service exists without the exact Tunnel.");
  const service = exactServices[0] ? verifyVpcService(exactServices[0], tunnel.id, plan) : null;

  invariant(store.result?.id === plan.secretsStoreId, "Private AI Secrets Store ID changed.");
  invariant(store.result?.account_id == null || store.result.account_id === plan.accountId,
    "Private AI Secrets Store account changed.");
  const requiredDefinitions = [...plan.secrets.managed, ...plan.secrets.prerequisites];
  const secretState = [];
  for (const definition of requiredDefinitions) {
    const matches = secrets.filter((secret) => secret?.name === definition.name && secret?.status !== "deleted");
    invariant(matches.length <= 1, `${definition.name}: Secrets Store identity is ambiguous.`);
    if (!matches.length) {
      secretState.push({ name: definition.name, state: "missing", managed: plan.secrets.managed.includes(definition) });
      continue;
    }
    const secret = exactSecret(matches[0], definition, plan.secretsStoreId);
    const managed = plan.secrets.managed.includes(definition);
    const binding = managed ? effectiveManagedSecretBindings.get(definition.name) : null;
    const bindingState = !managed ? null
      : !binding ? "unverified"
        : typeof secret.comment !== "string" ? "unbound"
        : secret.comment === binding.comment ? "exact" : "mismatch";
    secretState.push({
      id: secret.id,
      name: definition.name,
      state: secret.status,
      managed,
      ...(managed ? { binding: bindingState } : {}),
    });
  }

  invariant(bucket.result?.name === plan.r2LifecyclePrerequisite.bucket
    && bucket.result?.jurisdiction === plan.r2LifecyclePrerequisite.jurisdiction,
  "Derivatives R2 bucket is not the exact EU-jurisdiction bucket.");
  const lifecycleActive = hasExactLifecycle(lifecycle.result, plan);
  const blockers = [];
  for (const secret of secretState) {
    if (secret.state === "pending") blockers.push(`SECRET_PENDING:${secret.name}`);
    if (!secret.managed && secret.state === "missing") blockers.push(`SECRET_PREREQUISITE_MISSING:${secret.name}`);
    if (secret.managed && secret.state !== "missing" && secret.binding === "unverified") {
      blockers.push(`SECRET_BINDING_UNVERIFIED:${secret.name}`);
    }
    if (secret.managed && secret.state !== "missing" && secret.binding === "unbound") {
      blockers.push(`SECRET_BINDING_UNBOUND:${secret.name}`);
    }
    if (secret.managed && secret.state !== "missing" && secret.binding === "mismatch") {
      blockers.push(`SECRET_BINDING_MISMATCH:${secret.name}`);
    }
  }
  if (!lifecycleActive) blockers.push("DERIVATIVES_MULTIPART_LIFECYCLE_MISSING");
  return Object.freeze({
    plan,
    tunnel,
    tunnelConfiguration,
    service,
    secrets: secretState,
    lifecycleActive,
    blockers,
    apiAudit: client.audit,
  });
}

export function privateAiControlPlanePreflightEvidence(state) {
  invariant(state.apiAudit.every(({ method }) => method === "GET"),
    "Private AI control-plane preflight was not read-only.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-preflight",
    result: state.blockers.length ? "blocked" : "pass",
    planDigest: state.plan.planDigest,
    originContract: structuredClone(state.plan.origin),
    resources: {
      tunnel: state.tunnel ? "exact-existing" : "absent",
      vpcService: state.service ? "exact-existing" : "absent",
      managedSecrets: state.secrets.filter(({ managed }) => managed)
        .map(({ name, state: value, binding }) => ({ name, state: value, binding: binding ?? null })),
      prerequisiteSecrets: state.secrets.filter(({ managed }) => !managed).map(({ name, state: value }) => ({ name, state: value })),
      derivativesMultipartLifecycle: state.lifecycleActive ? "exact-existing" : "missing",
    },
    blockers: [...state.blockers],
    api: { readOnly: true, methods: ["GET"], requestCount: state.apiAudit.length },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function vpcServiceBody(plan, tunnelId) {
  invariant(UUID.test(tunnelId), "Private AI Tunnel ID is invalid.");
  return {
    host: {
      ipv4: plan.origin.ipv4,
      network: { tunnel_id: tunnelId },
    },
    name: plan.vpcService.name,
    type: "http",
    https_port: plan.origin.httpsPort,
    tls_settings: { cert_verification_mode: plan.origin.tlsVerification },
  };
}

function provisionJournal(plan) {
  return {
    schemaVersion: 1,
    planDigest: plan.planDigest,
    accountId: plan.accountId,
    tunnel: { created: false, id: null },
    vpcService: { created: false, id: null },
    secrets: [],
  };
}

function journalDigest(journal) {
  return sha256(canonicalJson({
    schemaVersion: journal.schemaVersion,
    planDigest: journal.planDigest,
    accountId: journal.accountId,
    tunnel: journal.tunnel,
    vpcService: journal.vpcService,
    secrets: [...journal.secrets].sort((left, right) => left.name.localeCompare(right.name)),
  }));
}

function exactGcpCreatedVersion(value, expectedSecretId) {
  invariant(value && typeof value === "object" && !Array.isArray(value),
    "GCP created-version result is invalid.");
  invariant(value.secretId === expectedSecretId && /^[a-z][a-z0-9-]{2,254}$/.test(value.secretId),
    "GCP created-version Secret ID is invalid.");
  const version = String(value.version || "");
  invariant(/^[1-9][0-9]*$/.test(version), "GCP created-version numeric ID is invalid.");
  return Object.freeze({ secretId: value.secretId, version });
}

export async function runPrivateAiCrossProviderTransaction({
  provisionEvidence: sourceEvidence,
  versionRequests,
  addVersion,
  journalVersion,
  verifyEnabledVersion,
  materializeEvidence,
  disableVersion,
  destroyVersion,
  rollbackCloudflare,
}) {
  invariant(sourceEvidence?.kind === "azylgo-private-ai-cloudflare-provision"
    && sourceEvidence.result === "pass"
    && sourceEvidence.planDigest === sourceEvidence.mutationJournal?.planDigest,
  "Cross-provider transaction requires exact successful Cloudflare provision evidence.");
  invariant(Array.isArray(versionRequests) && versionRequests.length === 2,
    "Cross-provider transaction requires exactly two GCP version requests.");
  assert.deepEqual(versionRequests.map(({ kind }) => kind), ["tunnelToken", "tunnelHmac"]);
  for (const dependency of [addVersion, journalVersion, verifyEnabledVersion, materializeEvidence,
    disableVersion, destroyVersion, rollbackCloudflare]) {
    invariant(typeof dependency === "function", "Cross-provider transaction dependency is invalid.");
  }
  const createdVersions = [];
  try {
    for (const request of versionRequests) {
      invariant(Object.keys(request).sort().join(",") === "kind,secretId",
        "Cross-provider version request must remain content-free.");
      const created = exactGcpCreatedVersion(await addVersion(request), request.secretId);
      createdVersions.push(created);
      await journalVersion(created);
      invariant(await verifyEnabledVersion(created) === true,
        "Created GCP Secret Manager version is not enabled.");
    }
    await materializeEvidence(Object.freeze(createdVersions.map((item) => ({ ...item }))));
    return Object.freeze({ result: "pass", createdVersions: createdVersions.map((item) => ({ ...item })) });
  } catch (cause) {
    const compensation = [];
    for (const created of [...createdVersions].reverse()) {
      let disable = "failed";
      let destroy = "failed";
      try {
        await disableVersion(created);
        disable = "pass";
      } catch {}
      try {
        await destroyVersion(created);
        destroy = "pass";
      } catch {}
      compensation.push({ ...created, disable, destroy });
    }
    let rollback = { result: "failed" };
    try {
      const evidence = await rollbackCloudflare(sourceEvidence);
      rollback = { result: evidence?.result === "pass" ? "pass" : "failed" };
    } catch {}
    const failure = new Error("Private AI cross-provider handoff failed and compensation was attempted.", {
      cause,
    });
    failure.failureEvidence = Object.freeze({
      kind: "azylgo-private-ai-cross-provider-transaction-failure",
      result: "failed",
      planDigest: sourceEvidence.planDigest,
      gcpCreatedVersions: createdVersions.map((item) => ({ ...item })),
      gcpCompensation: compensation,
      cloudflareRollback: rollback,
      sensitiveValuesRecorded: false,
      rawProviderPayloadRecorded: false,
    });
    throw failure;
  }
}

async function ensureTokenOutputAvailable(tokenOutputPath) {
  invariant(typeof tokenOutputPath === "string" && tokenOutputPath.length > 0,
    "A runner-private Tunnel token output path is required.");
  const resolved = path.resolve(tokenOutputPath);
  try {
    await access(resolved);
    throw new Error("Refusing to overwrite the Tunnel token output file.");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return resolved;
}

async function defaultTunnelTokenWriter(filePath, token) {
  const handle = await open(filePath, "wx", 0o600);
  try {
    await handle.writeFile(token, { encoding: "utf8" });
  } catch (error) {
    await handle.close();
    try {
      await unlink(filePath);
    } catch (cleanupError) {
      if (cleanupError?.code !== "ENOENT") error.tokenCleanupFailure = true;
    }
    throw error;
  }
  await handle.close();
}

function exactTunnelToken(value) {
  const token = String(value || "");
  invariant(token.length >= 80 && token.length <= 4096 && token === token.trim()
    && /^[A-Za-z0-9._~+/=-]+$/.test(token) && !/[\r\n\0]/.test(token),
  "Cloudflare Tunnel token response is invalid.");
  return token;
}

async function confirmManagedSecrets({ plan, client, expectedNames, materials, sleepImpl, delaysMs }) {
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    const listed = await readAll(
      client,
      `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets`,
      "private-ai-secret-confirmation",
    );
    const confirmed = [];
    for (const name of expectedNames) {
      const definition = plan.secrets.managed.find((item) => item.name === name);
      const matches = listed.filter((secret) => secret?.name === name && secret?.status !== "deleted");
      invariant(matches.length <= 1, `${name}: Secrets Store identity is ambiguous after creation.`);
      if (matches.length === 1) {
        const secret = exactSecret(matches[0], definition, plan.secretsStoreId);
        if (secret.status === "active" && secret.comment === materials.get(name)?.comment) confirmed.push(secret);
      }
    }
    if (confirmed.length === expectedNames.length) return confirmed;
    if (attempt === delaysMs.length) break;
    await sleepImpl(delaysMs[attempt]);
  }
  throw new Error("Private AI Secrets Store writes did not become active within the bounded confirmation window.");
}

function provisionEvidence(plan, state, journal, apiAudit, materials) {
  const rollbackConfirmationDigest = journalDigest(journal);
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-provision",
    result: "pass",
    planDigest: plan.planDigest,
    originContract: structuredClone(plan.origin),
    resources: {
      tunnelId: state.tunnel.id,
      vpcServiceId: state.service.service_id,
      secretsStoreId: plan.secretsStoreId,
      managedSecretNames: plan.secrets.managed.map(({ name }) => name),
      managedSecretBindings: plan.secrets.managed.map(({ name }) => ({
        name,
        algorithm: "sha256",
        valueSha256: materials.get(name).valueSha256,
      })),
      prerequisiteSecretNames: plan.secrets.prerequisites.map(({ name }) => name),
      derivativesMultipartLifecycle: "exact-existing",
    },
    mutationJournal: structuredClone(journal),
    productionOutputs: {
      AZYLGO_PRIVATE_AI_VPC_SERVICE_ID: state.service.service_id,
      AZYLGO_SECRETS_STORE_ID: plan.secretsStoreId,
    },
    tunnelToken: {
      exportedToRunnerPrivateFile: true,
      destinationProvider: plan.tunnel.tokenDestination.provider,
      destinationSecretId: plan.tunnel.tokenDestination.secretId,
      destinationVersion: plan.tunnel.tokenDestination.version,
      valueRecorded: false,
    },
    tls: {
      configuredVerification: "verify_full",
      requestHostnameAndSni: plan.origin.requestHostname,
      certificateSanRequired: plan.origin.requiredCertificateSan,
      liveCertificateProven: false,
      liveProofRequired: "synthetic-worker-vpc-capability-probe",
    },
    rollback: { confirmationDigest: rollbackConfirmationDigest },
    api: {
      methods: [...new Set(apiAudit.map(({ method }) => method))].sort(),
      requestCount: apiAudit.length,
    },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

async function deleteExactResource(client, methodPath, operation) {
  return client.request("DELETE", methodPath, { operation, allow404: true });
}

function createdResourceIds(journal) {
  return {
    tunnelId: journal.tunnel?.created === true ? journal.tunnel.id : null,
    vpcServiceId: journal.vpcService?.created === true ? journal.vpcService.id : null,
    secretIds: [...(journal.secrets ?? [])].map(({ id, name }) => ({ id, name })),
  };
}

function rollbackFailureEvidence(plan, journal, deleted) {
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-rollback-failure",
    result: "failed",
    failureClass: "ROLLBACK_FAILED",
    planDigest: plan.planDigest,
    mutationJournal: structuredClone(journal),
    createdResourceIds: createdResourceIds(journal),
    deletedBeforeFailure: structuredClone(deleted),
    rollback: { confirmationDigest: journalDigest(journal) },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function provisionFailureEvidence(plan, journal, failure) {
  const createdIds = createdResourceIds(journal);
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-provision-failure",
    result: "failed",
    failureClass: "POST_MUTATION_FAILURE",
    planDigest: plan.planDigest,
    postMutation: Boolean(createdIds.tunnelId || createdIds.vpcServiceId || createdIds.secretIds.length),
    mutationJournal: structuredClone(journal),
    createdResourceIds: createdIds,
    rollback: {
      confirmationDigest: journalDigest(journal),
      result: failure.rollbackEvidence?.result
        ?? (failure.rollbackFailure ? "failed" : "not-available"),
      evidence: failure.rollbackEvidence ? structuredClone(failure.rollbackEvidence) : null,
      failure: failure.rollbackFailure ? {
        code: "ROLLBACK_FAILED",
        evidence: failure.rollbackFailureEvidence
          ? structuredClone(failure.rollbackFailureEvidence)
          : null,
      } : null,
    },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function rollbackPrivateAiControlPlaneJournal({
  plan,
  token,
  apiEmail,
  globalApiKey,
  journal,
  fetchImpl = globalThis.fetch,
}) {
  invariant(journal?.schemaVersion === 1 && journal.planDigest === plan.planDigest
    && journal.accountId === plan.accountId, "Private AI rollback journal does not match this exact plan.");
  const client = createCloudflareClient({ plan, token, apiEmail, globalApiKey, fetchImpl });
  const deleted = { vpcService: false, secrets: [], tunnel: false };
  try {
    if (journal.vpcService?.created) {
      invariant(UUID.test(journal.vpcService.id), "Rollback VPC Service ID is invalid.");
      const servicePath = `/accounts/${plan.accountId}/connectivity/directory/services/${journal.vpcService.id}`;
      const current = await client.request(
        "GET",
        servicePath,
        { operation: "rollback-vpc-service-identity", allow404: true },
      );
      if (!current.notFound) {
        verifyVpcService(current.result, journal.tunnel.id, plan);
        await client.request("DELETE", servicePath, {
          operation: "rollback-vpc-service",
          allow404: true,
          allowEmptySuccess: true,
        });
        const absent = await client.request("GET", servicePath, {
          operation: "rollback-vpc-service-absence",
          allow404: true,
        });
        invariant(absent.notFound === true,
          "Rollback VPC Service still exists after its DELETE completed.");
        deleted.vpcService = true;
      }
    }
    for (const item of [...(journal.secrets ?? [])].reverse()) {
      invariant(SECRET_ID.test(String(item.id || ""))
        && plan.secrets.managed.some(({ name }) => name === item.name), "Rollback secret identity is invalid.");
      const current = await client.request(
        "GET",
        `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets/${item.id}`,
        { operation: `rollback-secret-identity:${item.name}`, allow404: true },
      );
      if (!current.notFound) {
        const definition = plan.secrets.managed.find(({ name }) => name === item.name);
        exactSecret(current.result, definition, plan.secretsStoreId);
        await deleteExactResource(
          client,
          `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets/${item.id}`,
          `rollback-secret:${item.name}`,
        );
        deleted.secrets.push(item.name);
      }
    }
    if (journal.tunnel?.created) {
      invariant(UUID.test(journal.tunnel.id), "Rollback Tunnel ID is invalid.");
      const current = await client.request(
        "GET",
        `/accounts/${plan.accountId}/cfd_tunnel/${journal.tunnel.id}`,
        { operation: "rollback-tunnel-identity", allow404: true },
      );
      if (!current.notFound) {
        verifyTunnel(current.result, plan, { requireHealthy: false });
        await deleteExactResource(
          client,
          `/accounts/${plan.accountId}/cfd_tunnel/${journal.tunnel.id}`,
          "rollback-tunnel",
        );
        deleted.tunnel = true;
      }
    }
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.rollbackFailureEvidence = rollbackFailureEvidence(plan, journal, deleted);
    throw failure;
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-rollback",
    result: "pass",
    planDigest: plan.planDigest,
    rollbackDigest: journalDigest(journal),
    deleted,
    preserved: {
      reusedTunnel: journal.tunnel?.created !== true,
      reusedVpcService: journal.vpcService?.created !== true,
      prerequisiteSecrets: plan.secrets.prerequisites.map(({ name }) => name),
      derivativesMultipartLifecycle: true,
    },
    api: {
      methods: [...new Set(client.audit.map(({ method }) => method))].sort(),
      requestCount: client.audit.length,
    },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function provisionPrivateAiControlPlane({
  plan,
  token,
  apiEmail,
  globalApiKey,
  confirmationDigest,
  tokenOutputPath,
  environment = process.env,
  fetchImpl = globalThis.fetch,
  tokenWriter = defaultTunnelTokenWriter,
  sleepImpl = (milliseconds) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds)),
  secretConfirmationDelaysMs = [250, 500, 1_000, 2_000],
}) {
  invariant(confirmationDigest === plan.planDigest,
    "Private AI Cloudflare provision confirmation does not match the exact plan digest.");
  const exactTokenOutputPath = await ensureTokenOutputAvailable(tokenOutputPath);
  const secretMaterials = managedSecretMaterials(plan, environment, { required: true });
  const initial = await readPrivateAiControlPlaneState({
    plan, token, apiEmail, globalApiKey, fetchImpl, managedSecretBindings: secretMaterials,
  });
  invariant(initial.blockers.length === 0,
    `Private AI Cloudflare prerequisites are blocked: ${initial.blockers.join(", ")}.`);
  invariant(typeof tokenWriter === "function" && typeof sleepImpl === "function",
    "Private AI Cloudflare provision dependencies are invalid.");
  const client = createCloudflareClient({ plan, token, apiEmail, globalApiKey, fetchImpl });
  const journal = provisionJournal(plan);
  let tunnel = initial.tunnel;
  let tokenOutputOwned = false;
  try {
    if (!tunnel) {
      const created = await client.request("POST", `/accounts/${plan.accountId}/cfd_tunnel`, {
        operation: "create-private-ai-tunnel",
        body: { name: plan.tunnel.name, config_src: plan.tunnel.configSource },
      });
      const createdTunnelId = String(created.result?.id || "");
      invariant(UUID.test(createdTunnelId), "Created Private AI Tunnel ID is invalid.");
      journal.tunnel = { created: true, id: createdTunnelId };
      tunnel = verifyTunnel(created.result, plan, { requireHealthy: false });
      const configured = await client.request(
        "PUT",
        `/accounts/${plan.accountId}/cfd_tunnel/${tunnel.id}/configurations`,
        {
          operation: "configure-private-ai-tunnel",
          body: { config: { ingress: plan.tunnel.publicIngress } },
        },
      );
      verifyTunnelConfiguration(configured.result, tunnel.id, plan);
    } else {
      journal.tunnel = { created: false, id: tunnel.id };
    }

    const tunnelTokenPayload = await client.request(
      "GET",
      `/accounts/${plan.accountId}/cfd_tunnel/${tunnel.id}/token`,
      { operation: "read-private-ai-tunnel-token" },
    );
    const tunnelToken = exactTunnelToken(tunnelTokenPayload.result);
    await tokenWriter(exactTokenOutputPath, tunnelToken);
    tokenOutputOwned = true;

    const missingSecretDefinitions = plan.secrets.managed.filter(({ name }) =>
      initial.secrets.find((secret) => secret.name === name)?.state === "missing");
    if (missingSecretDefinitions.length) {
      const created = await client.request(
        "POST",
        `/accounts/${plan.accountId}/secrets_store/stores/${plan.secretsStoreId}/secrets`,
        {
          operation: "create-private-ai-secrets",
          body: missingSecretDefinitions.map((definition) => ({
            name: definition.name,
            scopes: definition.scopes,
            value: secretMaterials.get(definition.name).value,
            comment: secretMaterials.get(definition.name).comment,
          })),
        },
      );
      invariant(Array.isArray(created.result) && created.result.length === missingSecretDefinitions.length,
        "Private AI Secrets Store create response is invalid.");
      for (const definition of missingSecretDefinitions) {
        const matches = created.result.filter((secret) => secret?.name === definition.name);
        invariant(matches.length === 1, `${definition.name}: create response is missing or ambiguous.`);
        const secret = exactSecret(matches[0], definition, plan.secretsStoreId);
        journal.secrets.push({ name: definition.name, id: secret.id });
      }
      await confirmManagedSecrets({
        plan,
        client,
        expectedNames: missingSecretDefinitions.map(({ name }) => name),
        materials: secretMaterials,
        sleepImpl,
        delaysMs: secretConfirmationDelaysMs,
      });
    }

    let service = initial.service;
    if (!service) {
      const created = await client.request(
        "POST",
        `/accounts/${plan.accountId}/connectivity/directory/services`,
        { operation: "create-private-ai-vpc-service", body: vpcServiceBody(plan, tunnel.id) },
      );
      const createdServiceId = String(created.result?.service_id || "");
      invariant(UUID.test(createdServiceId), "Created Private AI VPC Service ID is invalid.");
      journal.vpcService = { created: true, id: createdServiceId };
      service = verifyVpcService(created.result, tunnel.id, plan);
    } else {
      journal.vpcService = { created: false, id: service.service_id };
    }

    const finalState = await readPrivateAiControlPlaneState({
      plan, token, apiEmail, globalApiKey, fetchImpl, managedSecretBindings: secretMaterials,
    });
    invariant(finalState.tunnel?.id === tunnel.id && finalState.service?.service_id === service.service_id
      && finalState.blockers.length === 0
      && finalState.secrets.filter(({ managed }) => managed).every(({ state }) => state === "active"),
    "Private AI Cloudflare control plane did not converge to the exact provisioned state.");
    return provisionEvidence(
      plan,
      finalState,
      journal,
      [...initial.apiAudit, ...client.audit, ...finalState.apiAudit],
      secretMaterials,
    );
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    if (tokenOutputOwned) {
      try {
        await unlink(exactTokenOutputPath);
      } catch (cleanupError) {
        if (cleanupError?.code !== "ENOENT") {
          failure.tokenCleanupFailure = "Tunnel token output cleanup failed.";
        }
      }
    }
    try {
      failure.rollbackEvidence = await rollbackPrivateAiControlPlaneJournal({
        plan, token, apiEmail, globalApiKey, journal, fetchImpl,
      });
    } catch (rollbackError) {
      failure.rollbackFailure = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
      failure.rollbackFailureEvidence = rollbackError?.rollbackFailureEvidence;
    }
    failure.failureEvidence = provisionFailureEvidence(plan, journal, failure);
    throw failure;
  }
}

export async function checkPrivateAiControlPlane({
  plan, token, apiEmail, globalApiKey, environment = process.env,
  fetchImpl = globalThis.fetch,
}) {
  const secretMaterials = managedSecretMaterials(plan, environment, { required: true });
  const state = await readPrivateAiControlPlaneState({
    plan,
    token,
    apiEmail,
    globalApiKey,
    fetchImpl,
    requireHealthyTunnel: true,
    managedSecretBindings: secretMaterials,
  });
  invariant(state.tunnel && state.service, "Private AI Cloudflare Tunnel or VPC Service is absent.");
  invariant(state.blockers.length === 0, `Private AI Cloudflare check is blocked: ${state.blockers.join(", ")}.`);
  invariant(state.secrets.filter(({ managed }) => managed).every(({ state: value }) => value === "active"),
    "Private AI Cloudflare managed secrets are not active.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-check",
    result: "pass",
    planDigest: plan.planDigest,
    resources: {
      tunnelId: state.tunnel.id,
      tunnelStatus: state.tunnel.status,
      vpcServiceId: state.service.service_id,
      secretsStoreId: plan.secretsStoreId,
      managedSecretNames: plan.secrets.managed.map(({ name }) => name),
      managedSecretBindings: plan.secrets.managed.map(({ name }) => ({
        name,
        algorithm: "sha256",
        valueSha256: secretMaterials.get(name).valueSha256,
      })),
      prerequisiteSecretNames: plan.secrets.prerequisites.map(({ name }) => name),
      derivativesMultipartLifecycle: "exact-existing",
    },
    originContract: structuredClone(plan.origin),
    tls: {
      configuredVerification: "verify_full",
      requestHostnameAndSni: plan.origin.requestHostname,
      certificateSanRequired: plan.origin.requiredCertificateSan,
      liveCertificateProven: false,
      liveProofRequired: "synthetic-worker-vpc-capability-probe",
    },
    api: { readOnly: true, methods: ["GET"], requestCount: state.apiAudit.length },
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

function parseArgs(args) {
  invariant(args.length >= 1, "Private AI Cloudflare action is required.");
  const action = args[0];
  invariant(["plan", "preflight", "provision", "check", "rollback"].includes(action),
    "Private AI Cloudflare action must be plan, preflight, provision, check or rollback.");
  const values = {};
  const allowed = new Set([
    "--origin-ipv4",
    "--confirm",
    "--evidence-out",
    "--provision-evidence",
    "--tunnel-token-out",
  ]);
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    invariant(allowed.has(flag) && value && !value.startsWith("--"),
      "Private AI Cloudflare arguments are invalid.");
    invariant(values[flag] === undefined, `${flag} was provided more than once.`);
    values[flag] = value;
  }
  invariant(values["--origin-ipv4"], "--origin-ipv4 is required.");
  if (action === "provision") {
    invariant(values["--confirm"] && values["--evidence-out"] && values["--tunnel-token-out"],
      "provision requires --confirm, --evidence-out and --tunnel-token-out.");
  }
  if (["preflight", "check"].includes(action)) {
    invariant(values["--evidence-out"], `${action} requires --evidence-out.`);
  }
  if (action === "rollback") {
    invariant(values["--confirm"] && values["--evidence-out"] && values["--provision-evidence"],
      "rollback requires --confirm, --evidence-out and --provision-evidence.");
  }
  return { action, values };
}

async function writeNewEvidence(filePath, value, forbiddenValues = []) {
  const resolved = path.resolve(filePath);
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  for (const forbidden of forbiddenValues) {
    if (typeof forbidden === "string" && forbidden.length) {
      invariant(!serialized.includes(forbidden),
        "Refusing to write a Cloudflare authentication or managed secret value into evidence.");
    }
  }
  await writeFile(resolved, serialized, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  return resolved;
}

function exactProvisionEvidence(value, plan) {
  const validKind = (value?.kind === "azylgo-private-ai-cloudflare-provision" && value.result === "pass")
    || (value?.kind === "azylgo-private-ai-cloudflare-provision-failure" && value.result === "failed");
  invariant(value?.schemaVersion === 1
    && validKind
    && value.planDigest === plan.planDigest
    && value.mutationJournal?.planDigest === plan.planDigest
    && value.rollback?.confirmationDigest === journalDigest(value.mutationJournal)
    && value.sensitiveValuesRecorded === false
    && value.rawCloudflarePayloadRecorded === false,
  "Private AI provision/failure evidence is invalid or belongs to another plan.");
  if (value.kind === "azylgo-private-ai-cloudflare-provision") {
    assert.deepEqual(value.resources?.managedSecretBindings?.map(({ name, algorithm }) => ({ name, algorithm })), [{
      name: "azylgo-private-ai-tunnel-hmac",
      algorithm: "sha256",
    }], "Private AI provision evidence has no exact content-free HMAC binding.");
    invariant(/^[a-f0-9]{64}$/.test(value.resources.managedSecretBindings[0].valueSha256 || ""),
      "Private AI provision evidence HMAC binding is invalid.");
  }
  return value;
}

function workflowSourceBinding(environment) {
  const names = [
    "GITHUB_REPOSITORY",
    "GITHUB_REF",
    "GITHUB_SHA",
    "GITHUB_RUN_ID",
    "GITHUB_RUN_ATTEMPT",
    "GITHUB_EVENT_NAME",
  ];
  const present = names.filter((name) => environment[name] !== undefined);
  if (!present.length) return null;
  invariant(present.length === names.length
    && environment.GITHUB_REPOSITORY === "azylgo/azylgo"
    && environment.GITHUB_REF === "refs/heads/main"
    && /^[a-f0-9]{40}$/.test(environment.GITHUB_SHA || "")
    && /^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ID || "")
    && /^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ATTEMPT || "")
    && environment.GITHUB_EVENT_NAME === "workflow_dispatch",
  "Private AI workflow source binding is incomplete or invalid.");
  return {
    repository: environment.GITHUB_REPOSITORY,
    ref: environment.GITHUB_REF,
    sha: environment.GITHUB_SHA,
    workflow: ".github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml",
    runId: environment.GITHUB_RUN_ID,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
  };
}

function bindFailureEvidence(value, environment) {
  const source = workflowSourceBinding(environment);
  return source ? Object.freeze({ ...value, source }) : value;
}

export async function main(
  args = process.argv.slice(2),
  { environment = process.env, fetchImpl = globalThis.fetch } = {},
) {
  const { action, values } = parseArgs(args);
  const { controlSpec, vpcSpec } = await loadPrivateAiControlPlaneSpecs();
  const plan = buildPrivateAiControlPlanePlan({
    controlSpec,
    vpcSpec,
    accountId: environment.CLOUDFLARE_ACCOUNT_ID,
    secretsStoreId: environment.AZYLGO_SECRETS_STORE_ID,
    originIpv4: values["--origin-ipv4"],
  });
  if (action === "plan") {
    console.log(JSON.stringify({
      ok: true,
      action,
      planDigest: plan.planDigest,
      originContract: plan.origin,
      mutationsPerformed: false,
      sensitiveValuesRecorded: false,
    }));
    return;
  }
  const auth = {
    token: environment.CLOUDFLARE_API_TOKEN,
    apiEmail: environment.CLOUDFLARE_EMAIL_SENDING_API_EMAIL,
    globalApiKey: environment.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY,
  };
  const forbiddenEvidenceValues = [
    auth.token,
    auth.apiEmail,
    typeof auth.apiEmail === "string" ? auth.apiEmail.trim().toLowerCase() : "",
    auth.globalApiKey,
    ...plan.secrets.managed.map(({ valueEnvironment }) => environment[valueEnvironment]),
  ];
  let evidence;
  try {
    if (action === "preflight") {
      const managedSecretBindings = managedSecretMaterials(plan, environment, { required: false });
      evidence = privateAiControlPlanePreflightEvidence(await readPrivateAiControlPlaneState({
        plan, ...auth, fetchImpl, managedSecretBindings,
      }));
    } else if (action === "provision") {
      evidence = await provisionPrivateAiControlPlane({
        plan,
        ...auth,
        confirmationDigest: values["--confirm"],
        tokenOutputPath: values["--tunnel-token-out"],
        environment,
        fetchImpl,
      });
    } else if (action === "check") {
      evidence = await checkPrivateAiControlPlane({ plan, ...auth, environment, fetchImpl });
    } else {
      const provision = exactProvisionEvidence(
        JSON.parse(await readFile(path.resolve(values["--provision-evidence"]), "utf8")),
        plan,
      );
      invariant(values["--confirm"] === provision.rollback.confirmationDigest,
        "Private AI rollback confirmation does not match the provision evidence.");
      evidence = await rollbackPrivateAiControlPlaneJournal({
        plan,
        ...auth,
        journal: provision.mutationJournal,
        fetchImpl,
      });
    }
  } catch (error) {
    const failureEvidence = error?.failureEvidence ?? error?.rollbackFailureEvidence;
    if (failureEvidence && values["--evidence-out"]) {
      const bound = bindFailureEvidence(failureEvidence, environment);
      await writeNewEvidence(values["--evidence-out"], bound, forbiddenEvidenceValues);
      error.failureEvidence = bound;
      error.failureEvidenceWritten = true;
    }
    throw error;
  }
  await writeNewEvidence(values["--evidence-out"], evidence, forbiddenEvidenceValues);
  console.log(JSON.stringify({
    ok: evidence.result === "pass",
    action,
    result: evidence.result,
    planDigest: plan.planDigest,
    evidenceWritten: true,
    sensitiveValuesRecorded: false,
  }));
  if (evidence.result !== "pass") process.exitCode = 1;
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch(async (error) => {
    const rollback = error?.rollbackEvidence;
    console.error(JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      rollback: rollback ? rollback.result : "not-available",
      rollbackFailure: error?.rollbackFailure || null,
      failureEvidenceWritten: error?.failureEvidenceWritten === true,
      sensitiveValuesRecorded: false,
    }));
    process.exitCode = 1;
  });
}

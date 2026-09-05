#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { observeWranglerRunner } from "./wrangler-runner-diagnostics.mjs";

export const PRIVATE_AI_WORKER_NAME = "azylgo-private-ai-eu";
const RESOURCE_ID = /^[a-f0-9]{32}$/i;
const GIT_SHA = /^[a-f0-9]{40}$/;
const VERSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const PRIVATE_AI_POLICY_PATH = "app/content/privacy-policy-pl.ts";
const PRIVATE_AI_S1_PROFILE = "S1-sealed-document-analysis";

function fail(code) {
  throw new Error(code);
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

export function validatePrivateAiApplicationGovernance(record, policySource) {
  const policyDigest = createHash("sha256").update(policySource).digest("hex");
  if (record?.schemaVersion !== "azylgo.private-ai.dpia-operations-approval.v2"
    || record?.decision !== "approved-with-mandatory-controls"
    || record?.approval?.scope !== "inference-only-private-ai-production-v1"
    || record?.processing?.realDossierEvaluationAllowed !== true
    || record?.processing?.privateAiApplicationProfile !== PRIVATE_AI_S1_PROFILE
    || !Array.isArray(record?.processing?.transparencyReferences)
    || !record.processing.transparencyReferences.includes(PRIVATE_AI_POLICY_PATH)
    || record?.processing?.transparencySha256 !== policyDigest
    || typeof record?.approvedAt !== "string" || Number.isNaN(Date.parse(record.approvedAt))) {
    fail("PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED");
  }
  return Object.freeze({
    recordId: String(record.recordId),
    approvedAt: record.approvedAt,
    profile: PRIVATE_AI_S1_PROFILE,
    privacyPolicyPath: PRIVATE_AI_POLICY_PATH,
    privacyPolicySha256: policyDigest,
  });
}

export async function verifyPrivateAiApplicationGovernance({ approvalPath, policyPath }) {
  const [approvalSource, policySource] = await Promise.all([
    readFile(resolve(approvalPath), "utf8"),
    readFile(resolve(policyPath), "utf8"),
  ]);
  let record;
  try {
    record = JSON.parse(approvalSource);
  } catch {
    fail("PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED");
  }
  return validatePrivateAiApplicationGovernance(record, policySource);
}

export function validPrivateAiCapability(value) {
  if (!exactKeys(value, [
    "schemaVersion", "protocolVersion", "available", "mode", "trainingAllowed",
    "acceptsDossierContent", "manifestId", "manifestDigest", "deploymentDigest",
    "transportProfile", "inputEncryption",
  ])) return false;
  const encryption = value.inputEncryption;
  if (!exactKeys(encryption, ["keyId", "keyAlgorithm", "contentAlgorithm", "publicKeyJwk", "maximumCiphertextBytes"])) {
    return false;
  }
  const jwk = encryption.publicKeyJwk;
  return exactKeys(jwk, ["kty", "n", "e", "alg", "use", "kid"])
    && value.schemaVersion === "azylgo.private-ai.capability.v1"
    && value.protocolVersion === "private-ai-runtime-v1"
    && value.available === true
    && value.mode === "inference-only"
    && value.trainingAllowed === false
    && value.acceptsDossierContent === true
    && typeof value.manifestId === "string" && value.manifestId.length >= 1 && value.manifestId.length <= 160
    && /^[a-f0-9]{64}$/.test(value.manifestDigest)
    && /^[a-f0-9]{64}$/.test(value.deploymentDigest)
    && ["mtls", "private-tunnel-hmac"].includes(value.transportProfile)
    && /^[A-Za-z0-9_.:-]{20,128}$/.test(encryption.keyId)
    && encryption.keyAlgorithm === "RSA-OAEP-256"
    && encryption.contentAlgorithm === "A256GCM"
    && Number.isSafeInteger(encryption.maximumCiphertextBytes)
    // Keep this in sync with MIN_PRIVATE_AI_CIPHERTEXT_BYTES. A 4 MiB image
    // expands under base64 before the canonical input is encrypted.
    && encryption.maximumCiphertextBytes >= 6 * 1024 * 1024
    && encryption.maximumCiphertextBytes <= 536_870_912
    && jwk.kty === "RSA" && jwk.alg === "RSA-OAEP-256" && jwk.use === "enc"
    && jwk.kid === encryption.keyId
    && typeof jwk.n === "string" && jwk.n.length >= 500 && /^[A-Za-z0-9_-]+$/.test(jwk.n)
    && typeof jwk.e === "string" && /^[A-Za-z0-9_-]+$/.test(jwk.e);
}

async function boundedJson(response, maximumBytes) {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maximumBytes) fail("PRIVATE_AI_READINESS_RESPONSE_TOO_LARGE");
  const text = await response.text();
  if (Buffer.byteLength(text) > maximumBytes) fail("PRIVATE_AI_READINESS_RESPONSE_TOO_LARGE");
  try {
    return JSON.parse(text);
  } catch {
    fail("PRIVATE_AI_READINESS_RESPONSE_INVALID");
  }
}

async function cloudflareRead(fetcher, url, token, code) {
  const response = await fetcher(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) {
    if (response.body) await response.body.cancel();
    return null;
  }
  if (response.status !== 200) {
    if (response.body) await response.body.cancel();
    fail(`${code}_HTTP_${response.status}`);
  }
  const body = await boundedJson(response, 2 * 1024 * 1024);
  if (body?.success !== true || !body.result || typeof body.result !== "object") fail(`${code}_INVALID`);
  return body.result;
}

export async function exactActivePrivateAiRelease({
  accountId,
  token,
  expectedSourceSha,
  fetcher = fetch,
}) {
  if (!RESOURCE_ID.test(accountId ?? "")) fail("CLOUDFLARE_ACCOUNT_ID_INVALID");
  if (!GIT_SHA.test(expectedSourceSha ?? "")) fail("PRIVATE_AI_EXPECTED_SOURCE_SHA_INVALID");
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${PRIVATE_AI_WORKER_NAME}`;
  const result = await cloudflareRead(fetcher, `${base}/deployments`, token, "PRIVATE_AI_READINESS_DEPLOYMENT_LOOKUP");
  if (result === null) return null;
  const deployments = result.deployments;
  if (!Array.isArray(deployments) || deployments.length < 1) fail("PRIVATE_AI_READINESS_DEPLOYMENT_INVALID");
  const active = deployments[0];
  if (!VERSION_ID.test(active?.id ?? "") || active.strategy !== "percentage" || !Array.isArray(active.versions)) {
    fail("PRIVATE_AI_READINESS_DEPLOYMENT_INVALID");
  }
  if (active.versions.length !== 1 || active.versions[0]?.percentage !== 100) return null;
  const versionId = active.versions[0]?.version_id;
  if (!VERSION_ID.test(versionId ?? "")) fail("PRIVATE_AI_READINESS_VERSION_INVALID");
  const version = await cloudflareRead(
    fetcher,
    `${base}/versions/${versionId}`,
    token,
    "PRIVATE_AI_READINESS_VERSION_LOOKUP",
  );
  if (version === null) return null;
  const annotations = version.metadata?.annotations ?? version.annotations;
  if (String(version.id ?? "").toLowerCase() !== versionId.toLowerCase()
    || typeof annotations?.["workers/tag"] !== "string") {
    fail("PRIVATE_AI_READINESS_VERSION_INVALID");
  }
  const expectedTag = `private-ai-${expectedSourceSha}`;
  if (annotations["workers/tag"] !== expectedTag) return null;
  return Object.freeze({
    sourceSha: expectedSourceSha,
    deploymentId: active.id.toLowerCase(),
    versionId: versionId.toLowerCase(),
    versionTag: expectedTag,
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
    fail("PRIVATE_AI_READINESS_PORT_UNAVAILABLE");
  }
  return address.port;
}

export function privateAiReadinessSmokeSource(expectedVersionId) {
  if (!VERSION_ID.test(expectedVersionId ?? "")) fail("PRIVATE_AI_READINESS_VERSION_INVALID");
  return `
const expectedWorkerVersion = ${JSON.stringify(expectedVersionId.toLowerCase())};
const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
  && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
const valid = ${validPrivateAiCapability.toString()};
async function bounded(response) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > 65536) throw new Error("too-large");
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > 65536) throw new Error("too-large");
  return JSON.parse(text);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/ready" || url.search
      || !env.PRIVATE_AI_READINESS_NONCE
      || request.headers.get("x-azylgo-ai-readiness") !== env.PRIVATE_AI_READINESS_NONCE) {
      return new Response(null, { status: 404 });
    }
    let phase = "service-fetch";
    const rejected = (reason) => new Response(null, {status: 503, headers: {"x-azylgo-readiness-failure": reason}});
    try {
      const response = await env.PRIVATE_AI_SERVICE.fetch(new Request(
        "https://private-ai.internal/v1/capabilities",
        { method: "GET", headers: { "cache-control": "private, no-store, max-age=0" }, redirect: "manual" },
      ));
      if (response.status !== 200) {
        if (response.body) await response.body.cancel();
        return rejected("upstream-http-" + response.status);
      }
      const workerVersion = response.headers.get("x-azylgo-worker-version");
      phase = "capability-decode";
      const capability = await bounded(response);
      if (workerVersion !== expectedWorkerVersion) return rejected("worker-version-mismatch");
      if (!valid(capability)) return rejected("capability-contract-invalid");
      return new Response(null, {
        status: 204,
        headers: {
          "cache-control": "private, no-store, max-age=0",
          "x-azylgo-readiness": "capability-ready",
          "x-azylgo-worker-version": workerVersion,
          "x-azylgo-manifest-digest": capability.manifestDigest,
          "x-azylgo-deployment-digest": capability.deploymentDigest,
        },
      });
    } catch {
      return rejected(phase);
    }
  },
};
`;
}

async function waitForExit(child, milliseconds) {
  if (child.exitCode !== null) return;
  await Promise.race([
    new Promise((accept) => child.once("exit", accept)),
    delay(milliseconds),
  ]);
}

export async function verifyPrivateAiMainReadiness({
  accountId,
  token,
  expectedSourceSha,
  wranglerPath,
  tempDir,
  output,
  timeoutMs = 900_000,
  fetcher = fetch,
  spawnImpl = spawn,
  governanceApprovalPath = "private-ai/governance/dpia-and-operational-approval.2026-09-01.json",
  privacyPolicyPath = PRIVATE_AI_POLICY_PATH,
}) {
  if (!RESOURCE_ID.test(accountId ?? "")) fail("CLOUDFLARE_ACCOUNT_ID_INVALID");
  if (typeof token !== "string" || token.length < 20 || token.length > 2048) fail("CLOUDFLARE_API_TOKEN_UNAVAILABLE");
  if (!GIT_SHA.test(expectedSourceSha ?? "")) fail("PRIVATE_AI_EXPECTED_SOURCE_SHA_INVALID");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 30_000 || timeoutMs > 1_200_000) {
    fail("PRIVATE_AI_READINESS_TIMEOUT_INVALID");
  }
  const governance = await verifyPrivateAiApplicationGovernance({
    approvalPath: governanceApprovalPath,
    policyPath: privacyPolicyPath,
  });
  const deadline = Date.now() + timeoutMs;
  let activeRelease = null;
  while (Date.now() < deadline) {
    try {
      activeRelease = await exactActivePrivateAiRelease({ accountId, token, expectedSourceSha, fetcher });
      if (activeRelease) break;
    } catch (error) {
      if (!(error instanceof TypeError || error?.name === "TimeoutError")) throw error;
    }
    await delay(10_000);
  }
  if (!activeRelease) fail("PRIVATE_AI_READINESS_WORKER_TIMEOUT");

  const directory = resolve(tempDir);
  const readinessNonce = randomBytes(32).toString("hex");
  if (process.env.GITHUB_ACTIONS === "true") process.stdout.write(`::add-mask::${readinessNonce}\n`);
  await mkdir(directory, { recursive: false, mode: 0o700 });
  const configPath = resolve(directory, "wrangler.jsonc");
  const entryPath = resolve(directory, "smoke-entry.mjs");
  await Promise.all([
    writeFile(entryPath, privateAiReadinessSmokeSource(activeRelease.versionId), { encoding: "utf8", flag: "wx", mode: 0o600 }),
    writeFile(configPath, JSON.stringify({
      name: "azylgo-private-ai-main-readiness-local",
      main: "./smoke-entry.mjs",
      compatibility_date: "2026-08-06",
      workers_dev: false,
      preview_urls: false,
      vars: { PRIVATE_AI_READINESS_NONCE: readinessNonce },
      services: [{ binding: "PRIVATE_AI_SERVICE", service: PRIVATE_AI_WORKER_NAME }],
    }, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 }),
  ]);

  const port = await availableLoopbackPort();
  const child = spawnImpl(process.execPath, [
    resolve(wranglerPath), "dev", "--remote", "--config", configPath,
    "--ip", "127.0.0.1", "--port", String(port),
    "--log-level", "error", "--show-interactive-dev-session=false",
  ], {
    cwd: directory,
    env: {
      ...process.env,
      CI: "true",
      WORKERS_CI: "1",
      CLOUDFLARE_API_TOKEN: token,
      WRANGLER_LOG_PATH: resolve(directory, "wrangler.log"),
      NO_COLOR: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const observedRunner = observeWranglerRunner(child);
  const runnerDiagnostic = () => {
    const diagnostic = observedRunner();
    return { ...diagnostic, startupDiagnostic: diagnostic.startupDiagnostic.split(readinessNonce).join("[one-time-capability]") };
  };
  let ready = false;
  let capabilityEvidence = null;
  let lastFailure = "local-runner-not-reachable";
  try {
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        process.stderr.write(`${JSON.stringify({ kind: "wrangler-startup", ...runnerDiagnostic() })}\n`);
        fail("PRIVATE_AI_READINESS_RUNNER_EXITED");
      }
      try {
        const response = await fetcher(`http://127.0.0.1:${port}/ready`, {
          headers: { "x-azylgo-ai-readiness": readinessNonce },
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        });
        const header = response.headers.get("x-azylgo-readiness");
        const diagnostic = response.headers.get("x-azylgo-readiness-failure");
        if (/^[a-z0-9-]{1,80}$/.test(diagnostic ?? "")) lastFailure = diagnostic;
        const workerVersion = response.headers.get("x-azylgo-worker-version");
        const manifestDigest = response.headers.get("x-azylgo-manifest-digest");
        const deploymentDigest = response.headers.get("x-azylgo-deployment-digest");
        if (response.body) await response.body.cancel();
        if (response.status === 204 && header === "capability-ready"
          && workerVersion === activeRelease.versionId
          && /^[a-f0-9]{64}$/.test(manifestDigest ?? "")
          && /^[a-f0-9]{64}$/.test(deploymentDigest ?? "")) {
          capabilityEvidence = { manifestDigest, deploymentDigest };
          ready = true;
          break;
        }
        if (response.status !== 503) fail("PRIVATE_AI_READINESS_SMOKE_REJECTED");
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("PRIVATE_AI_")) throw error;
      }
      await delay(2_000);
    }
    if (!ready) {
      process.stderr.write(`${JSON.stringify({kind: "wrangler-readiness", lastFailure, ...runnerDiagnostic()})}\n`);
      fail("PRIVATE_AI_READINESS_CAPABILITY_TIMEOUT");
    }
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await waitForExit(child, 5_000);
    if (child.exitCode === null) child.kill("SIGKILL");
  }

  const evidence = {
    schemaVersion: "azylgo.private-ai.main-readiness.v1",
    status: "verified",
    workerName: PRIVATE_AI_WORKER_NAME,
    serviceBinding: "PRIVATE_AI_SERVICE",
    sourceSha: activeRelease.sourceSha,
    deploymentId: activeRelease.deploymentId,
    versionId: activeRelease.versionId,
    versionTag: activeRelease.versionTag,
    manifestDigest: capabilityEvidence.manifestDigest,
    deploymentDigest: capabilityEvidence.deploymentDigest,
    capabilityReady: true,
    transport: "authenticated-temporary-preview",
    governance,
  };
  await writeFile(resolve(output), JSON.stringify(evidence, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
  return evidence;
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => {
    if (item.startsWith("--") && typeof all[index + 1] === "string" && !all[index + 1].startsWith("--")) {
      pairs.push([item.slice(2), all[index + 1]]);
    }
    return pairs;
  }, []));
  const evidence = await verifyPrivateAiMainReadiness({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    token: process.env.CLOUDFLARE_API_TOKEN,
    expectedSourceSha: args["expected-source-sha"],
    wranglerPath: args["wrangler-path"],
    tempDir: args["temp-dir"],
    output: args.output,
    timeoutMs: Number(args["timeout-ms"] ?? 900_000),
  });
  process.stdout.write(JSON.stringify({ status: evidence.status, workerName: evidence.workerName }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "PRIVATE_AI_READINESS_FAILED"}\n`);
    process.exitCode = 1;
  });
}

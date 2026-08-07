#!/usr/bin/env node

import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyProductionHostname } from "./ensure-cloudflare-domains.mjs";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const DEFAULT_WORKER_NAME = "azylgo";
export const EXPECTED_WORKERS_DEV_HOSTNAME = "azylgo.viachaslaupanasiuk95.workers.dev";
export const EXPECTED_PRODUCTION_RELEASE = "v1.19";

const MAX_RESPONSE_BYTES = 1024 * 1024;

function validIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(normalized)) {
    throw new Error(`${label} is invalid.`);
  }
  return normalized;
}

function validAccountId(value) {
  const normalized = String(value || "").trim();
  if (!/^[a-f0-9]{32}$/i.test(normalized)) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID is invalid.");
  }
  return normalized;
}

function validAccountSubdomain(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(normalized)) {
    throw new Error("Cloudflare returned an invalid workers.dev account subdomain.");
  }
  return normalized;
}

export function workersDevHostname(workerName, accountSubdomain) {
  return `${validIdentifier(workerName, "Worker name").toLowerCase()}.${validAccountSubdomain(accountSubdomain)}.workers.dev`;
}

function cloudflareError(status, payload) {
  const errors = Array.isArray(payload?.errors) ? payload.errors : [];
  const details = errors
    .map((error) => [error?.code, error?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function cloudflareRequest(url, {
  token,
  method = "GET",
  body,
  timeoutMs = 120_000,
} = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new Error(`Cloudflare API response exceeded ${MAX_RESPONSE_BYTES} bytes.`);
  }
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Cloudflare returned non-JSON data with HTTP ${response.status}.`);
    }
  }
  if (!response.ok || payload.success === false) {
    throw new Error(cloudflareError(response.status, payload));
  }
  return payload.result ?? payload;
}

export async function ensureWorkersDev({ token, accountId, workerName }) {
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  const normalizedAccountId = validAccountId(accountId);
  const normalizedWorkerName = validIdentifier(workerName, "Worker name");
  const root = `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(normalizedAccountId)}/workers`;

  const account = await cloudflareRequest(`${root}/subdomain`, { token });
  const hostname = workersDevHostname(normalizedWorkerName, account?.subdomain);
  if (hostname !== EXPECTED_WORKERS_DEV_HOSTNAME) {
    throw new Error(
      `Discovered workers.dev hostname ${hostname} is not present in the AzylGo authentication allowlist.`,
    );
  }

  const settingsUrl = `${root}/scripts/${encodeURIComponent(normalizedWorkerName)}/subdomain`;
  let settings = await cloudflareRequest(settingsUrl, { token });
  let state = "already_enabled";
  if (settings?.enabled !== true || settings?.previews_enabled !== false) {
    settings = await cloudflareRequest(settingsUrl, {
      token,
      method: "POST",
      body: { enabled: true, previews_enabled: false },
    });
    state = "enabled";
  }
  if (settings?.enabled !== true || settings?.previews_enabled !== false) {
    throw new Error("Cloudflare did not enable the stable workers.dev route as requested.");
  }

  return {
    hostname,
    publicUrl: `https://${hostname}`,
    state,
    previewsEnabled: false,
  };
}

async function writeGithubOutput(result) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  await appendFile(
    outputPath,
    [
      `public_url=${result.publicUrl}`,
      `hostname=${result.hostname}`,
      `state=${result.state}`,
      `release=${result.release}`,
      "",
    ].join("\n"),
    "utf8",
  );
}

export async function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const workerName = validIdentifier(
    process.env.CLOUDFLARE_WORKER_NAME || DEFAULT_WORKER_NAME,
    "Worker name",
  );
  if (dryRun) {
    console.log(JSON.stringify({
      dryRun: true,
      workerName,
      expectedHostname: EXPECTED_WORKERS_DEV_HOSTNAME,
      mutation: "enable-stable-worker-subdomain-with-previews-disabled",
      verification: ["hostname TLS", `/healthz=${EXPECTED_PRODUCTION_RELEASE}`, "/api/portal/v118=401"],
    }));
    return;
  }

  const route = await ensureWorkersDev({
    token: process.env.CLOUDFLARE_API_TOKEN,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    workerName,
  });
  const verification = await verifyProductionHostname({
    hostname: route.hostname,
    release: EXPECTED_PRODUCTION_RELEASE,
    attempts: 24,
    delayMs: 5_000,
  });
  const result = {
    ...route,
    release: verification.release,
    healthStatus: verification.healthStatus,
    apiStatus: verification.apiStatus,
    edgeAddress: verification.address,
  };
  await writeGithubOutput(result);
  console.log(JSON.stringify(result));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

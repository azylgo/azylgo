#!/usr/bin/env node

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const DEFAULT_WORKER_NAME = "azylgo";

const MAX_RESPONSE_BYTES = 1024 * 1024;

function validIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(normalized)) throw new Error(`${label} is invalid.`);
  return normalized;
}

function validAccountId(value) {
  const normalized = String(value || "").trim();
  if (!/^[a-f0-9]{32}$/i.test(normalized)) throw new Error("CLOUDFLARE_ACCOUNT_ID is invalid.");
  return normalized;
}

function cloudflareError(status, payload) {
  const details = (Array.isArray(payload?.errors) ? payload.errors : [])
    .map((error) => [error?.code, error?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function cloudflareRequest(url, token) {
  const response = await fetch(url, {
    headers: { accept: "application/json", authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error("Cloudflare API response exceeded the safe size limit.");
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Cloudflare returned non-JSON data with HTTP ${response.status}.`);
    }
  }
  if (!response.ok || payload.success === false) throw new Error(cloudflareError(response.status, payload));
  return payload.result;
}

export function assertWorkersDevDisabled(settings) {
  if (settings?.enabled !== false || settings?.previews_enabled !== false) {
    throw new Error("workers.dev and Worker preview URLs must both remain disabled.");
  }
  return true;
}

export async function verifyWorkersDevDisabled({ token, accountId, workerName }) {
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  const account = validAccountId(accountId);
  const worker = validIdentifier(workerName, "Worker name");
  const settings = await cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(account)}/workers/scripts/${encodeURIComponent(worker)}/subdomain`,
    token,
  );
  assertWorkersDevDisabled(settings);
  return { worker, workersDev: false, previewUrls: false };
}

export async function main(argv = process.argv.slice(2)) {
  const workerName = validIdentifier(
    process.env.CLOUDFLARE_WORKER_NAME || DEFAULT_WORKER_NAME,
    "Worker name",
  );
  if (argv.includes("--dry-run")) {
    console.log(JSON.stringify({
      dryRun: true,
      workerName,
      mutations: "none",
      requiredState: { workersDev: false, previewUrls: false },
    }));
    return;
  }
  console.log(JSON.stringify(await verifyWorkersDevDisabled({
    token: process.env.CLOUDFLARE_API_TOKEN,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    workerName,
  })));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

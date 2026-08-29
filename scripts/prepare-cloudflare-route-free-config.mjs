#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { link, open, readFile, unlink } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const CANONICAL_APEX = "azylgo.pl";
const MAX_CONFIG_BYTES = 1024 * 1024;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactConfigPath(value, label) {
  if (
    typeof value !== "string"
    || value.length === 0
    || value !== value.trim()
    || value.length > 4096
    || /[\r\n\0]/.test(value)
  ) {
    throw new Error(label + " path is invalid.");
  }
  return resolve(value);
}

function exactCanonicalRoute(config) {
  if (Object.hasOwn(config, "route")) {
    throw new Error("Canonical Wrangler config must not contain the singular route key.");
  }
  if (!Object.hasOwn(config, "routes") || !Array.isArray(config.routes)) {
    throw new Error("Canonical Wrangler config must contain the exact apex-only routes array.");
  }
  if (config.routes.length !== 1 || !isRecord(config.routes[0])) {
    throw new Error("Canonical Wrangler config must contain exactly one apex custom domain.");
  }

  const route = config.routes[0];
  const keys = Object.keys(route).sort();
  if (
    keys.length !== 2
    || keys[0] !== "custom_domain"
    || keys[1] !== "pattern"
    || route.pattern !== CANONICAL_APEX
    || route.custom_domain !== true
  ) {
    throw new Error("Canonical Wrangler config route must be the exact AzylGo apex custom domain.");
  }
}

export function createRouteFreeWorkerConfig(canonicalConfig) {
  if (!isRecord(canonicalConfig)) {
    throw new Error("Canonical Wrangler config must be a JSON object.");
  }
  if (canonicalConfig.workers_dev !== false || canonicalConfig.preview_urls !== false) {
    throw new Error("Canonical Wrangler config must disable workers.dev and preview URLs.");
  }
  exactCanonicalRoute(canonicalConfig);

  const routeFreeConfig = { ...canonicalConfig };
  delete routeFreeConfig.route;
  delete routeFreeConfig.routes;

  if (
    Object.hasOwn(routeFreeConfig, "route")
    || Object.hasOwn(routeFreeConfig, "routes")
    || routeFreeConfig.workers_dev !== false
    || routeFreeConfig.preview_urls !== false
  ) {
    throw new Error("Route-free Wrangler config transformation failed closed.");
  }
  return routeFreeConfig;
}

async function writeAtomicExclusive(outputPath, content) {
  const temporaryPath = resolve(
    dirname(outputPath),
    `.${basename(outputPath)}.${process.pid}.${randomBytes(16).toString("hex")}.tmp`,
  );
  let temporaryCreated = false;
  try {
    const handle = await open(temporaryPath, "wx", 0o600);
    temporaryCreated = true;
    try {
      await handle.writeFile(content, { encoding: "utf8" });
      await handle.sync();
    } finally {
      await handle.close();
    }

    // A same-directory hard link publishes the complete file atomically and fails if output exists.
    await link(temporaryPath, outputPath);
  } finally {
    if (temporaryCreated) {
      try {
        await unlink(temporaryPath);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
  }
}

export async function prepareRouteFreeWorkerConfig(input, output) {
  const inputPath = exactConfigPath(input, "Canonical input");
  const outputPath = exactConfigPath(output, "Route-free output");
  if (inputPath === outputPath) {
    throw new Error("Route-free output must be distinct from the canonical Wrangler config.");
  }
  if (dirname(inputPath) !== dirname(outputPath)) {
    throw new Error("Route-free output must be in the canonical Wrangler config directory.");
  }

  const rawConfig = await readFile(inputPath, "utf8");
  if (Buffer.byteLength(rawConfig, "utf8") > MAX_CONFIG_BYTES) {
    throw new Error("Canonical Wrangler config is unexpectedly large.");
  }
  let canonicalConfig;
  try {
    canonicalConfig = JSON.parse(rawConfig);
  } catch {
    throw new Error("Canonical Wrangler config is not valid JSON.");
  }

  const routeFreeConfig = createRouteFreeWorkerConfig(canonicalConfig);
  await writeAtomicExclusive(
    outputPath,
    JSON.stringify(routeFreeConfig, null, 2) + "\n",
  );
  return Object.freeze({
    ok: true,
    canonicalRoute: CANONICAL_APEX,
    routesManagedSeparately: true,
    workersDev: false,
    previewUrls: false,
  });
}

export async function main(argv = process.argv.slice(2)) {
  if (!Array.isArray(argv) || argv.length !== 2) {
    throw new Error(
      "Usage: prepare-cloudflare-route-free-config.mjs <canonical-config> <route-free-output>",
    );
  }
  const evidence = await prepareRouteFreeWorkerConfig(argv[0], argv[1]);
  console.log(JSON.stringify(evidence));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

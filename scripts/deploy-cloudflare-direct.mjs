#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4";
export const PRESERVED_BINDING_TYPES = Object.freeze([
  "d1",
  "durable_object_namespace",
  "r2_bucket",
  "images",
  "plain_text",
  "secret_text",
  "secrets_store_secret",
  "service",
]);

const MODULE_TYPES = new Map([
  [".js", "application/javascript+module"],
  [".mjs", "application/javascript+module"],
  [".wasm", "application/wasm"],
  [".txt", "text/plain"],
  [".html", "text/plain"],
  [".sql", "text/plain"],
  [".bin", "application/octet-stream"],
  [".map", "application/source-map"],
]);

const ASSET_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".csv", "text/csv; charset=utf-8"],
  [".gif", "image/gif"],
  [".htm", "text/html; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".map", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".xml", "application/xml; charset=utf-8"],
]);

function toPosix(value) {
  return value.split(sep).join("/");
}

function assertInside(root, candidate, label) {
  const rootWithSeparator = `${resolve(root)}${sep}`;
  const normalized = resolve(candidate);
  if (normalized !== resolve(root) && !normalized.startsWith(rootWithSeparator)) {
    throw new Error(`${label} escapes the expected directory.`);
  }
  return normalized;
}

export async function collectRegularFiles(rootDirectory) {
  const root = resolve(rootDirectory);
  const files = [];

  async function visit(currentDirectory) {
    const entries = await readdir(currentDirectory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const fullPath = join(currentDirectory, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`Symbolic links are not allowed in deployment artifacts: ${fullPath}`);
      }
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  }

  await visit(root);
  return files;
}

export function assetHash(content, relativePath) {
  const extension = extname(relativePath).substring(1);
  return createHash("sha256")
    .update(Buffer.from(content).toString("base64") + extension)
    .digest("hex")
    .slice(0, 32);
}

export function assetContentType(relativePath) {
  return ASSET_TYPES.get(extname(relativePath).toLowerCase()) ?? "application/octet-stream";
}

export function moduleContentType(relativePath) {
  return MODULE_TYPES.get(extname(relativePath).toLowerCase()) ?? null;
}

export async function createAssetManifest(assetDirectory) {
  const root = resolve(assetDirectory);
  const files = await collectRegularFiles(root);
  if (files.length === 0) {
    throw new Error(`No static assets found in ${root}.`);
  }

  const manifest = {};
  const filesByHash = new Map();
  for (const fullPath of files) {
    const relativePath = toPosix(relative(root, fullPath));
    const manifestPath = `/${relativePath}`;
    const bytes = await readFile(fullPath);
    const hash = assetHash(bytes, relativePath);
    manifest[manifestPath] = { hash, size: bytes.byteLength };
    if (!filesByHash.has(hash)) {
      filesByHash.set(hash, {
        bytes,
        contentType: assetContentType(relativePath),
        manifestPath,
      });
    }
  }

  return { manifest, filesByHash, fileCount: files.length };
}

export async function collectWorkerModules(serverDirectory, mainModule) {
  const root = resolve(serverDirectory);
  const normalizedMain = toPosix(mainModule.replace(/^\.\//, ""));
  const mainPath = assertInside(root, join(root, normalizedMain), "Main module");
  const files = await collectRegularFiles(root);
  const modules = [];

  for (const fullPath of files) {
    const relativePath = toPosix(relative(root, fullPath));
    const generatedMetadata = relativePath.startsWith(".vite/");
    const deploymentConfig = ["wrangler.json", "wrangler.toml", "package.json"].includes(relativePath);
    if (generatedMetadata || deploymentConfig) continue;
    const contentType = moduleContentType(relativePath);
    if (!contentType) continue;
    modules.push({
      name: relativePath,
      bytes: await readFile(fullPath),
      contentType,
    });
  }

  if (!modules.some((workerModule) => resolve(root, workerModule.name) === mainPath)) {
    throw new Error(`Main module ${normalizedMain} was not found in ${root}.`);
  }
  return modules;
}

function plainTextValue(value) {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

function normalizedObservability(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value;
  const result = { enabled: Boolean(source.enabled) };
  if (typeof source.head_sampling_rate === "number") {
    result.head_sampling_rate = source.head_sampling_rate;
  }
  if (source.logs && typeof source.logs === "object" && !Array.isArray(source.logs)) {
    result.logs = {
      enabled: Boolean(source.logs.enabled),
      invocation_logs: source.logs.invocation_logs !== false,
    };
    if (typeof source.logs.head_sampling_rate === "number") {
      result.logs.head_sampling_rate = source.logs.head_sampling_rate;
    }
  }
  if (source.traces && typeof source.traces === "object" && !Array.isArray(source.traces)) {
    result.traces = { enabled: Boolean(source.traces.enabled) };
    if (typeof source.traces.head_sampling_rate === "number") {
      result.traces.head_sampling_rate = source.traces.head_sampling_rate;
    }
  }
  return result;
}

function assetRoutingConfig(assets) {
  if (!assets || typeof assets !== "object" || Array.isArray(assets)) return undefined;
  const result = {};
  for (const key of ["html_handling", "not_found_handling", "run_worker_first", "_headers", "_redirects"]) {
    if (assets[key] !== undefined) result[key] = assets[key];
  }
  return Object.keys(result).length ? result : undefined;
}

export function buildWorkerMetadata({ config, completionJwt, mainModule, githubSha = "manual" }) {
  if (!completionJwt) throw new Error("A static-assets completion token is required.");
  if (!config?.compatibility_date) throw new Error("compatibility_date is required.");

  const vars = config.vars && typeof config.vars === "object" && !Array.isArray(config.vars)
    ? config.vars
    : {};
  const assetBindingName = config.assets?.binding || "ASSETS";
  const bindings = [
    { type: "assets", name: assetBindingName },
    ...Object.entries(vars).map(([name, value]) => ({
      type: "plain_text",
      name,
      text: plainTextValue(value),
    })),
  ];

  const assets = { jwt: completionJwt };
  const routing = assetRoutingConfig(config.assets);
  if (routing) assets.config = routing;

  const metadata = {
    main_module: toPosix(mainModule.replace(/^\.\//, "")),
    compatibility_date: config.compatibility_date,
    compatibility_flags: Array.isArray(config.compatibility_flags) ? config.compatibility_flags : [],
    assets,
    bindings,
    keep_bindings: [...PRESERVED_BINDING_TYPES],
    annotations: {
      "workers/message": `GitHub ${githubSha}`.slice(0, 1000),
      "workers/tag": "azylgo-v1.27",
    },
  };
  const observability = normalizedObservability(config.observability);
  if (observability) metadata.observability = observability;
  return metadata;
}

function cloudflareError(status, payload) {
  const entries = Array.isArray(payload?.errors) ? payload.errors : [];
  const details = entries
    .map((entry) => [entry?.code, entry?.message].filter(Boolean).join(": "))
    .filter(Boolean)
    .join("; ");
  return `Cloudflare API request failed (${status})${details ? `: ${details}` : "."}`;
}

async function cloudflareRequest(url, { token, method = "GET", body, headers = {} }) {
  const response = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...headers,
    },
    body,
    signal: AbortSignal.timeout(180_000),
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Cloudflare returned a non-JSON response (${response.status}).`);
    }
  }
  if (!response.ok || payload.success === false) {
    throw new Error(cloudflareError(response.status, payload));
  }
  return payload.result ?? payload;
}

export async function uploadStaticAssets({ accountId, workerName, apiToken, assetSet }) {
  const sessionUrl = `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/assets-upload-session`;
  const session = await cloudflareRequest(sessionUrl, {
    token: apiToken,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ manifest: assetSet.manifest }),
  });
  const uploadJwt = session?.jwt;
  const buckets = Array.isArray(session?.buckets) ? session.buckets : [];
  if (!uploadJwt) throw new Error("Cloudflare did not return an assets upload token.");
  if (buckets.length === 0) return uploadJwt;

  let completionJwt = "";
  for (const bucket of buckets) {
    if (!Array.isArray(bucket) || bucket.length === 0) continue;
    const form = new FormData();
    for (const hash of bucket) {
      const file = assetSet.filesByHash.get(hash);
      if (!file) throw new Error(`Cloudflare requested an unknown asset hash: ${hash}`);
      form.append(hash, new Blob([file.bytes.toString("base64")], { type: file.contentType }));
    }
    const result = await cloudflareRequest(
      `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/assets/upload?base64=true`,
      { token: uploadJwt, method: "POST", body: form },
    );
    if (result?.jwt) completionJwt = result.jwt;
  }
  if (!completionJwt) {
    throw new Error("Static asset upload completed without a completion token.");
  }
  return completionJwt;
}

export async function uploadWorkerScript({ accountId, workerName, apiToken, metadata, modules }) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  for (const workerModule of modules) {
    form.append(
      workerModule.name,
      new Blob([workerModule.bytes], { type: workerModule.contentType }),
      workerModule.name,
    );
  }
  return cloudflareRequest(
    `${CLOUDFLARE_API_ROOT}/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}`,
    { token: apiToken, method: "PUT", body: form },
  );
}

export async function loadDeploymentArtifact(configPath = "dist/server/wrangler.json") {
  const absoluteConfigPath = resolve(configPath);
  const config = JSON.parse(await readFile(absoluteConfigPath, "utf8"));
  const serverDirectory = dirname(absoluteConfigPath);
  const mainModule = toPosix(String(config.main || "index.js").replace(/^\.\//, ""));
  const configuredAssetDirectory = config.assets?.directory;
  const assetDirectory = configuredAssetDirectory
    ? resolve(serverDirectory, configuredAssetDirectory)
    : resolve("dist/client");
  assertInside(serverDirectory, resolve(serverDirectory, mainModule), "Main module");
  return {
    config,
    serverDirectory,
    assetDirectory,
    mainModule,
    workerName: String(process.env.CLOUDFLARE_WORKER_NAME || config.name || "azylgo"),
  };
}

export async function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const artifact = await loadDeploymentArtifact(
    process.env.AZYLGO_WRANGLER_CONFIG || "dist/server/wrangler.json",
  );
  const [assetSet, modules] = await Promise.all([
    createAssetManifest(artifact.assetDirectory),
    collectWorkerModules(artifact.serverDirectory, artifact.mainModule),
  ]);

  if (dryRun) {
    const metadata = buildWorkerMetadata({
      config: artifact.config,
      completionJwt: "dry-run-completion-token",
      mainModule: artifact.mainModule,
      githubSha: process.env.GITHUB_SHA || "dry-run",
    });
    console.log(JSON.stringify({
      dryRun: true,
      worker: artifact.workerName,
      assets: assetSet.fileCount,
      modules: modules.length,
      mainModule: metadata.main_module,
      preservedBindingTypes: metadata.keep_bindings,
      explicitBindings: metadata.bindings.map(({ type, name }) => ({ type, name })),
    }));
    return;
  }

  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiToken) throw new Error("CLOUDFLARE_API_TOKEN is required.");
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is required.");

  console.log(`Uploading ${assetSet.fileCount} static assets for ${artifact.workerName}...`);
  const completionJwt = await uploadStaticAssets({
    accountId,
    workerName: artifact.workerName,
    apiToken,
    assetSet,
  });
  const metadata = buildWorkerMetadata({
    config: artifact.config,
    completionJwt,
    mainModule: artifact.mainModule,
    githubSha: process.env.GITHUB_SHA || "manual",
  });
  console.log(`Uploading ${modules.length} Worker modules while preserving D1, R2 and secrets...`);
  const result = await uploadWorkerScript({
    accountId,
    workerName: artifact.workerName,
    apiToken,
    metadata,
    modules,
  });
  console.log(JSON.stringify({
    deployed: true,
    worker: artifact.workerName,
    scriptId: result?.id ?? artifact.workerName,
    assets: assetSet.fileCount,
    modules: modules.length,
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

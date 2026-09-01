import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { canonicalJson, sha256Hex } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";

const MAX_OBJECT_BYTES = 64 * 1024;
const MAX_LIST_PAGES = 10;
const MAX_LIST_OBJECTS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const GCS_API_ROOT = "https://storage.googleapis.com";
const METADATA_TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
const GENERATION = /^[1-9][0-9]{0,30}$/;
const BUCKET = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const PREFIX = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const LOGICAL_KEY = /^(?:records|job-pointers)\/[a-f0-9]{64}\.json$/;

function invariant(condition, code, status = 503) {
  if (!condition) throw new RuntimeError(code, status);
}

function exactLogicalKey(value) {
  const key = String(value || "");
  invariant(LOGICAL_KEY.test(key), "METADATA_KEY_INVALID");
  return key;
}

function exactPrefix(value) {
  invariant(value === "records/" || value === "job-pointers/", "METADATA_PREFIX_INVALID");
  return value;
}

function serialized(value) {
  invariant(value && typeof value === "object" && !Array.isArray(value), "METADATA_VALUE_INVALID");
  const text = canonicalJson(value);
  invariant(Buffer.byteLength(text, "utf8") <= MAX_OBJECT_BYTES, "METADATA_VALUE_TOO_LARGE", 413);
  return text;
}

function parsed(text, code) {
  invariant(Buffer.byteLength(text, "utf8") <= MAX_OBJECT_BYTES, "METADATA_VALUE_TOO_LARGE", 500);
  try {
    const value = JSON.parse(text);
    invariant(value && typeof value === "object" && !Array.isArray(value), code, 500);
    return value;
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError(code, 500, { cause: error });
  }
}

async function writeAtomic(path, text) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, text, { encoding: "utf8", flag: "wx", mode: 0o600 });
  try {
    await rename(temporary, path);
  } catch (error) {
    if (process.platform !== "win32" || error?.code !== "EPERM") throw error;
    await writeFile(path, text, { encoding: "utf8", flag: "w", mode: 0o600 });
    await unlink(temporary);
  }
}

export class FileMetadataBackend {
  constructor({ directory }) {
    invariant(typeof directory === "string" && directory.length > 0, "METADATA_DIRECTORY_INVALID");
    this.directory = directory;
    this.distributed = false;
  }

  path(key) {
    return join(this.directory, ...exactLogicalKey(key).split("/"));
  }

  async initialize() {
    await Promise.all([
      mkdir(join(this.directory, "records"), { recursive: true, mode: 0o700 }),
      mkdir(join(this.directory, "job-pointers"), { recursive: true, mode: 0o700 }),
    ]);
  }

  async read(key, code) {
    let text;
    try {
      text = await readFile(this.path(key), "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw new RuntimeError(code, 500, { cause: error });
    }
    return Object.freeze({ value: parsed(text, code), generation: sha256Hex(text) });
  }

  async create(key, value) {
    const path = this.path(key);
    const text = serialized(value);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    try {
      await writeFile(path, text, { encoding: "utf8", flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error?.code === "EEXIST") throw new RuntimeError("METADATA_CAS_CONFLICT", 409);
      throw error;
    }
    return Object.freeze({ value, generation: sha256Hex(text) });
  }

  async replace(key, generation, value) {
    const current = await this.read(key, "METADATA_OBJECT_CORRUPT");
    if (!current || current.generation !== generation) throw new RuntimeError("METADATA_CAS_CONFLICT", 409);
    const text = serialized(value);
    await writeAtomic(this.path(key), text);
    return Object.freeze({ value, generation: sha256Hex(text) });
  }

  async delete(key, generation) {
    const current = await this.read(key, "METADATA_OBJECT_CORRUPT");
    if (!current) return false;
    if (current.generation !== generation) throw new RuntimeError("METADATA_CAS_CONFLICT", 409);
    await unlink(this.path(key));
    return true;
  }

  async list(prefix, code) {
    const directory = join(this.directory, exactPrefix(prefix).slice(0, -1));
    let names;
    try {
      names = await readdir(directory);
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw new RuntimeError(code, 500, { cause: error });
    }
    const entries = [];
    for (const name of names.sort()) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const entry = await this.read(prefix + name, code);
      if (entry) entries.push(Object.freeze({ key: prefix + name, ...entry }));
    }
    return entries;
  }
}

export class GoogleMetadataTokenProvider {
  constructor({ fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
    invariant(typeof fetchImpl === "function", "METADATA_TOKEN_FETCH_INVALID");
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.cached = null;
  }

  async getToken() {
    if (this.cached && this.cached.expiresAt - this.now() > 60_000) return this.cached.token;
    let response;
    try {
      response = await this.fetchImpl(METADATA_TOKEN_URL, {
        method: "GET",
        redirect: "error",
        headers: { "Metadata-Flavor": "Google", accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new RuntimeError("GCP_IDENTITY_TOKEN_UNAVAILABLE", 503, { cause: error });
    }
    const text = await response.text();
    invariant(response.ok && Buffer.byteLength(text, "utf8") <= 16_384,
      "GCP_IDENTITY_TOKEN_UNAVAILABLE");
    let payload;
    try { payload = JSON.parse(text); } catch (error) {
      throw new RuntimeError("GCP_IDENTITY_TOKEN_UNAVAILABLE", 503, { cause: error });
    }
    invariant(payload?.token_type === "Bearer"
      && typeof payload.access_token === "string"
      && /^[A-Za-z0-9._~+/-]{20,4096}$/.test(payload.access_token)
      && Number.isSafeInteger(payload.expires_in)
      && payload.expires_in >= 120 && payload.expires_in <= 86_400,
    "GCP_IDENTITY_TOKEN_UNAVAILABLE");
    this.cached = Object.freeze({
      token: payload.access_token,
      expiresAt: this.now() + payload.expires_in * 1000,
    });
    return this.cached.token;
  }
}

function exactGeneration(value) {
  const generation = String(value || "");
  invariant(GENERATION.test(generation), "GCS_METADATA_GENERATION_INVALID", 500);
  return generation;
}

export class GcsGenerationCasMetadataBackend {
  constructor({
    bucket,
    objectPrefix = "private-ai-runtime/v1",
    fetchImpl = globalThis.fetch,
    tokenProvider = new GoogleMetadataTokenProvider({ fetchImpl }),
  }) {
    invariant(BUCKET.test(String(bucket || "")), "GCS_METADATA_BUCKET_INVALID");
    invariant(PREFIX.test(String(objectPrefix || ""))
      && !objectPrefix.endsWith("/") && !objectPrefix.split("/").some((part) => part === ".."),
    "GCS_METADATA_PREFIX_INVALID");
    invariant(typeof fetchImpl === "function" && typeof tokenProvider?.getToken === "function",
      "GCS_METADATA_CLIENT_INVALID");
    this.bucket = bucket;
    this.objectPrefix = objectPrefix;
    this.fetchImpl = fetchImpl;
    this.tokenProvider = tokenProvider;
    this.distributed = true;
  }

  async initialize() {
    // Terraform owns bucket identity, region, IAM and CMEK. Runtime owns only
    // generation-preconditioned objects below the exact reviewed prefix.
  }

  objectName(key) {
    return `${this.objectPrefix}/${exactLogicalKey(key)}`;
  }

  async request(method, url, { body, allow404 = false, allowConflict = false } = {}) {
    const token = await this.tokenProvider.getToken();
    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json; charset=utf-8" }),
        },
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new RuntimeError("GCS_METADATA_BACKEND_UNAVAILABLE", 503, { cause: error });
    }
    if (allow404 && response.status === 404) return { absent: true, response, text: "" };
    if (allowConflict && (response.status === 409 || response.status === 412)) {
      throw new RuntimeError("METADATA_CAS_CONFLICT", 409);
    }
    let text;
    try { text = await response.text(); } catch (error) {
      throw new RuntimeError("GCS_METADATA_BACKEND_UNAVAILABLE", 503, { cause: error });
    }
    invariant(Buffer.byteLength(text, "utf8") <= MAX_OBJECT_BYTES,
      "GCS_METADATA_RESPONSE_TOO_LARGE", 503);
    invariant(response.ok, "GCS_METADATA_BACKEND_UNAVAILABLE");
    return { absent: false, response, text };
  }

  metadataUrl(name, query = {}) {
    const params = new URLSearchParams(query);
    return `${GCS_API_ROOT}/storage/v1/b/${encodeURIComponent(this.bucket)}`
      + `/o/${encodeURIComponent(name)}${params.size ? `?${params}` : ""}`;
  }

  async readAtGeneration(key, generation, code) {
    const name = this.objectName(key);
    const media = await this.request("GET", this.metadataUrl(name, {
      alt: "media",
      ifGenerationMatch: generation,
    }), { allow404: true, allowConflict: true });
    if (media.absent) return null;
    return Object.freeze({ value: parsed(media.text, code), generation });
  }

  async read(key, code) {
    const name = this.objectName(key);
    const metadata = await this.request("GET", this.metadataUrl(name, {
      fields: "name,generation,size",
    }), { allow404: true });
    if (metadata.absent) return null;
    let payload;
    try { payload = JSON.parse(metadata.text); } catch (error) {
      throw new RuntimeError("GCS_METADATA_RESPONSE_INVALID", 503, { cause: error });
    }
    invariant(payload?.name === name && Number(payload?.size) <= MAX_OBJECT_BYTES,
      "GCS_METADATA_RESPONSE_INVALID");
    return this.readAtGeneration(key, exactGeneration(payload.generation), code);
  }

  async write(key, value, generationMatch) {
    const name = this.objectName(key);
    const text = serialized(value);
    const params = new URLSearchParams({
      uploadType: "media",
      name,
      ifGenerationMatch: generationMatch,
      fields: "name,generation,size",
    });
    const result = await this.request(
      "POST",
      `${GCS_API_ROOT}/upload/storage/v1/b/${encodeURIComponent(this.bucket)}/o?${params}`,
      { body: text, allowConflict: true },
    );
    let payload;
    try { payload = JSON.parse(result.text); } catch (error) {
      throw new RuntimeError("GCS_METADATA_RESPONSE_INVALID", 503, { cause: error });
    }
    invariant(payload?.name === name && Number(payload?.size) === Buffer.byteLength(text, "utf8"),
      "GCS_METADATA_RESPONSE_INVALID");
    return Object.freeze({ value, generation: exactGeneration(payload.generation) });
  }

  create(key, value) {
    return this.write(exactLogicalKey(key), value, "0");
  }

  replace(key, generation, value) {
    return this.write(exactLogicalKey(key), value, exactGeneration(generation));
  }

  async delete(key, generation) {
    const result = await this.request("DELETE", this.metadataUrl(this.objectName(key), {
      ifGenerationMatch: exactGeneration(generation),
    }), { allow404: true, allowConflict: true });
    return !result.absent;
  }

  async list(prefix, code) {
    const logicalPrefix = exactPrefix(prefix);
    const objectPrefix = `${this.objectPrefix}/${logicalPrefix}`;
    const items = [];
    let pageToken;
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
      const params = new URLSearchParams({
        prefix: objectPrefix,
        maxResults: "1000",
        fields: "nextPageToken,items(name,generation,size)",
        ...(pageToken ? { pageToken } : {}),
      });
      const response = await this.request(
        "GET",
        `${GCS_API_ROOT}/storage/v1/b/${encodeURIComponent(this.bucket)}/o?${params}`,
      );
      let payload;
      try { payload = JSON.parse(response.text || "{}"); } catch (error) {
        throw new RuntimeError("GCS_METADATA_RESPONSE_INVALID", 503, { cause: error });
      }
      invariant(payload && typeof payload === "object" && !Array.isArray(payload)
        && (payload.items === undefined || Array.isArray(payload.items)),
      "GCS_METADATA_RESPONSE_INVALID");
      for (const item of payload.items ?? []) {
        invariant(typeof item?.name === "string" && item.name.startsWith(objectPrefix)
          && Number(item?.size) <= MAX_OBJECT_BYTES,
        "GCS_METADATA_RESPONSE_INVALID");
        const logicalKey = item.name.slice(this.objectPrefix.length + 1);
        exactLogicalKey(logicalKey);
        items.push({ key: logicalKey, generation: exactGeneration(item.generation) });
        invariant(items.length <= MAX_LIST_OBJECTS, "GCS_METADATA_LIST_TOO_LARGE");
      }
      if (!payload.nextPageToken) break;
      invariant(typeof payload.nextPageToken === "string" && payload.nextPageToken.length <= 2048
        && page < MAX_LIST_PAGES, "GCS_METADATA_PAGINATION_INVALID");
      pageToken = payload.nextPageToken;
    }
    const results = [];
    for (const item of items.sort((left, right) => left.key.localeCompare(right.key))) {
      const current = await this.readAtGeneration(item.key, item.generation, code);
      if (!current) throw new RuntimeError("METADATA_CAS_CONFLICT", 409);
      results.push(Object.freeze({ key: item.key, ...current }));
    }
    return results;
  }
}

export function createMetadataBackend(config, options = {}) {
  const adapter = config?.adapter || "filesystem-v1";
  if (adapter === "filesystem-v1") {
    return new FileMetadataBackend({ directory: config.directory });
  }
  if (adapter === "gcs-generation-cas-v1") {
    return new GcsGenerationCasMetadataBackend({
      bucket: config.bucket,
      objectPrefix: config.objectPrefix,
      ...options,
    });
  }
  throw new RuntimeError("METADATA_STORE_ADAPTER_INVALID", 503);
}

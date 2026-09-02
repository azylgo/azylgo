import { spawnSync } from "node:child_process";

const GCS_OBJECT = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])\/([A-Za-z0-9._-][A-Za-z0-9._\/-]*\.json)$/u;
const GENERATION = /^[1-9][0-9]*$/u;
const TOKEN_MIN_LENGTH = 20;
const TOKEN_MAX_LENGTH = 8192;
const TOKEN_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 30_000;

function codedError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export class GcsCreateOnlyAlreadyExistsError extends Error {
  constructor() {
    super("GCS_CREATE_ONLY_ALREADY_EXISTS");
    this.name = "GcsCreateOnlyAlreadyExistsError";
    this.code = "GCS_CREATE_ONLY_ALREADY_EXISTS";
    this.status = 412;
  }
}

export function isGcsCreateOnlyAlreadyExists(error) {
  return error instanceof GcsCreateOnlyAlreadyExistsError;
}

export function parseUnqualifiedJsonGcsObject(object) {
  const match = GCS_OBJECT.exec(object || "");
  if (!match) throw codedError("GCS_CREATE_ONLY_OBJECT_INVALID");
  const segments = match[2].split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw codedError("GCS_CREATE_ONLY_OBJECT_INVALID");
  }
  return Object.freeze({ bucket: match[1], name: match[2] });
}

export function gcloudAccessToken({ timeoutMs = TOKEN_TIMEOUT_MS, spawnImpl = spawnSync } = {}) {
  if (!validTimeout(timeoutMs) || typeof spawnImpl !== "function") {
    throw codedError("GCS_ACCESS_TOKEN_UNAVAILABLE");
  }
  let result;
  try {
    result = spawnImpl("gcloud", ["auth", "print-access-token", "--quiet"], {
      encoding: "utf8",
      maxBuffer: 16 * 1024,
      timeout: timeoutMs,
      windowsHide: true,
    });
  } catch {
    throw codedError("GCS_ACCESS_TOKEN_UNAVAILABLE");
  }
  if (result.error || result.status !== 0) throw codedError("GCS_ACCESS_TOKEN_UNAVAILABLE");
  const token = String(result.stdout || "").replace(/\r?\n$/u, "");
  if (token.length < TOKEN_MIN_LENGTH || token.length > TOKEN_MAX_LENGTH
    || /[\u0000-\u0020\u007f-\u009f]/u.test(token)) {
    throw codedError("GCS_ACCESS_TOKEN_INVALID");
  }
  return token;
}

function uploadUrl(bucket, name) {
  const url = new URL(`https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o`);
  url.searchParams.set("uploadType", "media");
  url.searchParams.set("ifGenerationMatch", "0");
  url.searchParams.set("name", name);
  return url;
}

function validTimeout(timeoutMs) {
  return Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 120_000;
}

function validAccessToken(token) {
  return typeof token === "string" && token.length >= TOKEN_MIN_LENGTH && token.length <= TOKEN_MAX_LENGTH
    && !/[\u0000-\u0020\u007f-\u009f]/u.test(token);
}

async function exactExistingBytes({ bytes, object, accessTokenProvider, fetchImpl, timeoutMs }) {
  const target = parseUnqualifiedJsonGcsObject(object);
  let token;
  try {
    token = await accessTokenProvider();
  } catch {
    throw codedError("GCS_ACCESS_TOKEN_UNAVAILABLE");
  }
  if (!validAccessToken(token)) throw codedError("GCS_ACCESS_TOKEN_INVALID");

  const controller = new AbortController();
  const headers = { Authorization: `Bearer ${token}` };
  let timeoutId;
  let timedOut = false;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(codedError("GCS_CREATE_ONLY_EXISTING_READ_TIMEOUT"));
    }, timeoutMs);
  });
  const request = async (url) => {
    try {
      return await Promise.race([Promise.resolve().then(() => fetchImpl(url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: controller.signal,
      })), timeout]);
    } catch (error) {
      if (timedOut) throw codedError("GCS_CREATE_ONLY_EXISTING_READ_TIMEOUT");
      if (error?.code?.startsWith?.("GCS_CREATE_ONLY_")) throw error;
      throw codedError("GCS_CREATE_ONLY_EXISTING_READ_TRANSPORT_FAILED");
    }
  };
  try {
    const metadataUrl = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(target.bucket)}/o/${encodeURIComponent(target.name)}`);
    metadataUrl.searchParams.set("fields", "bucket,name,generation,size");
    const metadataResponse = await request(metadataUrl);
    if (!metadataResponse?.ok) {
      const status = Number.isSafeInteger(metadataResponse?.status) ? metadataResponse.status : 0;
      throw codedError(`GCS_CREATE_ONLY_EXISTING_METADATA_HTTP_${status}`);
    }
    let metadata;
    try {
      metadata = await Promise.race([Promise.resolve().then(() => metadataResponse.json()), timeout]);
    } catch (error) {
      if (timedOut) throw codedError("GCS_CREATE_ONLY_EXISTING_READ_TIMEOUT");
      if (error?.code?.startsWith?.("GCS_CREATE_ONLY_")) throw error;
      throw codedError("GCS_CREATE_ONLY_EXISTING_METADATA_INVALID");
    }
    if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)
      || metadata.bucket !== target.bucket || metadata.name !== target.name
      || typeof metadata.generation !== "string" || !GENERATION.test(metadata.generation)
      || String(metadata.size) !== String(bytes.byteLength)) {
      throw codedError("GCS_CREATE_ONLY_EXISTING_METADATA_INVALID");
    }

    const mediaUrl = new URL(metadataUrl);
    mediaUrl.searchParams.delete("fields");
    mediaUrl.searchParams.set("alt", "media");
    mediaUrl.searchParams.set("generation", metadata.generation);
    mediaUrl.searchParams.set("ifGenerationMatch", metadata.generation);
    const mediaResponse = await request(mediaUrl);
    if (!mediaResponse?.ok) {
      const status = Number.isSafeInteger(mediaResponse?.status) ? mediaResponse.status : 0;
      throw codedError(`GCS_CREATE_ONLY_EXISTING_MEDIA_HTTP_${status}`);
    }
    const declaredLength = mediaResponse.headers?.get?.("content-length");
    if (declaredLength !== null && declaredLength !== undefined
      && String(declaredLength) !== String(bytes.byteLength)) {
      throw codedError("GCS_CREATE_ONLY_EXISTING_BYTES_MISMATCH");
    }
    let existing;
    try {
      if (typeof mediaResponse.arrayBuffer !== "function") {
        throw codedError("GCS_CREATE_ONLY_EXISTING_MEDIA_INVALID");
      }
      existing = Buffer.from(await Promise.race([
        Promise.resolve().then(() => mediaResponse.arrayBuffer()),
        timeout,
      ]));
    } catch (error) {
      if (timedOut) throw codedError("GCS_CREATE_ONLY_EXISTING_READ_TIMEOUT");
      if (error?.code?.startsWith?.("GCS_CREATE_ONLY_")) throw error;
      throw codedError("GCS_CREATE_ONLY_EXISTING_MEDIA_INVALID");
    }
    if (existing.length !== bytes.byteLength || !existing.equals(Buffer.from(bytes))) {
      throw codedError("GCS_CREATE_ONLY_EXISTING_BYTES_MISMATCH");
    }
    return Object.freeze({
      object: `${object}#${metadata.generation}`,
      bucket: target.bucket,
      name: target.name,
      generation: metadata.generation,
      resumed: true,
    });
  } finally {
    clearTimeout(timeoutId);
    headers.Authorization = "";
    token = undefined;
  }
}

export async function uploadGcsBytesCreateOnly({
  bytes,
  object,
  accessTokenProvider = gcloudAccessToken,
  fetchImpl = globalThis.fetch,
  timeoutMs = UPLOAD_TIMEOUT_MS,
} = {}) {
  const target = parseUnqualifiedJsonGcsObject(object);
  if (!(bytes instanceof Uint8Array) || !validTimeout(timeoutMs) || typeof fetchImpl !== "function"
    || typeof accessTokenProvider !== "function") {
    throw codedError("GCS_CREATE_ONLY_INPUT_INVALID");
  }

  let token;
  try {
    token = await accessTokenProvider();
  } catch {
    throw codedError("GCS_ACCESS_TOKEN_UNAVAILABLE");
  }
  if (!validAccessToken(token)) {
    throw codedError("GCS_ACCESS_TOKEN_INVALID");
  }

  const controller = new AbortController();
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=utf-8",
  };
  let timeoutId;
  let timedOut = false;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(codedError("GCS_CREATE_ONLY_TIMEOUT"));
    }, timeoutMs);
  });
  try {
    let response;
    try {
      const request = Promise.resolve().then(() => fetchImpl(uploadUrl(target.bucket, target.name), {
        method: "POST",
        headers,
        body: bytes,
        redirect: "error",
        signal: controller.signal,
      }));
      response = await Promise.race([request, timeout]);
    } catch {
      if (timedOut) throw codedError("GCS_CREATE_ONLY_TIMEOUT");
      throw codedError("GCS_CREATE_ONLY_TRANSPORT_FAILED");
    }

    if (response?.status === 412) throw new GcsCreateOnlyAlreadyExistsError();
    if (!response?.ok) {
      const status = Number.isSafeInteger(response?.status) ? response.status : 0;
      throw codedError(`GCS_CREATE_ONLY_HTTP_${status}`);
    }

    let receipt;
    try {
      receipt = await Promise.race([Promise.resolve().then(() => response.json()), timeout]);
    } catch {
      if (timedOut) throw codedError("GCS_CREATE_ONLY_TIMEOUT");
      throw codedError("GCS_CREATE_ONLY_RECEIPT_INVALID");
    }
    if (receipt === null || typeof receipt !== "object" || Array.isArray(receipt)
      || receipt.bucket !== target.bucket || receipt.name !== target.name
      || typeof receipt.generation !== "string" || !GENERATION.test(receipt.generation)) {
      throw codedError("GCS_CREATE_ONLY_RECEIPT_INVALID");
    }
    return Object.freeze({
      object: `${object}#${receipt.generation}`,
      bucket: target.bucket,
      name: target.name,
      generation: receipt.generation,
    });
  } finally {
    clearTimeout(timeoutId);
    headers.Authorization = "";
    token = undefined;
  }
}

export async function uploadGcsBytesCreateOnlyOrVerify(options = {}) {
  const { bytes, object, accessTokenProvider = gcloudAccessToken, fetchImpl = globalThis.fetch,
    timeoutMs = UPLOAD_TIMEOUT_MS } = options;
  if (!(bytes instanceof Uint8Array) || !validTimeout(timeoutMs) || typeof fetchImpl !== "function"
    || typeof accessTokenProvider !== "function") {
    throw codedError("GCS_CREATE_ONLY_INPUT_INVALID");
  }
  try {
    const created = await uploadGcsBytesCreateOnly({
      bytes, object, accessTokenProvider, fetchImpl, timeoutMs,
    });
    return Object.freeze({ ...created, resumed: false });
  } catch (error) {
    if (!isGcsCreateOnlyAlreadyExists(error)) throw error;
  }
  return exactExistingBytes({ bytes, object, accessTokenProvider, fetchImpl, timeoutMs });
}

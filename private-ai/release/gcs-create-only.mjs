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
  if (typeof token !== "string" || token.length < TOKEN_MIN_LENGTH || token.length > TOKEN_MAX_LENGTH
    || /[\u0000-\u0020\u007f-\u009f]/u.test(token)) {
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

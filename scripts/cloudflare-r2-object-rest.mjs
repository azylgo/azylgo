const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const JURISDICTIONS = new Set(["default", "eu", "us", "fedramp"]);
const MAX_LIST_RESPONSE_BYTES = 2 * 1024 * 1024;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function boundedToken(value) {
  const token = String(value || "").trim();
  invariant(token.length >= 20 && token.length <= 2_048 && !/[\r\n\0]/.test(token), "The Cloudflare R2 token is invalid.");
  return token;
}

export function encodeCloudflareR2ObjectKey(value) {
  const key = String(value || "");
  invariant(key.length > 0 && Buffer.byteLength(key, "utf8") <= 1_024 && !key.startsWith("/") && !/[\r\n\0]/.test(key), "The Cloudflare R2 object key is invalid.");
  return key.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

async function boundedJson(response, label) {
  const contentLength = Number(response.headers.get("content-length"));
  invariant(!Number.isFinite(contentLength) || contentLength <= MAX_LIST_RESPONSE_BYTES, `${label} is too large.`);
  const text = await response.text();
  invariant(Buffer.byteLength(text, "utf8") <= MAX_LIST_RESPONSE_BYTES, `${label} is too large.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} is invalid.`);
  }
}

export function createCloudflareR2ObjectRestClient(environment = process.env, fetchImpl = fetch) {
  const accountId = String(environment.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const bucket = String(environment.CLOUDFLARE_R2_BUCKET_NAME || "").trim();
  const token = boundedToken(environment.CLOUDFLARE_API_TOKEN);
  const jurisdiction = String(environment.CLOUDFLARE_R2_JURISDICTION || "eu").trim().toLowerCase();
  invariant(ACCOUNT_ID_PATTERN.test(accountId), "The Cloudflare R2 account ID is invalid.");
  invariant(BUCKET_PATTERN.test(bucket), "The Cloudflare R2 bucket is invalid.");
  invariant(JURISDICTIONS.has(jurisdiction), "The Cloudflare R2 jurisdiction is invalid.");

  const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects`;
  const headers = {
    authorization: `Bearer ${token}`,
    "cf-r2-jurisdiction": jurisdiction,
    "user-agent": "AzylGo production release verifier",
  };

  const objectRequest = async (method, key, { body } = {}) => {
    const response = await fetchImpl(`${baseUrl}/${encodeCloudflareR2ObjectKey(key)}`, {
      method,
      redirect: "error",
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "content-type": "application/octet-stream" }),
      },
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 404) return null;
    invariant(response.ok, `The Cloudflare R2 ${method} operation failed with status ${response.status}.`);
    return response;
  };

  return {
    get: async (key, { maxBytes }) => {
      invariant(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 64 * 1024 * 1024, "The Cloudflare R2 read limit is invalid.");
      const response = await objectRequest("GET", key);
      if (response === null) return null;
      const contentLength = Number(response.headers.get("content-length"));
      invariant(!Number.isFinite(contentLength) || contentLength <= maxBytes, "The Cloudflare R2 object exceeds the read limit.");
      const bytes = Buffer.from(await response.arrayBuffer());
      invariant(bytes.length <= maxBytes, "The Cloudflare R2 object exceeds the read limit.");
      return bytes;
    },
    put: async (key, bytes) => {
      invariant(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= 64 * 1024 * 1024, "The Cloudflare R2 upload is invalid.");
      await objectRequest("PUT", key, { body: bytes });
    },
    delete: async (key) => {
      await objectRequest("DELETE", key);
    },
    list: async (prefix) => {
      const normalizedPrefix = String(prefix || "");
      invariant(normalizedPrefix.length > 0 && Buffer.byteLength(normalizedPrefix, "utf8") <= 1_024 && !/[\r\n\0]/.test(normalizedPrefix), "The Cloudflare R2 list prefix is invalid.");
      const url = new URL(baseUrl);
      url.searchParams.set("prefix", normalizedPrefix);
      url.searchParams.set("per_page", "1000");
      const response = await fetchImpl(url, {
        method: "GET",
        redirect: "error",
        headers: { ...headers, accept: "application/json" },
        signal: AbortSignal.timeout(60_000),
      });
      invariant(response.ok, `The Cloudflare R2 list operation failed with status ${response.status}.`);
      const payload = await boundedJson(response, "The Cloudflare R2 list response");
      invariant(payload?.success === true && Array.isArray(payload.result), "The Cloudflare R2 list response is invalid.");
      invariant(payload?.result_info?.is_truncated !== true, "The Cloudflare R2 cleanup prefix contains too many objects.");
      const keys = payload.result.map((entry) => String(entry?.key || ""));
      invariant(keys.every((key) => key.startsWith(normalizedPrefix)), "The Cloudflare R2 list returned an object outside the requested prefix.");
      return keys;
    },
  };
}

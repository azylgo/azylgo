const HMAC_AUTH_VERSION = "hmac-sha256-v1";
const ORIGIN_HOSTNAME = "private-ai-origin.azylgo.pl";
const ORIGIN_HTTPS_PORT = "8443";
const CAPABILITY_PATH = "/v1/capabilities";
const CAPABILITY_RETRY_DELAYS_MS = [250, 1_000, 4_000] as const;
export const PRIVATE_AI_SIGNED_REQUEST_TIMEOUT_MS = 20_000;
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const HEX_SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const VERSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const BASE64URL_SECRET = /^[A-Za-z0-9_-]{43,128}$/;

export type PrivateAiGatewayEnv = {
  CF_VERSION_METADATA: WorkerVersionMetadata;
  PRIVATE_AI_RUNTIME: Fetcher;
  PRIVATE_AI_TUNNEL_HMAC_SECRET: SecretsStoreSecret;
  PRIVATE_AI_MODE: "inference-only";
  PRIVATE_AI_PROVIDER: "self-hosted-eu";
  PRIVATE_AI_RUNTIME_HOST: string;
  PRIVATE_AI_RUNTIME_HTTPS_PORT: string;
  PRIVATE_AI_VPC_TLS_MODE: string;
  PRIVATE_AI_MAX_CIPHERTEXT_BYTES: string;
  PRIVATE_AI_RELEASE_STATE: string;
  PRIVATE_AI_PROFILE_STATE: string;
  PRIVATE_AI_SOURCE_SHA: string;
  PRIVATE_AI_MANIFEST_SHA256: string;
  PRIVATE_AI_BOUNDARY_SHA256: string;
  PRIVATE_AI_PROFILE_SHA256: string;
  PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256: string;
  PRIVATE_AI_RELEASE_TAG: string;
};

export class PrivateAiGatewayError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

type Route = {
  method: "GET" | "HEAD" | "POST" | "PUT";
  path: string;
  body: "empty" | "json" | "sealed";
};

function privateRoute(method: string, path: string): Route | null {
  if ((method === "GET" || method === "HEAD") && path === CAPABILITY_PATH) {
    return { method, path, body: "empty" };
  }
  if (method === "POST" && path === "/v1/jobs") return { method, path, body: "json" };
  const input = path.match(/^\/v1\/job-inputs\/([A-Za-z0-9_-]{20,120})$/);
  if (method === "PUT" && input && JOB_ID.test(input[1])) return { method, path, body: "sealed" };
  const status = path.match(/^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})$/);
  if (method === "GET" && status && JOB_ID.test(status[1])) return { method, path, body: "empty" };
  const result = path.match(/^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})\/result$/);
  if (method === "GET" && result && JOB_ID.test(result[1])) return { method, path, body: "empty" };
  const ack = path.match(/^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})\/result-ack$/);
  if (method === "POST" && ack && JOB_ID.test(ack[1])) return { method, path, body: "json" };
  return null;
}

function requiresCapabilityReadiness(route: Route): boolean {
  return route.path === CAPABILITY_PATH
    || route.path === "/v1/jobs"
    || route.body === "sealed";
}

function bytesFromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!BASE64URL_SECRET.test(value)) {
    throw new PrivateAiGatewayError("PRIVATE_AI_GATEWAY_MISCONFIGURED", 503);
  }
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new PrivateAiGatewayError("PRIVATE_AI_GATEWAY_MISCONFIGURED", 503);
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  if (bytes.byteLength < 32 || bytes.byteLength > 96) {
    bytes.fill(0);
    throw new PrivateAiGatewayError("PRIVATE_AI_GATEWAY_MISCONFIGURED", 503);
  }
  return bytes;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function sha256(bytes: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function canonicalPrivateAiAuthenticatedRequest(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodyDigest: string;
}): string {
  return [
    HMAC_AUTH_VERSION,
    input.method.toUpperCase(),
    input.path,
    input.timestamp,
    input.nonce,
    input.bodyDigest,
  ].join("\n");
}

async function signHmac(encodedSecret: string, canonical: string): Promise<string> {
  const secret = bytesFromBase64Url(encodedSecret.trim());
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(canonical),
    );
    return base64Url(new Uint8Array(signature));
  } finally {
    secret.fill(0);
  }
}

export async function signPrivateAiAuthenticatedRequest(input: {
  encodedSecret: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodyDigest: string;
}): Promise<string> {
  return signHmac(input.encodedSecret, canonicalPrivateAiAuthenticatedRequest(input));
}

function exactContentType(request: Request, expected: string): boolean {
  return request.headers.get("content-type")?.toLowerCase() === expected;
}

function declaredContentLength(request: Request): number | null {
  const raw = request.headers.get("content-length");
  if (raw === null) return null;
  if (!/^(?:0|[1-9][0-9]{0,11})$/.test(raw)) {
    throw new PrivateAiGatewayError("INVALID_REQUEST", 400);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new PrivateAiGatewayError("INVALID_REQUEST", 400);
  return value;
}

function releaseIdentity(env: PrivateAiGatewayEnv): { host: string; port: string; versionId: string } {
  const digests = [
    env.PRIVATE_AI_MANIFEST_SHA256,
    env.PRIVATE_AI_BOUNDARY_SHA256,
    env.PRIVATE_AI_PROFILE_SHA256,
    env.PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256,
  ];
  if (env.PRIVATE_AI_MODE !== "inference-only"
    || env.PRIVATE_AI_PROVIDER !== "self-hosted-eu"
    || env.PRIVATE_AI_RUNTIME_HOST !== ORIGIN_HOSTNAME
    || env.PRIVATE_AI_RUNTIME_HTTPS_PORT !== ORIGIN_HTTPS_PORT
    || env.PRIVATE_AI_VPC_TLS_MODE !== "verify_full"
    || env.PRIVATE_AI_RELEASE_STATE !== "production-active"
    || env.PRIVATE_AI_PROFILE_STATE !== "release-approved"
    || !GIT_SHA.test(env.PRIVATE_AI_SOURCE_SHA)
    || env.PRIVATE_AI_RELEASE_TAG !== `private-ai-${env.PRIVATE_AI_SOURCE_SHA}`
    || !VERSION_ID.test(env.CF_VERSION_METADATA?.id ?? "")
    || env.CF_VERSION_METADATA?.tag !== env.PRIVATE_AI_RELEASE_TAG
    || digests.some((value) => !HEX_SHA256.test(value))) {
    throw new PrivateAiGatewayError("PRIVATE_AI_GATEWAY_MISCONFIGURED", 503);
  }
  return {
    host: ORIGIN_HOSTNAME,
    port: ORIGIN_HTTPS_PORT,
    versionId: env.CF_VERSION_METADATA.id.toLowerCase(),
  };
}

function maximumCiphertextBytes(env: PrivateAiGatewayEnv): number {
  const value = Number(env.PRIVATE_AI_MAX_CIPHERTEXT_BYTES);
  if (!Number.isSafeInteger(value) || value < 1_048_576 || value > 536_870_912) {
    throw new PrivateAiGatewayError("PRIVATE_AI_GATEWAY_MISCONFIGURED", 503);
  }
  return value;
}

const SEALED_HEADERS = [
  "content-type",
  "x-azylgo-schema",
  "x-azylgo-job-id",
  "x-azylgo-input-digest",
  "x-azylgo-key-id",
  "x-azylgo-key-algorithm",
  "x-azylgo-content-algorithm",
  "x-azylgo-wrapped-key",
  "x-azylgo-iv",
  "x-azylgo-auth-tag",
] as const;

function outboundMetadata(request: Request, route: Route, env: PrivateAiGatewayEnv) {
  const headers = new Headers({ "cache-control": "private, no-store, max-age=0" });
  if (route.body === "empty") {
    if (request.body) throw new PrivateAiGatewayError("INVALID_REQUEST", 400);
    return { bodyDigest: EMPTY_SHA256, headers };
  }
  if (route.body === "json") {
    if (!exactContentType(request, "application/json; charset=utf-8")) {
      throw new PrivateAiGatewayError("INVALID_REQUEST", 400);
    }
    const declared = declaredContentLength(request);
    if (declared !== null && declared > 1_048_576) {
      throw new PrivateAiGatewayError("PAYLOAD_TOO_LARGE", 413);
    }
    headers.set("content-type", "application/json; charset=utf-8");
    return { bodyDigest: null, headers };
  }
  if (!request.body || !exactContentType(request, "application/octet-stream")) {
    throw new PrivateAiGatewayError("INVALID_REQUEST", 400);
  }
  const declared = declaredContentLength(request);
  if (declared !== null && declared > maximumCiphertextBytes(env)) {
    throw new PrivateAiGatewayError("PAYLOAD_TOO_LARGE", 413);
  }
  const bodyDigest = request.headers.get("x-azylgo-ciphertext-sha256") ?? "";
  if (!HEX_SHA256.test(bodyDigest)) throw new PrivateAiGatewayError("INVALID_REQUEST", 400);
  for (const name of SEALED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return { bodyDigest, headers };
}

function boundedCiphertextStream(
  input: ReadableStream<Uint8Array>,
  maximumBytes: number,
): ReadableStream<Uint8Array> {
  const reader = input.getReader();
  let received = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await reader.read();
      if (chunk.done) {
        controller.close();
        return;
      }
      received += chunk.value.byteLength;
      if (received > maximumBytes) {
        await reader.cancel();
        controller.error(new PrivateAiGatewayError("PAYLOAD_TOO_LARGE", 413));
        return;
      }
      controller.enqueue(chunk.value);
    },
    async cancel(reason: unknown) {
      await reader.cancel(reason);
    },
  });
}

async function outboundBody(
  request: Request,
  route: Route,
  metadata: ReturnType<typeof outboundMetadata>,
  env: PrivateAiGatewayEnv,
) {
  if (route.body === "empty") {
    return { body: undefined, bodyDigest: EMPTY_SHA256, headers: metadata.headers };
  }
  if (route.body === "json") {
    const body = await request.arrayBuffer();
    if (body.byteLength < 2 || body.byteLength > 1_048_576) {
      throw new PrivateAiGatewayError("PAYLOAD_TOO_LARGE", 413);
    }
    return { body, bodyDigest: await sha256(body), headers: metadata.headers };
  }
  return {
    body: boundedCiphertextStream(request.body as ReadableStream<Uint8Array>, maximumCiphertextBytes(env)),
    bodyDigest: metadata.bodyDigest as string,
    headers: metadata.headers,
  };
}

function safeResponse(response: Response, head: boolean, versionId: string): Response {
  const headers = new Headers({
    "cache-control": "private, no-store, max-age=0",
    "x-content-type-options": "nosniff",
  });
  const contentType = response.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^\d{1,12}$/.test(contentLength)) headers.set("content-length", contentLength);
  headers.set("x-azylgo-worker-version", versionId);
  return new Response(head ? null : response.body, { status: response.status, headers });
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function signedRuntimeRequest(input: {
  env: PrivateAiGatewayEnv;
  host: string;
  port: string;
  encodedSecret: string;
  method: Route["method"];
  path: string;
  body: BodyInit | null | undefined;
  bodyDigest: string;
  headers: Headers;
  timeoutMs: number;
}): Promise<Response> {
  const issuedAtMs = Date.now();
  const timestamp = String(Math.floor(issuedAtMs / 1_000));
  if (!/^\d{10}$/.test(timestamp)) {
    throw new PrivateAiGatewayError("PRIVATE_AI_GATEWAY_MISCONFIGURED", 503);
  }
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const signature = await signPrivateAiAuthenticatedRequest({
    encodedSecret: input.encodedSecret,
    method: input.method,
    path: input.path,
    timestamp,
    nonce,
    bodyDigest: input.bodyDigest,
  });
  input.headers.set("x-azylgo-auth-version", HMAC_AUTH_VERSION);
  input.headers.set("x-azylgo-auth-timestamp", timestamp);
  input.headers.set("x-azylgo-auth-nonce", nonce);
  input.headers.set("x-azylgo-body-sha256", input.bodyDigest);
  input.headers.set("x-azylgo-signature", signature);
  const init: RequestInit & { duplex?: "half" } = {
    method: input.method,
    headers: input.headers,
    body: input.body,
    redirect: "manual",
  };
  if (input.body instanceof ReadableStream) init.duplex = "half";
  const controller = new AbortController();
  const remainingMs = Math.max(1, input.timeoutMs - (Date.now() - issuedAtMs));
  const timeout = setTimeout(() => controller.abort("PRIVATE_AI_SIGNED_REQUEST_EXPIRED"), remainingMs);
  try {
    return await input.env.PRIVATE_AI_RUNTIME.fetch(
      new Request(`https://${input.host}:${input.port}${input.path}`, init),
      { signal: controller.signal },
    );
  } catch (error) {
    if (error instanceof PrivateAiGatewayError) throw error;
    throw new PrivateAiGatewayError("PRIVATE_AI_RUNTIME_UNAVAILABLE", 503);
  } finally {
    clearTimeout(timeout);
  }
}

async function requestPrivateAiRuntimeCapabilities(
  env: PrivateAiGatewayEnv,
  origin: { host: string; port: string },
  encodedSecret: string,
  sleepImpl: (milliseconds: number) => Promise<void>,
  requestTimeoutMs: number,
): Promise<Response> {
  for (let attempt = 0; attempt <= CAPABILITY_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const response = await signedRuntimeRequest({
        env,
        ...origin,
        encodedSecret,
        method: "GET",
        path: CAPABILITY_PATH,
        body: undefined,
        bodyDigest: EMPTY_SHA256,
        headers: new Headers({ "cache-control": "private, no-store, max-age=0" }),
        timeoutMs: requestTimeoutMs,
      });
      if (response.status !== 503 || attempt === CAPABILITY_RETRY_DELAYS_MS.length) return response;
      if (response.body) await response.body.cancel();
    } catch (error) {
      if (!(error instanceof PrivateAiGatewayError)
        || error.code !== "PRIVATE_AI_RUNTIME_UNAVAILABLE"
        || attempt === CAPABILITY_RETRY_DELAYS_MS.length) {
        throw error;
      }
    }
    await sleepImpl(CAPABILITY_RETRY_DELAYS_MS[attempt]);
  }
  throw new PrivateAiGatewayError("PRIVATE_AI_RUNTIME_UNAVAILABLE", 503);
}

export async function proxyPrivateAiRequest(
  request: Request,
  env: PrivateAiGatewayEnv,
  sleepImpl: (milliseconds: number) => Promise<void> = sleep,
  requestTimeoutMs = PRIVATE_AI_SIGNED_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== "private-ai.internal" || url.port || url.username || url.password
    || url.search || url.hash) {
    throw new PrivateAiGatewayError("NOT_FOUND", 404);
  }
  const route = privateRoute(request.method, url.pathname);
  if (!route) throw new PrivateAiGatewayError("NOT_FOUND", 404);
  const origin = releaseIdentity(env);
  const metadata = outboundMetadata(request, route, env);
  const encodedSecret = await env.PRIVATE_AI_TUNNEL_HMAC_SECRET.get();
  if (requiresCapabilityReadiness(route)) {
    const capabilityResponse = await requestPrivateAiRuntimeCapabilities(
      env,
      origin,
      encodedSecret,
      sleepImpl,
      requestTimeoutMs,
    );
    if (route.path === CAPABILITY_PATH) {
      return safeResponse(capabilityResponse, route.method === "HEAD", origin.versionId);
    }
    if (capabilityResponse.status !== 200) return safeResponse(capabilityResponse, false, origin.versionId);
    if (capabilityResponse.body) await capabilityResponse.body.cancel();
  }

  // New dossier bytes remain untouched until the exact signed VPC capability
  // request reports ready. Existing job status, result, and acknowledgement
  // routes must remain reachable while a model endpoint is busy or starting.
  const { body, bodyDigest, headers } = await outboundBody(request, route, metadata, env);
  const response = await signedRuntimeRequest({
    env,
    ...origin,
    encodedSecret,
    method: route.method,
    path: route.path,
    body,
    bodyDigest,
    headers,
    timeoutMs: requestTimeoutMs,
  });
  return safeResponse(response, route.method === "HEAD", origin.versionId);
}

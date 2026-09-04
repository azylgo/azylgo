import { canonicalJson, sha256Hex } from "./crypto/canonical";

export type SecretBinding = Readonly<{ get(): Promise<string> }>;

type SignInput = Readonly<{
  service: "notifications";
  pathname: "/api/internal/notifications/resolve" | "/api/internal/notifications/complete";
  payload: unknown;
  secret: string;
  now?: number;
  nonce?: string;
}>;

const SERVICE = /^[a-z][a-z0-9-]{2,31}$/;
const NONCE = /^[A-Za-z0-9_-]{16,96}$/;
const TIMESTAMP = /^\d{10,13}$/;
const SIGNATURE = /^[a-f0-9]{64}$/;
const MAX_CLOCK_SKEW_MS = 2 * 60 * 1_000;

function validSecret(secret: string) {
  return secret.length >= 32 && secret.length <= 512 && !/[\r\n\0]/.test(secret);
}

function hexBytes(value: string) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < value.length; index += 2) {
    bytes[index / 2] = Number.parseInt(value.slice(index, index + 2), 16);
  }
  return bytes;
}

async function hmacKey(secret: string, usages: KeyUsage[]) {
  if (!validSecret(secret)) throw new Error("INTERNAL_SERVICE_SECRET_INVALID");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

async function signingInput(input: Omit<SignInput, "secret" | "now" | "nonce"> & {
  timestamp: string;
  nonce: string;
}) {
  const payloadHash = await sha256Hex(canonicalJson(input.payload));
  return `${input.service}\nPOST\n${input.pathname}\n${input.timestamp}\n${input.nonce}\n${payloadHash}`;
}

export async function readInternalServiceSecret(binding: SecretBinding | undefined) {
  if (!binding || typeof binding.get !== "function") throw new Error("INTERNAL_SERVICE_SECRET_UNAVAILABLE");
  const secret = await binding.get();
  if (typeof secret !== "string" || !validSecret(secret)) throw new Error("INTERNAL_SERVICE_SECRET_INVALID");
  return secret;
}

export async function createInternalServiceAuthHeaders(input: SignInput) {
  if (!SERVICE.test(input.service) || !input.pathname.startsWith("/api/internal/notifications/")) {
    throw new Error("INTERNAL_SERVICE_TARGET_INVALID");
  }
  const timestamp = String(Math.trunc(input.now ?? Date.now()));
  const nonce = input.nonce ?? crypto.randomUUID();
  if (!TIMESTAMP.test(timestamp) || !NONCE.test(nonce)) throw new Error("INTERNAL_SERVICE_AUTH_INPUT_INVALID");
  const message = await signingInput({
    service: input.service,
    pathname: input.pathname,
    payload: input.payload,
    timestamp,
    nonce,
  });
  const signature = new Uint8Array(await crypto.subtle.sign(
    "HMAC",
    await hmacKey(input.secret, ["sign"]),
    new TextEncoder().encode(message),
  ));
  return Object.freeze({
    "x-azylgo-service": input.service,
    "x-azylgo-service-timestamp": timestamp,
    "x-azylgo-service-nonce": nonce,
    "x-azylgo-service-signature": Array.from(
      signature,
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join(""),
  });
}

export async function verifyInternalServiceRequest(
  request: Request,
  payload: unknown,
  input: Readonly<{
    service: SignInput["service"];
    pathname: SignInput["pathname"];
    secret: string;
    now?: number;
  }>,
) {
  const url = new URL(request.url);
  const timestamp = request.headers.get("x-azylgo-service-timestamp") ?? "";
  const nonce = request.headers.get("x-azylgo-service-nonce") ?? "";
  const signature = request.headers.get("x-azylgo-service-signature") ?? "";
  if (
    request.method !== "POST"
    || url.hostname !== "azylgo.internal"
    || url.pathname !== input.pathname
    || url.search !== ""
    || request.headers.get("x-azylgo-service") !== input.service
    || !TIMESTAMP.test(timestamp)
    || !NONCE.test(nonce)
    || !SIGNATURE.test(signature)
  ) return false;
  const timestampMs = Number(timestamp);
  const now = input.now ?? Date.now();
  if (!Number.isSafeInteger(timestampMs) || Math.abs(now - timestampMs) > MAX_CLOCK_SKEW_MS) return false;
  try {
    const message = await signingInput({
      service: input.service,
      pathname: input.pathname,
      payload,
      timestamp,
      nonce,
    });
    return await crypto.subtle.verify(
      "HMAC",
      await hmacKey(input.secret, ["verify"]),
      hexBytes(signature),
      new TextEncoder().encode(message),
    );
  } catch {
    return false;
  }
}

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { RuntimeError } from "./errors.mjs";
import { normalizeClientFingerprint } from "./config.mjs";

export const HMAC_AUTH_VERSION = "hmac-sha256-v1";
const NONCE = /^[A-Za-z0-9_-]{32,96}$/;
const HEX_SHA256 = /^[a-f0-9]{64}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/;

function header(headers, name) {
  if (typeof headers?.get === "function") return headers.get(name);
  const value = headers?.[name.toLowerCase()];
  return Array.isArray(value) ? undefined : value;
}

export function bodySha256(body) {
  return createHash("sha256").update(body).digest("hex");
}

export function canonicalAuthenticatedRequest({ method, path, timestamp, nonce, bodyDigest }) {
  return [HMAC_AUTH_VERSION, method.toUpperCase(), path, String(timestamp), nonce, bodyDigest].join("\n");
}

export function signAuthenticatedRequest(secret, fields) {
  return createHmac("sha256", secret).update(canonicalAuthenticatedRequest(fields)).digest("base64url");
}

function constantTimeSignature(left, right) {
  if (!SIGNATURE.test(left) || !SIGNATURE.test(right)) return false;
  const first = Buffer.from(left, "base64url");
  const second = Buffer.from(right, "base64url");
  return first.length === second.length && timingSafeEqual(first, second);
}

export class RequestAuthenticator {
  constructor({ profile, allowedClientFingerprints, hmacSecret, clockSkewSeconds = 30, nonceTtlSeconds = 120,
    maximumNonces = 50000, now = () => Date.now() }) {
    this.profile = profile;
    this.allowedClientFingerprints = allowedClientFingerprints;
    this.hmacSecret = hmacSecret;
    this.clockSkewSeconds = clockSkewSeconds;
    this.nonceTtlSeconds = nonceTtlSeconds;
    this.maximumNonces = maximumNonces;
    this.now = now;
    this.nonces = new Map();
  }

  begin(request, method, path) {
    if (this.profile === "mtls") {
      if (!request.socket?.authorized) throw new RuntimeError("REQUEST_AUTHENTICATION_FAILED", 401);
      const fingerprint = normalizeClientFingerprint(request.socket.getPeerCertificate()?.fingerprint256);
      if (!this.allowedClientFingerprints.has(fingerprint)) throw new RuntimeError("REQUEST_AUTHENTICATION_FAILED", 403);
      return { profile: "mtls" };
    }
    if (this.profile !== "private-tunnel-hmac") throw new RuntimeError("TRANSPORT_PROFILE_INVALID", 503);
    const version = header(request.headers, "x-azylgo-auth-version");
    const timestampRaw = header(request.headers, "x-azylgo-auth-timestamp");
    const nonce = header(request.headers, "x-azylgo-auth-nonce");
    const claimedBodyDigest = header(request.headers, "x-azylgo-body-sha256");
    const signature = header(request.headers, "x-azylgo-signature");
    if (version !== HMAC_AUTH_VERSION || !/^[0-9]{10}$/.test(timestampRaw || "") || !NONCE.test(nonce || "")
      || !HEX_SHA256.test(claimedBodyDigest || "") || !SIGNATURE.test(signature || "")) {
      throw new RuntimeError("REQUEST_AUTHENTICATION_FAILED", 401);
    }
    const timestamp = Number(timestampRaw);
    const nowSeconds = Math.floor(this.now() / 1000);
    if (Math.abs(nowSeconds - timestamp) > this.clockSkewSeconds) throw new RuntimeError("REQUEST_CLOCK_SKEW", 401);
    this.pruneNonces(nowSeconds);
    if (this.nonces.has(nonce)) throw new RuntimeError("REQUEST_REPLAY_DETECTED", 409);
    return { profile: this.profile, method, path, timestamp, nonce, claimedBodyDigest, signature };
  }

  finish(context, body) {
    if (context.profile === "mtls") return;
    const actualDigest = bodySha256(body);
    const expected = signAuthenticatedRequest(this.hmacSecret, {
      method: context.method,
      path: context.path,
      timestamp: context.timestamp,
      nonce: context.nonce,
      bodyDigest: actualDigest,
    });
    if (actualDigest !== context.claimedBodyDigest || !constantTimeSignature(expected, context.signature)) {
      throw new RuntimeError("REQUEST_AUTHENTICATION_FAILED", 401);
    }
    if (this.nonces.has(context.nonce)) throw new RuntimeError("REQUEST_REPLAY_DETECTED", 409);
    const nowSeconds = Math.floor(this.now() / 1000);
    if (this.nonces.size >= this.maximumNonces) throw new RuntimeError("REQUEST_REPLAY_CACHE_FULL", 503);
    this.nonces.set(context.nonce, nowSeconds + this.nonceTtlSeconds);
  }

  pruneNonces(nowSeconds) {
    for (const [nonce, expiry] of this.nonces) if (expiry <= nowSeconds) this.nonces.delete(nonce);
  }
}

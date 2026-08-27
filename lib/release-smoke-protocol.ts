const RELEASE_SMOKE_DOMAIN = "smoke.auth.azylgo.pl";
const RELEASE_SMOKE_PREFIX = "rs1";
const RELEASE_SMOKE_MAX_FUTURE_SECONDS = 20 * 60;
// A 96-bit truncated HMAC is ample for a single-use identity that expires in
// at most 20 minutes. Hex keeps every identity component delimiter-safe.
const RELEASE_SMOKE_MAC_BYTES = 12;
const RELEASE_SMOKE_ACTION_HEADER_MAX_BYTES = 2_048;
const RELEASE_SMOKE_ACTION_CONTEXT = "azylgo-release-smoke-action-v1";

export const RELEASE_SMOKE_IDENTITY_HEADER = "X-AzylGo-Release-Smoke-Identity";
export const RELEASE_SMOKE_ACTION_HEADER = "X-AzylGo-Release-Smoke-Action";
export const RELEASE_SMOKE_EVIDENCE_PREFIX = "internal/release-smoke/v1";

const encoder = new TextEncoder();

function validSecret(secret: string) {
  return typeof secret === "string"
    && secret.length >= 32
    && secret.length <= 512
    && !/[\r\n\u0000]/.test(secret);
}

function normalizeBuildSha(value: string) {
  const buildSha = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(buildSha)) {
    throw new Error("RELEASE_SMOKE_BUILD_SHA_INVALID");
  }
  return buildSha;
}

function encodeBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("RELEASE_SMOKE_ENCODING_INVALID");
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - (value.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("RELEASE_SMOKE_ENCODING_INVALID");
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeHex(bytes: Uint8Array) {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function decodeHex(value: string) {
  if (!/^(?:[a-f0-9]{2})+$/.test(value)) {
    throw new Error("RELEASE_SMOKE_ENCODING_INVALID");
  }
  return Uint8Array.from(
    value.match(/.{2}/g) ?? [],
    (pair) => Number.parseInt(pair, 16),
  );
}

function validIdentityToken(identity: string) {
  return /^rs1-[0-9a-z]{6,9}-[a-f0-9]{8}-[a-f0-9]{16}-[a-f0-9]{24}$/.test(identity);
}

async function hmacKey(secret: string) {
  if (!validSecret(secret)) throw new Error("RELEASE_SMOKE_SECRET_INVALID");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function identityMac(secret: string, unsignedIdentity: string) {
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    encoder.encode(`${RELEASE_SMOKE_PREFIX}\0${unsignedIdentity}\0${RELEASE_SMOKE_DOMAIN}`),
  );
  return new Uint8Array(signature).slice(0, RELEASE_SMOKE_MAC_BYTES);
}

function parseIdentityEmail(email: string) {
  const normalized = String(email || "").trim().toLowerCase();
  if (normalized.length > 90) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || normalized.slice(at + 1) !== RELEASE_SMOKE_DOMAIN) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  const local = normalized.slice(0, at);
  const parts = local.split("-");
  if (
    parts.length !== 5
    || parts[0] !== RELEASE_SMOKE_PREFIX
    || !/^[0-9a-z]{6,9}$/.test(parts[1])
    || !/^[a-f0-9]{8}$/.test(parts[2])
    || !/^[a-f0-9]{16}$/.test(parts[3])
    || !/^[a-f0-9]{24}$/.test(parts[4])
  ) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  return {
    email: normalized,
    local,
    unsignedIdentity: parts.slice(0, 4).join("-"),
    expiresAtSeconds: Number.parseInt(parts[1], 36),
    buildShaPrefix: parts[2],
    mac: parts[4],
  };
}

export function isReleaseSmokeAddress(email: string) {
  try {
    parseIdentityEmail(email);
    return true;
  } catch {
    return false;
  }
}

function isReleaseSmokeDomainAddress(email: string) {
  const normalized = String(email || "").trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  return at > 0 && normalized.slice(at + 1) === RELEASE_SMOKE_DOMAIN;
}

export async function createReleaseSmokeIdentity({
  secret,
  buildSha,
  now = new Date(),
  nonce,
  ttlSeconds = 15 * 60,
}: {
  secret: string;
  buildSha: string;
  now?: Date;
  nonce?: Uint8Array;
  ttlSeconds?: number;
}) {
  const normalizedBuildSha = normalizeBuildSha(buildSha);
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) throw new Error("RELEASE_SMOKE_TIME_INVALID");
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > RELEASE_SMOKE_MAX_FUTURE_SECONDS) {
    throw new Error("RELEASE_SMOKE_TTL_INVALID");
  }
  const nonceBytes = nonce ?? crypto.getRandomValues(new Uint8Array(8));
  if (!(nonceBytes instanceof Uint8Array) || nonceBytes.byteLength !== 8) {
    throw new Error("RELEASE_SMOKE_NONCE_INVALID");
  }
  const expiresAtSeconds = Math.floor(nowMs / 1000) + ttlSeconds;
  const unsignedIdentity = [
    RELEASE_SMOKE_PREFIX,
    expiresAtSeconds.toString(36),
    normalizedBuildSha.slice(0, 8),
    encodeHex(nonceBytes),
  ].join("-");
  const mac = encodeHex(await identityMac(secret, unsignedIdentity));
  const identity = `${unsignedIdentity}-${mac}`;
  const email = `${identity}@${RELEASE_SMOKE_DOMAIN}`;
  if (email.length > 90) throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  return {
    email,
    identity,
    expiresAt: new Date(expiresAtSeconds * 1000).toISOString(),
    evidenceKey: await releaseSmokeEvidenceKey(identity),
  };
}

export async function verifyReleaseSmokeIdentity({
  secret,
  email,
  buildSha,
  now = new Date(),
}: {
  secret: string;
  email: string;
  buildSha: string;
  now?: Date;
}) {
  const parsed = parseIdentityEmail(email);
  const normalizedBuildSha = normalizeBuildSha(buildSha);
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (!Number.isFinite(nowSeconds)) throw new Error("RELEASE_SMOKE_TIME_INVALID");
  if (
    parsed.buildShaPrefix !== normalizedBuildSha.slice(0, 8)
    || !Number.isSafeInteger(parsed.expiresAtSeconds)
    || parsed.expiresAtSeconds < nowSeconds
    || parsed.expiresAtSeconds > nowSeconds + RELEASE_SMOKE_MAX_FUTURE_SECONDS
  ) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  const suppliedMac = decodeHex(parsed.mac);
  const expectedMac = await identityMac(secret, parsed.unsignedIdentity);
  if (suppliedMac.byteLength !== expectedMac.byteLength) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  let difference = 0;
  for (let index = 0; index < suppliedMac.byteLength; index += 1) {
    difference |= suppliedMac[index] ^ expectedMac[index];
  }
  if (difference !== 0) throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  return {
    email: parsed.email,
    identity: parsed.local,
    expiresAt: new Date(parsed.expiresAtSeconds * 1000).toISOString(),
    evidenceKey: await releaseSmokeEvidenceKey(parsed.local),
  };
}

async function actionKey(secret: string, identity: string) {
  if (!validSecret(secret)) throw new Error("RELEASE_SMOKE_SECRET_INVALID");
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode(RELEASE_SMOKE_ACTION_CONTEXT),
      info: encoder.encode(identity),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealReleaseSmokeAction({
  secret,
  identity,
  actionUrl,
  iv,
}: {
  secret: string;
  identity: string;
  actionUrl: string;
  iv?: Uint8Array;
}) {
  if (!validIdentityToken(identity)) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  if (typeof actionUrl !== "string" || actionUrl.length < 1 || actionUrl.length > 4_096) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const suppliedIv = iv ?? crypto.getRandomValues(new Uint8Array(12));
  if (!(suppliedIv instanceof Uint8Array) || suppliedIv.byteLength !== 12) {
    throw new Error("RELEASE_SMOKE_NONCE_INVALID");
  }
  const ivBytes = new Uint8Array(12);
  ivBytes.set(suppliedIv);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: ivBytes, additionalData: encoder.encode(identity) },
    await actionKey(secret, identity),
    encoder.encode(actionUrl),
  );
  const header = `v1.${encodeBase64Url(ivBytes)}.${encodeBase64Url(new Uint8Array(encrypted))}`;
  if (encoder.encode(header).byteLength > RELEASE_SMOKE_ACTION_HEADER_MAX_BYTES) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  return header;
}

export async function openReleaseSmokeAction({
  secret,
  identity,
  header,
}: {
  secret: string;
  identity: string;
  header: string;
}) {
  if (!validIdentityToken(identity)) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  if (typeof header !== "string" || encoder.encode(header).byteLength > RELEASE_SMOKE_ACTION_HEADER_MAX_BYTES) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const parts = header.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const iv = decodeBase64Url(parts[1]);
  const ciphertext = decodeBase64Url(parts[2]);
  if (iv.byteLength !== 12 || ciphertext.byteLength < 17) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(identity) },
      await actionKey(secret, identity),
      ciphertext,
    );
  } catch {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const actionUrl = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  if (actionUrl.length < 1 || actionUrl.length > 4_096) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  return actionUrl;
}

export async function releaseSmokeEmailHeaders({
  kind,
  to,
  actionUrl,
  secret,
  buildSha,
  now = new Date(),
}: {
  kind: "verification" | "reset";
  to: string;
  actionUrl: string;
  secret?: string;
  buildSha?: string;
  now?: Date;
}): Promise<Record<string, string>> {
  if (!isReleaseSmokeDomainAddress(to)) return {};
  if (!isReleaseSmokeAddress(to) || kind !== "verification" || !secret || !buildSha) {
    throw new Error("RELEASE_SMOKE_UNAVAILABLE");
  }
  const verified = await verifyReleaseSmokeIdentity({ secret, email: to, buildSha, now });
  return {
    [RELEASE_SMOKE_IDENTITY_HEADER]: verified.identity,
    [RELEASE_SMOKE_ACTION_HEADER]: await sealReleaseSmokeAction({
      secret,
      identity: verified.identity,
      actionUrl,
    }),
  };
}

export async function releaseSmokeEvidenceKey(identity: string) {
  if (!validIdentityToken(identity)) {
    throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
  }
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(identity));
  const suffix = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${RELEASE_SMOKE_EVIDENCE_PREFIX}/${suffix}.json`;
}

export const RELEASE_SMOKE_PROTOCOL = Object.freeze({
  domain: RELEASE_SMOKE_DOMAIN,
  maxFutureSeconds: RELEASE_SMOKE_MAX_FUTURE_SECONDS,
});

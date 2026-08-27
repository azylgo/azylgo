import { env } from "cloudflare:workers";

const ENVELOPE_VERSION = "ag1";
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_PLAINTEXT_BYTES = 256_000;
const IV_BYTES = 12;
const KEY_BYTES = 32;

type SecretSource = SecretsStoreSecret | string | undefined;
type IntakePiiRuntimeEnv = CloudflareEnv & {
  INTAKE_PII_KEY_ID?: string;
  INTAKE_PII_KEY_CURRENT?: SecretSource;
  INTAKE_PII_PREVIOUS_KEY_ID?: string;
  INTAKE_PII_KEY_PREVIOUS?: SecretSource;
};

export type IntakePiiKeyring = {
  currentId: string;
  keys: ReadonlyMap<string, CryptoKey>;
};

export class IntakePiiCryptoError extends Error {
  constructor(readonly code: "KEY_UNAVAILABLE" | "INVALID_ENVELOPE" | "DECRYPT_FAILED" | "PLAINTEXT_TOO_LARGE") {
    super(code);
    this.name = "IntakePiiCryptoError";
  }
}

function base64UrlEncode(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    throw new IntakePiiCryptoError("INVALID_ENVELOPE");
  }
  const standard = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new IntakePiiCryptoError("INVALID_ENVELOPE");
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function secretText(source: SecretSource) {
  try {
    if (typeof source === "string" && source.trim()) return source.trim();
    if (typeof source === "object" && source !== null && typeof source.get === "function") {
      return (await source.get()).trim();
    }
  } catch {
    // Secret binding failures must not expose provider details or continue without encryption.
  }
  throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
}

async function importKey(secret: string) {
  const normalized = secret.startsWith("base64:") ? secret.slice(7) : secret;
  let bytes: Uint8Array;
  try {
    bytes = base64UrlDecode(normalized.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""));
  } catch {
    throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  }
  if (bytes.byteLength !== KEY_BYTES) throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  try {
    const material = new Uint8Array(bytes.byteLength);
    material.set(bytes);
    return await crypto.subtle.importKey("raw", material.buffer, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } catch {
    throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  }
}

function validKeyId(value: string | undefined) {
  if (!value || !KEY_ID_PATTERN.test(value)) throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  return value;
}

export async function createIntakePiiKeyring(input: {
  current: { id: string; secret: string };
  previous?: { id: string; secret: string };
}): Promise<IntakePiiKeyring> {
  const currentId = validKeyId(input.current.id);
  const keys = new Map<string, CryptoKey>();
  keys.set(currentId, await importKey(input.current.secret));
  if (input.previous) {
    const previousId = validKeyId(input.previous.id);
    if (previousId === currentId) throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
    keys.set(previousId, await importKey(input.previous.secret));
  }
  return { currentId, keys };
}

export async function loadIntakePiiKeyring(
  runtime: IntakePiiRuntimeEnv = env as IntakePiiRuntimeEnv,
): Promise<IntakePiiKeyring> {
  const current = {
    id: validKeyId(runtime.INTAKE_PII_KEY_ID),
    secret: await secretText(runtime.INTAKE_PII_KEY_CURRENT),
  };
  const hasPreviousId = Boolean(runtime.INTAKE_PII_PREVIOUS_KEY_ID);
  const hasPreviousKey = Boolean(runtime.INTAKE_PII_KEY_PREVIOUS);
  if (hasPreviousId !== hasPreviousKey) throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  const previous = hasPreviousId && hasPreviousKey ? {
    id: validKeyId(runtime.INTAKE_PII_PREVIOUS_KEY_ID),
    secret: await secretText(runtime.INTAKE_PII_KEY_PREVIOUS),
  } : undefined;
  return createIntakePiiKeyring({ current, previous });
}

function additionalData(context: string) {
  if (!context || context.length > 512 || /[\u0000-\u001F\u007F]/.test(context)) {
    throw new IntakePiiCryptoError("INVALID_ENVELOPE");
  }
  return new TextEncoder().encode(`azylgo:intake-pii:${ENVELOPE_VERSION}:${context}`);
}

export function isIntakePiiEnvelope(value: string) {
  return value.startsWith(`${ENVELOPE_VERSION}.`);
}

export async function encryptIntakePiiText(
  plaintext: string,
  context: string,
  keyring: IntakePiiKeyring,
) {
  if (plaintext === "") return "";
  const encoded = new TextEncoder().encode(plaintext);
  if (encoded.byteLength > MAX_PLAINTEXT_BYTES) {
    throw new IntakePiiCryptoError("PLAINTEXT_TOO_LARGE");
  }
  const key = keyring.keys.get(keyring.currentId);
  if (!key) throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(context), tagLength: 128 },
    key,
    encoded,
  );
  return [
    ENVELOPE_VERSION,
    keyring.currentId,
    base64UrlEncode(iv),
    base64UrlEncode(new Uint8Array(ciphertext)),
  ].join(".");
}

export async function decryptIntakePiiText(
  envelope: string,
  context: string,
  keyring: IntakePiiKeyring,
) {
  if (envelope === "") return "";
  const parts = envelope.split(".");
  if (
    parts.length !== 4
    || parts[0] !== ENVELOPE_VERSION
    || !KEY_ID_PATTERN.test(parts[1])
  ) {
    throw new IntakePiiCryptoError("INVALID_ENVELOPE");
  }
  const key = keyring.keys.get(parts[1]);
  if (!key) throw new IntakePiiCryptoError("KEY_UNAVAILABLE");
  const iv = base64UrlDecode(parts[2]);
  const ciphertext = base64UrlDecode(parts[3]);
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 17 || ciphertext.byteLength > MAX_PLAINTEXT_BYTES + 16) {
    throw new IntakePiiCryptoError("INVALID_ENVELOPE");
  }
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: additionalData(context), tagLength: 128 },
      key,
      ciphertext,
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  } catch {
    throw new IntakePiiCryptoError("DECRYPT_FAILED");
  }
}

export async function encryptIntakePiiJson(
  value: unknown,
  context: string,
  keyring: IntakePiiKeyring,
) {
  return encryptIntakePiiText(JSON.stringify(value), context, keyring);
}

export async function decryptIntakePiiJson<T>(
  envelope: string,
  context: string,
  keyring: IntakePiiKeyring,
): Promise<T> {
  const text = await decryptIntakePiiText(envelope, context, keyring);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new IntakePiiCryptoError("DECRYPT_FAILED");
  }
}

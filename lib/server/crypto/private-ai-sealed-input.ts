import { canonicalJson, sha256Hex } from "./canonical";

const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const KEY_ID = /^[A-Za-z0-9_.:@/-]{1,160}$/;

function base64Url(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export type PrivateAiInputEncryption = {
  keyId: string;
  keyAlgorithm: "RSA-OAEP-256";
  contentAlgorithm: "A256GCM";
  publicKeyJwk: JsonWebKey;
  maximumCiphertextBytes: number;
};

export type SealedPrivateAiInput = {
  ciphertext: Uint8Array;
  inputDigest: string;
  headers: Readonly<Record<string, string>>;
};

export async function sealPrivateAiInput(input: {
  jobId: string;
  bundle: unknown;
  encryption: PrivateAiInputEncryption;
}): Promise<SealedPrivateAiInput> {
  if (!JOB_ID.test(input.jobId) || !KEY_ID.test(input.encryption.keyId)
    || input.encryption.keyAlgorithm !== "RSA-OAEP-256"
    || input.encryption.contentAlgorithm !== "A256GCM") {
    throw new Error("PRIVATE_AI_ENCRYPTION_CONTRACT_INVALID");
  }
  const plaintext = new TextEncoder().encode(canonicalJson(input.bundle));
  const inputDigest = `sha256:${await sha256Hex(plaintext)}`;
  const additionalData = new TextEncoder().encode(canonicalJson({
    inputDigest,
    jobId: input.jobId,
    keyId: input.encryption.keyId,
    schemaVersion: "azylgo.private-ai.sealed-input.v1",
  }));
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    input.encryption.publicKeyJwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["wrapKey"],
  );
  const contentKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 },
    contentKey,
    plaintext,
  ));
  if (encrypted.byteLength < 17) throw new Error("PRIVATE_AI_SEALING_FAILED");
  const ciphertext = encrypted.slice(0, -16);
  const authenticationTag = encrypted.slice(-16);
  if (ciphertext.byteLength > input.encryption.maximumCiphertextBytes) {
    throw new Error("PRIVATE_AI_INPUT_TOO_LARGE");
  }
  const wrappedKey = new Uint8Array(await crypto.subtle.wrapKey(
    "raw",
    contentKey,
    publicKey,
    { name: "RSA-OAEP" },
  ));
  const ciphertextSha256 = await sha256Hex(ciphertext);
  plaintext.fill(0);
  return {
    ciphertext,
    inputDigest,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "content-type": "application/octet-stream",
      "x-azylgo-schema": "azylgo.private-ai.sealed-input.v1",
      "x-azylgo-job-id": input.jobId,
      "x-azylgo-input-digest": inputDigest,
      "x-azylgo-key-id": input.encryption.keyId,
      "x-azylgo-key-algorithm": input.encryption.keyAlgorithm,
      "x-azylgo-content-algorithm": input.encryption.contentAlgorithm,
      "x-azylgo-wrapped-key": base64Url(wrappedKey),
      "x-azylgo-iv": base64Url(iv),
      "x-azylgo-auth-tag": base64Url(authenticationTag),
      "x-azylgo-ciphertext-sha256": ciphertextSha256,
    },
  };
}

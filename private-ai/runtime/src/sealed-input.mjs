import { createDecipheriv, privateDecrypt, constants, timingSafeEqual } from "node:crypto";
import { canonicalJson, sha256Digest } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";

const SCHEMA = "azylgo.private-ai.sealed-input.v1";
const KEY_ALGORITHM = "RSA-OAEP-256";
const CONTENT_ALGORITHM = "A256GCM";
const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;

function header(headers, name) {
  if (typeof headers?.get === "function") return headers.get(name);
  const value = headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function encodedHeader(headers, name, min, max) {
  const value = header(headers, name);
  if (typeof value !== "string" || value.length < min || value.length > max || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new RuntimeError("INVALID_SEALED_INPUT", 422);
  }
  return Buffer.from(value, "base64url");
}

function equalDigest(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sealedInputMetadata(headers) {
  const schemaVersion = header(headers, "x-azylgo-schema");
  const jobId = header(headers, "x-azylgo-job-id");
  const inputDigest = header(headers, "x-azylgo-input-digest");
  const keyId = header(headers, "x-azylgo-key-id");
  if (schemaVersion !== SCHEMA || typeof jobId !== "string" || !JOB_ID.test(jobId)
    || typeof inputDigest !== "string" || !DIGEST.test(inputDigest)
    || typeof keyId !== "string" || !/^[A-Za-z0-9_.:-]{20,128}$/.test(keyId)
    || header(headers, "x-azylgo-key-algorithm") !== KEY_ALGORITHM
    || header(headers, "x-azylgo-content-algorithm") !== CONTENT_ALGORITHM) {
    throw new RuntimeError("INVALID_SEALED_INPUT", 422);
  }
  return { schemaVersion, jobId, inputDigest, keyId };
}

export function sealedInputAad(metadata) {
  return Buffer.from(canonicalJson({
    schemaVersion: metadata.schemaVersion,
    jobId: metadata.jobId,
    inputDigest: metadata.inputDigest,
    keyId: metadata.keyId,
  }));
}

export function decryptSealedInput({ headers, ciphertext, privateKeyPem, expectedKeyId }) {
  if (!Buffer.isBuffer(ciphertext) || ciphertext.length < 1) throw new RuntimeError("INVALID_SEALED_INPUT", 422);
  const metadata = sealedInputMetadata(headers);
  if (metadata.keyId !== expectedKeyId) throw new RuntimeError("INPUT_KEY_ID_MISMATCH", 409);
  const wrappedKey = encodedHeader(headers, "x-azylgo-wrapped-key", 32, 2048);
  const iv = encodedHeader(headers, "x-azylgo-iv", 16, 32);
  const authTag = encodedHeader(headers, "x-azylgo-auth-tag", 22, 32);
  if (iv.length !== 12 || authTag.length !== 16) throw new RuntimeError("INVALID_SEALED_INPUT", 422);
  let contentKey;
  try {
    contentKey = privateDecrypt({
      key: privateKeyPem,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    }, wrappedKey);
    if (contentKey.length !== 32) throw new Error("wrong key length");
    const decipher = createDecipheriv("aes-256-gcm", contentKey, iv);
    decipher.setAAD(sealedInputAad(metadata));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    if (!equalDigest(sha256Digest(plaintext), metadata.inputDigest)) throw new RuntimeError("INPUT_DIGEST_MISMATCH", 422);
    return { metadata, plaintext };
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("SEALED_INPUT_AUTHENTICATION_FAILED", 422, { cause: error });
  } finally {
    contentKey?.fill(0);
  }
}

export const sealedInputContract = Object.freeze({
  schemaVersion: SCHEMA,
  keyAlgorithm: KEY_ALGORITHM,
  contentAlgorithm: CONTENT_ALGORITHM,
});

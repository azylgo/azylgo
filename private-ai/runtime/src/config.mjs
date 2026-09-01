import { isIP } from "node:net";
import { readFile, stat } from "node:fs/promises";
import { canonicalJson, sha256Hex } from "./canonical.mjs";
import { createPublicKey } from "node:crypto";
import {
  transportProfileBlockers,
  validateActiveManifest,
  validateIsolatedEvidenceManifest,
} from "./activation-preflight.mjs";
import { RuntimeError } from "./errors.mjs";

const CLOUD_RUN_SPLIT_PROFILE = "gcp-cloud-run-europe-west4-split-l4-v1";
const PRODUCTION_RUNTIME_STAGE = "production";
const APPLICATION_ENTRYPOINT = "application-serving";
const ISOLATED_EVIDENCE_STAGE = "isolated-evidence";
const ISOLATED_EVIDENCE_ENTRYPOINT = "isolated-evidence-probe";
const CLOUD_RUN_LOOPBACK_ENDPOINTS = Object.freeze({
  ocr: "http://localhost:18081",
  translation: "http://localhost:18082",
  retrieval: "http://localhost:18083",
  reasoning: "http://localhost:18084",
  drafting: "http://localhost:18084",
});

function required(environment, name) {
  const value = environment[name];
  if (typeof value !== "string" || value.length < 1) throw new RuntimeError("CONFIG_REQUIRED:" + name, 503);
  return value;
}

function integer(environment, name, fallback, min, max) {
  const raw = environment[name] ?? String(fallback);
  if (!/^[0-9]+$/.test(raw)) throw new RuntimeError("CONFIG_INVALID:" + name, 503);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RuntimeError("CONFIG_INVALID:" + name, 503);
  return value;
}

async function privateFile(path, name, minimumLength = 1) {
  const details = await stat(path);
  if (!details.isFile() || (process.platform !== "win32" && (details.mode & 0o077) !== 0)) {
    throw new RuntimeError("PRIVATE_FILE_PERMISSIONS_INVALID:" + name, 503);
  }
  const value = await readFile(path, "utf8");
  if (value.trim().length < minimumLength) throw new RuntimeError("PRIVATE_FILE_EMPTY:" + name, 503);
  return value;
}

function privateEndpoint(raw, name, allowedHosts) {
  let url;
  try { url = new URL(raw); } catch (error) { throw new RuntimeError("MODEL_ENDPOINT_INVALID:" + name, 503, { cause: error }); }
  if (url.protocol !== "http:" || url.username || url.password || url.search || url.hash || url.pathname !== "/"
    || isIP(url.hostname) !== 0 || !allowedHosts.has(url.hostname)) {
    throw new RuntimeError("MODEL_ENDPOINT_NOT_INTERNAL:" + name, 503);
  }
  return url.origin;
}

function internalModelHosts(environment) {
  const raw = required(environment, "AZYLGO_INTERNAL_MODEL_HOSTS");
  const values = raw.split(",").map((item) => item.trim());
  if (values.some((item) => item.length === 0) || new Set(values).size !== values.length) {
    throw new RuntimeError("INTERNAL_MODEL_HOST_ALLOWLIST_INVALID", 503);
  }
  if (environment.AZYLGO_DEPLOYMENT_PROFILE === CLOUD_RUN_SPLIT_PROFILE) {
    if (values.length !== 1 || values[0] !== "localhost") {
      throw new RuntimeError("CLOUD_RUN_LOOPBACK_ALLOWLIST_INVALID", 503);
    }
    return new Set(values);
  }
  const hosts = new Set(values);
  if (hosts.size < 4 || [...hosts].some((item) => !/^[a-z][a-z0-9-]{1,62}$/.test(item))) {
    throw new RuntimeError("INTERNAL_MODEL_HOST_ALLOWLIST_INVALID", 503);
  }
  return hosts;
}

export function validateInternalModelEndpoints(environment) {
  const hosts = internalModelHosts(environment);
  const endpoints = {
    ocr: privateEndpoint(required(environment, "AZYLGO_OCR_ENDPOINT"), "ocr", hosts),
    translation: privateEndpoint(required(environment, "AZYLGO_TRANSLATION_ENDPOINT"), "translation", hosts),
    retrieval: privateEndpoint(required(environment, "AZYLGO_RETRIEVAL_ENDPOINT"), "retrieval", hosts),
    reasoning: privateEndpoint(required(environment, "AZYLGO_REASONING_ENDPOINT"), "reasoning", hosts),
    drafting: privateEndpoint(required(environment, "AZYLGO_DRAFTING_ENDPOINT"), "drafting", hosts),
  };
  if (environment.AZYLGO_DEPLOYMENT_PROFILE === CLOUD_RUN_SPLIT_PROFILE) {
    for (const [role, expected] of Object.entries(CLOUD_RUN_LOOPBACK_ENDPOINTS)) {
      if (endpoints[role] !== expected) {
        throw new RuntimeError("CLOUD_RUN_LOOPBACK_ENDPOINT_INVALID:" + role, 503);
      }
    }
    if (new Set([endpoints.ocr, endpoints.translation, endpoints.retrieval, endpoints.reasoning]).size !== 4
      || endpoints.reasoning !== endpoints.drafting) {
      throw new RuntimeError("CLOUD_RUN_LOOPBACK_TOPOLOGY_INVALID", 503);
    }
  }
  return Object.freeze(endpoints);
}

function fingerprint(value) {
  return value.replaceAll(":", "").toLowerCase();
}

function metadataStoreConfig(environment) {
  const adapter = environment.AZYLGO_METADATA_STORE_ADAPTER || "filesystem-v1";
  if (adapter === "filesystem-v1") {
    return Object.freeze({
      adapter,
      directory: required(environment, "AZYLGO_METADATA_DIRECTORY"),
    });
  }
  if (adapter === "gcs-generation-cas-v1") {
    const bucket = required(environment, "AZYLGO_METADATA_BUCKET");
    if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) {
      throw new RuntimeError("GCS_METADATA_BUCKET_INVALID", 503);
    }
    const objectPrefix = environment.AZYLGO_METADATA_OBJECT_PREFIX || "private-ai-runtime/v1";
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(objectPrefix)
      || objectPrefix.endsWith("/") || objectPrefix.split("/").some((part) => part === "..")) {
      throw new RuntimeError("GCS_METADATA_PREFIX_INVALID", 503);
    }
    return Object.freeze({ adapter, bucket, objectPrefix });
  }
  throw new RuntimeError("METADATA_STORE_ADAPTER_INVALID", 503);
}

export function validateRuntimeStageManifest(manifest, environment) {
  const stage = environment.AZYLGO_RUNTIME_STAGE || PRODUCTION_RUNTIME_STAGE;
  const entrypoint = environment.AZYLGO_RUNTIME_ENTRYPOINT;
  if (stage === PRODUCTION_RUNTIME_STAGE) {
    if (entrypoint !== undefined && entrypoint !== APPLICATION_ENTRYPOINT) {
      throw new RuntimeError("RUNTIME_ENTRYPOINT_INVALID", 503);
    }
    validateActiveManifest(manifest);
    return Object.freeze({
      schemaVersion: "azylgo.private-ai.runtime-stage-validation.v1",
      stage,
      entrypoint: entrypoint || APPLICATION_ENTRYPOINT,
      servingAllowed: true,
      realDossierDataAllowed: true,
      manifestId: manifest.manifestId,
      manifestDigest: sha256Hex(canonicalJson(manifest)),
    });
  }
  if (stage === ISOLATED_EVIDENCE_STAGE) {
    if (entrypoint !== ISOLATED_EVIDENCE_ENTRYPOINT) {
      throw new RuntimeError("ISOLATED_EVIDENCE_ENTRYPOINT_REQUIRED", 503);
    }
    return validateIsolatedEvidenceManifest(manifest, {
      imageSourceSha: required(environment, "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA"),
      phaseBEvidenceObject: required(environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT"),
      phaseBEvidenceSha256: required(environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256"),
    });
  }
  throw new RuntimeError("RUNTIME_STAGE_INVALID", 503);
}

export async function loadRuntimeConfig(environment = process.env) {
  if (environment.AZYLGO_RUNTIME_MODE !== "inference-only" || environment.AZYLGO_TRAINING_ALLOWED !== "false") {
    throw new RuntimeError("RUNTIME_TRAINING_POLICY_INVALID", 503);
  }
  const manifestPath = required(environment, "AZYLGO_MANIFEST_PATH");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const stageValidation = validateRuntimeStageManifest(manifest, environment);
  const manifestDigest = stageValidation.manifestDigest;
  let deploymentDigest;
  if (stageValidation.servingAllowed) {
    const attestation = JSON.parse(await readFile(required(environment, "AZYLGO_PREFLIGHT_ATTESTATION_PATH"), "utf8"));
    if (attestation?.status !== "ok" || attestation.manifestId !== manifest.manifestId
      || attestation.manifestDigest !== manifestDigest || !/^[a-f0-9]{64}$/.test(attestation.deploymentDigest || "")
      || attestation.transportProfile !== environment.AZYLGO_TRANSPORT_PROFILE
      || attestation.deploymentProfile !== manifest.deploymentProfile.profileId
      || attestation.modelCount !== manifest.models.length || attestation.inferenceOnly !== true) {
      throw new RuntimeError("PREFLIGHT_ATTESTATION_INVALID", 503);
    }
    deploymentDigest = attestation.deploymentDigest;
  } else {
    deploymentDigest = sha256Hex(canonicalJson(stageValidation));
  }
  const endpoints = validateInternalModelEndpoints(environment);
  const metadataStore = metadataStoreConfig(environment);
  const tlsKeyPath = required(environment, "AZYLGO_TLS_KEY_PATH");
  const inputUnwrapKeyPath = required(environment, "AZYLGO_INPUT_UNWRAP_KEY_PATH");
  const inputKeyId = required(environment, "AZYLGO_INPUT_KEY_ID");
  if (!/^[A-Za-z0-9_.:-]{20,128}$/.test(inputKeyId)) throw new RuntimeError("INPUT_KEY_ID_INVALID", 503);
  const internalTokenPath = required(environment, "AZYLGO_INTERNAL_TOKEN_PATH");
  const transportProfile = required(environment, "AZYLGO_TRANSPORT_PROFILE");
  const transportBlockers = transportProfileBlockers(environment);
  if (transportBlockers.length) {
    const error = new RuntimeError("TRANSPORT_PROFILE_INVALID", 503);
    error.blockers = transportBlockers;
    throw error;
  }
  const [tlsKey, inputUnwrapKey, internalTokenRaw] = await Promise.all([
    privateFile(tlsKeyPath, "tls-key", 100),
    privateFile(inputUnwrapKeyPath, "input-unwrap-key", 100),
    privateFile(internalTokenPath, "internal-token", 32),
  ]);
  const internalToken = internalTokenRaw.trim();
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(internalToken)) throw new RuntimeError("INTERNAL_TOKEN_INVALID", 503);
  let tlsCa;
  let allowedClientFingerprints = new Set();
  let hmacSecret;
  if (transportProfile === "mtls") {
    tlsCa = await readFile(required(environment, "AZYLGO_TLS_CA_PATH"), "utf8");
    const fingerprintsRaw = await privateFile(required(environment, "AZYLGO_CLIENT_FINGERPRINTS_PATH"), "client-fingerprints", 64);
    allowedClientFingerprints = new Set(fingerprintsRaw.split(/\r?\n/).map((item) => fingerprint(item.trim())).filter(Boolean));
    if (allowedClientFingerprints.size < 1 || [...allowedClientFingerprints].some((item) => !/^[a-f0-9]{64}$/.test(item))) {
      throw new RuntimeError("CLIENT_FINGERPRINT_ALLOWLIST_INVALID", 503);
    }
  } else {
    const encodedSecret = (await privateFile(required(environment, "AZYLGO_HMAC_SECRET_PATH"), "tunnel-hmac-secret", 43)).trim();
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(encodedSecret)) throw new RuntimeError("HMAC_SECRET_INVALID", 503);
    hmacSecret = Buffer.from(encodedSecret, "base64url");
    if (hmacSecret.length < 32 || hmacSecret.length > 96) throw new RuntimeError("HMAC_SECRET_INVALID", 503);
  }
  const models = Object.fromEntries(manifest.models.map((model) => [model.role, model]));
  let inputPublicKeyJwk;
  try {
    const publicKey = createPublicKey(inputUnwrapKey);
    if (publicKey.asymmetricKeyType !== "rsa" || (publicKey.asymmetricKeyDetails?.modulusLength || 0) < 3072) {
      throw new Error("RSA modulus too small");
    }
    const publicJwk = publicKey.export({ format: "jwk" });
    inputPublicKeyJwk = { ...publicJwk, alg: "RSA-OAEP-256", use: "enc", kid: inputKeyId };
  } catch (error) {
    throw new RuntimeError("INPUT_UNWRAP_KEY_INVALID", 503, { cause: error });
  }
  if (inputPublicKeyJwk.kty !== "RSA" || typeof inputPublicKeyJwk.n !== "string" || typeof inputPublicKeyJwk.e !== "string") {
    throw new RuntimeError("INPUT_UNWRAP_KEY_INVALID", 503);
  }
  return Object.freeze({
    manifest,
    manifestDigest,
    deploymentDigest,
    runtimeStage: stageValidation.stage,
    runtimeEntrypoint: stageValidation.entrypoint,
    servingAllowed: stageValidation.servingAllowed,
    realDossierDataAllowed: stageValidation.realDossierDataAllowed,
    stageValidation,
    models,
    bindHost: environment.AZYLGO_BIND_HOST || "0.0.0.0",
    port: integer(environment, "AZYLGO_PORT", 8443, 1, 65535),
    healthPort: integer(environment, "AZYLGO_HEALTH_PORT", 9090, 1, 65535),
    metadataDirectory: environment.AZYLGO_METADATA_DIRECTORY || null,
    metadataStore,
    scratchDirectory: required(environment, "AZYLGO_SCRATCH_DIRECTORY"),
    tls: {
      key: tlsKey,
      cert: await readFile(required(environment, "AZYLGO_TLS_CERT_PATH"), "utf8"),
      ca: tlsCa,
      allowedClientFingerprints,
    },
    transport: {
      profile: transportProfile,
      hmacSecret,
      clockSkewSeconds: integer(environment, "AZYLGO_HMAC_CLOCK_SKEW_SECONDS", 30, 5, 120),
      nonceTtlSeconds: integer(environment, "AZYLGO_HMAC_NONCE_TTL_SECONDS", 120, 30, 600),
      maximumNonces: integer(environment, "AZYLGO_HMAC_MAXIMUM_NONCES", 50000, 1000, 200000),
    },
    inputUnwrapKey,
    inputKeyId,
    inputPublicKeyJwk: Object.freeze(inputPublicKeyJwk),
    internalToken,
    endpoints,
    jobDeadlineMs: integer(environment, "AZYLGO_JOB_DEADLINE_MS", 1200000, 1000, 1800000),
    maxRequestBytes: integer(environment, "AZYLGO_MAX_REQUEST_BYTES", 65536, 1024, 1048576),
    maxSealedInputBytes: integer(environment, "AZYLGO_MAX_SEALED_INPUT_BYTES", 268435456, 1048576, 536870912),
    maxModelResponseBytes: integer(environment, "AZYLGO_MAX_MODEL_RESPONSE_BYTES", 16777216, 1024, 33554432),
    maxQueueDepth: integer(environment, "AZYLGO_MAX_QUEUE_DEPTH", 50, 1, 1000),
    maxModelTokens: integer(environment, "AZYLGO_MAX_MODEL_TOKENS", 16384, 256, 65536),
    modelStartupTimeoutMs: integer(environment, "AZYLGO_MODEL_STARTUP_TIMEOUT_MS", 900000, 1000, 1800000),
    resultTtlMs: integer(environment, "AZYLGO_RESULT_TTL_MS", 900000, 60000, 3600000),
    stagedInputTtlMs: integer(environment, "AZYLGO_STAGED_INPUT_TTL_MS", 300000, 60000, 1800000),
  });
}

export function normalizeClientFingerprint(value) {
  return fingerprint(value || "");
}

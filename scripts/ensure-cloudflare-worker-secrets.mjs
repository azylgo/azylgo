#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const API_ROOT = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const BINDING_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const CANDIDATE_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_PATH_LENGTH = 4096;
const RETRY_DELAYS_MS = Object.freeze([500, 1_500]);
const CONFIRMATION_DELAYS_MS = Object.freeze([500, 1_000, 2_000]);

const BETTER_AUTH_SECRET = "BETTER_AUTH_SECRET";
const RELEASE_SMOKE_SECRET = "AZYLGO_RELEASE_SMOKE_SECRET";
const LEGACY_ROLLBACK_SECRETS = Object.freeze([
  "AUTH_EMAIL_FROM",
  "AUTH_EMAIL_FROM_NAME",
  "BREVO_API_KEY",
]);
const REQUIRED_SOCIAL_SECRETS = Object.freeze({
  google: Object.freeze(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]),
});
const UNSUPPORTED_SOCIAL_SECRETS = Object.freeze([
  "APPLE_CLIENT_ID",
  "APPLE_CLIENT_SECRET",
]);
const RESTRICTED_SECRET_NAMES = new Set([
  BETTER_AUTH_SECRET,
  RELEASE_SMOKE_SECRET,
  ...Object.values(REQUIRED_SOCIAL_SECRETS).flat(),
  ...UNSUPPORTED_SOCIAL_SECRETS,
]);
const REQUIRED_SECRET_NAMES = Object.freeze([
  BETTER_AUTH_SECRET,
  RELEASE_SMOKE_SECRET,
  ...Object.values(REQUIRED_SOCIAL_SECRETS).flat(),
]);

class ConfirmationPending extends Error {}

function exactAccountId(value) {
  const candidate = String(value || "").trim();
  if (!ACCOUNT_ID_PATTERN.test(candidate)) throw new Error("CLOUDFLARE_ACCOUNT_ID is invalid.");
  return candidate.toLowerCase();
}

function exactWorkerName(value) {
  const candidate = String(value || "").trim();
  if (candidate !== "azylgo") throw new Error("CLOUDFLARE_WORKER_NAME is invalid.");
  return candidate;
}

function safeCandidateName(value) {
  const candidate = String(value || "").trim().toLowerCase();
  if (!CANDIDATE_NAME_PATTERN.test(candidate)) {
    throw new Error("Cloudflare Worker-secret credential source is invalid.");
  }
  return candidate;
}

function exactPrimaryCandidateName(value) {
  if (value !== "primary") {
    throw new Error("Cloudflare Worker-secret deployment requires the primary credential.");
  }
  return value;
}

function safeToken(value) {
  const token = String(value || "");
  if (
    token !== token.trim()
    || !TOKEN_PATTERN.test(token)
    || /[\r\n\0]/.test(token)
  ) {
    throw new Error("Cloudflare Worker-secret credential is invalid.");
  }
  return token;
}

function exactSecretValue(value, label) {
  const secret = String(value || "");
  if (
    secret !== secret.trim()
    || secret.length < 32
    || secret.length > 256
    || /[\r\n\0]/.test(secret)
  ) {
    throw new Error(label + " is invalid.");
  }
  return secret;
}

function exactSecretsFilePath(value) {
  const filePath = String(value || "");
  if (
    !filePath
    || filePath !== filePath.trim()
    || filePath.length > MAX_PATH_LENGTH
    || /[\r\n\0]/.test(filePath)
  ) {
    throw new Error("The runner-private Worker secrets file path is invalid.");
  }
  return filePath;
}

function exactRunnerTemp(value) {
  const runnerTemp = String(value || "");
  if (
    !runnerTemp
    || runnerTemp !== runnerTemp.trim()
    || runnerTemp.length > MAX_PATH_LENGTH
    || /[\r\n\0]/.test(runnerTemp)
  ) {
    throw new Error("RUNNER_TEMP is invalid.");
  }
  return resolve(runnerTemp);
}

function safeCloudflareCodes(payload) {
  const codes = [];
  for (const item of Array.isArray(payload?.errors) ? payload.errors : []) {
    if (!Number.isSafeInteger(item?.code)) continue;
    const code = String(item.code);
    if (!codes.includes(code)) codes.push(code);
    if (codes.length === 5) break;
  }
  return codes;
}

export function safeCloudflareFailure({ operation, candidateName, status, payload }) {
  const exactOperation = String(operation || "").trim();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(exactOperation)) {
    throw new Error("Cloudflare operation label is invalid.");
  }
  const exactCandidateName = safeCandidateName(candidateName);
  const statusText = Number.isInteger(status) ? "HTTP " + status : "network error";
  const codes = safeCloudflareCodes(payload);
  return exactOperation + " failed using " + exactCandidateName + " (" + statusText
    + (codes.length ? "; Cloudflare codes " + codes.join(",") : "") + ").";
}

async function boundedJson(response) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return null;
  }
  try {
    const text = Buffer.concat(chunks, totalBytes).toString("utf8");
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function exactSuccessEnvelope(payload) {
  const exactEmptyArray = (value) => value === undefined
    || (Array.isArray(value) && value.length === 0);
  return payload
    && typeof payload === "object"
    && !Array.isArray(payload)
    && payload.success === true
    && exactEmptyArray(payload.errors)
    && exactEmptyArray(payload.messages);
}

function exactSecretBindings(payload, operation) {
  if (!exactSuccessEnvelope(payload) || !Array.isArray(payload.result)) {
    throw new Error(operation + " returned an invalid Cloudflare response.");
  }
  const bindings = new Map();
  for (const item of payload.result) {
    const name = item?.name;
    const type = item?.type;
    if (
      typeof name !== "string"
      || !BINDING_NAME_PATTERN.test(name)
      || (type !== "secret_text" && type !== "secret_key")
      || bindings.has(name)
    ) {
      throw new Error(operation + " returned an invalid Worker secret list.");
    }
    bindings.set(name, type);
  }
  return bindings;
}

function exactSettingsBindings(payload, operation) {
  if (
    !exactSuccessEnvelope(payload)
    || !payload.result
    || typeof payload.result !== "object"
    || Array.isArray(payload.result)
    || !Array.isArray(payload.result.bindings)
  ) {
    throw new Error(operation + " returned an invalid Cloudflare response.");
  }
  const bindings = new Map();
  for (const item of payload.result.bindings) {
    const name = item?.name;
    if (!RESTRICTED_SECRET_NAMES.has(name)) continue;
    if (bindings.has(name)) {
      throw new Error(operation + " returned a duplicate restricted Worker binding.");
    }
    bindings.set(name, item?.type);
  }
  return bindings;
}

function isRetryableStatus(status) {
  return status === 429 || (Number.isInteger(status) && status >= 500 && status <= 599);
}

async function cloudflareGet({ url, candidate, fetchImpl, sleepImpl, operation }) {
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: "Bearer " + candidate.token,
        },
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleepImpl(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new Error(safeCloudflareFailure({ operation, candidateName: candidate.name }));
    }
    const payload = await boundedJson(response);
    if (response.ok && exactSuccessEnvelope(payload)) return payload;
    if (isRetryableStatus(response.status) && attempt < RETRY_DELAYS_MS.length) {
      await sleepImpl(RETRY_DELAYS_MS[attempt]);
      continue;
    }
    throw new Error(safeCloudflareFailure({
      operation,
      candidateName: candidate.name,
      status: response.status,
      payload,
    }));
  }
  throw new Error("Cloudflare GET retry state is invalid.");
}

async function readWorkerSecretState({
  secretsUrl,
  settingsUrl,
  candidate,
  fetchImpl,
  sleepImpl,
  operation,
}) {
  const secretsPayload = await cloudflareGet({
    url: secretsUrl,
    candidate,
    fetchImpl,
    sleepImpl,
    operation: operation + "-secrets",
  });
  const secrets = exactSecretBindings(secretsPayload, operation + "-secrets");
  const settingsPayload = await cloudflareGet({
    url: settingsUrl,
    candidate,
    fetchImpl,
    sleepImpl,
    operation: operation + "-settings",
  });
  const settings = exactSettingsBindings(settingsPayload, operation + "-settings");
  return { secrets, settings };
}

function assertAllowedTypes(bindings, view) {
  for (const name of UNSUPPORTED_SOCIAL_SECRETS) {
    if (bindings.has(name)) {
      throw new Error("Production contains unsupported Apple OAuth Worker secret " + name + ".");
    }
  }
  for (const name of [
    BETTER_AUTH_SECRET,
    RELEASE_SMOKE_SECRET,
    ...Object.values(REQUIRED_SOCIAL_SECRETS).flat(),
  ]) {
    if (bindings.has(name) && bindings.get(name) !== "secret_text") {
      throw new Error("Production has an invalid " + name + " binding in " + view + ".");
    }
  }
}

function validateGooglePair(state, { allowPending }) {
  const [provider, requiredNames] = Object.entries(REQUIRED_SOCIAL_SECRETS)[0];
  const counts = [state.secrets, state.settings].map((bindings) => (
    requiredNames.filter((name) => bindings.get(name) === "secret_text").length
  ));
  if (counts.every((count) => count === requiredNames.length)) return { google: true };
  if (allowPending) throw new ConfirmationPending();
  if (counts.some((count) => count > 0)) {
    throw new Error("Production has an incomplete " + provider + " OAuth credential pair.");
  }
  throw new Error("AzylGo v1 requires a complete Google OAuth credential pair.");
}

function validateExactPresence(state, name, { required, allowPending }) {
  const inSecrets = state.secrets.get(name) === "secret_text";
  const inSettings = state.settings.get(name) === "secret_text";
  if (required && (!inSecrets || !inSettings)) {
    if (allowPending) throw new ConfirmationPending();
    throw new Error("Production is missing required Worker secret " + name + ".");
  }
  if (!required && inSecrets !== inSettings) {
    throw new Error("Production has an inconsistent " + name + " binding.");
  }
  return inSecrets && inSettings;
}

function validateRestrictedState(state, {
  requireBetter,
  requireRelease,
  allowPending,
}) {
  assertAllowedTypes(state.secrets, "the Worker secret list");
  assertAllowedTypes(state.settings, "Worker settings");
  const socialProvidersConfigured = validateGooglePair(state, { allowPending });
  const betterPresent = validateExactPresence(state, BETTER_AUTH_SECRET, {
    required: requireBetter,
    allowPending,
  });
  const releasePresent = validateExactPresence(state, RELEASE_SMOKE_SECRET, {
    required: requireRelease,
    allowPending,
  });
  return { betterPresent, releasePresent, socialProvidersConfigured };
}

function exactWorkerContext({ accountId, workerName, credential, fetchImpl, sleepImpl }) {
  const exactAccount = exactAccountId(accountId);
  const exactWorker = exactWorkerName(workerName);
  const exactCredential = {
    name: exactPrimaryCandidateName(credential?.name),
    token: safeToken(credential?.token),
  };
  if (typeof fetchImpl !== "function" || typeof sleepImpl !== "function") {
    throw new Error("Cloudflare Worker-secret dependencies are invalid.");
  }
  const workerBase = API_ROOT + "/accounts/" + encodeURIComponent(exactAccount)
    + "/workers/scripts/" + encodeURIComponent(exactWorker);
  return {
    candidate: exactCredential,
    secretsUrl: workerBase + "/secrets",
    settingsUrl: workerBase + "/settings",
  };
}

function safeEvidence(state, validation, credentialName) {
  return {
    requiredSecretsPresent: [...REQUIRED_SECRET_NAMES],
    socialProvidersConfigured: validation.socialProvidersConfigured,
    unsupportedSocialSecretsAbsent: [...UNSUPPORTED_SOCIAL_SECRETS],
    legacyRollbackSecretsPreserved: LEGACY_ROLLBACK_SECRETS.filter((name) => (
      state.secrets.has(name)
    )),
    legacyRollbackSecretsRequired: false,
    workerSecretCredentialSource: credentialName,
    sensitiveValuesRecorded: false,
  };
}

function safeAuditEvidence(state, validation, credentialName) {
  return {
    betterAuthSecretPresent: validation.betterPresent,
    releaseSmokeSecretPresent: validation.releasePresent,
    socialProvidersConfigured: validation.socialProvidersConfigured,
    unsupportedSocialSecretsAbsent: [...UNSUPPORTED_SOCIAL_SECRETS],
    legacyRollbackSecretsPresent: LEGACY_ROLLBACK_SECRETS.filter((name) => (
      state.secrets.has(name)
    )),
    legacyRollbackSecretsRequired: false,
    workerSecretCredentialSource: credentialName,
    sensitiveValuesRecorded: false,
  };
}

async function auditRestrictedWorkerState({ context, fetchImpl, sleepImpl, operation }) {
  const state = await readWorkerSecretState({
    ...context,
    fetchImpl,
    sleepImpl,
    operation,
  });
  const validation = validateRestrictedState(state, {
    requireBetter: false,
    requireRelease: false,
    allowPending: false,
  });
  return { state, validation };
}

async function writePrivateSecretsFile(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  await writeFile(filePath, content, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

export async function auditCloudflareWorkerSecrets({
  accountId,
  workerName,
  credential,
  fetchImpl = globalThis.fetch,
  sleepImpl = (delayMs) => new Promise((resolveSleep) => setTimeout(resolveSleep, delayMs)),
}) {
  const context = exactWorkerContext({
    accountId,
    workerName,
    credential,
    fetchImpl,
    sleepImpl,
  });
  const { state, validation } = await auditRestrictedWorkerState({
    context,
    fetchImpl,
    sleepImpl,
    operation: "worker-secret-audit",
  });
  return safeAuditEvidence(state, validation, context.candidate.name);
}

export async function prepareCloudflareWorkerSecrets({
  accountId,
  workerName,
  releaseSmokeSecret,
  credential,
  secretsFilePath,
  fetchImpl = globalThis.fetch,
  sleepImpl = (delayMs) => new Promise((resolveSleep) => setTimeout(resolveSleep, delayMs)),
  generateBetterAuthSecretImpl = () => randomBytes(32).toString("base64url"),
  writeSecretsFileImpl = writePrivateSecretsFile,
}) {
  const context = exactWorkerContext({
    accountId,
    workerName,
    credential,
    fetchImpl,
    sleepImpl,
  });
  const exactReleaseSecret = exactSecretValue(
    releaseSmokeSecret,
    "The runner-private release smoke secret",
  );
  const exactFilePath = exactSecretsFilePath(secretsFilePath);
  if (
    typeof generateBetterAuthSecretImpl !== "function"
    || typeof writeSecretsFileImpl !== "function"
  ) {
    throw new Error("Worker-secret preparation dependencies are invalid.");
  }

  const { state, validation } = await auditRestrictedWorkerState({
    context,
    fetchImpl,
    sleepImpl,
    operation: "worker-secret-preflight",
  });

  const deploySecrets = {};
  if (!validation.betterPresent) {
    deploySecrets[BETTER_AUTH_SECRET] = exactSecretValue(
      generateBetterAuthSecretImpl(),
      "The generated Better Auth secret",
    );
  }
  deploySecrets[RELEASE_SMOKE_SECRET] = exactReleaseSecret;
  await writeSecretsFileImpl(
    exactFilePath,
    JSON.stringify(deploySecrets, null, 2) + "\n",
  );

  return {
    secretsPreparedForAtomicDeploy: Object.keys(deploySecrets),
    betterAuthSecretGenerated: !validation.betterPresent,
    requiredSecretsExpectedAfterDeploy: [...REQUIRED_SECRET_NAMES],
    socialProvidersConfigured: validation.socialProvidersConfigured,
    unsupportedSocialSecretsAbsent: [...UNSUPPORTED_SOCIAL_SECRETS],
    legacyRollbackSecretsPreserved: LEGACY_ROLLBACK_SECRETS.filter((name) => (
      state.secrets.has(name)
    )),
    legacyRollbackSecretsRequired: false,
    workerSecretCredentialSource: context.candidate.name,
    sensitiveValuesRecorded: false,
  };
}

export async function confirmCloudflareWorkerSecrets({
  accountId,
  workerName,
  credential,
  fetchImpl = globalThis.fetch,
  sleepImpl = (delayMs) => new Promise((resolveSleep) => setTimeout(resolveSleep, delayMs)),
}) {
  const context = exactWorkerContext({
    accountId,
    workerName,
    credential,
    fetchImpl,
    sleepImpl,
  });
  for (let attempt = 0; attempt <= CONFIRMATION_DELAYS_MS.length; attempt += 1) {
    const state = await readWorkerSecretState({
      ...context,
      fetchImpl,
      sleepImpl,
      operation: "worker-secret-confirmation",
    });
    try {
      const validation = validateRestrictedState(state, {
        requireBetter: true,
        requireRelease: true,
        allowPending: true,
      });
      return safeEvidence(state, validation, context.candidate.name);
    } catch (error) {
      if (!(error instanceof ConfirmationPending)) throw error;
      if (attempt === CONFIRMATION_DELAYS_MS.length) {
        throw new Error("Production Worker secret state did not converge after the atomic deploy.");
      }
      await sleepImpl(CONFIRMATION_DELAYS_MS[attempt]);
    }
  }
  throw new Error("Cloudflare confirmation retry state is invalid.");
}

async function writeEvidence(runnerTemp, fileName, evidence) {
  const evidenceDirectory = resolve(runnerTemp, "azylgo-release-evidence");
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(
    resolve(evidenceDirectory, fileName),
    JSON.stringify(evidence, null, 2) + "\n",
    "utf8",
  );
}

export async function main() {
  const action = process.argv[2];
  if (action !== "audit" && action !== "prepare" && action !== "confirm") {
    throw new Error("Worker-secret action must be exactly audit, prepare or confirm.");
  }
  const runnerTemp = exactRunnerTemp(process.env.RUNNER_TEMP);
  const common = {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    workerName: process.env.CLOUDFLARE_WORKER_NAME,
    credential: {
      name: process.env.CLOUDFLARE_DEPLOY_CREDENTIAL_SOURCE,
      token: process.env.CLOUDFLARE_API_TOKEN,
    },
  };
  let evidence;
  if (action === "audit") {
    evidence = await auditCloudflareWorkerSecrets(common);
    await writeEvidence(runnerTemp, "worker-secret-audit.json", evidence);
  } else if (action === "prepare") {
    evidence = await prepareCloudflareWorkerSecrets({
      ...common,
      releaseSmokeSecret: process.env.AZYLGO_RELEASE_SMOKE_SECRET,
      secretsFilePath: resolve(
        runnerTemp,
        "azylgo-release-private",
        "worker-secrets.json",
      ),
    });
    await writeEvidence(runnerTemp, "worker-secret-preflight.json", evidence);
  } else {
    evidence = await confirmCloudflareWorkerSecrets(common);
    await writeEvidence(runnerTemp, "worker-secret-names.json", evidence);
  }
  console.log(JSON.stringify({
    ok: true,
    action,
    workerSecretCredentialSource: evidence.workerSecretCredentialSource,
    sensitiveValuesRecorded: false,
  }));
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

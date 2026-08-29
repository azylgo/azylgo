#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const API_ROOT = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const BINDING_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const CANDIDATE_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
const MAX_RESPONSE_BYTES = 64 * 1024;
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
    throw new Error("Cloudflare Worker-secret mutation requires the primary credential.");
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

function exactReleaseSmokeSecret(value) {
  const secret = String(value || "");
  if (
    secret !== secret.trim()
    || secret.length < 32
    || secret.length > 256
    || /[\r\n\0]/.test(secret)
  ) {
    throw new Error("The runner-private release smoke secret is invalid.");
  }
  return secret;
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

async function listWorkerSecrets({ secretsUrl, candidate, fetchImpl, sleepImpl, operation }) {
  const payload = await cloudflareGet({
    url: secretsUrl,
    candidate,
    fetchImpl,
    sleepImpl,
    operation,
  });
  return exactSecretBindings(payload, operation);
}

async function listWorkerSettings({ settingsUrl, candidate, fetchImpl, sleepImpl, operation }) {
  const payload = await cloudflareGet({
    url: settingsUrl,
    candidate,
    fetchImpl,
    sleepImpl,
    operation,
  });
  return exactSettingsBindings(payload, operation);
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
  const socialProvidersConfigured = { google: false };
  if (counts.some((count) => count > 0)) {
    throw new Error("Production has an incomplete " + provider + " OAuth credential pair.");
  }
  if (!socialProvidersConfigured.google) {
    throw new Error("AzylGo v1 requires a complete Google OAuth credential pair.");
  }
  return socialProvidersConfigured;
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
  validateExactPresence(state, RELEASE_SMOKE_SECRET, {
    required: requireRelease,
    allowPending,
  });
  return { betterPresent, socialProvidersConfigured };
}

function isRetryablePutResponse(response, payload) {
  if (response.status === 401 || response.status === 403) return false;
  return isRetryableStatus(response.status)
    || response.status === 409
    || safeCloudflareCodes(payload).includes("10035");
}

async function putWorkerSecret({
  secretsUrl,
  name,
  text,
  candidate,
  fetchImpl,
  sleepImpl,
}) {
  if (!BINDING_NAME_PATTERN.test(name)) throw new Error("Worker secret name is invalid.");
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(secretsUrl, {
        method: "PUT",
        headers: {
          accept: "application/json",
          authorization: "Bearer " + candidate.token,
          "content-type": "application/json",
        },
        body: JSON.stringify({ name, text, type: "secret_text" }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleepImpl(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new Error(safeCloudflareFailure({
        operation: "worker-secret-put",
        candidateName: candidate.name,
      }));
    }

    const payload = await boundedJson(response);
    if (response.ok && exactSuccessEnvelope(payload)) {
      const result = payload.result;
      if (result === undefined || result === null) return;
      if (
        typeof result === "object"
        && !Array.isArray(result)
        && result.name === name
        && result.type === "secret_text"
      ) {
        return;
      }
    }
    if (isRetryablePutResponse(response, payload) && attempt < RETRY_DELAYS_MS.length) {
      await sleepImpl(RETRY_DELAYS_MS[attempt]);
      continue;
    }
    throw new Error(safeCloudflareFailure({
      operation: "worker-secret-put",
      candidateName: candidate.name,
      status: response.status,
      payload,
    }));
  }
  throw new Error("Cloudflare PUT retry state is invalid.");
}

async function readWorkerSecretState({
  secretsUrl,
  settingsUrl,
  candidate,
  fetchImpl,
  sleepImpl,
  operation,
}) {
  const secrets = await listWorkerSecrets({
    secretsUrl,
    candidate,
    fetchImpl,
    sleepImpl,
    operation: operation + "-secrets",
  });
  const settings = await listWorkerSettings({
    settingsUrl,
    candidate,
    fetchImpl,
    sleepImpl,
    operation: operation + "-settings",
  });
  return { secrets, settings };
}

async function confirmWorkerSecretState({
  secretsUrl,
  settingsUrl,
  candidate,
  fetchImpl,
  sleepImpl,
  requireBetter,
  requireRelease,
}) {
  for (let attempt = 0; attempt <= CONFIRMATION_DELAYS_MS.length; attempt += 1) {
    const state = await readWorkerSecretState({
      secretsUrl,
      settingsUrl,
      candidate,
      fetchImpl,
      sleepImpl,
      operation: "worker-secret-confirmation",
    });
    try {
      const validation = validateRestrictedState(state, {
        requireBetter,
        requireRelease,
        allowPending: true,
      });
      return { ...state, ...validation };
    } catch (error) {
      if (!(error instanceof ConfirmationPending)) throw error;
      if (attempt === CONFIRMATION_DELAYS_MS.length) {
        throw new Error("Production Worker secret state did not converge after the accepted update.");
      }
      await sleepImpl(CONFIRMATION_DELAYS_MS[attempt]);
    }
  }
  throw new Error("Cloudflare confirmation retry state is invalid.");
}

export async function ensureCloudflareWorkerSecrets({
  accountId,
  workerName,
  releaseSmokeSecret,
  credential,
  fetchImpl = globalThis.fetch,
  sleepImpl = (delayMs) => new Promise((resolveSleep) => setTimeout(resolveSleep, delayMs)),
}) {
  const exactAccount = exactAccountId(accountId);
  const exactWorker = exactWorkerName(workerName);
  const exactReleaseSecret = exactReleaseSmokeSecret(releaseSmokeSecret);
  const exactCredential = {
    name: exactPrimaryCandidateName(credential?.name),
    token: safeToken(credential?.token),
  };
  if (typeof fetchImpl !== "function" || typeof sleepImpl !== "function") {
    throw new Error("Cloudflare Worker-secret dependencies are invalid.");
  }
  const workerBase = API_ROOT + "/accounts/" + encodeURIComponent(exactAccount)
    + "/workers/scripts/" + encodeURIComponent(exactWorker);
  const secretsUrl = workerBase + "/secrets";
  const settingsUrl = workerBase + "/settings";

  const initialSecrets = await listWorkerSecrets({
    secretsUrl,
    candidate: exactCredential,
    fetchImpl,
    sleepImpl,
    operation: "worker-secret-audit",
  });
  assertAllowedTypes(initialSecrets, "the Worker secret list");
  validateGooglePair({ secrets: initialSecrets, settings: initialSecrets }, { allowPending: false });
  const initialSettings = await listWorkerSettings({
    settingsUrl,
    candidate: exactCredential,
    fetchImpl,
    sleepImpl,
    operation: "worker-secret-settings-audit",
  });
  const initialValidation = validateRestrictedState({
    secrets: initialSecrets,
    settings: initialSettings,
  }, {
    requireBetter: false,
    requireRelease: false,
    allowPending: false,
  });

  let confirmedState;
  if (!initialValidation.betterPresent) {
    const generatedBetterAuthSecret = randomBytes(32).toString("base64url");
    await putWorkerSecret({
      secretsUrl,
      name: BETTER_AUTH_SECRET,
      text: generatedBetterAuthSecret,
      candidate: exactCredential,
      fetchImpl,
      sleepImpl,
    });
    confirmedState = await confirmWorkerSecretState({
      secretsUrl,
      settingsUrl,
      candidate: exactCredential,
      fetchImpl,
      sleepImpl,
      requireBetter: true,
      requireRelease: false,
    });
  }

  await putWorkerSecret({
    secretsUrl,
    name: RELEASE_SMOKE_SECRET,
    text: exactReleaseSecret,
    candidate: exactCredential,
    fetchImpl,
    sleepImpl,
  });
  confirmedState = await confirmWorkerSecretState({
    secretsUrl,
    settingsUrl,
    candidate: exactCredential,
    fetchImpl,
    sleepImpl,
    requireBetter: true,
    requireRelease: true,
  });

  const requiredSocialSecretNames = Object.values(REQUIRED_SOCIAL_SECRETS).flat();
  const requiredSecretsPresent = [
    "BETTER_AUTH_SECRET",
    "AZYLGO_RELEASE_SMOKE_SECRET",
    ...requiredSocialSecretNames,
  ];
  for (const name of requiredSecretsPresent) {
    if (
      confirmedState.secrets.get(name) !== "secret_text"
      || confirmedState.settings.get(name) !== "secret_text"
    ) {
      throw new Error("Production is missing required Worker secret " + name + ".");
    }
  }
  return {
    requiredSecretsPresent,
    socialProvidersConfigured: confirmedState.socialProvidersConfigured,
    unsupportedSocialSecretsAbsent: [...UNSUPPORTED_SOCIAL_SECRETS],
    legacyRollbackSecretsPreserved: LEGACY_ROLLBACK_SECRETS.filter((name) => (
      confirmedState.secrets.has(name)
    )),
    legacyRollbackSecretsRequired: false,
    workerSecretCredentialSource: exactCredential.name,
    sensitiveValuesRecorded: false,
  };
}

export async function main() {
  const evidence = await ensureCloudflareWorkerSecrets({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    workerName: process.env.CLOUDFLARE_WORKER_NAME,
    releaseSmokeSecret: process.env.AZYLGO_RELEASE_SMOKE_SECRET,
    credential: {
      name: process.env.CLOUDFLARE_DEPLOY_CREDENTIAL_SOURCE,
      token: process.env.CLOUDFLARE_API_TOKEN,
    },
  });
  const runnerTemp = String(process.env.RUNNER_TEMP || "").trim();
  if (!runnerTemp || /[\r\n\0]/.test(runnerTemp)) throw new Error("RUNNER_TEMP is invalid.");
  const evidenceDirectory = runnerTemp + "/azylgo-release-evidence";
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(
    evidenceDirectory + "/worker-secret-names.json",
    JSON.stringify(evidence, null, 2) + "\n",
    "utf8",
  );
  console.log(JSON.stringify({
    ok: true,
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

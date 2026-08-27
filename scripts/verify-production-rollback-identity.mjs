#!/usr/bin/env node

import { appendFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const PRODUCTION_HEALTH_URL = "https://azylgo.pl/healthz";

const BUILD_SHA_PATTERN = /^[a-f0-9]{40}$/;
const RELEASE_PATTERN = /^v[1-9]\d*(?:\.\d+){0,3}$/;
const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const INITIAL_ABSENCE_STATUSES = new Set([404, 410]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function normalizeBuildSha(value, label) {
  const buildSha = String(value ?? "").trim().toLowerCase();
  invariant(BUILD_SHA_PATTERN.test(buildSha), `${label} must be a full commit SHA.`);
  return buildSha;
}

function positiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, maximum);
}

async function readBoundedText(response, maxResponseBytes) {
  const contentLength = Number(response.headers.get("content-length") || 0);
  invariant(
    !Number.isFinite(contentLength) || contentLength <= maxResponseBytes,
    "Production health response exceeded the safe size limit.",
  );
  invariant(response.body, "Production health response body is missing.");

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      invariant(totalBytes <= maxResponseBytes, "Production health response exceeded the safe size limit.");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function validateHealthPayload(body, response, expectedBuildSha) {
  invariant(body && typeof body === "object" && !Array.isArray(body), "Production health payload is invalid.");
  invariant(
    Object.keys(body).sort().join(",") === "buildSha,release,service,status",
    "Production health payload shape is invalid.",
  );
  const buildSha = normalizeBuildSha(body.buildSha, "Production health build SHA");
  const release = String(body.release ?? "").trim();
  invariant(body.status === "ok", "Production health status is not ready.");
  invariant(body.service === "azylgo", "Production health service identity is invalid.");
  invariant(RELEASE_PATTERN.test(release), "Production health release identity is invalid.");
  invariant(
    response.headers.get("x-azylgo-build-sha") === buildSha,
    "Production health build SHA header is invalid.",
  );
  if (expectedBuildSha) {
    invariant(buildSha === expectedBuildSha, "Rollback did not restore the exact previous build SHA.");
  }
  return { buildSha, release };
}

export async function probeProductionBuildIdentity({
  fetchImpl = globalThis.fetch,
  expectedBuildSha,
  allowInitialAbsence = false,
  attempts = 1,
  delayMs = 0,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
} = {}) {
  invariant(typeof fetchImpl === "function", "A fetch implementation is required.");
  const normalizedExpectedBuildSha = expectedBuildSha
    ? normalizeBuildSha(expectedBuildSha, "Expected rollback build SHA")
    : undefined;
  const safeAttempts = positiveInteger(attempts, 1, 24);
  const safeDelayMs = Math.max(0, Math.min(Number(delayMs) || 0, 10_000));
  const safeTimeoutMs = positiveInteger(timeoutMs, DEFAULT_TIMEOUT_MS, 60_000);
  const safeMaxResponseBytes = positiveInteger(
    maxResponseBytes,
    DEFAULT_MAX_RESPONSE_BYTES,
    1024 * 1024,
  );
  let lastError;

  for (let attempt = 1; attempt <= safeAttempts; attempt += 1) {
    try {
      const response = await fetchImpl(PRODUCTION_HEALTH_URL, {
        method: "GET",
        redirect: "error",
        headers: {
          accept: "application/json",
          "cache-control": "no-cache, no-store",
          "user-agent": "AzylGo rollback identity verifier",
        },
        signal: AbortSignal.timeout(safeTimeoutMs),
      });

      if (allowInitialAbsence && INITIAL_ABSENCE_STATUSES.has(response.status)) {
        await response.body?.cancel().catch(() => {});
        return { state: "initial-absence", buildSha: null };
      }
      invariant(response.ok, `Production health identity returned HTTP ${response.status}.`);
      invariant(
        response.headers.get("content-type")?.toLowerCase().startsWith("application/json"),
        "Production health content type is invalid.",
      );
      const text = await readBoundedText(response, safeMaxResponseBytes);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error("Production health payload is not valid JSON.");
      }
      return { state: "captured", ...validateHealthPayload(body, response, normalizedExpectedBuildSha) };
    } catch (error) {
      lastError = error;
      if (attempt < safeAttempts && safeDelayMs > 0) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, safeDelayMs));
      }
    }
  }

  throw new Error(
    lastError instanceof Error
      ? lastError.message
      : "Production health identity probe failed.",
  );
}

export async function captureProductionRollbackBaseline({
  fetchImpl = globalThis.fetch,
  previousWorkerVersionPresent,
  newBuildSha,
  attempts = 3,
  delayMs = 2_000,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  invariant(
    typeof previousWorkerVersionPresent === "boolean",
    "Previous Worker version presence must be explicit.",
  );
  const normalizedNewBuildSha = normalizeBuildSha(newBuildSha, "New build SHA");
  const identity = await probeProductionBuildIdentity({
    fetchImpl,
    allowInitialAbsence: !previousWorkerVersionPresent,
    attempts,
    delayMs,
    timeoutMs,
  });
  if (previousWorkerVersionPresent) {
    invariant(identity.state === "captured", "The previous Worker has no exact rollback build identity.");
  } else {
    invariant(
      identity.state === "initial-absence",
      "Production apex reports an active build while Worker deployment history is empty.",
    );
  }

  return {
    schemaVersion: 1,
    kind: "azylgo-production-rollback-baseline",
    hostname: "azylgo.pl",
    path: "/healthz",
    state: identity.state,
    previousWorkerVersionPresent,
    buildSha: identity.buildSha,
    previousRelease: identity.release ?? null,
    newBuildSha: normalizedNewBuildSha,
    safetyBoundary: {
      method: "GET",
      redirectsFollowed: false,
      cookiesSent: false,
      responseBodyRecorded: false,
      secretsOrPiiRecorded: false,
    },
  };
}

export async function verifyProductionRollbackIdentity({
  fetchImpl = globalThis.fetch,
  previousBuildSha,
  newBuildSha,
  attempts = 18,
  delayMs = 5_000,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const normalizedPreviousBuildSha = normalizeBuildSha(previousBuildSha, "Previous build SHA");
  const normalizedNewBuildSha = normalizeBuildSha(newBuildSha, "New build SHA");
  invariant(
    normalizedPreviousBuildSha !== normalizedNewBuildSha,
    "Rollback baseline must differ from the new build SHA.",
  );
  const identity = await probeProductionBuildIdentity({
    fetchImpl,
    expectedBuildSha: normalizedPreviousBuildSha,
    attempts,
    delayMs,
    timeoutMs,
  });

  return {
    schemaVersion: 1,
    kind: "azylgo-production-rollback-verification",
    result: "pass",
    hostname: "azylgo.pl",
    path: "/healthz",
    restoredBuildSha: identity.buildSha,
    restoredRelease: identity.release,
    previousBuildSha: normalizedPreviousBuildSha,
    rejectedBuildSha: normalizedNewBuildSha,
    safetyBoundary: {
      method: "GET",
      redirectsFollowed: false,
      cookiesSent: false,
      responseBodyRecorded: false,
      secretsOrPiiRecorded: false,
    },
  };
}

async function writeEvidence(path, evidence) {
  invariant(path, "Rollback evidence path is required.");
  await writeFile(path, JSON.stringify(evidence, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(evidence));
}

export async function main(argv = process.argv.slice(2)) {
  const mode = argv[0];
  if (mode === "capture") {
    const presence = process.env.AZYLGO_PREVIOUS_WORKER_VERSION_PRESENT;
    invariant(presence === "true" || presence === "false", "Previous Worker presence is invalid.");
    const evidence = await captureProductionRollbackBaseline({
      previousWorkerVersionPresent: presence === "true",
      newBuildSha: process.env.GITHUB_SHA,
    });
    await writeEvidence(process.env.AZYLGO_ROLLBACK_BASELINE_EVIDENCE_PATH, evidence);
    invariant(process.env.GITHUB_OUTPUT, "GITHUB_OUTPUT is required.");
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `build_sha=${evidence.buildSha ?? ""}\ninitial_absence=${evidence.state === "initial-absence"}\n`,
      "utf8",
    );
    return;
  }
  if (mode === "verify") {
    const evidence = await verifyProductionRollbackIdentity({
      previousBuildSha: process.env.AZYLGO_PREVIOUS_BUILD_SHA,
      newBuildSha: process.env.AZYLGO_NEW_BUILD_SHA || process.env.GITHUB_SHA,
    });
    await writeEvidence(process.env.AZYLGO_ROLLBACK_VERIFICATION_EVIDENCE_PATH, evidence);
    return;
  }
  throw new Error("Usage: verify-production-rollback-identity.mjs <capture|verify>");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

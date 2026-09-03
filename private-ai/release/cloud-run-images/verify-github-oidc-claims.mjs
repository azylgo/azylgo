#!/usr/bin/env node

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const EXPECTED = Object.freeze({
  issuer: "https://token.actions.githubusercontent.com",
  repository: "azylgo/azylgo",
  repositoryId: "1319572211",
  repositoryOwner: "azylgo",
  repositoryOwnerId: "311873853",
  ref: "refs/heads/main",
  eventName: "workflow_dispatch",
});

const ALLOWED_ENVIRONMENTS = new Set([
  "private-ai-image-release-phase-a",
  "private-ai-image-release-phase-b",
  "private-ai-runtime-evidence-producer",
  "production",
]);

function fail(code) {
  throw new Error(code);
}

function exactArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || typeof value !== "string" || !value || values.has(key)) fail("USAGE");
    values.set(key, value);
  }
  if (values.size !== 3 || !values.has("--workload-identity-provider") || !values.has("--environment") || !values.has("--output")) {
    fail("USAGE");
  }
  return {
    workloadIdentityProvider: values.get("--workload-identity-provider"),
    environment: values.get("--environment"),
    output: values.get("--output"),
  };
}

function decodePayload(token) {
  if (typeof token !== "string" || token.length > 32_768) fail("GITHUB_OIDC_TOKEN_RESPONSE_INVALID");
  const segments = token.split(".");
  if (segments.length !== 3 || segments[1].length === 0) fail("GITHUB_OIDC_TOKEN_RESPONSE_INVALID");
  try {
    const payload = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("GITHUB_OIDC_TOKEN_RESPONSE_INVALID");
    return payload;
  } catch (error) {
    if (error?.message === "GITHUB_OIDC_TOKEN_RESPONSE_INVALID") throw error;
    fail("GITHUB_OIDC_TOKEN_RESPONSE_INVALID");
  }
}

function immutableSubject(environment) {
  return `repo:azylgo@${EXPECTED.repositoryOwnerId}/azylgo@${EXPECTED.repositoryId}:environment:${environment}`;
}

function audienceForProvider(workloadIdentityProvider) {
  if (!/^projects\/[1-9][0-9]{5,19}\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/.test(workloadIdentityProvider)) {
    fail("GITHUB_OIDC_WORKLOAD_IDENTITY_PROVIDER_INVALID");
  }
  return `https://iam.googleapis.com/${workloadIdentityProvider}`;
}

export function sanitizeAndVerifyClaims(payload, { workloadIdentityProvider, environment }) {
  if (!ALLOWED_ENVIRONMENTS.has(environment)) fail("GITHUB_OIDC_ENVIRONMENT_INVALID");
  const audience = audienceForProvider(workloadIdentityProvider);

  const evidence = {
    schema: "azylgo.github-oidc-claims.v1",
    issuer: payload.iss,
    audience: payload.aud,
    subject: payload.sub,
    repository: payload.repository,
    repositoryId: payload.repository_id,
    repositoryOwner: payload.repository_owner,
    repositoryOwnerId: payload.repository_owner_id,
    ref: payload.ref,
    environment: payload.environment,
    eventName: payload.event_name,
    runnerEnvironment: payload.runner_environment,
  };
  const expected = {
    issuer: EXPECTED.issuer,
    audience,
    subject: immutableSubject(environment),
    repository: EXPECTED.repository,
    repositoryId: EXPECTED.repositoryId,
    repositoryOwner: EXPECTED.repositoryOwner,
    repositoryOwnerId: EXPECTED.repositoryOwnerId,
    ref: EXPECTED.ref,
    environment,
    eventName: EXPECTED.eventName,
    runnerEnvironment: "github-hosted",
  };
  const mismatches = Object.keys(expected).filter((key) => evidence[key] !== expected[key]);
  return {
    ...evidence,
    result: mismatches.length === 0 ? "pass" : "blocked",
    mismatches,
    containsCredentialMaterial: false,
  };
}

export async function captureAndVerifyClaims({
  workloadIdentityProvider,
  environment,
  output,
  requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL,
  requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
  fetchImpl = fetch,
}) {
  if (typeof requestUrl !== "string" || typeof requestToken !== "string" || requestToken.length < 20) {
    fail("GITHUB_OIDC_REQUEST_CONTEXT_MISSING");
  }
  let endpoint;
  try {
    endpoint = new URL(requestUrl);
  } catch {
    fail("GITHUB_OIDC_REQUEST_URL_INVALID");
  }
  if (endpoint.protocol !== "https:" || !endpoint.hostname.endsWith(".actions.githubusercontent.com")) {
    fail("GITHUB_OIDC_REQUEST_URL_INVALID");
  }
  const audience = audienceForProvider(workloadIdentityProvider);
  endpoint.searchParams.set("audience", audience);

  const response = await fetchImpl(endpoint, {
    method: "GET",
    headers: { authorization: `bearer ${requestToken}` },
    redirect: "error",
  });
  if (!response?.ok) fail(`GITHUB_OIDC_REQUEST_FAILED_${response?.status ?? "UNKNOWN"}`);
  let body;
  try {
    body = await response.json();
  } catch {
    fail("GITHUB_OIDC_TOKEN_RESPONSE_INVALID");
  }
  const evidence = sanitizeAndVerifyClaims(decodePayload(body?.value), { workloadIdentityProvider, environment });
  await mkdir(dirname(resolve(output)), { recursive: true, mode: 0o700 });
  await writeFile(output, JSON.stringify(evidence, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
  if (evidence.result !== "pass") fail(`GITHUB_OIDC_CLAIMS_MISMATCH:${evidence.mismatches.join(",")}`);
  return evidence;
}

if (pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const options = exactArgs(process.argv.slice(2));
  await captureAndVerifyClaims(options);
  process.stdout.write("GITHUB_OIDC_CLAIMS_VERIFIED\n");
}

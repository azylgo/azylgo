import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  captureAndVerifyClaims,
  sanitizeAndVerifyClaims,
} from "../private-ai/release/cloud-run-images/verify-github-oidc-claims.mjs";

const workloadIdentityProvider = "projects/291639796625/locations/global/workloadIdentityPools/azylgo-github-main/providers/azylgo-github-main";
const audience = `https://iam.googleapis.com/${workloadIdentityProvider}`;
const environment = "private-ai-image-release-phase-a";
const claims = {
  iss: "https://token.actions.githubusercontent.com",
  aud: audience,
  sub: "repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-a",
  repository: "azylgo/azylgo",
  repository_id: "1319572211",
  repository_owner: "azylgo",
  repository_owner_id: "311873853",
  ref: "refs/heads/main",
  environment,
  event_name: "workflow_dispatch",
  runner_environment: "github-hosted",
  jti: "must-not-be-preserved",
  actor: "must-not-be-preserved",
};

function token(payload) {
  return [
    Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "not-a-real-signature",
  ].join(".");
}

test("immutable GitHub OIDC verifier accepts only exact repository IDs and protected environment", () => {
  const evidence = sanitizeAndVerifyClaims(claims, { workloadIdentityProvider, environment });
  assert.equal(evidence.result, "pass");
  assert.equal(evidence.containsCredentialMaterial, false);
  assert.equal(evidence.subject, claims.sub);
  assert.equal("jti" in evidence, false);
  assert.equal("actor" in evidence, false);

  const legacy = sanitizeAndVerifyClaims({
    ...claims,
    sub: "repo:azylgo/azylgo:environment:private-ai-image-release-phase-a",
  }, { workloadIdentityProvider, environment });
  assert.equal(legacy.result, "blocked");
  assert.deepEqual(legacy.mismatches, ["subject"]);

  const wrongOwnerId = sanitizeAndVerifyClaims({ ...claims, repository_owner_id: "1" }, { workloadIdentityProvider, environment });
  assert.equal(wrongOwnerId.result, "blocked");
  assert.deepEqual(wrongOwnerId.mismatches, ["repositoryOwnerId"]);
});

test("immutable GitHub OIDC verifier accepts the dedicated Gate-A producer environment", () => {
  const producerEnvironment = "private-ai-runtime-evidence-producer";
  const producerClaims = {
    ...claims,
    environment: producerEnvironment,
    sub: `repo:azylgo@311873853/azylgo@1319572211:environment:${producerEnvironment}`,
  };
  const evidence = sanitizeAndVerifyClaims(producerClaims, {
    workloadIdentityProvider,
    environment: producerEnvironment,
  });
  assert.equal(evidence.result, "pass");
  assert.equal(evidence.environment, producerEnvironment);
});

test("claim capture sends the bearer token only as a request header and writes sanitized evidence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-oidc-claims-"));
  const output = join(directory, "claims.json");
  const requestToken = "github-request-token-that-must-never-be-written";
  const rawToken = token(claims);
  try {
    const evidence = await captureAndVerifyClaims({
      workloadIdentityProvider,
      environment,
      output,
      requestUrl: "https://pipelines.actions.githubusercontent.com/example?api-version=1",
      requestToken,
      fetchImpl: async (url, init) => {
        assert.equal(url.searchParams.get("audience"), audience);
        assert.equal(init.headers.authorization, `bearer ${requestToken}`);
        return { ok: true, status: 200, json: async () => ({ value: rawToken }) };
      },
    });
    assert.equal(evidence.result, "pass");
    const serialized = await readFile(output, "utf8");
    assert.doesNotMatch(serialized, new RegExp(requestToken));
    assert.doesNotMatch(serialized, new RegExp(rawToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(serialized, /must-not-be-preserved/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("claim capture persists a content-free mismatch before failing closed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-oidc-mismatch-"));
  const output = join(directory, "claims.json");
  try {
    await assert.rejects(captureAndVerifyClaims({
      workloadIdentityProvider,
      environment,
      output,
      requestUrl: "https://vstoken.actions.githubusercontent.com/example?api-version=1",
      requestToken: "github-request-token-that-must-never-be-written",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ value: token({ ...claims, ref: "refs/heads/not-main" }) }),
      }),
    }), /GITHUB_OIDC_CLAIMS_MISMATCH:ref/);
    const evidence = JSON.parse(await readFile(output, "utf8"));
    assert.equal(evidence.result, "blocked");
    assert.deepEqual(evidence.mismatches, ["ref"]);
    assert.equal(evidence.containsCredentialMaterial, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("image release checks immutable claims before either Google auth action", async () => {
  const workflow = await readFile(new URL("../.github/workflows/private-ai-cloud-run-images.yml", import.meta.url), "utf8");
  const phaseA = workflow.slice(workflow.indexOf("  phase_a:"), workflow.indexOf("  confirm_phase_b:"));
  const phaseB = workflow.slice(workflow.indexOf("  phase_b:"));
  for (const [job, expectedEnvironment, evidencePath] of [
    [phaseA, "private-ai-image-release-phase-a", "cloud-build-control-evidence/github-oidc-claims.json"],
    [phaseB, "private-ai-image-release-phase-b", "phase-b-control-evidence/github-oidc-claims.json"],
  ]) {
    const verifier = job.indexOf("verify-github-oidc-claims.mjs");
    const auth = job.indexOf("google-github-actions/auth@");
    assert.ok(verifier >= 0 && verifier < auth);
    assert.match(job, new RegExp(`--environment "${expectedEnvironment}"`));
    assert.ok(job.includes(`--output ${evidencePath}`));
  }
});

test("CLI maps the exact kebab-case workflow arguments before requesting GitHub OIDC", () => {
  const script = fileURLToPath(new URL("../private-ai/release/cloud-run-images/verify-github-oidc-claims.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [
    script,
    "--workload-identity-provider", workloadIdentityProvider,
    "--environment", environment,
    "--output", join(tmpdir(), "must-not-be-created-without-oidc-context.json"),
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      ACTIONS_ID_TOKEN_REQUEST_URL: "",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "",
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /GITHUB_OIDC_REQUEST_CONTEXT_MISSING/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /GITHUB_OIDC_WORKLOAD_IDENTITY_PROVIDER_INVALID/);
});

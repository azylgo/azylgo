import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const proofRoot = new URL("../private-ai/infra/gcp/cloud-run-proof/", import.meta.url);

async function text(name) {
  return readFile(new URL(name, proofRoot), "utf8");
}

test("Cloud Run GPU proof image and runtime are immutable, synthetic and endpoint-free", async () => {
  const [dockerfile, probe, ignore] = await Promise.all([
    text("Dockerfile"),
    text("cloud_run_gpu_proof.py"),
    text(".gcloudignore"),
  ]);

  const baseDigest = "sha256:f2309d913a07da49ea20b2a694703f4cfcb5ad8e7437ec0f26145479ac01e002";
  assert.match(dockerfile, new RegExp(`FROM vllm/vllm-openai@${baseDigest}`));
  assert.doesNotMatch(dockerfile, /apt-get|pip install|curl|wget/i);
  assert.match(probe, /MODEL_ID = "openai\/gpt-oss-20b"/);
  assert.match(probe, /MODEL_REVISION = "6cee5e81ee83917806bbde320786a8fb61efebee"/);
  assert.ok(probe.includes(baseDigest));
  assert.match(probe, /GLOBAL_DEADLINE_SECONDS = 1_680/);
  assert.match(probe, /"--host",\s*HOST/);
  assert.match(probe, /HOST = "127\.0\.0\.1"/);
  assert.match(probe, /"--disable-log-requests"/);
  assert.match(probe, /"response_format"[\s\S]*"json_schema"/);
  assert.match(probe, /SYNTHETIC_EXPECTED = \{"language": "pl", "ok": True\}/);
  assert.match(probe, /AZYLGO_CLOUD_RUN_GPU_PROOF/);
  assert.match(probe, /peakVramMiB/);
  assert.match(probe, /structuredJsonValidated/);
  assert.doesNotMatch(probe, /Flask|FastAPI|serve_forever|0\.0\.0\.0|api\.openai\.com|OPENAI_API_KEY|HF_TOKEN/i);
  assert.doesNotMatch(probe, /dossier|documentText|inputDigest|jobId/i);
  assert.equal(ignore, "*\n!Dockerfile\n!cloud_run_gpu_proof.py\n");
  assert.doesNotMatch(ignore, /#!include|\.gitignore/);
});

test("one-shot orchestrator has one paid execution, zero retry and verified cleanup", async () => {
  const script = await text("run-one-shot-proof.ps1");

  assert.match(script, /ProjectId = "azylgo-private-ai-20260831"/);
  assert.match(script, /Region = "europe-west4"/);
  assert.match(script, /PAID_PROOF_ALREADY_EXECUTED/);
  assert.equal((script.match(/"run", "jobs", "execute"/g) || []).length, 1);
  for (const fixed of [
    /"--gpu", "1"/,
    /"--gpu-type", "nvidia-l4"/,
    /"--cpu", "8"/,
    /"--memory", "32Gi"/,
    /"--tasks", "1"/,
    /"--parallelism", "1"/,
    /"--max-retries", "0"/,
    /"--task-timeout", "30m"/,
    /"--no-gpu-zonal-redundancy"/,
  ]) {
    assert.match(script, fixed);
  }
  assert.match(script, /finally \{/);
  assert.match(script, /"run", "jobs", "delete"/);
  assert.match(script, /"artifacts", "repositories", "delete"/);
  assert.match(script, /"iam", "service-accounts", "delete"/);
  assert.match(script, /zeroProofResourcesVerified/);
  assert.match(script, /serviceAbsent/);
  assert.doesNotMatch(script, /--allow-unauthenticated|run services deploy|run deploy/);
});

test("production bridge uses a stable internal HTTPS load balancer and stays gated", async () => {
  const readme = await text("README.md");
  assert.match(readme, /Cloud Run GPU \*\*Job\*\*, not a service/);
  assert.match(readme, /candidate-disabled/);
  assert.match(readme, /regional serverless NEG/);
  assert.match(readme, /regional internal HTTPS[\s\S]*reserved RFC1918[\s\S]*port 8443/);
  assert.match(readme, /private-ai-origin\.azylgo\.pl/);
  assert.match(readme, /verify_full/);
  assert.match(readme, /disable its default `run\.app` URL/);
  assert.match(readme, /HMAC[\s\S]*replay/);
  assert.match(readme, /does not prove the production no-egress boundary/);
});

test("measured compatibility evidence is content-free, hashed and cannot activate production", async () => {
  const [evidenceBytes, manifestBytes, cloudflareBytes] = await Promise.all([
    readFile(new URL("evidence.2026-09-01.json", proofRoot)),
    readFile(new URL("../private-ai/model-manifest.candidate.json", import.meta.url)),
    readFile(new URL("../infra/cloudflare/private-ai-model-manifest.json", import.meta.url)),
  ]);
  const evidence = JSON.parse(evidenceBytes);
  const manifest = JSON.parse(manifestBytes);
  const cloudflare = JSON.parse(cloudflareBytes);
  const digest = createHash("sha256").update(evidenceBytes).digest("hex");

  assert.equal(digest, "b91abae409833432d07db67689194c14b93a13e487eeb341b7a738ae6d6846d6");
  assert.equal(evidence.candidateStatus, "compatibility-passed-production-disabled");
  assert.equal(evidence.execution.status, "passed");
  assert.equal(evidence.execution.maxRetries, 0);
  assert.equal(evidence.model.artifactTreeSha256, null);
  assert.equal(evidence.measurements.gpuName, "NVIDIA L4");
  assert.equal(evidence.measurements.totalVramMiB, 23034);
  assert.equal(evidence.measurements.peakVramMiB, 19276);
  assert.equal(evidence.measurements.structuredJsonValidated, true);
  assert.deepEqual(evidence.cleanup, {
    proofJobs: 0,
    proofServices: 0,
    proofRepositories: 0,
    proofServiceAccounts: 0,
  });

  assert.equal(manifest.status, "candidate-disabled");
  assert.equal(manifest.activation.allowed, false);
  assert.equal(manifest.deploymentProfile.profileId, "gcp-cloud-run-europe-west4-split-l4-v1");
  assert.equal(manifest.deploymentProfile.ingress, "internal");
  assert.equal(manifest.deploymentProfile.defaultUrlEnabled, false);
  assert.equal(manifest.deploymentProfile.maximumInstances, 1);
  assert.equal(manifest.deploymentProfile.containerConcurrency, 1);
  assert.equal(manifest.deploymentProfile.evidenceDigest, digest);
  assert.equal(manifest.deploymentProfile.compatibilityProof.evidenceSha256, digest);
  assert.equal(cloudflare.runtime.state, "not-provisioned");
  assert.equal(cloudflare.deploymentReady, false);
  assert.equal(cloudflare.runtime.computeCandidate.compatibilityEvidenceSha256, digest);

  const serialized = evidenceBytes.toString("utf8");
  assert.doesNotMatch(serialized, /dossier|documentText|inputDigest|jobId|prompt|responseText|apiKey|token/i);
});

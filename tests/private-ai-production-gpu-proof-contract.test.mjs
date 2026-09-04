import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const repository = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, repository), "utf8");

test("signed GPU supervisor has an isolated candidate-disabled one-shot proof mode", async () => {
  const [supervisor, proof, dockerfile, harmony, harmonyBytes] = await Promise.all([
    read("private-ai/runtime/gpu-supervisor/supervisor.py"),
    read("private-ai/runtime/gpu-supervisor/one_shot_proof.py"),
    read("private-ai/runtime/gpu-supervisor.Dockerfile"),
    read("private-ai/runtime/gpu-supervisor/harmony_vocab.py"),
    readFile(new URL("private-ai/runtime/gpu-supervisor/o200k_base.tiktoken", repository)),
  ]);

  assert.match(dockerfile, /COPY --chown=10001:10001 gpu-supervisor\/one_shot_proof\.py \/opt\/azylgo\/gpu_one_shot_proof\.py/);
  assert.match(dockerfile, /COPY --chown=0:0 --chmod=0444 gpu-supervisor\/harmony_vocab\.py \/opt\/azylgo\/harmony_vocab\.py/);
  assert.match(dockerfile, /COPY --chown=0:0 --chmod=0444 gpu-supervisor\/o200k_base\.tiktoken \/opt\/azylgo\/tiktoken-encodings\/o200k_base\.tiktoken/);
  assert.equal(harmonyBytes.length, 3_613_922);
  assert.equal(createHash("sha256").update(harmonyBytes).digest("hex"), "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d");
  assert.match(harmony, /HARMONY_VOCAB_SIZE_BYTES = 3_613_922/);
  assert.match(harmony, /HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d"/);
  assert.match(harmony, /base\.lstat\(\)[\s\S]*encoding\.lstat\(\)/);
  assert.match(harmony, /encoding_details\.st_size != HARMONY_VOCAB_SIZE_BYTES/);
  assert.match(harmony, /digest\.hexdigest\(\) != HARMONY_VOCAB_SHA256/);
  assert.doesNotMatch(harmony, /https?:\/\//);
  assert.match(supervisor, /arguments == \["--one-shot-proof"\][\s\S]*from gpu_one_shot_proof import proof_cli/);
  assert.match(supervisor, /tiktoken_encodings_base = verified_harmony_encoding_base\(\)[\s\S]*"TIKTOKEN_ENCODINGS_BASE": str\(tiktoken_encodings_base\)/);
  assert.match(supervisor, /if arguments:[\s\S]*ARGUMENT_NOT_ALLOWED/);
  assert.match(supervisor, /def run_serving_mode\(\)[\s\S]*INTERNAL_TOKEN = read_internal_token\(\)/);
  assert.match(supervisor, /manifest\.get\("status"\) != "production-active"/);
  assert.match(supervisor, /Server\(\(HOST, PORT\), Handler\)\.serve_forever\(\)/);

  assert.match(proof, /manifest\.get\("status"\) != "candidate-disabled"/);
  assert.match(proof, /activation\.get\("allowed"\) is not False/);
  assert.match(proof, /"servingAllowed": False/);
  assert.match(proof, /"activation": \{"allowed": False\}/);
  assert.match(proof, /PROOF_MODE_TOKEN_FORBIDDEN/);
  assert.match(proof, /verify_artifact_lock\(configuration\.artifact_path, primary\)/);
  assert.match(proof, /lock\.get\("artifactId"\) != configuration\.artifact_id/);
  assert.match(proof, /IMAGE_REFERENCE = re\.compile[\s\S]*gpu-supervisor@sha256/);
  assert.match(proof, /AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT/);
  assert.match(proof, /AZYLGO_GPU_PROOF_BUILD_SET_SHA256/);
  assert.match(proof, /AZYLGO_GPU_PROOF_SIGNATURE_BUNDLE_SHA256/);
  assert.match(proof, /AZYLGO_GPU_PROOF_SIGNER_PUBLIC_KEY_SHA256/);
  assert.match(proof, /"response_format"[\s\S]*"json_schema"/);
  assert.match(proof, /"--disable-log-requests"/);
  assert.match(proof, /tiktoken_encodings_base = verified_harmony_encoding_base\(\)[\s\S]*"TIKTOKEN_ENCODINGS_BASE": str\(tiktoken_encodings_base\)/);
  assert.match(proof, /except HarmonyVocabError as error:[\s\S]*raise ProofFailure\(error\.code\)/);
  assert.match(proof, /"--host",[\s\n]*CHILD_HOST/);
  assert.match(proof, /CHILD_HOST = "127\.0\.0\.1"/);
  assert.match(proof, /"ifGenerationMatch": "0"/);
  assert.match(proof, /metadata\.google\.internal/);
  assert.match(proof, /storage\.googleapis\.com\/upload\/storage\/v1/);
  assert.doesNotMatch(proof, /ThreadingHTTPServer|serve_forever|AZYLGO_INTERNAL_TOKEN_PATH.*read_text/);
  assert.doesNotMatch(proof, /documentText|responseText|promptText|apiKey/i);
});

test("Terraform provisions but never executes one protected no-retry L4 proof Job", async () => {
  const [job, bootstrap, preflight, outputs] = await Promise.all([
    read("private-ai/infra/gcp-cloud-run/gpu-proof-job.tf"),
    read("private-ai/infra/gcp-cloud-run/image-release-bootstrap.tf"),
    read("private-ai/infra/gcp-cloud-run/preflight-job.tf"),
    read("private-ai/infra/gcp-cloud-run/outputs.tf"),
  ]);

  assert.match(job, /resource "google_cloud_run_v2_job" "production_gpu_proof"/);
  assert.match(job, /name\s+=\s+"azylgo-private-ai-production-gpu-proof"/);
  assert.match(job, /deletion_protection\s+=\s+true/);
  assert.match(job, /parallelism\s+=\s+1/);
  assert.match(job, /task_count\s+=\s+1/);
  assert.match(job, /max_retries\s+=\s+0/);
  assert.match(job, /timeout\s+=\s+"1800s"/);
  assert.match(job, /gpu_zonal_redundancy_disabled\s+=\s+true/);
  assert.match(job, /accelerator\s+=\s+"nvidia-l4"/);
  assert.match(job, /name\s+=\s+"gpu-proof"/);
  assert.match(job, /args\s+=\s+\["--one-shot-proof"\]/);
  assert.match(job, /cpu\s+=\s+"8"/);
  assert.match(job, /memory\s+=\s+"32Gi"/);
  assert.match(job, /"nvidia\.com\/gpu"\s+=\s+"1"/);
  assert.match(job, /name = "model-artifacts"[\s\S]*?read_only\s+=\s+true/);
  assert.match(job, /name = "release-inputs"[\s\S]*?read_only\s+=\s+true/);
  assert.match(job, /egress\s+=\s+"ALL_TRAFFIC"[\s\S]*?tags\s+=\s+\["azylgo-ai-runtime"\]/);
  assert.match(job, /"azylgo\.pl\/private-ai-policy-sha256"\s+=\s+local\.production_gpu_proof_job_policy_sha256/);
  assert.match(job, /evidencePrecondition\s+=\s+"ifGenerationMatch=0"/);
  assert.match(job, /ignore_changes[\s\S]*?client,[\s\S]*?client_version,[\s\S]*?containers\[0\]\.image[\s\S]*?containers\[0\]\.args[\s\S]*?containers\[0\]\.env/);
  assert.equal((job.match(/roles\/run\.developer/g) || []).length, 1);
  assert.equal((job.match(/roles\/run\.invoker/g) || []).length, 1);
  assert.doesNotMatch(job, /execution_token|google_cloud_run_v2_job_execution|run jobs execute|allUsers|secret_key_ref/i);

  assert.match(bootstrap, /resource "google_service_account" "phase_b_orchestrator"/);
  assert.match(bootstrap, /resource "google_service_account" "production_gpu_proof"/);
  assert.match(bootstrap, /resource "google_service_account_iam_member" "github_phase_b_wif"/);
  assert.match(bootstrap, /phase_b_acts_as_gpu_proof/);
  assert.match(bootstrap, /gpu_proof_model_reader[\s\S]*roles\/storage\.objectViewer/);
  assert.match(bootstrap, /gpu_proof_evidence_creator[\s\S]*roles\/storage\.objectCreator/);
  assert.match(bootstrap, /phase_b_evidence_creator[\s\S]*roles\/storage\.objectCreator/);
  assert.match(preflight, /member\s+=\s+"serviceAccount:\$\{google_service_account\.phase_b_orchestrator\[0\]\.email\}"/);
  assert.doesNotMatch(preflight, /google_service_account\.image_builder/);
  assert.match(outputs, /phaseBOrchestratorServiceAccount/);
  assert.match(outputs, /productionGpuProofJob/);
  assert.match(outputs, /productionGpuProofServiceAccount/);
  assert.match(outputs, /productionGpuProofJobPolicySha256/);
});

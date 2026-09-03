import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const ROOT = new URL("../private-ai/infra/gcp-cloud-run/", import.meta.url);
const PROBE_SOURCE = new URL("../private-ai/runtime/src/runtime-evidence-probe.mjs", import.meta.url);
const PROBE_TEST = new URL("./private-ai-runtime-evidence-probe.test.mjs", import.meta.url);

async function source(name) {
  return readFile(new URL(name, ROOT), "utf8");
}

function hclBlock(value, header) {
  const start = value.indexOf(header);
  assert.notEqual(start, -1, `missing HCL block: ${header}`);
  const opening = value.indexOf("{", start + header.length);
  assert.notEqual(opening, -1, `missing HCL opening brace: ${header}`);
  let depth = 0;
  for (let index = opening; index < value.length; index += 1) {
    if (value[index] === "{") depth += 1;
    else if (value[index] === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(start, index + 1);
    }
  }
  assert.fail(`unterminated HCL block: ${header}`);
}

test("runtime evidence is a dedicated Gate-A-only one-shot Job", async () => {
  const job = await source("runtime-evidence-job.tf");
  assert.match(job, /runtime_evidence_job_policy\s*=\s*local\.runtime_count == 1 \? \{/);
  assert.match(job,
    /runtime_evidence_job_policy_sha256\s*=\s*local\.runtime_count == 1 \? sha256\(jsonencode\(local\.runtime_evidence_job_policy\)\) : null/);
  assert.match(job, /resource "google_service_account" "runtime_evidence" \{\s*count = local\.runtime_count/);
  assert.match(job, /resource "google_cloud_run_v2_job" "runtime_evidence" \{\s*count = local\.runtime_count/);
  assert.doesNotMatch(job, /traffic_count|cloudflare_connector|cloudflared/);
  assert.match(job, /deletion_protection = true/);
  assert.ok((job.match(/prevent_destroy = true/g) ?? []).length >= 5);
  assert.match(job, /parallelism = 1\s*task_count\s+= 1/);
  assert.match(job, /timeout\s+= "2700s"\s*max_retries\s+= 0/);
  const container = hclBlock(job, "containers");
  assert.match(container, /image\s+= var\.images\.gateway_runtime/);
  assert.match(container, /command\s+= \["node"\]/);
  assert.match(container, /args\s+= \["src\/runtime-evidence-probe\.mjs"\]/);
  assert.doesNotMatch(job, /requiredExecutionOverrides|required-execution-overrides|runWithOverrides|jobsExecutorWithOverrides/);
  const policy = hclBlock(job, "runtime_evidence_job_policy =");
  const execution = hclBlock(policy, "execution =");
  const runtime = hclBlock(policy, "runtime =");
  const network = hclBlock(policy, "network =");
  const inputs = hclBlock(policy, "inputs =");
  const output = hclBlock(policy, "output =");
  const state = hclBlock(policy, "state =");
  const authority = hclBlock(policy, "authority =");
  const launchBucketSecurity = hclBlock(policy, "launchBucketSecurity =");
  assert.match(policy, /projectId\s+= var\.project_id/);
  assert.match(policy, /region\s+= local\.region/);
  assert.match(policy, /jobName\s+= local\.runtime_evidence_job_name/);
  assert.match(policy, /serviceAccount = local\.runtime_evidence_service_account_email/);
  assert.match(execution, /taskCount\s+= 1/);
  assert.match(execution, /parallelism\s+= 1/);
  assert.match(execution, /maxRetries\s+= 0/);
  assert.match(execution, /externalTimeoutSeconds\s+= 2700/);
  assert.match(execution, /internalDeadlineSeconds\s+= 2400/);
  assert.match(execution, /executionOverridesAllowed = false/);
  assert.match(runtime, /image\s+= var\.images\.gateway_runtime/);
  assert.match(runtime, /command\s+= \["node"\]/);
  assert.match(runtime, /args\s+= \["src\/runtime-evidence-probe\.mjs"\]/);
  assert.match(runtime, /executionEnvironment = "EXECUTION_ENVIRONMENT_GEN2"/);
  assert.match(runtime, /cpu\s+= "1"/);
  assert.match(runtime, /memory\s+= "1Gi"/);
  assert.match(network, /directVpcEgress = "ALL_TRAFFIC"/);
  assert.match(network, /network\s+= google_compute_network\.runtime\[0\]\.name/);
  assert.match(network, /subnetwork\s+= google_compute_subnetwork\.runtime\[0\]\.name/);
  assert.match(network, /tags\s+= \["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"\]/);
  assert.match(network, /privateOrigin\s+= "https:\/\/\$\{local\.origin_hostname\}:8443"/);
  assert.match(network, /gatewayService\s+= google_cloud_run_v2_service\.gateway\[0\]\.name/);
  const privateOriginEgress = hclBlock(network, "privateOriginEgress =");
  assert.match(privateOriginEgress, /address\s+= google_compute_address\.origin\[0\]\.address/);
  assert.match(privateOriginEgress, /port\s+= 8443/);
  assert.match(privateOriginEgress, /protocol\s+= "tcp"/);
  assert.match(privateOriginEgress, /priority\s+= 705/);
  const restrictedGoogleApis = hclBlock(network, "restrictedGoogleApis =");
  assert.match(restrictedGoogleApis, /dnsTarget\s+= "restricted\.googleapis\.com"/);
  assert.match(restrictedGoogleApis, /destinationRange = "199\.36\.153\.4\/30"/);
  assert.match(restrictedGoogleApis, /priority\s+= 700/);
  assert.match(restrictedGoogleApis, /targetTag\s+= "azylgo-ai-runtime"/);
  assert.match(restrictedGoogleApis, /protocol\s+= "tcp"/);
  assert.match(restrictedGoogleApis, /port\s+= 443/);
  const defaultDeny = hclBlock(network, "defaultDeny =");
  assert.match(defaultDeny, /destinationRange = "0\.0\.0\.0\/0"/);
  assert.match(defaultDeny, /priority\s+= 1000/);
  assert.match(defaultDeny, /targetTag\s+= "azylgo-ai-runtime"/);
  assert.match(defaultDeny, /protocol\s+= "all"/);
  assert.match(inputs, /candidateManifestBucket = var\.runtime_manifest_bucket_name/);
  assert.match(inputs, /candidateManifestObject = var\.runtime_manifest_object_path/);
  assert.match(inputs, /candidateManifestSha\s+= var\.runtime_evidence_candidate_manifest_sha256/);
  assert.match(inputs, /candidateProfileBucket\s+= var\.runtime_manifest_bucket_name/);
  assert.match(inputs, /candidateProfileObject\s+= var\.runtime_evidence_profile_object_path/);
  assert.match(inputs, /candidateProfileSha\s+= var\.runtime_evidence_candidate_profile_sha256/);
  assert.match(inputs, /launchDescriptorBucket\s+= local\.runtime_evidence_launch_bucket_name/);
  assert.match(inputs, /launchDescriptorObject\s+= local\.runtime_evidence_launch_object_name/);
  assert.match(inputs, /phaseBEvidenceObject\s+= var\.phase_b_evidence_object/);
  assert.match(inputs, /phaseBEvidenceSha256\s+= var\.phase_b_evidence_sha256/);
  assert.match(inputs, /hmacSecretId\s+= var\.secret_versions\.tunnel_hmac\.secret_id/);
  assert.match(inputs, /hmacSecretVersion\s+= var\.secret_versions\.tunnel_hmac\.version/);
  assert.match(inputs, /hmacSecretPath\s+= "\/runtime-secrets\/tunnel_hmac_secret"/);
  assert.match(inputs, /hmacSecretFileMode\s+= 256/);
  assert.match(output, /releaseEvidenceBucket = local\.release_evidence_bucket_name/);
  assert.match(output, /object\s+= local\.runtime_evidence_output_object/);
  assert.match(state, /bucket\s+= var\.state_bucket_name/);
  assert.match(state, /prefix\s+= local\.runtime_evidence_state_prefix/);
  assert.match(authority, /active\s+= local\.runtime_evidence_authority_count == 1/);
  assert.match(authority, /revokedWhenActivated\s+= true/);
  assert.match(authority, /callerServiceAccount\s+= google_service_account\.phase_b_orchestrator\[0\]\.email/);
  assert.match(authority, /callerRole\s+= "roles\/run\.invoker"/);
  assert.match(authority, /monitoringPermissions\s+= \["monitoring\.timeSeries\.list"\]/);
  assert.match(authority, /exactInputPermissions\s+= \["storage\.objects\.get"\]/);
  assert.match(authority, /exactOutputPermissions\s+= \["storage\.objects\.create", "storage\.objects\.get"\]/);
  assert.match(authority, /syntheticCasPermissions = \["storage\.objects\.create", "storage\.objects\.get", "storage\.objects\.delete"\]/);
  assert.match(authority, /hmacSecretRole\s+= "roles\/secretmanager\.secretAccessor"/);
  assert.match(launchBucketSecurity, /location\s+= local\.region/);
  assert.match(launchBucketSecurity, /storageClass\s+= "STANDARD"/);
  assert.match(launchBucketSecurity, /forceDestroy\s+= false/);
  assert.match(launchBucketSecurity, /uniformBucketAccess\s+= true/);
  assert.match(launchBucketSecurity, /publicAccessPrevention\s+= "enforced"/);
  assert.match(launchBucketSecurity, /defaultKmsKey\s+= google_kms_crypto_key\.runtime_state\[0\]\.id/);
  assert.match(launchBucketSecurity, /versioning\s+= true/);
  assert.match(launchBucketSecurity, /softDeleteSeconds\s+= 604800/);
  assert.match(launchBucketSecurity, /retentionPeriodSeconds = 2592000/);
  assert.match(launchBucketSecurity, /workloadWriterGranted\s+= false/);
});

test("runtime evidence policy is lazy for the zero-count baseline and exact for a candidate", async () => {
  const job = await source("runtime-evidence-job.tf");
  const policy = hclBlock(job, "runtime_evidence_job_policy = local.runtime_count == 1 ?");
  assert.match(job, /runtime_evidence_job_policy\s*=\s*local\.runtime_count == 1 \? \{[\s\S]*?\}\s*: null/);
  assert.match(policy, /gatewayService\s+= google_cloud_run_v2_service\.gateway\[0\]\.name/);
  assert.match(policy, /address\s+= google_compute_address\.origin\[0\]\.address/);
  assert.match(job, /resource "google_cloud_run_v2_job" "runtime_evidence" \{\s*count = local\.runtime_count/);
  assert.match(job, /resource "google_compute_firewall" "runtime_evidence_private_origin" \{\s*count = local\.runtime_evidence_authority_count/);
});

test("runtime evidence uses the existing deny-egress VPC and an exact private-origin exception", async () => {
  const [job, network] = await Promise.all([source("runtime-evidence-job.tf"), source("network.tf")]);
  const firewall = hclBlock(job, 'resource "google_compute_firewall" "runtime_evidence_private_origin"');
  assert.match(job, /egress = "ALL_TRAFFIC"/);
  assert.match(job, /tags\s+= \["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"\]/);
  assert.match(firewall, /count\s+= local\.runtime_evidence_authority_count/);
  assert.match(firewall, /direction\s+= "EGRESS"/);
  assert.match(firewall, /priority\s+= 705/);
  assert.match(firewall, /destination_ranges = \["\$\{google_compute_address\.origin\[0\]\.address\}\/32"\]/);
  assert.match(firewall, /target_tags\s+= \["azylgo-ai-runtime-evidence"\]/);
  assert.match(firewall, /allow \{\s*protocol = "tcp"\s*ports\s+= \["8443"\]/);
  assert.match(network, /resource "google_compute_firewall" "runtime_restricted_googleapis"[\s\S]*?destination_ranges = \["199\.36\.153\.4\/30"\][\s\S]*?target_tags\s+= \["azylgo-ai-runtime"\]/);
  assert.match(network, /resource "google_compute_firewall" "runtime_deny_other_egress"[\s\S]*?priority\s+= 1000[\s\S]*?destination_ranges = \["0\.0\.0\.0\/0"\][\s\S]*?target_tags\s+= \["azylgo-ai-runtime"\][\s\S]*?deny \{\s*protocol = "all"/);
  assert.doesNotMatch(job, /INGRESS_TRAFFIC_ALL|min_instance|uri\s*=|traffic/);
});

test("runtime evidence secret, manifest, profile and release pins are file- and digest-bound", async () => {
  const [job, variables, locals] = await Promise.all([
    source("runtime-evidence-job.tf"), source("variables.tf"), source("locals.tf"),
  ]);
  for (const name of [
    "runtime_evidence_candidate_manifest_sha256",
    "runtime_evidence_profile_object_path",
    "runtime_evidence_candidate_profile_sha256",
  ]) {
    const block = hclBlock(variables, `variable "${name}"`);
    assert.match(block, /!var\.provision_runtime_candidate/);
    if (name.endsWith("sha256")) {
      assert.match(block, new RegExp(`regex\\(\"\\^\\[a-f0-9\\]\\{64\\}\\$\", var\\.${name}\\)`));
    } else {
      assert.ok(block.includes("^runtime-candidates/${var.runtime_image_source_sha}/${var.runtime_evidence_candidate_profile_sha256}/profile\\\\.release\\\\.json$"));
    }
  }
  assert.doesNotMatch(`${job}\n${variables}\n${locals}`, /runtime_evidence_gate_a_plan_sha256/);
  assert.match(job, /strcontains\(\s*var\.runtime_evidence_profile_object_path,\s*var\.runtime_evidence_candidate_profile_sha256/);
  assert.match(job, /name\s+= "AZYLGO_EVIDENCE_HMAC_SECRET_PATH"\s*value = "\/runtime-secrets\/tunnel_hmac_secret"/);
  assert.match(job, /secret = var\.secret_versions\.tunnel_hmac\.secret_id[\s\S]*?version = var\.secret_versions\.tunnel_hmac\.version[\s\S]*?path\s+= "tunnel_hmac_secret"/);
  assert.doesNotMatch(job, /AZYLGO_EVIDENCE_HMAC_(?:VALUE|PAYLOAD)|secret_data|secret_payload/);
  assert.match(job, /AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_SHA256/);
  assert.match(job, /AZYLGO_EVIDENCE_CANDIDATE_PROFILE_SHA256/);
  assert.match(job, /AZYLGO_EVIDENCE_PHASE_B_OBJECT/);
  assert.match(job, /AZYLGO_EVIDENCE_PHASE_B_SHA256/);
  assert.match(job, /name\s+= "AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT"\s*value = local\.runtime_evidence_launch_object/);
  assert.match(job, /name\s+= "AZYLGO_EVIDENCE_JOB_POLICY_SHA256"\s*value = local\.runtime_evidence_job_policy_sha256/);
  assert.match(job, /name\s+= "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_GCS_OBJECT"\s*value = "gs:\/\/\$\{var\.runtime_manifest_bucket_name\}\/\$\{var\.runtime_manifest_object_path\}"/);
  assert.match(job, /name\s+= "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_GCS_OBJECT"\s*value = "gs:\/\/\$\{var\.runtime_manifest_bucket_name\}\/\$\{var\.runtime_evidence_profile_object_path\}"/);
  assert.doesNotMatch(job, /AZYLGO_EVIDENCE_TERRAFORM_PLAN_SHA256|CANDIDATE_MANIFEST_PATH|CANDIDATE_PROFILE_PATH/);
  assert.doesNotMatch(job, /runtime-manifest|implicit-dirs|\bgcs\s*\{/);
  assert.match(job, /runtime_evidence_output_object_name = "runtime-evidence\/\$\{var\.runtime_image_source_sha\}\/evidence\.json"/);
  assert.match(locals, /"monitoring\.googleapis\.com"/);
  assert.match(locals, /startswith\(var\.phase_b_evidence_object, "gs:\/\/\$\{local\.release_evidence_bucket_name\}\/"\)/);
});

test("launch descriptor uses a protected dedicated bucket with exact get-only workload access", async () => {
  const job = await source("runtime-evidence-job.tf");
  assert.match(job, /runtime_evidence_launch_bucket_name = "\$\{var\.project_id\}-runtime-evidence-launch-eu"/);
  assert.match(job, /runtime_evidence_launch_object\s+= "gs:\/\/\$\{local\.runtime_evidence_launch_bucket_name\}\/\$\{local\.runtime_evidence_launch_object_name\}"/);
  const bucket = hclBlock(job, 'resource "google_storage_bucket" "runtime_evidence_launch"');
  assert.match(bucket, /count\s+= local\.runtime_count/);
  assert.match(bucket, /project\s+= var\.project_id/);
  assert.match(bucket, /name\s+= local\.runtime_evidence_launch_bucket_name/);
  assert.match(bucket, /location\s+= local\.region/);
  assert.match(bucket, /storage_class\s+= "STANDARD"/);
  assert.match(bucket, /force_destroy\s+= false/);
  assert.match(bucket, /uniform_bucket_level_access = true/);
  assert.match(bucket, /public_access_prevention\s+= "enforced"/);
  assert.match(bucket, /default_kms_key_name = google_kms_crypto_key\.runtime_state\[0\]\.id/);
  assert.match(bucket, /versioning \{\s*enabled = true/);
  assert.match(bucket, /soft_delete_policy \{\s*retention_duration_seconds = 604800/);
  assert.match(bucket, /retention_policy \{\s*is_locked\s+= false\s*retention_period = 2592000/);
  assert.match(bucket, /lifecycle \{\s*prevent_destroy = true/);

  const launchReader = hclBlock(job,
    'resource "google_storage_bucket_iam_member" "runtime_evidence_launch_reader"');
  assert.match(launchReader, /count\s+= local\.runtime_evidence_authority_count/);
  assert.match(launchReader, /bucket = google_storage_bucket\.runtime_evidence_launch\[0\]\.name/);
  assert.match(launchReader, /role\s+= google_project_iam_custom_role\.runtime_evidence_object_reader\[0\]\.name/);
  assert.equal((launchReader.match(/resource\.name ==/g) ?? []).length, 1);
  assert.match(launchReader, /objects\/\$\{local\.runtime_evidence_launch_object_name\}/);
  assert.doesNotMatch(launchReader,
    /storage\.objects\.(?:create|delete|update|list)|objectWriter|objectAdmin|startsWith/);
  assert.equal((job.match(/bucket = google_storage_bucket\.runtime_evidence_launch\[0\]\.name/g) ?? []).length, 2);
  const phaseBLaunchReader = hclBlock(job,
    'resource "google_storage_bucket_iam_member" "phase_b_runtime_evidence_launch_reader"');
  assert.match(phaseBLaunchReader, /member = "serviceAccount:\$\{google_service_account\.phase_b_orchestrator\[0\]\.email\}"/);
  assert.match(phaseBLaunchReader, /role\s+= google_project_iam_custom_role\.runtime_evidence_object_reader\[0\]\.name/);
  assert.match(phaseBLaunchReader, /objects\/\$\{local\.runtime_evidence_launch_object_name\}/);
  assert.doesNotMatch(phaseBLaunchReader, /storage\.objects\.(?:create|delete|update|list)|objectViewer|startsWith/);

  const releaseOutput = hclBlock(job,
    'resource "google_storage_bucket_iam_member" "runtime_evidence_output_writer"');
  assert.match(releaseOutput, /bucket = google_storage_bucket\.release_evidence\[0\]\.name/);
  assert.doesNotMatch(releaseOutput, /runtime_evidence_launch/);
});

test("runtime evidence identity has exact monitoring, object, CAS and caller authority", async () => {
  const [job, locals] = await Promise.all([source("runtime-evidence-job.tf"), source("locals.tf")]);
  assert.equal((job.match(/"monitoring\.timeSeries\.list"/g) ?? []).length, 2);
  assert.doesNotMatch(job, /roles\/monitoring\.(?:viewer|editor|admin)/);
  assert.match(job, /permissions = \["storage\.objects\.get"\]/);
  assert.match(job, /permissions = \["storage\.objects\.create", "storage\.objects\.get"\]/);
  assert.match(job, /permissions = \["storage\.objects\.create", "storage\.objects\.get", "storage\.objects\.delete"\]/);
  const manifest = hclBlock(job, 'resource "google_storage_bucket_iam_member" "runtime_evidence_manifest_reader"');
  assert.match(manifest, /role\s+= google_project_iam_custom_role\.runtime_evidence_object_reader\[0\]\.name/);
  assert.equal((manifest.match(/resource\.name ==/g) ?? []).length, 2);
  assert.match(manifest, /objects\/\$\{var\.runtime_manifest_object_path\}/);
  assert.match(manifest, /objects\/\$\{var\.runtime_evidence_profile_object_path\}/);
  assert.doesNotMatch(manifest, /startsWith|roles\/storage\.objectViewer|storage\.objects\.list/);

  const releaseInputs = hclBlock(job, 'resource "google_storage_bucket_iam_member" "runtime_evidence_phase_b_reader"');
  assert.equal((releaseInputs.match(/resource\.name ==/g) ?? []).length, 1);
  assert.match(releaseInputs, /objects\/\$\{local\.runtime_evidence_phase_b_object_name\}/);
  assert.doesNotMatch(releaseInputs, /runtime_evidence_launch/);
  assert.doesNotMatch(releaseInputs, /startsWith|roles\/storage\.objectViewer|storage\.objects\.list/);

  const output = hclBlock(job, 'resource "google_storage_bucket_iam_member" "runtime_evidence_output_writer"');
  assert.equal((output.match(/resource\.name ==/g) ?? []).length, 1);
  assert.match(output, /objects\/\$\{local\.runtime_evidence_output_object_name\}/);
  assert.doesNotMatch(output, /startsWith/);

  const secret = hclBlock(job, 'resource "google_secret_manager_secret_iam_member" "runtime_evidence_hmac_access"');
  assert.match(secret, /role\s+= "roles\/secretmanager\.secretAccessor"/);
  assert.match(secret, /resource\.name == \\"projects\/\$\{data\.google_project\.current\[0\]\.number\}\/secrets\/\$\{var\.secret_versions\.tunnel_hmac\.secret_id\}\/versions\/\$\{var\.secret_versions\.tunnel_hmac\.version\}\\"/);

  const caller = hclBlock(job, 'resource "google_cloud_run_v2_job_iam_member" "phase_b_executes_runtime_evidence"');
  assert.match(caller, /role\s+= "roles\/run\.invoker"/);
  assert.doesNotMatch(job, /runWithOverrides|jobsExecutorWithOverrides|roles\/iam\.serviceAccountUser|phase_b_acts_as_runtime_evidence/);
  assert.doesNotMatch(job, /storage\.objects\.list/);
  assert.match(locals, /runtime_evidence_authority_count = local\.runtime_count == 1 && !var\.activate_runtime/);

  for (const name of [
    ["google_project_iam_member", "runtime_evidence_monitoring"],
    ["google_storage_bucket_iam_member", "runtime_evidence_manifest_reader"],
    ["google_storage_bucket_iam_member", "runtime_evidence_phase_b_reader"],
    ["google_storage_bucket_iam_member", "runtime_evidence_launch_reader"],
    ["google_storage_bucket_iam_member", "runtime_evidence_output_writer"],
    ["google_storage_bucket_iam_member", "runtime_evidence_state_cas"],
    ["google_secret_manager_secret_iam_member", "runtime_evidence_hmac_access"],
    ["google_compute_firewall", "runtime_evidence_private_origin"],
    ["google_cloud_run_v2_job_iam_member", "phase_b_executes_runtime_evidence"],
  ]) {
    assert.match(hclBlock(job, `resource "${name[0]}" "${name[1]}"`),
      /count\s+= local\.runtime_evidence_authority_count/);
  }
  assert.doesNotMatch(job, /google_cloud_run_v2_service_iam|google_cloud_run_service_iam|roles\/run\.developer/);
});

test("the protected R reviewer can get only the exact S0 runtime-evidence prefix", async () => {
  const job = await source("runtime-evidence-job.tf");
  const reader = hclBlock(job,
    'resource "google_storage_bucket_iam_member" "phase_b_runtime_evidence_review_reader"');
  assert.match(reader, /count\s+= local\.runtime_evidence_authority_count/);
  assert.match(reader, /bucket = google_storage_bucket\.release_evidence\[0\]\.name/);
  assert.match(reader, /role\s+= google_project_iam_custom_role\.runtime_evidence_object_reader\[0\]\.name/);
  assert.match(reader, /member = "serviceAccount:\$\{google_service_account\.phase_b_orchestrator\[0\]\.email\}"/);
  assert.match(reader,
    /objects\/runtime-evidence\/\$\{var\.runtime_image_source_sha\}\//);
  assert.match(reader, /resource\.name\.startsWith/);
  assert.doesNotMatch(reader,
    /storage\.objects\.(?:list|create|update|delete)|roles\/storage\.(?:objectViewer|objectAdmin)/);
});

test("runtime evidence output contract delegates content-free proof to the runtime probe assertions", async () => {
  const [job, outputs, probe, probeTest] = await Promise.all([
    source("runtime-evidence-job.tf"), source("outputs.tf"), readFile(PROBE_SOURCE, "utf8"), readFile(PROBE_TEST, "utf8"),
  ]);
  assert.match(job, /createPrecondition\s+= "ifGenerationMatch=0"/);
  assert.match(outputs, /output "runtime_evidence_job_contract"/);
  for (const field of [
    "projectId", "region", "sourceSha", "jobName", "serviceAccount", "policySha256", "taskCount", "parallelism", "maxRetries",
    "externalTimeoutSeconds", "internalDeadlineSeconds", "candidatePhaseOnly",
    "executionAuthorityActive", "executionOverridesAllowed", "inertAfterActivation", "launchDescriptorObject",
    "launchDescriptorPublisher",
  ]) {
    assert.match(outputs, new RegExp(`${field}\\s+=`));
  }
  assert.match(outputs, /externalTimeoutSeconds\s+= 2700/);
  assert.match(outputs, /internalDeadlineSeconds\s+= 2400/);
  const output = hclBlock(outputs, 'output "runtime_evidence_job_contract"');
  assert.match(output, /candidatePhaseOnly\s+= true/);
  assert.match(output, /executionAuthorityActive\s+= local\.runtime_evidence_authority_count == 1/);
  assert.match(output, /executionOverridesAllowed = false/);
  assert.match(output, /inertAfterActivation\s+= var\.activate_runtime/);
  assert.match(output, /launchDescriptorObject\s+= local\.runtime_evidence_launch_object/);
  assert.match(output, /projectId\s+= var\.project_id/);
  assert.match(output, /region\s+= local\.region/);
  assert.match(output, /sourceSha\s+= var\.runtime_image_source_sha/);
  assert.match(output, /launchDescriptorPublisher = "foundation-bootstrap-same-plan-principal-v1"/);
  assert.doesNotMatch(output, /\bcandidateOnly\s+=/);
  assert.doesNotMatch(outputs, /secretPayload|hmacValue|accessToken|identityToken|providerResponse/);
  assert.match(probe, /RUNTIME_EVIDENCE_SCHEMA = "azylgo\.private-ai\.runtime-evidence\.v1"/);
  assert.match(probe, /RUNTIME_EVIDENCE_RECEIPT_SCHEMA = "azylgo\.private-ai\.runtime-evidence-receipt\.v1"/);
  assert.match(probe, /activationAllowedByThisRecordAlone: false/);
  assert.match(probe, /servingAllowed: false/);
  assert.match(probe, /realDossierDataUsed: false/);
  assert.match(probeTest, /assert\.doesNotMatch\(serialized, \/identityToken\|accessToken\|nonce\|requestBody\|responseBody/);
  assert.match(probeTest, /assert\.equal\(evidence\.activationAllowedByThisRecordAlone, false\)/);
  assert.match(probeTest, /assert\.equal\(evidence\.realDossierDataUsed, false\)/);
});

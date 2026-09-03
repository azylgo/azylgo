import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { serviceSecurityShape } from "../private-ai/release/cloud-run-runtime/run-gate-a-evidence.mjs";

const ROOT = new URL("../private-ai/infra/gcp-cloud-run/", import.meta.url);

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

test("Gate-A tooling is a bounded candidate-only one-shot VPC Job", async () => {
  const job = await source("gate-a-evidence-job.tf");
  const resource = hclBlock(job, 'resource "google_cloud_run_v2_job" "gate_a_evidence"');
  assert.match(resource, /count = local\.runtime_count/);
  assert.match(resource, /parallelism = 1\s*task_count\s+= 1/);
  assert.match(resource, /timeout\s+= "14400s"\s*max_retries\s+= 0/);
  assert.match(resource, /deletion_protection = true/);
  assert.match(resource, /execution_environment = "EXECUTION_ENVIRONMENT_GEN2"/);
  assert.match(resource, /egress = "ALL_TRAFFIC"/);
  assert.match(resource, /tags\s+= \["azylgo-ai-runtime", "azylgo-ai-gate-a-evidence"\]/);
  assert.match(resource, /command = \["\/bin\/sh"\]\s*args\s+= \["-c", "exit 64"\]/);
  assert.match(resource, /ignore_changes = \[[\s\S]*containers\[0\]\.image[\s\S]*containers\[0\]\.command[\s\S]*containers\[0\]\.args[\s\S]*containers\[0\]\.env/);
  assert.doesNotMatch(resource, /min_instance|traffic\s*\{|INGRESS_TRAFFIC_ALL|cloudflared|connector/);
});

test("Gate-A workload gets only exact inputs and create-only output prefix authority", async () => {
  const job = await source("gate-a-evidence-job.tf");
  const ioRole = hclBlock(job, 'resource "google_project_iam_custom_role" "gate_a_evidence_object_io"');
  assert.match(ioRole, /permissions = \["storage\.objects\.create", "storage\.objects\.get"\]/);
  assert.doesNotMatch(ioRole, /storage\.objects\.(?:list|update|delete)/);

  const output = hclBlock(job, 'resource "google_storage_bucket_iam_member" "gate_a_evidence_release_io"');
  assert.match(output, /count = local\.runtime_evidence_authority_count/);
  assert.match(job, /gate_a_evidence_output_prefix\s+= "runtime-evidence\/\$\{var\.runtime_image_source_sha\}\/gate-a\/"/);
  assert.match(output, /objects\/\$\{local\.gate_a_evidence_output_prefix\}/);
  assert.match(output, /resource\.name\.startsWith/);

  const manifest = hclBlock(job, 'resource "google_storage_bucket_iam_member" "gate_a_evidence_manifest_reader"');
  assert.match(manifest, /role\s+= google_project_iam_custom_role\.runtime_evidence_object_reader\[0\]\.name/);
  assert.match(manifest, /resource\.name ==/);
  assert.match(job, /gate_a_evidence_manifest_prefix\s+= "runtime-candidates\/\$\{var\.runtime_image_source_sha\}\/gate-a\/"/);
  assert.match(manifest, /objects\/\$\{local\.gate_a_evidence_manifest_prefix\}/);

  const locks = hclBlock(job, 'resource "google_storage_bucket_iam_member" "gate_a_evidence_artifact_lock_reader"');
  assert.match(locks, /for object_name in local\.gate_a_evidence_artifact_lock_objects/);
  assert.match(locks, /resource\.name ==/);
  assert.doesNotMatch(`${manifest}\n${locks}`, /storage\.objects\.list|roles\/storage\.objectViewer/);
});

test("Gate-A secret versions are separate read-only mounts and never serialized", async () => {
  const job = await source("gate-a-evidence-job.tf");
  for (const name of ["gate_a_evidence_internal_token", "gate_a_evidence_hmac"]) {
    const binding = hclBlock(job, `resource "google_secret_manager_secret_iam_member" "${name}"`);
    assert.match(binding, /count = local\.runtime_evidence_authority_count/);
    assert.match(binding, /role\s+= "roles\/secretmanager\.secretAccessor"/);
    assert.match(binding, /resource\.name == .*\/versions\/\$\{var\.secret_versions\./);
  }
  assert.match(job, /name\s+= "gate-a-internal-token"[\s\S]*?mount_path = "\/runtime-secrets\/internal"/);
  assert.match(job, /name\s+= "gate-a-hmac"[\s\S]*?mount_path = "\/runtime-secrets\/hmac"/);
  assert.match(job, /AZYLGO_GATE_A_INTERNAL_TOKEN_PATH"\s*value = "\/runtime-secrets\/internal\/internal_model_token"/);
  assert.match(job, /AZYLGO_GATE_A_HMAC_PATH"\s*value = "\/runtime-secrets\/hmac\/tunnel_hmac_secret"/);
  assert.doesNotMatch(job, /secret_data|secret_payload|access_token|identity_token/);
});

test("Gate-A has only private model/origin exceptions and observable default deny", async () => {
  const [job, network] = await Promise.all([source("gate-a-evidence-job.tf"), source("network.tf")]);
  const models = hclBlock(job, 'resource "google_compute_firewall" "gate_a_evidence_models"');
  const origin = hclBlock(job, 'resource "google_compute_firewall" "gate_a_evidence_origin"');
  assert.match(models, /destination_ranges = \["\$\{google_compute_address\.models\[0\]\.address\}\/32"\]/);
  assert.match(models, /ports\s+= \["18081-18084"\]/);
  assert.match(origin, /destination_ranges = \["\$\{google_compute_address\.origin\[0\]\.address\}\/32"\]/);
  assert.match(origin, /ports\s+= \["8443"\]/);
  for (const block of [models, origin]) {
    assert.match(block, /count = local\.runtime_evidence_authority_count/);
    assert.match(block, /target_tags\s+= \["azylgo-ai-gate-a-evidence"\]/);
  }
  const deny = hclBlock(network, 'resource "google_compute_firewall" "runtime_deny_other_egress"');
  assert.match(deny, /deny \{\s*protocol = "all"/);
  assert.match(deny, /log_config \{\s*metadata = "EXCLUDE_ALL_METADATA"/);
});

test("Phase B can update only the tooling Job and the four closed-canary model services", async () => {
  const job = await source("gate-a-evidence-job.tf");
  const updater = hclBlock(job, 'resource "google_cloud_run_v2_job_iam_member" "phase_b_updates_gate_a_evidence"');
  const invoker = hclBlock(job, 'resource "google_cloud_run_v2_job_iam_member" "phase_b_executes_gate_a_evidence"');
  const actAs = hclBlock(job, 'resource "google_service_account_iam_member" "phase_b_acts_as_gate_a_evidence"');
  assert.match(updater, /role\s+= "roles\/run\.developer"/);
  assert.match(invoker, /role\s+= "roles\/run\.invoker"/);
  assert.match(actAs, /role\s+= "roles\/iam\.serviceAccountUser"/);
  assert.match(actAs, /service_account_id = google_service_account\.gate_a_evidence\[0\]\.name/);
  const modelUpdater = hclBlock(job,
    'resource "google_cloud_run_v2_service_iam_member" "phase_b_updates_gate_a_model_services"');
  const gpuUpdater = hclBlock(job,
    'resource "google_cloud_run_v2_service_iam_member" "phase_b_updates_gate_a_gpu_service"');
  const modelActAs = hclBlock(job,
    'resource "google_service_account_iam_member" "phase_b_acts_as_gate_a_model_runtime"');
  const gpuActAs = hclBlock(job,
    'resource "google_service_account_iam_member" "phase_b_acts_as_gate_a_gpu_runtime"');
  for (const block of [modelUpdater, gpuUpdater]) assert.match(block, /role[ \t]+= "roles\/run\.developer"/);
  for (const block of [modelActAs, gpuActAs]) assert.match(block, /role[ \t]+= "roles\/iam\.serviceAccountUser"/);
  assert.match(modelUpdater, /name[ \t]+= google_cloud_run_v2_service\.model\[each\.key\]\.name/);
  assert.match(gpuUpdater, /name[ \t]+= google_cloud_run_v2_service\.gpu\[0\]\.name/);
  assert.doesNotMatch(`${modelUpdater}\n${gpuUpdater}`, /gateway|connector/);
  assert.doesNotMatch(`${modelActAs}\n${gpuActAs}`, /\["gateway"\]|\["connector"\]/);
  for (const block of [updater, invoker, actAs]) assert.match(block, /count = local\.runtime_evidence_authority_count/);
  for (const block of [modelUpdater, modelActAs]) {
    assert.match(block, /for_each = local\.runtime_evidence_authority_count == 1 \? local\.model_services : \{\}/);
  }
});

test("Gate-A snapshots the full closed-canary service configuration and fixed revision traffic", () => {
  const description = {
    ingress: "INGRESS_TRAFFIC_INTERNAL_ONLY",
    invokerIamDisabled: true,
    defaultUriDisabled: true,
    deletionProtection: true,
    launchStage: "GA",
    labels: { managed: "terraform" },
    annotations: { "run.googleapis.com/default-url-disabled": "true" },
    latestReadyRevision: "azylgo-private-ai-gpu-00042-abc",
    traffic: [{ revisionName: "azylgo-private-ai-gpu-00041-xyz", percent: 100 }],
    template: {
      serviceAccount: "runtime@example.iam.gserviceaccount.com",
      timeout: "3600s",
      vpcAccess: { egress: "ALL_TRAFFIC", networkInterfaces: [{ network: "private", subnetwork: "runtime" }] },
      volumes: [{ name: "runtime-manifest", gcs: { bucket: "manifest" } }],
      containers: [{
        name: "gpu-supervisor",
        image: `europe-west4-docker.pkg.dev/project/repo/gpu@sha256:${"a".repeat(64)}`,
        command: ["python3"],
        args: ["/opt/azylgo/gpu-supervisor.py"],
        env: [{ name: "AZYLGO_RUNTIME_STAGE", value: "isolated-evidence" }],
        resources: { limits: { cpu: "8", memory: "32Gi", "nvidia.com/gpu": "1" } },
        volumeMounts: [{ name: "runtime-manifest", mountPath: "/runtime-manifest" }],
      }],
    },
  };
  const shape = serviceSecurityShape(description, "gpu-supervisor");
  assert.deepEqual(shape.traffic, [{ revision: "azylgo-private-ai-gpu-00041-xyz", percent: 100 }]);
  assert.equal(shape.latestReadyRevision, "azylgo-private-ai-gpu-00042-abc");
  assert.deepEqual(shape.templateConfiguration.vpcAccess, description.template.vpcAccess);
  assert.deepEqual(shape.templateConfiguration.volumes, description.template.volumes);
  assert.deepEqual(shape.containers[0].configuration.resources, description.template.containers[0].resources);
  assert.deepEqual(shape.containers[0].configuration.volumeMounts, description.template.containers[0].volumeMounts);
});

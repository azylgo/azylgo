import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

const repository = resolve(import.meta.dirname, "..");
const moduleDirectory = join(repository, "private-ai", "infra", "gcp-cloud-run");

async function source(name) {
  return readFile(join(moduleDirectory, name), "utf8");
}

test("Gate A owns the private runtime plane, connector candidate is separate, and Gate B only activates", async () => {
  const [variables, locals, services, loadBalancers, network, connector, outputs] = await Promise.all([
    source("variables.tf"), source("locals.tf"), source("services.tf"), source("load-balancers.tf"),
    source("network.tf"), source("connector.tf"), source("outputs.tf"),
  ]);

  assert.match(variables, /variable "provision_runtime_candidate"[\s\S]*?default\s+=\s+false/);
  assert.match(variables, /variable "provision_connector_candidate"[\s\S]*?default\s+=\s+false/);
  assert.match(locals, /runtime_count\s+=\s+var\.provision_resources && var\.provision_runtime_candidate \? 1 : 0/);
  assert.match(locals, /connector_count\s+=\s+var\.provision_resources && var\.provision_runtime_candidate && var\.provision_connector_candidate \? 1 : 0/);
  assert.match(locals, /traffic_count\s+=\s+var\.provision_resources && var\.provision_runtime_candidate && var\.activate_runtime \? 1 : 0/);
  assert.match(locals, /runtime_activation_requires_candidate[\s\S]*?var\.provision_connector_candidate/);

  assert.match(services, /resource "google_cloud_run_v2_service" "model" \{\s+for_each = var\.provision_resources && var\.provision_runtime_candidate/);
  assert.match(services, /resource "google_cloud_run_v2_service" "gpu" \{\s+count = local\.runtime_count/);
  assert.match(services, /resource "google_cloud_run_v2_service" "gateway" \{\s+count = local\.runtime_count/);
  assert.doesNotMatch(services, /count = local\.traffic_count|for_each = [^\n]*activate_runtime/);

  assert.equal((loadBalancers.match(/count = local\.runtime_count/g) || []).length, 8);
  assert.equal((loadBalancers.match(/for_each = var\.provision_resources && var\.provision_runtime_candidate/g) || []).length, 5);
  assert.doesNotMatch(loadBalancers, /local\.traffic_count|local\.active_count/);
  assert.match(network, /resource "google_compute_subnetwork" "frontend" \{\s+count = local\.enabled_count/);
  assert.match(network, /resource "google_compute_address" "origin" \{\s+count = local\.enabled_count/);
  assert.doesNotMatch(network, /local\.traffic_count|local\.active_count/);

  assert.match(connector, /resource "google_cloud_run_v2_worker_pool" "cloudflare_connector" \{\s+count = local\.connector_count/);
  const gatedResources = [services, loadBalancers, network, connector]
    .join("\n")
    .match(/resource\s+"[^"]+"\s+"[^"]+"\s+\{[\s\S]*?(?=\nresource\s+"|$)/g) || [];
  assert.deepEqual(
    gatedResources.filter((block) => /count = local\.connector_count/.test(block)).map((block) => block.match(/resource\s+"([^"]+)"\s+"([^"]+)"/)?.slice(1)),
    [["google_cloud_run_v2_worker_pool", "cloudflare_connector"]],
  );
  assert.match(outputs, /activeToConnectorCandidateRetains/);
  assert.match(outputs, /connectorCandidateToCandidateRemoves/);
  assert.match(outputs, /privateRuntimeRetained\s+=\s+true/);
});

test("Gate A binds exact immutable runtime inputs and a candidate-disabled isolated stage", async () => {
  const [variables, locals, services] = await Promise.all([
    source("variables.tf"), source("locals.tf"), source("services.tf"),
  ]);

  for (const name of [
    "runtime_manifest_bucket_name", "runtime_manifest_object_path", "runtime_image_source_sha",
    "phase_b_evidence_object", "phase_b_evidence_sha256",
  ]) assert.match(variables, new RegExp(`variable "${name}"`));
  assert.match(variables, /phase_b_evidence_object[\s\S]*?\\\.json#\[1-9\]\[0-9\]\*/);
  assert.match(variables, /runtime_image_source_sha[\s\S]*?\^\[a-f0-9\]\{40\}\$/);
  assert.match(variables, /phase_b_evidence_sha256[\s\S]*?\^\[a-f0-9\]\{64\}\$/);
  assert.match(variables, /for name, image in var\.images[\s\S]*?if name != "cloudflared"/);
  assert.match(variables, /for purpose, ref in var\.secret_versions[\s\S]*?if purpose != "tunnel_token"/);

  assert.match(locals, /runtime_candidate_profile_is_explicitly_disabled/);
  assert.match(locals, /status == "candidate-disabled"/);
  assert.match(locals, /activation\.allowed == false/);
  assert.match(locals, /runtime_candidate_release_binding[\s\S]*?startswith\(var\.phase_b_evidence_object, "gs:\/\/\$\{local\.release_evidence_bucket_name\}\/"\)/);
  assert.match(locals, /runtime_stage\s+=\s+var\.activate_runtime \? "production" : "isolated-evidence"/);
  assert.match(locals, /runtime_entrypoint\s+=\s+var\.activate_runtime \? "application-serving" : "isolated-evidence-probe"/);
  for (const name of [
    "AZYLGO_RUNTIME_STAGE", "AZYLGO_RUNTIME_ENTRYPOINT", "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA",
    "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT", "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256",
  ]) assert.match(locals, new RegExp(name));

  assert.match(services, /resource "google_storage_bucket_iam_member" "runtime_manifest_reader"/);
  assert.equal((services.match(/name = "runtime-manifest"/g) || []).length, 3);
  assert.equal((services.match(/bucket\s+=\s+var\.runtime_manifest_bucket_name/g) || []).length, 4);
  assert.equal((services.match(/mount_path = "\/runtime-manifest"/g) || []).length, 3);
  assert.equal((services.match(/name\s+=\s+"AZYLGO_MANIFEST_PATH"[\s\S]{0,100}value = local\.runtime_manifest_path/g) || []).length, 3);
  assert.equal((services.match(/for_each = local\.runtime_stage_environment/g) || []).length, 3);
  assert.match(services, /allowedPaths = \[[\s\S]*?"\/v1\/evidence-probe"/);
});

test("connector candidate requires only its digest and exact token accessor while Gate B keeps evidence gates", async () => {
  const [variables, locals, network, connector, foundation, loadBalancers, outputs, example, production] = await Promise.all([
    source("variables.tf"), source("locals.tf"), source("network.tf"), source("connector.tf"),
    source("foundation.tf"), source("load-balancers.tf"), source("outputs.tf"),
    source("terraform.tfvars.example"), source("foundation.production.tfvars"),
  ]);

  assert.match(variables, /provision_connector_candidate and activate_runtime require the exact digest-qualified cloudflared image/);
  assert.match(variables, /provision_connector_candidate and activate_runtime require the exact immutable numeric Cloudflare tunnel-token version/);
  assert.match(variables, /activate_runtime requires every reviewed evidence digest/);
  assert.match(locals, /profile_is_explicitly_release_approved/);
  assert.match(locals, /status == "release-approved"/);
  assert.match(connector, /count = local\.connector_count/);
  assert.match(connector, /condition\s+=\s+local\.runtime_profile_gate_satisfied/);
  assert.match(foundation, /resource "google_secret_manager_secret_iam_member" "connector_token_access" \{\s+count = local\.connector_count/);
  assert.equal((`${connector}\n${foundation}`.match(/count = local\.connector_count/g) || []).length, 2);
  assert.match(loadBalancers, /condition\s+=\s+!var\.activate_runtime \|\| google_certificate_manager_certificate\.origin\[0\]\.managed\[0\]\.state == "ACTIVE"/);
  assert.match(network, /resource "google_compute_router_nat" "connector" \{\s+count = local\.runtime_count/);
  assert.match(network, /resource "google_compute_firewall" "connector_cloudflare_quic" \{\s+count = local\.runtime_count/);
  for (const tfvars of [example, production]) {
    assert.match(tfvars, /provision_resources\s+=\s+false/);
    assert.match(tfvars, /provision_runtime_candidate\s+=\s+false/);
    assert.match(tfvars, /provision_connector_candidate\s+=\s+false/);
    assert.match(tfvars, /activate_runtime\s+=\s+false/);
  }
  assert.match(outputs, /connectorCandidateProvisioned\s+=\s+var\.provision_connector_candidate/);
  assert.match(outputs, /connectorAttached\s+=\s+local\.connector_count == 1/);
});

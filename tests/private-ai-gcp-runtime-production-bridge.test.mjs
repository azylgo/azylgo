import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const moduleDirectory = join(root, "private-ai", "infra", "gcp-cloud-run");

async function source(name) {
  return readFile(join(moduleDirectory, name), "utf8");
}

function block(value, declaration) {
  const start = value.indexOf(declaration);
  assert.notEqual(start, -1, `missing block: ${declaration}`);
  const opening = value.indexOf("{", start);
  let depth = 0;
  for (let index = opening; index < value.length; index += 1) {
    if (value[index] === "{") depth += 1;
    else if (value[index] === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(start, index + 1);
    }
  }
  assert.fail(`unterminated block: ${declaration}`);
}

test("foundation reserves one stable RFC1918 gateway frontend without declaring it serving", async () => {
  const [network, outputs, loadBalancers] = await Promise.all([
    source("network.tf"), source("outputs.tf"), source("load-balancers.tf"),
  ]);
  const frontend = block(network, 'resource "google_compute_subnetwork" "frontend"');
  const origin = block(network, 'resource "google_compute_address" "origin"');
  assert.match(frontend, /count = local\.enabled_count/);
  assert.match(frontend, /ip_cidr_range\s+=\s+var\.network_cidrs\.frontend/);
  assert.match(origin, /count = local\.enabled_count/);
  assert.match(origin, /address_type\s+=\s+"INTERNAL"/);
  assert.match(origin, /purpose\s+=\s+"SHARED_LOADBALANCER_VIP"/);
  assert.match(origin, /prevent_destroy\s+=\s+true/);
  assert.match(loadBalancers, /resource "google_compute_forwarding_rule" "gateway" \{\s+count = local\.runtime_count/);
  assert.match(outputs, /output "private_origin_reservation"/);
  for (const field of [
    "reserved", "forwardingRuleAttached", "connectorAttached", "userTrafficActivated", "publicRouteCreated",
  ]) assert.match(outputs, new RegExp(field));
  assert.match(outputs, /privateIpv4\s+=\s+google_compute_address\.origin\[0\]\.address/);
  assert.match(outputs, /publicRouteCreated\s+=\s+false/);
});

test("connector candidate is exactly the outbound Worker Pool plus one exact-version token accessor", async () => {
  const [variables, locals, connector, foundation, outputs] = await Promise.all([
    source("variables.tf"), source("locals.tf"), source("connector.tf"), source("foundation.tf"), source("outputs.tf"),
  ]);
  assert.match(variables, /variable "provision_connector_candidate"[\s\S]*?default\s+=\s+false/);
  assert.match(locals, /connector_candidate_requires_runtime_candidate/);
  assert.match(locals, /runtime_activation_requires_candidate[\s\S]*?var\.provision_connector_candidate/);
  assert.match(connector, /count = local\.connector_count/);
  assert.doesNotMatch(connector, /local\.traffic_count/);
  const accessor = block(foundation, 'resource "google_secret_manager_secret_iam_member" "connector_token_access"');
  assert.match(accessor, /count = local\.connector_count/);
  assert.match(accessor, /role\s+=\s+"roles\/secretmanager\.secretAccessor"/);
  assert.match(accessor, /versions\/\$\{var\.secret_versions\.tunnel_token\.version\}/);
  assert.match(outputs, /connectorCandidateProvisioned\s+=\s+var\.provision_connector_candidate/);
  assert.match(outputs, /connectorAttached\s+=\s+local\.connector_count == 1/);
});

test("foundation owns the fixed CMEK runtime-manifest bucket and Phase B has create+get only on one prefix", async () => {
  const [variables, locals, bootstrap, foundation, outputs] = await Promise.all([
    source("variables.tf"), source("locals.tf"), source("image-release-bootstrap.tf"),
    source("foundation.tf"), source("outputs.tf"),
  ]);
  assert.match(locals, /runtime_manifest_bucket_name\s+=\s+"azylgo-private-ai-20260831-runtime-manifest-eu"/);
  assert.match(locals, /runtime_manifest_candidate_prefix\s+=\s+"runtime-candidates\/"/);
  assert.match(locals, /"vpcaccess\.googleapis\.com"/);
  assert.ok(variables.includes("^runtime-candidates/${var.runtime_image_source_sha}/[a-f0-9]{64}/model-manifest\\\\.json$"));
  assert.ok(variables.includes("^runtime-candidates/${var.runtime_image_source_sha}/${var.runtime_evidence_candidate_profile_sha256}/profile\\\\.release\\\\.json$"));
  const bucket = block(bootstrap, 'resource "google_storage_bucket" "runtime_manifest"');
  assert.match(bucket, /uniform_bucket_level_access\s+=\s+true/);
  assert.match(bucket, /public_access_prevention\s+=\s+"enforced"/);
  assert.match(bucket, /google_kms_crypto_key\.runtime_manifest/);
  assert.match(bucket, /versioning/);
  assert.match(bucket, /retention_duration_seconds\s+=\s+604800/);
  assert.match(bucket, /retention_period\s+=\s+2592000/);
  assert.match(foundation, /resource "google_kms_crypto_key_iam_member" "gcs_runtime_manifest_encrypter"/);
  const role = block(bootstrap, 'resource "google_project_iam_custom_role" "phase_b_runtime_manifest_objects"');
  assert.match(role, /"storage\.objects\.create"/);
  assert.match(role, /"storage\.objects\.get"/);
  assert.doesNotMatch(role, /storage\.objects\.(?:list|delete|update)|storage\.buckets/);
  const binding = block(bootstrap, 'resource "google_storage_bucket_iam_member" "phase_b_runtime_manifest_objects"');
  assert.match(binding, /phase_b_orchestrator/);
  assert.match(binding, /objects\/\$\{local\.runtime_manifest_candidate_prefix\}/);
  assert.match(outputs, /output "runtime_manifest_bucket_contract"/);
  assert.match(outputs, /listAllowed\s+=\s+false/);
  assert.match(outputs, /deleteAllowed\s+=\s+false/);
  assert.match(outputs, /updateAllowed\s+=\s+false/);
  assert.match(outputs, /bucketAdminAllowed\s+=\s+false/);
});

test("runtime evidence caller has exact-job invoke and exact launch get without list, all revoked on activation", async () => {
  const evidence = await source("runtime-evidence-job.tf");
  const role = block(evidence, 'resource "google_project_iam_custom_role" "phase_b_runtime_evidence_reader"');
  assert.match(role, /"run\.executions\.get"/);
  assert.match(role, /"run\.jobs\.get"/);
  assert.doesNotMatch(role, /run\.(?:jobs|executions)\.(?:list|update|delete|run)/);
  for (const name of ["phase_b_executes_runtime_evidence", "phase_b_reads_runtime_evidence"]) {
    const binding = block(evidence, `resource "google_cloud_run_v2_job_iam_member" "${name}"`);
    assert.match(binding, /count = local\.runtime_evidence_authority_count/);
    assert.match(binding, /google_cloud_run_v2_job\.runtime_evidence\[0\]\.name/);
    assert.match(binding, /phase_b_orchestrator/);
  }
  const launch = block(evidence, 'resource "google_storage_bucket_iam_member" "phase_b_runtime_evidence_launch_reader"');
  assert.match(launch, /count = local\.runtime_evidence_authority_count/);
  assert.match(launch, /phase_b_orchestrator/);
  assert.match(launch, /runtime_evidence_object_reader/);
  assert.ok(launch.includes('resource.name == \\"projects/_/buckets/${local.runtime_evidence_launch_bucket_name}/objects/${local.runtime_evidence_launch_object_name}\\"'));
  assert.doesNotMatch(launch, /objectViewer|storage\.objects\.list|startsWith/);
});

test("Phase B release-evidence reads are get-only on two immutable prefixes", async () => {
  const bootstrap = await source("image-release-bootstrap.tf");
  const role = block(bootstrap, 'resource "google_project_iam_custom_role" "phase_b_release_evidence_reader"');
  assert.match(role, /permissions = \["storage\.objects\.get"\]/);
  assert.doesNotMatch(role, /storage\.objects\.(?:list|create|delete|update)|storage\.buckets/);
  const binding = block(bootstrap, 'resource "google_storage_bucket_iam_member" "phase_b_evidence_viewer"');
  assert.match(binding, /count = local\.phase_b_release_authority_count/);
  assert.match(binding, /phase_b_release_evidence_reader/);
  assert.match(binding, /objects\/private-ai-release\/phase-a\//);
  assert.match(binding, /objects\/private-ai-release\/phase-b\//);
  assert.doesNotMatch(binding, /roles\/storage\.objectViewer/);
});

test("activation wrapper binds a saved plan, exact candidates, all authority revocations and post-apply state", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  assert.match(wrapper, /azylgo-gcp-runtime-activation-plan/);
  assert.doesNotMatch(wrapper, /"-var=provision_(?:runtime|connector)_candidate=true"/);
  assert.match(wrapper, /activate_runtime=true/);
  assert.match(wrapper, /\$candidateVariable = \$plan\.variables\.PSObject\.Properties\["provision_runtime_candidate"\]/);
  assert.match(wrapper, /\$connectorVariable = \$plan\.variables\.PSObject\.Properties\["provision_connector_candidate"\]/);
  assert.match(wrapper, /\$expectedActivation -and \(-not \$provisionRuntimeCandidate -or -not \$provisionConnectorCandidate\)/);
  assert.match(wrapper, /Get-TerraformPlanSummary[\s\S]*?ValidateSet\("Foundation", "CandidateRotation", "Activation"\)/);
  assert.match(wrapper, /function Test-ExactCandidateAuthorityRevocation/);
  const revocations = wrapper.match(/exactCandidateAuthorityRevocations = \[ordered\]@\{[\s\S]*?addresses = @\(([\s\S]*?)\n\s*\)/)?.[1] ?? "";
  assert.equal((revocations.match(/^\s*["']google_.+["'],?$/gm) || []).length, 35);
  assert.match(revocations, /phase_b_executes_runtime_evidence/);
  assert.match(revocations, /phase_b_reads_runtime_evidence/);
  assert.match(revocations, /phase_b_runtime_evidence_launch_reader/);
  assert.match(revocations, /phase_b_evidence_viewer/);
  assert.match(revocations, /phase_b_production_preflight_objects/);
  assert.match(revocations, /gate_a_evidence_observer/);
  assert.match(revocations, /phase_b_runtime_evidence_review_reader/);
  assert.match(revocations, /phase_b_updates_gate_a_model_services/);
  assert.match(revocations, /phase_b_acts_as_gate_a_model_runtime/);
  assert.match(wrapper, /candidateAuthorityRevocation -ne 35/);
  assert.match(wrapper, /candidateActivationUpdate -ne 6/);
  assert.match(wrapper, /ACTIVATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE/);
  assert.match(wrapper, /ACTIVATION_EXISTING_CANDIDATES_REQUIRED/);
  assert.match(wrapper, /connectorCandidateExisting -ne 2/);
  assert.match(wrapper, /connectorCandidateUnchanged -ne 2/);
  assert.match(wrapper, /"apply", "-input=false", "-lock=true", "-lock-timeout=60s"/);
  assert.match(wrapper, /"-no-color", \$planFile/);
  assert.match(wrapper, /\$postApplyPlanSha256 -cne \[string\]\$summary\.sha256/);
  assert.match(wrapper, /function Assert-ActivationPostApplyState/);
  assert.match(wrapper, /ACTIVATION_POST_APPLY_PRIVATE_ORIGIN_INVALID/);
  assert.match(wrapper, /ACTIVATION_POST_APPLY_EVIDENCE_AUTHORITY_INVALID/);
  assert.match(wrapper, /candidateAuthorityInactive\s+=\s+\$true/);
  assert.match(wrapper, /function Assert-ActivationRequiredApis/);
  assert.match(wrapper, /vpcaccess\.googleapis\.com/);
  assert.doesNotMatch(wrapper, /services", "enable"/);
});

test("activation revocation contract exactly mirrors every candidate-only Terraform authority", async () => {
  const [gateA, runtimeEvidence, imageRelease, wrapper] = await Promise.all([
    source("gate-a-evidence-job.tf"), source("runtime-evidence-job.tf"),
    source("image-release-bootstrap.tf"), source("bootstrap-foundation.ps1"),
  ]);
  const terraformAddresses = [];
  for (const hcl of [gateA, runtimeEvidence, imageRelease]) {
    for (const match of hcl.matchAll(/resource "(google_[^"]+)" "([^"]+)" \{/g)) {
      const [, type, name] = match;
      const resource = block(hcl, `resource "${type}" "${name}"`);
      if (/count\s*=\s*local\.(?:runtime_evidence_authority_count|phase_b_release_authority_count)/.test(resource)) {
        terraformAddresses.push(`${type}.${name}[0]`);
      }
      if (/for_each\s*=\s*local\.runtime_evidence_authority_count == 1 \? local\.model_services : \{\}/.test(resource)) {
        for (const key of ["ocr", "translation", "retrieval"])
          terraformAddresses.push(`${type}.${name}["${key}"]`);
      }
    }
  }
  const revocations = wrapper.match(/exactCandidateAuthorityRevocations = \[ordered\]@\{[\s\S]*?addresses = @\(([\s\S]*?)\n\s*\)/)?.[1] ?? "";
  const contractAddresses = revocations.split(/\r?\n/).flatMap((line) => {
    const match = line.trim().match(/^(["'])(google_.+)\1,?$/);
    return match ? [match[2]] : [];
  });
  assert.equal(new Set(terraformAddresses).size, 35);
  assert.deepEqual(contractAddresses.toSorted(), terraformAddresses.toSorted());
  const validator = wrapper.slice(
    wrapper.indexOf("function Test-ExactCandidateAuthorityRevocation"),
    wrapper.indexOf("function Test-ExactNestedNamedStringValue"),
  );
  for (const address of contractAddresses) {
    const resourceStem = address.replace(/\[(?:0|"[^"]+")\]$/, "");
    const escapedResourceStem = resourceStem.replaceAll(".", "\\.");
    assert.ok(
      validator.includes(resourceStem) || validator.includes(escapedResourceStem),
      `activation validator missing ${address}`,
    );
  }
});

test("activation is bound to an exact S0-R-P production manifest generation and stage-production receipt", async () => {
  const [variables, locals, services, outputs, wrapper] = await Promise.all([
    source("variables.tf"), source("locals.tf"), source("services.tf"), source("outputs.tf"),
    source("bootstrap-foundation.ps1"),
  ]);
  for (const name of [
    "runtime_review_sha", "runtime_promotion_sha", "runtime_production_manifest_object",
    "runtime_production_manifest_raw_sha256", "runtime_production_manifest_canonical_sha256",
    "runtime_stage_production_receipt_object", "runtime_stage_production_receipt_sha256",
  ]) assert.match(variables, new RegExp('variable "' + name + '"'));
  assert.ok(variables.includes("runtime-candidates/${var.runtime_image_source_sha}/reviews/${var.runtime_review_sha}/promotions/${var.runtime_promotion_sha}/${var.runtime_production_manifest_canonical_sha256}/model-manifest\\\\.production\\\\.json#[1-9][0-9]*"));
  assert.ok(variables.includes("reviews/${var.runtime_review_sha}/promotions/${var.runtime_promotion_sha}/release-controller/stage-production/[1-9][0-9]*/[1-9][0-9]*/${var.runtime_stage_production_receipt_sha256}/receipt\\\\.json#[1-9][0-9]*"));
  assert.match(locals, /runtime_effective_manifest_object_path\s+=\s+var\.activate_runtime \? local\.runtime_production_manifest_object_path : var\.runtime_manifest_object_path/);
  assert.ok(locals.includes('runtime_manifest_path                   = "/runtime-manifest/${local.runtime_effective_manifest_object_path}"'));
  assert.match(services, /name\s+=\s+"AZYLGO_MANIFEST_PATH"[\s\S]{0,100}value = local\.runtime_manifest_path/);
  assert.match(outputs, /source\s+=\s+var\.activate_runtime \? "stage-production" : "gate-a-candidate"/);
  assert.match(outputs, /generationQualifiedObject = var\.activate_runtime \? var\.runtime_production_manifest_object : null/);
  assert.match(outputs, /stageProductionReceipt = var\.activate_runtime/);
  assert.match(wrapper, /function Assert-ActivationPromotionContract/);
  assert.match(wrapper, /ACTIVATION_PROMOTION_RAW_SHA256_MISMATCH/);
  assert.match(wrapper, /azylgo\.private-ai\.runtime-stage-production-receipt\.v4/);
  assert.match(wrapper, /receipt\.reviewSha -cne \$reviewSha/);
  assert.match(wrapper, /receipt\.production\.manifest\.object -cne \$manifestObject/);
  assert.match(wrapper, /\$distributedAttestation -cne \$ExpectedProductionPreflightObjectPath/);
  assert.match(wrapper, /-ExpectedProductionPreflightObjectPath/);
  assert.match(wrapper, /workflow\.workflowSha -cne \$promotionSha/);
  assert.match(wrapper, /Test-ExactJsonProperties \$receipt\.mutations @\([\s\S]*?"createOrVerifyExactExisting", "objectsCreatedOrVerified", "readbackVerified"/);
  assert.match(wrapper, /receipt\.mutations\.createOrVerifyExactExisting -ne \$true/);
  assert.match(wrapper, /receipt\.mutations\.objectsCreatedOrVerified -ne 7/);
  assert.doesNotMatch(wrapper, /receipt\.mutations\.(?:createOnlyUploads|objectsCreated)(?:\s|-)/);
});

test("candidate apply emits the exact source-bound canonical job-contract receipt envelope", async () => {
  const [variables, outputs, wrapper] = await Promise.all([
    source("variables.tf"), source("outputs.tf"), source("bootstrap-foundation.ps1"),
  ]);
  assert.match(variables, /variable "runtime_candidate_stage_receipt_object"/);
  assert.ok(variables.includes("stage-candidate-receipt\\\\.json#[1-9][0-9]*"));
  assert.match(outputs, /stageCandidateReceipt = \{[\s\S]*?runtime_candidate_stage_receipt_object[\s\S]*?runtime_candidate_stage_receipt_sha256/);
  assert.match(wrapper, /schemaVersion\s+=\s+"azylgo\.private-ai\.runtime-evidence-job-contract-receipt\.v1"/);
  for (const key of [
    "status", "sourceSha", "activationAllowedByThisRecordAlone", "stageCandidateReceipt",
    "terraform", "launchDescriptor", "job", "contentFree",
  ]) assert.match(wrapper, new RegExp(`\\b${key}\\s*=`));
  assert.match(wrapper, /launchDescriptor = \[ordered\]@\{\s*object\s+=\s+\$generationQualifiedLaunchObject\s*rawSha256\s+=\s+\$descriptorBytesSha256/);
  assert.match(wrapper, /runtime-candidates\/\$\(\$Summary\.runtimeImageSourceSha\)\/\$\(\$contract\.policySha256\)\/runtime-evidence-job-contract\.json/);
  assert.match(wrapper, /FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_READBACK_MISMATCH/);
});

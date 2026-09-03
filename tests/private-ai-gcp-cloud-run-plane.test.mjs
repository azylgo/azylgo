import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const moduleDirectory = join(repository, "private-ai", "infra", "gcp-cloud-run");

async function text(relative) {
  return readFile(join(moduleDirectory, relative), "utf8");
}

async function terraformSource() {
  const names = (await readdir(moduleDirectory)).filter((name) => name.endsWith(".tf")).sort();
  return (await Promise.all(names.map((name) => text(name)))).join("\n");
}

test("release profile is a distinct five-service, bounded, candidate-disabled contract", async () => {
  const profile = JSON.parse(await text("profile.release.json"));
  assert.equal(profile.schemaVersion, "azylgo.private-ai.deployment-profile.v1");
  assert.equal(profile.profileId, "gcp-cloud-run-europe-west4-split-l4-v1");
  assert.equal(profile.status, "candidate-disabled");
  assert.equal(profile.region, "europe-west4");
  assert.equal(profile.execution.serviceCount, 5);
  assert.equal(profile.execution.minimumInstancesPerService, 0);
  assert.equal(profile.execution.maximumInstancesPerService, 1);
  assert.equal(profile.execution.requestConcurrencyPerService, 1);
  assert.equal(profile.execution.billing, "instance-based-while-allocated");
  assert.equal(profile.execution.startupCpuBoost, true);
  assert.equal(profile.execution.defaultRunAppUrlsDisabled, true);
  assert.deepEqual(Object.keys(profile.services).sort(), ["gateway", "gpu", "ocr", "retrieval", "translation"]);

  for (const service of Object.values(profile.services)) {
    const containers = Object.values(service.containers);
    assert.equal(containers.reduce((sum, item) => sum + item.cpu, 0), service.serviceCpu);
    assert.equal(containers.reduce((sum, item) => sum + item.memoryMiB, 0), service.serviceMemoryMiB);
  }
  assert.equal(profile.services.gpu.serviceCpu, 8);
  assert.equal(profile.services.gpu.serviceMemoryMiB, 32768);
  assert.equal(profile.services.gpu.gpuModel, "NVIDIA L4");
  assert.equal(profile.services.gpu.gpuCount, 1);
  assert.equal(profile.services.gpu.gpuZonalRedundancyDisabled, true);
  assert.equal(profile.services.gpu.maximumConcurrentGpuModels, 1);
  assert.equal(profile.services.gpu.containers["gpu-supervisor"].gpuCount, 1);
  assert.equal(profile.activation.allowed, false);
  assert.ok(profile.activation.blockers.length >= 6);
  assert.ok(profile.activation.blockers.includes("CLOUD_RUN_DISTRIBUTED_PREFLIGHT_NOT_EXECUTED"));
  assert.ok(profile.activation.blockers.includes("ORIGIN_CERTIFICATE_DNS_AND_ACTIVE_EVIDENCE_MISSING"));
  assert.ok(!profile.activation.blockers.includes("CLOUD_RUN_DISTRIBUTED_PREFLIGHT_NOT_IMPLEMENTED"));
  assert.ok(!profile.activation.blockers.includes("CLOUD_RUN_WAKE_PROTOCOL_NOT_IMPLEMENTED"));
  assert.ok(!profile.activation.blockers.includes("GATEWAY_GCS_CAS_STORE_ADAPTER_NOT_IMPLEMENTED"));
  assert.ok(!profile.activation.blockers.includes("CLOUD_RUN_LOOPBACK_MODEL_ROUTER_ALLOWLIST_NOT_IMPLEMENTED"));
  assert.ok(!profile.activation.blockers.includes("GPU_FULL_ARTIFACT_ATTESTATION_NOT_IMPLEMENTED"));
  assert.ok(!profile.activation.blockers.includes("IMMEDIATE_LISTENING_ASYNC_MODEL_PROXY_NOT_RELEASED"));
  assert.ok(!profile.activation.blockers.includes("DPIA_AND_OPERATIONAL_APPROVAL_MISSING"));
});

test("Terraform is fail-closed and separates the isolated candidate from traffic activation", async () => {
  const [variables, locals, services, connector] = await Promise.all([
    text("variables.tf"), text("locals.tf"), text("services.tf"), text("connector.tf"),
  ]);
  assert.match(variables, /variable "provision_resources"[\s\S]*?default\s+=\s+false/);
  assert.match(variables, /variable "provision_runtime_candidate"[\s\S]*?default\s+=\s+false/);
  assert.match(variables, /variable "provision_connector_candidate"[\s\S]*?default\s+=\s+false/);
  assert.match(variables, /variable "activate_runtime"[\s\S]*?default\s+=\s+false/);
  assert.match(locals, /runtime_count\s+=\s+var\.provision_resources && var\.provision_runtime_candidate \? 1 : 0/);
  assert.match(locals, /connector_count\s+=\s+var\.provision_resources && var\.provision_runtime_candidate && var\.provision_connector_candidate \? 1 : 0/);
  assert.match(locals, /traffic_count\s+=\s+var\.provision_resources && var\.provision_runtime_candidate && var\.activate_runtime \? 1 : 0/);
  assert.match(services, /count = local\.runtime_count/);
  assert.match(connector, /count = local\.connector_count/);
  const network = await text("network.tf");
  assert.match(network, /resource "google_compute_network" "runtime" \{\s+count = local\.enabled_count/);
  assert.match(network, /resource "google_compute_subnetwork" "runtime" \{\s+count = local\.enabled_count/);
  assert.match(network, /resource "google_compute_firewall" "runtime_deny_other_egress" \{\s+count = local\.enabled_count/);
  assert.match(network, /resource "google_compute_subnetwork" "connector" \{\s+count = local\.runtime_count/);
  assert.match(locals, /profile_is_explicitly_release_approved/);
  assert.match(locals, /runtime_candidate_profile_is_explicitly_disabled/);
  assert.match(locals, /runtime_activation_requires_candidate/);
  assert.match(locals, /state_and_artifact_buckets_are_distinct/);
  assert.match(locals, /status == "release-approved"/);
  assert.match(locals, /status == "candidate-disabled"/);
  assert.match(locals, /length\(local\.deployment_profile\.activation\.blockers\) == 0/);
  assert.match(variables, /activate_runtime requires every reviewed evidence digest/);
});

test("GCS service-agent lookup is plan-stable when unrelated APIs are enabled", async () => {
  const foundation = await text("foundation.tf");
  const match = foundation.match(/data "google_storage_project_service_account" "gcs" \{[\s\S]*?\n\}/);
  assert.ok(match, "missing GCS project service-account data source");
  assert.match(match[0], /Keep this a plan-time read/);
  assert.doesNotMatch(match[0], /depends_on/,
    "an explicit API dependency defers the service-agent member and forces KMS IAM replacement");
});

test("five Cloud Run services are internal-only, scale-to-zero, instance-based and default-URL-disabled", async () => {
  const [source, locals] = await Promise.all([text("services.tf"), text("locals.tf")]);
  assert.match(source, /resource "google_cloud_run_v2_service" "model"/);
  assert.match(source, /resource "google_cloud_run_v2_service" "gpu"/);
  assert.match(source, /resource "google_cloud_run_v2_service" "gateway"/);
  assert.match(locals, /ocr\s+=\s+\{/);
  assert.match(locals, /translation\s+=\s+\{/);
  assert.match(locals, /retrieval\s+=\s+\{/);
  assert.equal((source.match(/ingress\s+=\s+"INGRESS_TRAFFIC_INTERNAL_ONLY"/g) || []).length, 3);
  assert.equal((source.match(/default_uri_disabled\s+=\s+true/g) || []).length, 3);
  assert.equal((source.match(/invoker_iam_disabled\s+=\s+true/g) || []).length, 3);
  assert.equal((source.match(/min_instance_count\s+=\s+0/g) || []).length, 3);
  assert.equal((source.match(/max_instance_count\s+=\s+1/g) || []).length, 3);
  assert.equal((source.match(/max_instance_request_concurrency\s+=\s+1/g) || []).length, 3);
  assert.ok((source.match(/cpu_idle\s+=\s+false/g) || []).length >= 9);
  assert.ok((source.match(/startup_cpu_boost\s+=\s+true/g) || []).length >= 9);
  assert.doesNotMatch(source, /cpu_idle\s+=\s+true/);
  assert.doesNotMatch(source, /startup_cpu_boost\s+=\s+false/);
  assert.match(source, /accelerator\s+=\s+"nvidia-l4"/);
  assert.match(source, /"nvidia\.com\/gpu"\s+=\s+"1"/);
  assert.match(source, /gpu_zonal_redundancy_disabled\s+=\s+true/);
  assert.match(source, /name\s+=\s+"gpu-supervisor"[\s\S]*?name\s+=\s+"AZYLGO_MANIFEST_PATH"[\s\S]*?local\.runtime_manifest_path/);
  const gpuService = source.slice(
    source.indexOf('resource "google_cloud_run_v2_service" "gpu"'),
    source.indexOf('resource "google_cloud_run_v2_service" "gateway"'),
  );
  for (const [name, value] of Object.entries({
    HOME: "/tmp",
    LOGNAME: "azylgo-runtime",
    USER: "azylgo-runtime",
    XDG_CACHE_HOME: "/tmp/.cache",
    TORCHINDUCTOR_CACHE_DIR: "/tmp/torchinductor",
    TRITON_CACHE_DIR: "/tmp/triton",
  })) {
    const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exactEnvironment = new RegExp(
      `env\\s*\\{\\s*name\\s*=\\s*"${name}"\\s*value\\s*=\\s*"${escapedValue}"\\s*\\}`,
    );
    assert.match(gpuService, exactEnvironment);
    assert.equal((gpuService.match(new RegExp(`name\\s*=\\s*"${name}"`, "g")) || []).length, 1);
  }
  assert.doesNotMatch(source, /memory\s+=\s+"30Gi"/);
  assert.match(source, /memory\s+=\s+each\.value\.secret_memory/);
  assert.equal((locals.match(/memory\s+=\s+"24Gi"/g) || []).length, 2);
  assert.equal((locals.match(/proxy_memory\s+=\s+"4Gi"/g) || []).length, 2);
  assert.equal((locals.match(/secret_memory\s+=\s+"4Gi"/g) || []).length, 2);
});

test("every activation image must be an exact europe-west4 Artifact Registry digest", async () => {
  const variables = await text("variables.tf");
  const example = await text("terraform.tfvars.example");
  assert.ok(variables.includes("europe-west4-docker\\\\.pkg\\\\.dev"));
  assert.ok(variables.includes("@sha256:[a-f0-9]{64}"));
  assert.match(variables, /Tags are rejected/);
  assert.match(example, /gateway_runtime\s+=\s+"disabled"/);
  assert.doesNotMatch(example, /@sha256:[a-f0-9]{64}/);
});

test("artifacts and generation-CAS metadata use only private GCS and restricted Google API egress", async () => {
  const [services, foundation, network, locals, profile] = await Promise.all([
    text("services.tf"), text("foundation.tf"), text("network.tf"), text("locals.tf"),
    text("profile.release.json"),
  ]);
  assert.match(services, /gcs \{[\s\S]*?read_only\s+=\s+true/);
  assert.match(services, /AZYLGO_METADATA_STORE_ADAPTER[\s\S]*?gcs-generation-cas-v1/);
  assert.match(services, /AZYLGO_METADATA_OBJECT_PREFIX[\s\S]*?local\.metadata_object_prefix/);
  assert.doesNotMatch(services, /AZYLGO_METADATA_DIRECTORY|runtime-metadata-cache/);
  assert.match(locals, /metadata_object_prefix\s+=\s+"private-ai-runtime\/v1"/);
  assert.match(locals, /"certificatemanager\.googleapis\.com"/);
  assert.match(locals, /"cloudkms\.googleapis\.com"/);
  assert.match(foundation, /public_access_prevention\s+=\s+"enforced"/);
  assert.match(foundation, /default_kms_key_name\s+=\s+google_kms_crypto_key\.runtime_state\[0\]\.id/);
  assert.match(foundation, /versioning \{[\s\S]*?enabled = true/);
  assert.match(foundation, /\$\{local\.metadata_object_prefix\}\/records\//);
  assert.match(foundation, /\$\{local\.metadata_object_prefix\}\/job-pointers\//);
  assert.match(foundation, /roles\/storage\.objectUser/);
  assert.match(foundation, /gcs_state_encrypter/);
  assert.doesNotMatch(foundation, /gateway_state_envelope/);
  assert.match(foundation, /roles\/cloudkms\.cryptoKeyEncrypterDecrypter/);
  assert.equal((foundation.match(/roles\/cloudkms\.cryptoKeyEncrypterDecrypter/g) || []).length, 2);
  assert.match(network, /private_ip_google_access = true/);
  assert.match(network, /199\.36\.153\.4\/30/);
  assert.match(network, /restricted\.googleapis\.com\./);
  assert.match(network, /runtime-deny-egress/);
  assert.doesNotMatch(await terraformSource(), /filestore|google_filestore/i);
  const parsed = JSON.parse(profile);
  assert.equal(parsed.storage.plaintextPersistentStorageAllowed, false);
  assert.match(parsed.storage.durableJobState, /generation-cas/);
  assert.match(parsed.storage.durableResults, /tmpfs-only/);
});

test("origin is a private regional HTTPS ALB with a public-CA managed certificate and validation-only CNAME", async () => {
  const [certificate, loadBalancers, network, outputs] = await Promise.all([
    text("certificate.tf"), text("load-balancers.tf"), text("network.tf"), text("outputs.tf"),
  ]);
  assert.match(certificate, /google_certificate_manager_dns_authorization/);
  assert.match(certificate, /location\s+=\s+local\.region/);
  assert.match(certificate, /domain\s+=\s+local\.origin_hostname/);
  assert.match(certificate, /type\s+=\s+"PER_PROJECT_RECORD"/);
  assert.match(certificate, /google_certificate_manager_certificate/);
  assert.match(loadBalancers, /certificate_manager_certificates/);
  assert.match(loadBalancers, /managed\[0\]\.state == "ACTIVE"/);
  assert.ok((loadBalancers.match(/load_balancing_scheme\s+=\s+"INTERNAL_MANAGED"/g) || []).length >= 3);
  assert.match(loadBalancers, /port_range\s+=\s+"8443"/);
  assert.doesNotMatch(loadBalancers, /^\s*ports\s+=/m);
  assert.doesNotMatch(loadBalancers, /timeout_sec\s+=/);
  assert.match(network, /purpose\s+=\s+"SHARED_LOADBALANCER_VIP"/);
  assert.match(outputs, /validationOnly\s+=\s+true/);
  assert.match(outputs, /publicOriginRouteCreated\s+=\s+false/);
  assert.match(outputs, /schemaVersion\s+=\s+"azylgo\.gcp\.cloudflare-dns-authorization\.v1"/);
  assert.doesNotMatch(loadBalancers, /EXTERNAL_MANAGED|load_balancing_scheme\s+=\s+"EXTERNAL"/);
});

test("all run.app defaults are disabled and no public dossier origin is declared", async () => {
  const source = await terraformSource();
  assert.doesNotMatch(source, /INGRESS_TRAFFIC_ALL/);
  assert.doesNotMatch(source, /default_uri_disabled\s+=\s+false/);
  assert.doesNotMatch(source, /google_cloud_run.*iam_member[\s\S]*allUsers/);
  assert.doesNotMatch(source, /member\s+=\s+"allUsers"/);
  assert.doesNotMatch(source, /address_type\s+=\s+"EXTERNAL"/);
  assert.doesNotMatch(source, /PRIVATE_AI_WAKE_URL/);
  assert.doesNotMatch(source, /aiplatform\.googleapis|generativelanguage\.googleapis|ml\.googleapis|vertex[-_ ]?ai/i);
});

test("Worker Pool connector is GA, outbound-only Direct VPC, forced QUIC and narrowly firewalled", async () => {
  const [connector, network, locals] = await Promise.all([
    text("connector.tf"), text("network.tf"), text("locals.tf"),
  ]);
  assert.match(connector, /google_cloud_run_v2_worker_pool/);
  assert.match(connector, /launch_stage\s+=\s+"GA"/);
  assert.match(connector, /scaling_mode\s+=\s+"MANUAL"/);
  assert.match(connector, /manual_instance_count\s+=\s+1/);
  assert.match(connector, /vpc_access \{[\s\S]*?egress\s+=\s+"ALL_TRAFFIC"[\s\S]*?network_interfaces/);
  assert.match(connector, /"--protocol", "quic"/);
  assert.match(connector, /"--edge-ip-version", "4"/);
  assert.match(connector, /"--no-autoupdate"/);
  assert.match(network, /connector-cloudflare-quic/);
  assert.match(network, /protocol = "udp"[\s\S]*?ports\s+=\s+\["7844"\]/);
  assert.match(network, /connector-deny-egress/);
  const variables = await text("variables.tf");
  assert.match(variables, /connector\s+=\s+"10\.94\.1\.0\/26"/);
  assert.match(variables, /network_cidrs\.connector[\s\S]*?<= 26/);
  const cidrs = locals.match(/198\.41\.(?:192|200)\.\d+\/32/g) || [];
  assert.equal(new Set(cidrs).size, 20);
  assert.doesNotMatch(network, /connector[\s\S]{0,300}ports\s+=\s+\["443"\][\s\S]{0,300}198\.41\./);
});

test("GitHub WIF accepts only the four exact azylgo/azylgo main environments and two secret imports", async () => {
  const [foundation, imageRelease, locals] = await Promise.all([
    text("foundation.tf"), text("image-release-bootstrap.tf"), text("locals.tf"),
  ]);
  assert.match(foundation, /issuer_uri = "https:\/\/token\.actions\.githubusercontent\.com\/"/);
  assert.match(foundation, /\(\$\{local\.github_subject_condition\}\)/);
  assert.match(locals, /github_repo_owner\s+=\s+"azylgo"/);
  assert.match(locals, /github_repo_name\s+=\s+"azylgo"/);
  assert.match(locals, /github_repository_owner_id\s+=\s+"311873853"/);
  assert.match(locals, /github_repository_id\s+=\s+"1319572211"/);
  assert.match(locals, /github_immutable_repo\s+=\s+"\$\{local\.github_repo_owner\}@\$\{local\.github_repository_owner_id\}\/\$\{local\.github_repo_name\}@\$\{local\.github_repository_id\}"/);
  assert.match(locals, /github_ref\s+=\s+"refs\/heads\/main"/);
  const allowedSubjects = [
    "repo:${local.github_immutable_repo}:environment:private-ai-image-release-phase-a",
    "repo:${local.github_immutable_repo}:environment:private-ai-image-release-phase-b",
    "repo:${local.github_immutable_repo}:environment:private-ai-runtime-evidence-producer",
    "repo:${local.github_immutable_repo}:environment:production",
  ];
  for (const subject of allowedSubjects) {
    assert.equal(locals.split(subject).length - 1, 1);
  }
  assert.match(locals, /github_subject_condition\s+=\s+join\(" \|\| "/);
  assert.match(locals, /assertion\.sub == '\$\{subject\}'/);
  assert.doesNotMatch(locals, /environment:\*|assertion\.sub\.startsWith|assertion\.sub\.contains/);
  assert.doesNotMatch(locals, /repo:\$\{local\.github_repo\}:environment/);
  assert.match(foundation, /"attribute\.repository_id"\s+=\s+"assertion\.repository_id"/);
  assert.match(foundation, /"attribute\.repository_owner_id"\s+=\s+"assertion\.repository_owner_id"/);
  assert.match(foundation, /assertion\.repository_id == '\$\{local\.github_repository_id\}'/);
  assert.match(foundation, /assertion\.repository_owner_id == '\$\{local\.github_repository_owner_id\}'/);
  assert.doesNotMatch(foundation, /repo:\$\{local\.github_repo\}:ref:\$\{local\.github_ref\}/);
  assert.match(foundation, /member\s+=\s+"principal:\/\/iam\.googleapis\.com\/\$\{google_iam_workload_identity_pool\.github\[0\]\.name\}\/subject\/\$\{local\.github_environment_subjects\.production\}"/);
  assert.match(imageRelease, /member\s+=\s+"principal:\/\/iam\.googleapis\.com\/\$\{google_iam_workload_identity_pool\.github\[0\]\.name\}\/subject\/\$\{local\.github_environment_subjects\.image_release_phase_a\}"/);
  assert.match(imageRelease, /member\s+=\s+"principal:\/\/iam\.googleapis\.com\/\$\{google_iam_workload_identity_pool\.github\[0\]\.name\}\/subject\/\$\{local\.github_environment_subjects\.image_release_phase_b\}"/);
  const wifBindings = `${foundation}\n${imageRelease}`;
  assert.equal((wifBindings.match(/principal:\/\/iam\.googleapis\.com\/\$\{google_iam_workload_identity_pool\.github\[0\]\.name\}\/subject\//g) || []).length, 4);
  assert.doesNotMatch(wifBindings, /principalSet:\/\/iam\.googleapis\.com\/\$\{google_iam_workload_identity_pool\.github\[0\]\.name\}\/attribute\.repository/);
  assert.deepEqual((locals.match(/azylgo-(?:cloudflare-tunnel-token|private-ai-tunnel-hmac)/g) || []).sort(), [
    "azylgo-cloudflare-tunnel-token",
    "azylgo-private-ai-tunnel-hmac",
  ]);
  assert.match(foundation, /roles\/secretmanager\.secretVersionAdder/);
  assert.equal((foundation.match(/serviceAccount:\$\{google_service_account\.github_secret_importer\[0\]\.email\}/g) || []).length, 1);
  const source = await terraformSource();
  assert.doesNotMatch(source, /wake_hmac|private-ai-wake-hmac/i);
  assert.doesNotMatch(source, /resource "google_service_account_key"/);
  assert.doesNotMatch(source, /resource "google_secret_manager_secret_version"/);
  assert.match(foundation, /fetch_secret_data = false/);
});

test("managed image-release bootstrap is regional, keyless and separates submitter, builder and preflight authority", async () => {
  const [bootstrap, preflight, locals, outputs] = await Promise.all([
    text("image-release-bootstrap.tf"), text("preflight-job.tf"), text("locals.tf"), text("outputs.tf"),
  ]);
  assert.match(locals, /"cloudbuild\.googleapis\.com"/);
  assert.match(locals, /"containeranalysis\.googleapis\.com"/);
  assert.match(bootstrap, /resource "google_artifact_registry_repository" "image_release"/);
  assert.match(bootstrap, /location\s+=\s+local\.region/);
  assert.match(bootstrap, /immutable_tags\s+=\s+true/);
  assert.match(bootstrap, /resource "google_kms_crypto_key" "image_signing"/);
  assert.match(bootstrap, /purpose\s+=\s+"ASYMMETRIC_SIGN"/);
  assert.match(bootstrap, /algorithm\s+=\s+"EC_SIGN_P256_SHA256"/);
  assert.match(bootstrap, /resource "google_service_account" "image_release_submitter"/);
  assert.match(bootstrap, /resource "google_service_account" "image_builder"/);
  assert.match(bootstrap, /resource "google_service_account" "distributed_preflight"/);
  assert.match(bootstrap, /github_image_release_wif/);
  assert.match(bootstrap, /roles\/cloudbuild\.builds\.editor/);
  const submitterServiceUsage = bootstrap.match(
    /resource "google_project_iam_member" "image_release_submitter_service_usage" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(submitterServiceUsage, /project\s+=\s+var\.project_id/);
  assert.match(submitterServiceUsage, /role\s+=\s+"roles\/serviceusage\.serviceUsageConsumer"/);
  assert.match(submitterServiceUsage, /google_service_account\.image_release_submitter\[0\]\.email/);
  const submitterBucketReader = bootstrap.match(
    /resource "google_storage_bucket_iam_member" "image_release_submitter_source_bucket_reader" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(submitterBucketReader, /bucket\s+=\s+"\$\{var\.project_id\}_cloudbuild"/);
  assert.match(submitterBucketReader, /role\s+=\s+"roles\/storage\.legacyBucketReader"/);
  assert.match(submitterBucketReader, /google_service_account\.image_release_submitter\[0\]\.email/);
  const submitterSourceCreator = bootstrap.match(
    /resource "google_storage_bucket_iam_member" "image_release_submitter_source_creator" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(submitterSourceCreator, /bucket\s+=\s+"\$\{var\.project_id\}_cloudbuild"/);
  assert.match(submitterSourceCreator, /role\s+=\s+"roles\/storage\.objectCreator"/);
  assert.match(submitterSourceCreator, /google_service_account\.image_release_submitter\[0\]\.email/);
  const builderSourceReader = bootstrap.match(
    /resource "google_storage_bucket_iam_member" "image_builder_source_reader" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(builderSourceReader, /bucket\s+=\s+"\$\{var\.project_id\}_cloudbuild"/);
  assert.match(builderSourceReader, /role\s+=\s+"roles\/storage\.legacyObjectReader"/);
  assert.match(builderSourceReader, /google_service_account\.image_builder\[0\]\.email/);
  assert.doesNotMatch(builderSourceReader, /condition|roles\/storage\.(?:objectViewer|objectUser|objectAdmin|admin)/);
  const builderKmsSigner = bootstrap.match(
    /resource "google_kms_crypto_key_iam_member" "image_builder_signer" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(builderKmsSigner, /count\s+=\s+local\.enabled_count/);
  assert.match(builderKmsSigner, /crypto_key_id\s+=\s+google_kms_crypto_key\.image_signing\[0\]\.id/);
  assert.match(builderKmsSigner, /role\s+=\s+"roles\/cloudkms\.signerVerifier"/);
  assert.match(builderKmsSigner, /google_service_account\.image_builder\[0\]\.email/);
  const builderKmsMetadataViewer = bootstrap.match(
    /resource "google_kms_crypto_key_iam_member" "image_builder_metadata_viewer" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(builderKmsMetadataViewer, /count\s+=\s+local\.enabled_count/);
  assert.match(builderKmsMetadataViewer, /crypto_key_id\s+=\s+google_kms_crypto_key\.image_signing\[0\]\.id/);
  assert.match(builderKmsMetadataViewer, /role\s+=\s+"roles\/cloudkms\.viewer"/);
  assert.match(builderKmsMetadataViewer, /google_service_account\.image_builder\[0\]\.email/);
  assert.equal((bootstrap.match(/roles\/cloudkms\.viewer/g) || []).length, 1);
  const phaseBPublicKeyViewer = bootstrap.match(
    /resource "google_kms_crypto_key_iam_member" "phase_b_public_key_viewer" \{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(phaseBPublicKeyViewer, /role\s+=\s+"roles\/cloudkms\.publicKeyViewer"/);
  assert.doesNotMatch(phaseBPublicKeyViewer, /roles\/cloudkms\.viewer/);
  assert.match(bootstrap, /roles\/artifactregistry\.writer/);
  assert.match(bootstrap, /roles\/storage\.objectCreator/);
  assert.match(bootstrap, /roles\/storage\.objectViewer/);
  assert.doesNotMatch(bootstrap, /roles\/(?:owner|editor)|roles\/storage\.(?:admin|objectAdmin|objectUser)|service_account_key|serviceAccountTokenCreator/);
  for (const projectBinding of bootstrap.matchAll(
    /resource "google_project_iam_member" "[^"]+" \{[\s\S]*?\n\}/g,
  )) assert.doesNotMatch(projectBinding[0], /roles\/(?:storage\.|cloudkms\.viewer)/);
  assert.match(bootstrap, /public_access_prevention\s+=\s+"enforced"/);
  assert.match(bootstrap, /uniform_bucket_level_access\s+=\s+true/);
  assert.match(bootstrap, /retention_period\s+=\s+2592000/);
  assert.match(outputs, /output "image_release_bootstrap"/);
  assert.match(outputs, /public_key_digest_recorded\s+=\s+false/);
  assert.match(outputs, /preflight_job_recorded\s+=\s+true/);
  assert.match(preflight, /resource "google_cloud_run_v2_job" "distributed_preflight"/);
  assert.match(preflight, /max_retries\s+=\s+0/);
  assert.match(preflight, /task_count\s+=\s+1/);
  assert.match(preflight, /parallelism\s+=\s+1/);
  assert.match(preflight, /egress\s+=\s+"ALL_TRAFFIC"/);
  assert.match(preflight, /tags\s+=\s+\["azylgo-ai-runtime"\]/);
  assert.match(preflight, /bucket\s+=\s+var\.artifact_bucket_name[\s\S]*?read_only\s+=\s+true/);
  assert.match(preflight, /roles\/run\.developer/);
  assert.match(preflight, /roles\/run\.invoker/);
  assert.match(preflight, /ignore_changes\s+=\s+\[[\s\S]*?client,[\s\S]*?client_version,[\s\S]*?containers\[0\]\.image,[\s\S]*?containers\[0\]\.command,[\s\S]*?containers\[0\]\.args,[\s\S]*?\]/);
  assert.doesNotMatch(preflight, /start_execution_token|run_execution_token/);
});

test("secret payloads are never Terraform values and helper logs stay content-free", async () => {
  const source = await terraformSource();
  const bootstrap = await text(join("secret-bootstrap", "server.mjs"));
  const proxy = await text(join("service-proxy", "server.mjs"));
  assert.doesNotMatch(source, /^\s*secret_data\s+=|^\s*plaintext\s+=|^\s*private_key\s+=/m);
  assert.match(source, /secret_key_ref/);
  assert.match(source, /version\s+=\s+var\.secret_versions/);
  assert.match(bootstrap, /delete process\.env\[name\]/);
  assert.match(bootstrap, /timingSafeEqual/);
  assert.doesNotMatch(bootstrap, /console\.|JSON\.stringify\(\{\s*(?:value|secret)|process\.(?:stdout|stderr)\.write\([^\n]*(?:value|expected|existing)/);
  assert.match(bootstrap, /files: written/);
  assert.match(bootstrap, /AZYLGO_SECRET_GATEWAY_TLS_CA", "gateway_tls_ca"/);
  assert.match(source, /tlsCaPath\s+=\s+"\/runtime-secrets\/gateway_tls_ca"/);
  assert.match(proxy, /route\.tlsCaPath !== "\/runtime-secrets\/gateway_tls_ca"/);
});

test("proxy listens immediately, holds the first request and never logs path or body", async () => {
  const proxy = await text(join("service-proxy", "server.mjs"));
  assert.match(proxy, /startupRetrySeconds/);
  assert.match(proxy, /async function waitForTarget/);
  assert.match(proxy, /await waitForTarget\(route, incoming\)/);
  assert.ok(proxy.indexOf("await waitForTarget(route, incoming)") < proxy.indexOf("pipeline(incoming, upstream"));
  assert.match(proxy, /server\.listen\(route\.listenPort, "0\.0\.0\.0"/);
  assert.match(proxy, /incoming\.method === "GET" && parsed\.pathname === "\/health\/live"/);
  assert.doesNotMatch(proxy, /requestBody|responseBody|parsed\.pathname,[\s\n]*result/);
  assert.match(proxy, /route: route\.name/);
});

test("DNS authorization writer rejects anything except the exact non-secret handoff", async () => {
  const scriptPath = join(moduleDirectory, "materialize-cloudflare-dns-authorization.mjs");
  const result = spawnSync(process.execPath, [scriptPath], { input: "{}", encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /CONTRACT_INVALID/);
  const writer = await text("materialize-cloudflare-dns-authorization.mjs");
  assert.match(writer, /cloudflare-dns-authorization\.json/);
  assert.match(writer, /flag: "wx"/);
  assert.match(writer, /validationOnly !== true/);
  assert.match(writer, /publicOriginRouteCreated !== false/);
});

test("runbook admits every material blocker and forbids readiness claims without real evidence", async () => {
  const readme = await text("README.md");
  for (const statement of [
    "foundation provisioned, runtime candidate disabled",
    "708128ms",
    "CLOUD_RUN_DISTRIBUTED_PREFLIGHT_NOT_EXECUTED",
    "capability-first Cloudflare boundary is now checked in",
    "dossier bytes are neither consumed nor submitted before readiness",
    "gcs-generation-cas-v1",
    "private-ai-runtime/v1",
    "two-instance CAS conflict",
    "private-ai/governance/dpia-and-operational-approval.2026-09-01.json",
    "continuously billed",
    "No external forwarding rule",
  ]) assert.match(readme, new RegExp(statement.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
  assert.match(readme, /accepts only the exact `localhost` router contract on ports 18081-18084/);
  assert.doesNotMatch(readme, /CLOUD_RUN_WAKE_PROTOCOL_NOT_IMPLEMENTED|PRIVATE_AI_WAKE_URL|wake_hmac|private-ai-wake-hmac/i);
});

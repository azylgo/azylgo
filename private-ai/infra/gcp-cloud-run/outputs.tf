output "deployment_profile" {
  description = "Reviewed Cloud Run profile contract and its fail-closed status."
  value = {
    id                  = local.profile_id
    status              = local.deployment_profile.status
    activation_allowed  = local.deployment_profile.activation.allowed
    activation_blockers = local.deployment_profile.activation.blockers
    region              = local.region
    service_count       = local.deployment_profile.execution.serviceCount
  }
}

output "github_wif_handoff" {
  description = "Keyless GitHub-main identity contract for creating and compensating versions on exactly two Cloudflare handoff secrets."
  value = var.provision_resources ? {
    workload_identity_provider = google_iam_workload_identity_pool_provider.github[0].name
    service_account            = google_service_account.github_secret_importer[0].email
    repository                 = local.github_repo
    ref                        = local.github_ref
    secret_ids                 = local.control_plane_secret_ids
    secret_scope               = "resource-level-exact-two"
    secret_version_roles = {
      add_only_compatibility = "roles/secretmanager.secretVersionAdder"
      lifecycle_compensation = "roles/secretmanager.secretVersionManager"
    }
    payload_access           = false
    project_wide_secret_role = false
  } : null
}

output "cloudflare_validation_cname" {
  description = "The only public DNS record emitted by this module: Certificate Manager validation CNAME, never an origin route."
  value = var.provision_resources ? {
    name = google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].name
    type = google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].type
    data = google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].data
  } : null
}

output "cloudflare_dns_authorization_contract" {
  description = "Exact non-secret artifact contract consumed by the fail-closed Cloudflare bootstrap."
  value = var.provision_resources ? {
    schemaVersion       = "azylgo.gcp.cloudflare-dns-authorization.v1"
    projectId           = var.project_id
    region              = local.region
    certificateHostname = local.origin_hostname
    record = {
      type = google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].type
      name = google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].name
      data = google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].data
    }
    validationOnly           = true
    publicOriginRouteCreated = false
  } : null

  precondition {
    condition = !var.provision_resources || (
      google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].type == "CNAME" &&
      endswith(google_certificate_manager_dns_authorization.origin[0].dns_resource_record[0].name, ".azylgo.pl.")
    )
    error_message = "Certificate Manager must emit a validation-only CNAME under azylgo.pl."
  }
}

output "private_origin" {
  description = "Private internal origin contract. It exists at Gate A, but receives no Cloudflare traffic until Gate B attaches the connector."
  value = var.provision_resources && var.provision_runtime_candidate ? {
    hostname       = local.origin_hostname
    private_ipv4   = google_compute_address.origin[0].address
    port           = 8443
    tls_validation = "verify_full"
    public_route   = false
  } : null
}

output "private_model_vip" {
  description = "Private shared model VIP and fixed listener ports; never publish in public DNS."
  value = var.provision_resources && var.provision_runtime_candidate ? {
    private_ipv4 = google_compute_address.models[0].address
    ports = {
      ocr         = 18081
      translation = 18082
      retrieval   = 18083
      gpu         = 18084
    }
  } : null
}

output "state_bucket" {
  description = "Private CMEK GCS bucket for bounded generation-CAS job metadata and idempotency pointers; inputs and results are not stored here."
  value       = var.provision_resources ? google_storage_bucket.runtime_state[0].name : null
}

output "cloudflare_connector_worker_pool" {
  description = "GA outbound-only Worker Pool name. This is continuously billed at one instance while activated and has no endpoint."
  value       = local.traffic_count == 1 ? google_cloud_run_v2_worker_pool.cloudflare_connector[0].name : null
}

output "runtime_candidate_contract" {
  description = "Content-free two-gate runtime state. Gate A retains the isolated internal plane; Gate B adds only the outbound connector path."
  value = {
    schemaVersion         = "azylgo.private-ai.cloud-run-runtime-candidate.v1"
    foundationProvisioned = var.provision_resources
    candidateProvisioned  = var.provision_runtime_candidate
    trafficActivated      = var.activate_runtime
    runtimeStage          = local.runtime_stage
    runtimeEntrypoint     = local.runtime_entrypoint
    imageSourceSha        = var.provision_runtime_candidate ? var.runtime_image_source_sha : null
    manifest = var.provision_runtime_candidate ? {
      bucket    = var.runtime_manifest_bucket_name
      object    = var.runtime_manifest_object_path
      mountPath = local.runtime_manifest_path
      readOnly  = true
    } : null
    phaseB = var.provision_runtime_candidate ? {
      evidenceObject = var.phase_b_evidence_object
      evidenceSha256 = var.phase_b_evidence_sha256
    } : null
    internalServices = var.provision_runtime_candidate ? concat(
      sort([for service in values(local.model_services) : service.service_name]),
      ["azylgo-private-ai-gateway", "azylgo-private-ai-gpu"],
    ) : []
    connectorAttached = local.traffic_count == 1
    rollback = {
      activeToCandidateRemoves = ["google_cloud_run_v2_worker_pool.cloudflare_connector"]
      privateRuntimeRetained   = true
    }
  }
}

output "runtime_evidence_job_contract" {
  description = "Content-free candidate-only runtime evidence Job contract; it never exposes secret payloads or provider responses."
  value = local.runtime_count == 1 ? {
    projectId                 = var.project_id
    region                    = local.region
    sourceSha                 = var.runtime_image_source_sha
    jobName                   = google_cloud_run_v2_job.runtime_evidence[0].name
    serviceAccount            = google_service_account.runtime_evidence[0].email
    policySha256              = local.runtime_evidence_job_policy_sha256
    taskCount                 = 1
    parallelism               = 1
    maxRetries                = 0
    externalTimeoutSeconds    = 2700
    internalDeadlineSeconds   = 2400
    candidatePhaseOnly        = true
    executionAuthorityActive  = local.runtime_evidence_authority_count == 1
    executionOverridesAllowed = false
    inertAfterActivation      = var.activate_runtime
    launchDescriptorObject    = local.runtime_evidence_launch_object
    launchDescriptorPublisher = "foundation-bootstrap-same-plan-principal-v1"
  } : null
}

output "image_release_bootstrap" {
  description = "Non-secret immutable-image bootstrap handoff. Public-key digest and exact key version are recorded after apply."
  value = var.provision_resources ? {
    artifact_registry_repository                    = google_artifact_registry_repository.image_release[0].repository_id
    workload_identity_provider                      = google_iam_workload_identity_pool_provider.github[0].name
    submitter_service_account                       = google_service_account.image_release_submitter[0].email
    builder_service_account                         = google_service_account.image_builder[0].email
    phaseBOrchestratorServiceAccount                = google_service_account.phase_b_orchestrator[0].email
    productionGpuProofJob                           = google_cloud_run_v2_job.production_gpu_proof[0].name
    productionGpuProofServiceAccount                = google_service_account.production_gpu_proof[0].email
    productionGpuProofJobPolicySha256               = local.production_gpu_proof_job_policy_sha256
    distributedPreflightNetworkPolicyEvidenceSha256 = local.distributed_preflight_job_policy_sha256
    preflight_service_account                       = google_service_account.distributed_preflight[0].email
    image_signing_key                               = google_kms_crypto_key.image_signing[0].id
    release_evidence_bucket                         = google_storage_bucket.release_evidence[0].name
    runtime_network                                 = google_compute_network.runtime[0].name
    runtime_subnetwork                              = google_compute_subnetwork.runtime[0].name
    public_key_digest_recorded                      = false
    preflight_job                                   = google_cloud_run_v2_job.distributed_preflight[0].name
    preflight_job_recorded                          = true
  } : null
}

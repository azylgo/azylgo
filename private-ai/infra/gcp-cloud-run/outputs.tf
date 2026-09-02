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

output "private_origin_reservation" {
  description = "Stable RFC1918 gateway frontend reservation. At foundation-only state it is explicitly non-serving: no forwarding rule, connector, public route or user traffic is attached."
  value = var.provision_resources ? {
    schemaVersion          = "azylgo.private-ai.gateway-frontend-reservation.v1"
    hostname               = local.origin_hostname
    privateIpv4            = google_compute_address.origin[0].address
    port                   = 8443
    tlsValidation          = "verify_full"
    reserved               = true
    forwardingRuleAttached = local.runtime_count == 1
    connectorAttached      = local.connector_count == 1
    userTrafficActivated   = local.traffic_count == 1
    publicRouteCreated     = false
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
  description = "GA outbound-only connector-candidate Worker Pool name. It is continuously billed at one instance, has no endpoint and does not itself authorize user traffic."
  value       = local.connector_count == 1 ? google_cloud_run_v2_worker_pool.cloudflare_connector[0].name : null
}

output "runtime_manifest_bucket_contract" {
  description = "Content-free foundation-managed immutable runtime-manifest storage and bounded Phase-B authority contract."
  value = var.provision_resources ? {
    schemaVersion          = "azylgo.private-ai.runtime-manifest-bucket.v1"
    bucket                 = google_storage_bucket.runtime_manifest[0].name
    region                 = local.region
    defaultKmsKey          = google_kms_crypto_key.runtime_manifest[0].id
    uniformBucketAccess    = true
    publicAccessPrevention = "enforced"
    versioning             = true
    softDeleteSeconds      = 604800
    retentionSeconds       = 2592000
    immutablePrefix        = local.runtime_manifest_candidate_prefix
    phaseBOrchestrator     = google_service_account.phase_b_orchestrator[0].email
    phaseBCustomRole       = google_project_iam_custom_role.phase_b_runtime_manifest_objects[0].name
    phaseBPermissions = [
      "storage.objects.create",
      "storage.objects.get",
    ]
    modelManifestPath  = "runtime-candidates/<source-sha>/<manifest-canonical-sha>/model-manifest.json"
    profilePath        = "runtime-candidates/<source-sha>/<profile-canonical-sha>/profile.release.json"
    listAllowed        = false
    deleteAllowed      = false
    updateAllowed      = false
    overwriteAllowed   = false
    bucketAdminAllowed = false
  } : null
}

output "runtime_candidate_contract" {
  description = "Content-free two-gate runtime state. Gate A retains the isolated internal plane; Gate B adds only the outbound connector path."
  value = {
    schemaVersion                 = "azylgo.private-ai.cloud-run-runtime-candidate.v2"
    foundationProvisioned         = var.provision_resources
    candidateProvisioned          = var.provision_runtime_candidate
    connectorCandidateProvisioned = var.provision_connector_candidate
    trafficActivated              = var.activate_runtime
    runtimeStage                  = local.runtime_stage
    runtimeEntrypoint             = local.runtime_entrypoint
    imageSourceSha                = var.provision_runtime_candidate ? var.runtime_image_source_sha : null
    reviewSha                     = var.activate_runtime ? var.runtime_review_sha : null
    promotionSha                  = var.activate_runtime ? var.runtime_promotion_sha : null
    manifest = var.provision_runtime_candidate ? {
      bucket                    = var.runtime_manifest_bucket_name
      source                    = var.activate_runtime ? "stage-production" : "gate-a-candidate"
      candidateObject           = var.runtime_manifest_object_path
      object                    = local.runtime_effective_manifest_object_path
      generationQualifiedObject = var.activate_runtime ? var.runtime_production_manifest_object : null
      canonicalSha256           = var.activate_runtime ? var.runtime_production_manifest_canonical_sha256 : split("/", var.runtime_manifest_object_path)[2]
      rawSha256                 = var.activate_runtime ? var.runtime_production_manifest_raw_sha256 : null
      mountPath                 = local.runtime_manifest_path
      readOnly                  = true
    } : null
    stageProductionReceipt = var.activate_runtime ? {
      object = var.runtime_stage_production_receipt_object
      sha256 = var.runtime_stage_production_receipt_sha256
    } : null
    phaseB = var.provision_runtime_candidate ? {
      evidenceObject = var.phase_b_evidence_object
      evidenceSha256 = var.phase_b_evidence_sha256
    } : null
    internalServices = var.provision_runtime_candidate ? concat(
      sort([for service in values(local.model_services) : service.service_name]),
      ["azylgo-private-ai-gateway", "azylgo-private-ai-gpu"],
    ) : []
    connectorAttached = local.connector_count == 1
    rollback = {
      activeToConnectorCandidateRetains = [
        "google_cloud_run_v2_worker_pool.cloudflare_connector",
        "google_secret_manager_secret_iam_member.connector_token_access",
      ]
      connectorCandidateToCandidateRemoves = [
        "google_cloud_run_v2_worker_pool.cloudflare_connector",
        "google_secret_manager_secret_iam_member.connector_token_access",
      ]
      privateRuntimeRetained = true
    }
  }
}

output "runtime_evidence_authority_contract" {
  description = "Content-free candidate authority state, including the Phase-B controller's exact-name launch-descriptor read needed before it invokes the evidence Job."
  value = local.runtime_count == 1 ? {
    schemaVersion                    = "azylgo.private-ai.runtime-evidence-authority.v1"
    active                           = local.runtime_evidence_authority_count == 1
    phaseBLaunchDescriptorReadActive = local.runtime_evidence_authority_count == 1
    phaseBReleaseEvidenceReadActive  = local.phase_b_release_authority_count == 1
    phaseBServiceAccount             = google_service_account.phase_b_orchestrator[0].email
    launchDescriptorObject           = local.runtime_evidence_launch_object
    exactObjectNameCondition         = true
    permissions                      = ["storage.objects.get"]
    releaseEvidenceRole              = google_project_iam_custom_role.phase_b_release_evidence_reader[0].name
    releaseEvidencePrefixes          = ["private-ai-release/phase-a/", "private-ai-release/phase-b/"]
    listAllowed                      = false
    mutationAllowed                  = false
  } : null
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
    gatewayService            = google_cloud_run_v2_service.gateway[0].name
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
    stageCandidateReceipt = {
      object = var.runtime_candidate_stage_receipt_object
      sha256 = var.runtime_candidate_stage_receipt_sha256
    }
    candidateManifest = {
      object                   = "gs://${var.runtime_manifest_bucket_name}/${var.runtime_manifest_object_path}"
      baseCanonicalSha256      = var.runtime_evidence_candidate_manifest_sha256
      generatedCanonicalSha256 = split("/", var.runtime_manifest_object_path)[2]
    }
    candidateProfile = {
      object          = "gs://${var.runtime_manifest_bucket_name}/${var.runtime_evidence_profile_object_path}"
      canonicalSha256 = var.runtime_evidence_candidate_profile_sha256
    }
    phaseB = {
      object = var.phase_b_evidence_object
      sha256 = var.phase_b_evidence_sha256
    }
    outputObject  = local.runtime_evidence_output_object
    casBucket     = google_storage_bucket.runtime_state[0].name
    privateOrigin = "https://${local.origin_hostname}:8443"
    container = {
      name    = "runtime-evidence"
      image   = var.images.gateway_runtime
      command = ["node"]
      args    = ["src/runtime-evidence-probe.mjs"]
      cpu     = "1"
      memory  = "1Gi"
    }
    hmacSecret = {
      secretId  = var.secret_versions.tunnel_hmac.secret_id
      version   = var.secret_versions.tunnel_hmac.version
      mountPath = "/runtime-secrets"
      filePath  = "/runtime-secrets/tunnel_hmac_secret"
      fileMode  = 256
    }
    network = {
      egress     = "ALL_TRAFFIC"
      network    = google_compute_network.runtime[0].name
      subnetwork = google_compute_subnetwork.runtime[0].name
      tags       = ["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"]
    }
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

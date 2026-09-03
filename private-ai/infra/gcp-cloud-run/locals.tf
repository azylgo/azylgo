locals {
  region                           = var.deployment_region
  enabled_count                    = var.provision_resources ? 1 : 0
  runtime_count                    = var.provision_resources && var.provision_runtime_candidate ? 1 : 0
  connector_count                  = var.provision_resources && var.provision_runtime_candidate && var.provision_connector_candidate ? 1 : 0
  traffic_count                    = var.provision_resources && var.provision_runtime_candidate && var.activate_runtime ? 1 : 0
  runtime_evidence_authority_count = local.runtime_count == 1 && !var.activate_runtime ? 1 : 0
  phase_b_release_authority_count  = local.enabled_count == 1 && !var.activate_runtime ? 1 : 0

  # Compatibility alias for parent-owned active resources. New runtime
  # resources must use runtime_count, connector resources connector_count,
  # and application-serving state traffic_count.
  active_count = local.traffic_count

  profile_id                        = "gcp-cloud-run-europe-west4-split-l4-v1"
  origin_hostname                   = "private-ai-origin.azylgo.pl"
  metadata_object_prefix            = "private-ai-runtime/v1"
  release_evidence_bucket_name      = "${var.project_id}-release-evidence-eu"
  runtime_manifest_bucket_name      = "azylgo-private-ai-20260831-runtime-manifest-eu"
  runtime_manifest_candidate_prefix = "runtime-candidates/"
  github_repo_owner                 = "azylgo"
  github_repo_name                  = "azylgo"
  github_repository_owner_id        = "311873853"
  github_repository_id              = "1319572211"
  github_repo                       = "${local.github_repo_owner}/${local.github_repo_name}"
  github_immutable_repo             = "${local.github_repo_owner}@${local.github_repository_owner_id}/${local.github_repo_name}@${local.github_repository_id}"
  github_ref                        = "refs/heads/main"
  github_environment_subjects = {
    image_release_phase_a     = "repo:${local.github_immutable_repo}:environment:private-ai-image-release-phase-a"
    image_release_phase_b     = "repo:${local.github_immutable_repo}:environment:private-ai-image-release-phase-b"
    runtime_evidence_producer = "repo:${local.github_immutable_repo}:environment:private-ai-runtime-evidence-producer"
    production                = "repo:${local.github_immutable_repo}:environment:production"
  }
  github_subject_condition = join(" || ", [
    for subject in values(local.github_environment_subjects) : "assertion.sub == '${subject}'"
  ])

  deployment_profile = jsondecode(file("${path.module}/profile.release.json"))
  runtime_profile_gate_satisfied = var.activate_runtime ? (
    local.deployment_profile.profileId == local.profile_id &&
    local.deployment_profile.status == "release-approved" &&
    local.deployment_profile.activation.allowed == true &&
    length(local.deployment_profile.activation.blockers) == 0
    ) : (
    local.deployment_profile.profileId == local.profile_id &&
    local.deployment_profile.status == "candidate-disabled" &&
    local.deployment_profile.activation.allowed == false &&
    length(local.deployment_profile.activation.blockers) > 0
  )

  protected_labels = {
    application = "azylgo-private-ai"
    data_class  = "special-category"
    environment = "production"
    managed_by  = "terraform"
  }

  required_services = toset([
    "artifactregistry.googleapis.com",
    "certificatemanager.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudkms.googleapis.com",
    "compute.googleapis.com",
    "containeranalysis.googleapis.com",
    "dns.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "monitoring.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "vpcaccess.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])

  control_plane_secret_ids = {
    tunnel_token = "azylgo-cloudflare-tunnel-token"
    tunnel_hmac  = "azylgo-private-ai-tunnel-hmac"
  }

  runtime_secret_versions = {
    for purpose, ref in var.secret_versions : purpose => ref
  }

  runtime_candidate_secret_versions = {
    for purpose, ref in var.secret_versions : purpose => ref
    if purpose != "tunnel_token"
  }

  runtime_stage                           = var.activate_runtime ? "production" : "isolated-evidence"
  runtime_entrypoint                      = var.activate_runtime ? "application-serving" : "isolated-evidence-probe"
  runtime_production_manifest_object_path = trimprefix(split("#", var.runtime_production_manifest_object)[0], "gs://${local.runtime_manifest_bucket_name}/")
  runtime_effective_manifest_object_path  = var.activate_runtime ? local.runtime_production_manifest_object_path : var.runtime_manifest_object_path
  runtime_manifest_path                   = "/runtime-manifest/${local.runtime_effective_manifest_object_path}"

  runtime_stage_environment = merge(
    {
      AZYLGO_RUNTIME_STAGE      = local.runtime_stage
      AZYLGO_RUNTIME_ENTRYPOINT = local.runtime_entrypoint
    },
    var.activate_runtime ? tomap({
      AZYLGO_RUNTIME_SOURCE_SHA                      = var.runtime_image_source_sha
      AZYLGO_RUNTIME_REVIEW_SHA                      = var.runtime_review_sha
      AZYLGO_RUNTIME_PROMOTION_SHA                   = var.runtime_promotion_sha
      AZYLGO_RUNTIME_MANIFEST_RAW_SHA256             = var.runtime_production_manifest_raw_sha256
      AZYLGO_RUNTIME_STAGE_PRODUCTION_RECEIPT_OBJECT = var.runtime_stage_production_receipt_object
      AZYLGO_RUNTIME_STAGE_PRODUCTION_RECEIPT_SHA256 = var.runtime_stage_production_receipt_sha256
      }) : tomap({
      AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA = var.runtime_image_source_sha
      AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT   = var.phase_b_evidence_object
      AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256   = var.phase_b_evidence_sha256
    }),
  )

  cloudflare_tunnel_ipv4_cidrs = [
    "198.41.192.7/32", "198.41.192.27/32", "198.41.192.37/32", "198.41.192.47/32",
    "198.41.192.57/32", "198.41.192.67/32", "198.41.192.77/32", "198.41.192.107/32",
    "198.41.192.167/32", "198.41.192.227/32", "198.41.200.13/32", "198.41.200.23/32",
    "198.41.200.33/32", "198.41.200.43/32", "198.41.200.53/32", "198.41.200.63/32",
    "198.41.200.73/32", "198.41.200.113/32", "198.41.200.193/32", "198.41.200.233/32",
  ]

  model_services = {
    ocr = {
      service_name  = "azylgo-private-ai-ocr"
      host          = "ocr.private-ai.azylgo.internal"
      frontend_port = 18081
      adapter_port  = 8081
      image         = var.images.ocr
      role          = "ocr-layout"
      model_id      = "PaddlePaddle/PaddleOCR-VL-1.6"
      artifact_path = var.artifact_paths.ocr
      cpu           = "6"
      # Cloud Run caps a 6-vCPU container at 24 GiB. Keep the reviewed
      # 32-GiB service total by assigning the remaining memory to sidecars.
      memory        = "24Gi"
      proxy_cpu     = "1"
      proxy_memory  = "4Gi"
      secret_memory = "4Gi"
    }
    translation = {
      service_name  = "azylgo-private-ai-translation"
      host          = "translation.private-ai.azylgo.internal"
      frontend_port = 18082
      adapter_port  = 8082
      image         = var.images.translation
      role          = "document-translation"
      model_id      = "google/madlad400-3b-mt"
      artifact_path = var.artifact_paths.translation
      cpu           = "6"
      memory        = "24Gi"
      proxy_cpu     = "1"
      proxy_memory  = "4Gi"
      secret_memory = "4Gi"
    }
    retrieval = {
      service_name  = "azylgo-private-ai-retrieval"
      host          = "retrieval.private-ai.azylgo.internal"
      frontend_port = 18083
      adapter_port  = 8083
      image         = var.images.retrieval
      role          = "multilingual-retrieval"
      model_id      = "BAAI/bge-m3"
      artifact_path = var.artifact_paths.retrieval
      cpu           = "4"
      memory        = "14Gi"
      proxy_cpu     = "1"
      proxy_memory  = "1Gi"
      secret_memory = "1Gi"
    }
  }
}

check "profile_is_explicitly_release_approved" {
  assert {
    condition = !var.activate_runtime || (
      local.deployment_profile.profileId == local.profile_id &&
      local.deployment_profile.status == "release-approved" &&
      local.deployment_profile.activation.allowed == true &&
      length(local.deployment_profile.activation.blockers) == 0
    )
    error_message = "activate_runtime is locked until profile.release.json is validly release-authorized and explicitly promoted from candidate-disabled."
  }
}

check "runtime_candidate_profile_is_explicitly_disabled" {
  assert {
    condition = !var.provision_runtime_candidate || var.activate_runtime || (
      local.deployment_profile.profileId == local.profile_id &&
      local.deployment_profile.status == "candidate-disabled" &&
      local.deployment_profile.activation.allowed == false &&
      length(local.deployment_profile.activation.blockers) > 0
    )
    error_message = "Gate A accepts only the reviewed candidate-disabled profile with activation denied and explicit blockers."
  }
}

check "runtime_candidate_requires_foundation" {
  assert {
    condition     = !var.provision_runtime_candidate || var.provision_resources
    error_message = "provision_runtime_candidate cannot be true while provision_resources is false."
  }
}

check "connector_candidate_requires_runtime_candidate" {
  assert {
    condition = !var.provision_connector_candidate || (
      var.provision_resources && var.provision_runtime_candidate
    )
    error_message = "provision_connector_candidate cannot be true until Gate A has provisioned the private runtime candidate."
  }
}

check "runtime_activation_requires_candidate" {
  assert {
    condition = !var.activate_runtime || (
      var.provision_resources &&
      var.provision_runtime_candidate &&
      var.provision_connector_candidate
    )
    error_message = "activate_runtime cannot be true until both the private runtime candidate and connector candidate are provisioned."
  }
}

check "runtime_candidate_release_binding" {
  assert {
    condition = !var.provision_runtime_candidate || (
      startswith(var.phase_b_evidence_object, "gs://${local.release_evidence_bucket_name}/") &&
      var.runtime_manifest_bucket_name == local.runtime_manifest_bucket_name &&
      var.runtime_manifest_bucket_name != var.state_bucket_name
    )
    error_message = "Gate A requires the generation-qualified Phase-B object in the append-only release-evidence bucket and a runtime-manifest bucket distinct from mutable runtime state."
  }
}

check "fixed_cloudflare_secret_identities" {
  assert {
    condition = (
      var.secret_versions.tunnel_token.secret_id == local.control_plane_secret_ids.tunnel_token &&
      var.secret_versions.tunnel_hmac.secret_id == local.control_plane_secret_ids.tunnel_hmac
    )
    error_message = "Cloudflare handoff secret IDs are fixed by the cross-provider release contract."
  }
}

check "runtime_cidrs_are_distinct" {
  assert {
    condition     = length(distinct(values(var.network_cidrs))) == length(values(var.network_cidrs))
    error_message = "runtime, connector, frontend and proxy CIDRs must be distinct."
  }
}

check "state_and_artifact_buckets_are_distinct" {
  assert {
    condition     = !var.provision_runtime_candidate || var.state_bucket_name != var.artifact_bucket_name
    error_message = "The mutable generation-CAS metadata bucket must never be the read-only model artifact bucket."
  }
}

resource "google_kms_key_ring" "private_ai" {
  count = local.enabled_count

  project  = var.project_id
  name     = "azylgo-private-ai-eu"
  location = local.region

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.required]
}

resource "google_kms_crypto_key" "runtime_state" {
  count = local.enabled_count

  name                       = "runtime-state"
  key_ring                   = google_kms_key_ring.private_ai[0].id
  purpose                    = "ENCRYPT_DECRYPT"
  rotation_period            = "7776000s"
  destroy_scheduled_duration = "2592000s"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key" "runtime_manifest" {
  count = local.enabled_count

  name                       = "runtime-manifest"
  key_ring                   = google_kms_key_ring.private_ai[0].id
  purpose                    = "ENCRYPT_DECRYPT"
  rotation_period            = "7776000s"
  destroy_scheduled_duration = "2592000s"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key" "image_signing" {
  count = local.enabled_count

  name                       = "image-signing"
  key_ring                   = google_kms_key_ring.private_ai[0].id
  purpose                    = "ASYMMETRIC_SIGN"
  destroy_scheduled_duration = "2592000s"

  version_template {
    algorithm        = "EC_SIGN_P256_SHA256"
    protection_level = "SOFTWARE"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_artifact_registry_repository" "image_release" {
  count = local.enabled_count

  project       = var.project_id
  location      = local.region
  repository_id = "azylgo-private-ai"
  description   = "Immutable private AI Cloud Run release images."
  format        = "DOCKER"
  labels        = merge(var.labels, local.protected_labels, { purpose = "immutable-images" })

  docker_config {
    immutable_tags = true
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.required]
}

resource "google_service_account" "image_release_submitter" {
  count = local.enabled_count

  project      = var.project_id
  account_id   = "azylgo-image-submit"
  display_name = "AzylGo private AI image release submitter"
  description  = "GitHub-main-only WIF identity that may submit bounded Cloud Build releases and nothing else."

  depends_on = [google_project_service.required]
}

resource "google_service_account" "image_builder" {
  count = local.enabled_count

  project      = var.project_id
  account_id   = "azylgo-image-builder"
  display_name = "AzylGo private AI managed image builder"
  description  = "Dedicated Cloud Build executor for immutable private AI images."

  depends_on = [google_project_service.required]
}

resource "google_service_account" "phase_b_orchestrator" {
  count = local.enabled_count

  project      = var.project_id
  account_id   = "azylgo-ai-release-proof"
  display_name = "AzylGo private AI release proof orchestrator"
  description  = "GitHub-main-only WIF identity for the two named Phase-B proof Jobs and create-only evidence; it cannot build or sign images."

  depends_on = [google_project_service.required]
}

resource "google_service_account" "production_gpu_proof" {
  count = local.enabled_count

  project      = var.project_id
  account_id   = "azylgo-ai-gpu-proof"
  display_name = "AzylGo private AI production GPU proof"
  description  = "One-shot, token-free L4 proof workload identity with read-only model/input access and create-only evidence output."

  depends_on = [google_project_service.required]
}

resource "google_service_account" "distributed_preflight" {
  count = local.enabled_count

  project      = var.project_id
  account_id   = "azylgo-ai-preflight"
  display_name = "AzylGo private AI distributed preflight"
  description  = "Keyless one-shot verifier with read-only model access and create-only evidence output."

  depends_on = [google_project_service.required]
}

resource "google_storage_bucket" "release_evidence" {
  count = local.enabled_count

  project                     = var.project_id
  name                        = "${var.project_id}-release-evidence-eu"
  location                    = local.region
  storage_class               = "STANDARD"
  force_destroy               = false
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = merge(var.labels, local.protected_labels, { purpose = "release-evidence" })

  encryption {
    default_kms_key_name = google_kms_crypto_key.runtime_state[0].id
  }

  versioning {
    enabled = true
  }

  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  retention_policy {
    is_locked        = false
    retention_period = 2592000
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [
    google_kms_crypto_key_iam_member.gcs_state_encrypter,
    google_project_service.required,
  ]
}

resource "google_storage_bucket" "runtime_manifest" {
  count = local.enabled_count

  project                     = var.project_id
  name                        = local.runtime_manifest_bucket_name
  location                    = local.region
  storage_class               = "STANDARD"
  force_destroy               = false
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = merge(var.labels, local.protected_labels, { purpose = "runtime-manifest" })

  encryption {
    default_kms_key_name = google_kms_crypto_key.runtime_manifest[0].id
  }

  versioning {
    enabled = true
  }

  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  retention_policy {
    is_locked        = false
    retention_period = 2592000
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [
    google_kms_crypto_key_iam_member.gcs_runtime_manifest_encrypter,
    google_project_service.required,
  ]
}

resource "google_project_iam_custom_role" "phase_b_runtime_manifest_objects" {
  count = local.enabled_count

  project     = var.project_id
  role_id     = "azylgoRuntimeManifestObjects"
  title       = "AzylGo runtime manifest create and get"
  description = "Create and get only under the bucket-scoped runtime-candidates condition; no list, delete, update or bucket permission."
  stage       = "GA"
  permissions = [
    "storage.objects.create",
    "storage.objects.get",
  ]
}

resource "google_storage_bucket_iam_member" "phase_b_runtime_manifest_objects" {
  count = local.enabled_count

  bucket = google_storage_bucket.runtime_manifest[0].name
  role   = google_project_iam_custom_role.phase_b_runtime_manifest_objects[0].name
  member = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"

  condition {
    title       = "azylgo-runtime-candidates-create-get"
    description = "Create and get only exact source- and canonical-digest-bound runtime candidate objects."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${local.runtime_manifest_bucket_name}/objects/${local.runtime_manifest_candidate_prefix}\")"
  }
}

resource "google_project_iam_custom_role" "phase_b_production_preflight_objects" {
  count = local.enabled_count

  project     = var.project_id
  role_id     = "azylgoProductionPreflightObjects"
  title       = "AzylGo production preflight create and get"
  description = "Create and get only below the exact S0-bound immutable activation-preflight prefix in the model bucket; no list, update, delete or bucket permission."
  stage       = "GA"
  permissions = [
    "storage.objects.create",
    "storage.objects.get",
  ]
}

resource "google_storage_bucket_iam_member" "phase_b_production_preflight_objects" {
  count = local.runtime_evidence_authority_count

  bucket = var.artifact_bucket_name
  role   = google_project_iam_custom_role.phase_b_production_preflight_objects[0].name
  member = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"

  condition {
    title       = "exact-s0-production-preflight-create-get"
    description = "The release controller may CAS-create or byte-exact-read only immutable activation preflight attestations for the exact runtime-image S0."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${var.artifact_bucket_name}/objects/release/activation-preflight/${var.runtime_image_source_sha}/\")"
  }
}

resource "google_service_account_iam_member" "github_image_release_wif" {
  count = local.enabled_count

  service_account_id = google_service_account.image_release_submitter[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/subject/${local.github_environment_subjects.image_release_phase_a}"
}

resource "google_service_account_iam_member" "github_phase_b_wif" {
  count = local.enabled_count

  service_account_id = google_service_account.phase_b_orchestrator[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/subject/${local.github_environment_subjects.image_release_phase_b}"
}

resource "google_service_account_iam_member" "github_gate_a_producer_wif" {
  count = local.enabled_count

  service_account_id = google_service_account.phase_b_orchestrator[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/subject/${local.github_environment_subjects.runtime_evidence_producer}"
}

resource "google_project_iam_member" "image_release_submitter_builds" {
  count = local.enabled_count

  project = var.project_id
  role    = "roles/cloudbuild.builds.editor"
  member  = "serviceAccount:${google_service_account.image_release_submitter[0].email}"
}

resource "google_project_iam_member" "image_release_submitter_service_usage" {
  count = local.enabled_count

  project = var.project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = "serviceAccount:${google_service_account.image_release_submitter[0].email}"
}

resource "google_storage_bucket_iam_member" "image_release_submitter_source_bucket_reader" {
  count = local.enabled_count

  bucket = "${var.project_id}_cloudbuild"
  role   = "roles/storage.legacyBucketReader"
  member = "serviceAccount:${google_service_account.image_release_submitter[0].email}"
}

resource "google_storage_bucket_iam_member" "image_release_submitter_source_creator" {
  count = local.enabled_count

  bucket = "${var.project_id}_cloudbuild"
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.image_release_submitter[0].email}"
}

resource "google_service_account_iam_member" "submitter_acts_as_builder" {
  count = local.enabled_count

  service_account_id = google_service_account.image_builder[0].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.image_release_submitter[0].email}"
}

resource "google_storage_bucket_iam_member" "image_builder_source_reader" {
  count = local.enabled_count

  bucket = "${var.project_id}_cloudbuild"
  role   = "roles/storage.legacyObjectReader"
  member = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_artifact_registry_repository_iam_member" "image_builder_writer" {
  count = local.enabled_count

  project    = var.project_id
  location   = google_artifact_registry_repository.image_release[0].location
  repository = google_artifact_registry_repository.image_release[0].repository_id
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_kms_crypto_key_iam_member" "image_builder_signer" {
  count = local.enabled_count

  crypto_key_id = google_kms_crypto_key.image_signing[0].id
  role          = "roles/cloudkms.signerVerifier"
  member        = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_kms_crypto_key_iam_member" "image_builder_metadata_viewer" {
  count = local.enabled_count

  crypto_key_id = google_kms_crypto_key.image_signing[0].id
  role          = "roles/cloudkms.viewer"
  member        = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_project_iam_member" "image_builder_logs" {
  count = local.enabled_count

  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_storage_bucket_iam_member" "image_builder_evidence_creator" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_storage_bucket_iam_member" "image_builder_evidence_viewer" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.image_builder[0].email}"
}

resource "google_artifact_registry_repository_iam_member" "phase_b_image_reader" {
  count = local.enabled_count

  project    = var.project_id
  location   = google_artifact_registry_repository.image_release[0].location
  repository = google_artifact_registry_repository.image_release[0].repository_id
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_kms_crypto_key_iam_member" "phase_b_public_key_viewer" {
  count = local.enabled_count

  crypto_key_id = google_kms_crypto_key.image_signing[0].id
  role          = "roles/cloudkms.publicKeyViewer"
  member        = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_storage_bucket_iam_member" "phase_b_evidence_creator" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_project_iam_custom_role" "phase_b_release_evidence_reader" {
  count = local.enabled_count

  project     = var.project_id
  role_id     = "azylgoPhaseBReleaseEvidenceGet"
  title       = "AzylGo Phase B release evidence get"
  description = "Get only immutable Phase-A and Phase-B evidence objects under conditioned prefixes; no list or mutation permission."
  stage       = "GA"
  permissions = ["storage.objects.get"]
}

resource "google_storage_bucket_iam_member" "phase_b_evidence_viewer" {
  count = local.phase_b_release_authority_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = google_project_iam_custom_role.phase_b_release_evidence_reader[0].name
  member = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"

  condition {
    title       = "phase-b-exact-release-evidence-prefixes"
    description = "Phase B receives generation-qualified object references and may get objects only below the immutable Phase-A and Phase-B release prefixes."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${local.release_evidence_bucket_name}/objects/private-ai-release/phase-a/\") || resource.name.startsWith(\"projects/_/buckets/${local.release_evidence_bucket_name}/objects/private-ai-release/phase-b/\")"
  }
}

resource "google_storage_bucket_iam_member" "gpu_proof_model_reader" {
  count = local.enabled_count

  bucket = var.artifact_bucket_name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.production_gpu_proof[0].email}"
}

resource "google_storage_bucket_iam_member" "gpu_proof_evidence_creator" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.production_gpu_proof[0].email}"
}

resource "google_storage_bucket_iam_member" "gpu_proof_evidence_viewer" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.production_gpu_proof[0].email}"
}

resource "google_storage_bucket_iam_member" "preflight_model_reader" {
  count = local.enabled_count

  bucket = var.artifact_bucket_name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.distributed_preflight[0].email}"
}

resource "google_storage_bucket_iam_member" "preflight_evidence_creator" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.distributed_preflight[0].email}"
}

resource "google_storage_bucket_iam_member" "preflight_evidence_viewer" {
  count = local.enabled_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.distributed_preflight[0].email}"
}

# Legacy address retained for the exact, wrapper-audited authority handoff.
resource "google_service_account_iam_member" "builder_acts_as_preflight" {
  count = local.enabled_count

  service_account_id = google_service_account.distributed_preflight[0].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_service_account_iam_member" "phase_b_acts_as_gpu_proof" {
  count = local.enabled_count

  service_account_id = google_service_account.production_gpu_proof[0].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

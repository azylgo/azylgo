resource "google_project_service" "required" {
  for_each = var.provision_resources ? local.required_services : toset([])

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

data "google_project" "current" {
  count = local.enabled_count

  project_id = var.project_id
}

data "google_storage_project_service_account" "gcs" {
  count = local.enabled_count

  project = var.project_id

  # Keep this a plan-time read. The foundation wrapper verifies the GCS backend
  # before planning; an explicit API-resource dependency would defer the member
  # to apply and falsely force replacement of the existing KMS IAM member.
}

resource "google_service_account" "runtime" {
  for_each = var.provision_resources ? {
    gateway     = "azylgo-ai-run-gateway"
    ocr         = "azylgo-ai-run-ocr"
    translation = "azylgo-ai-run-translate"
    retrieval   = "azylgo-ai-run-retrieval"
    gpu         = "azylgo-ai-run-gpu"
    connector   = "azylgo-ai-run-connector"
  } : {}

  project      = var.project_id
  account_id   = each.value
  display_name = "AzylGo private AI Cloud Run ${each.key}"
  description  = "Keyless single-purpose identity for the ${each.key} slice of the private AI plane."

  depends_on = [google_project_service.required]
}

resource "google_service_account" "github_secret_importer" {
  count = local.enabled_count

  project      = var.project_id
  account_id   = "azylgo-cf-secret-import"
  display_name = "AzylGo Cloudflare secret version importer"
  description  = "GitHub-main-only WIF identity; may add versions to two fixed Cloudflare handoff secrets and nothing else."

  depends_on = [google_project_service.required]
}

resource "google_secret_manager_secret" "runtime" {
  for_each = var.provision_resources ? {
    for purpose, ref in var.secret_versions : purpose => ref.secret_id
  } : {}

  project             = var.project_id
  secret_id           = each.value
  deletion_protection = true
  version_destroy_ttl = "2592000s"
  labels              = merge(var.labels, local.protected_labels, { purpose = replace(each.key, "_", "-") })

  replication {
    user_managed {
      replicas {
        location = local.region
      }
    }
  }

  depends_on = [google_project_service.required]
}

data "google_secret_manager_secret_version" "runtime" {
  for_each = local.runtime_count == 1 ? local.runtime_secret_versions : {}

  project           = var.project_id
  secret            = google_secret_manager_secret.runtime[each.key].secret_id
  version           = each.value.version
  fetch_secret_data = false
}

resource "google_secret_manager_secret_iam_member" "github_version_adder" {
  for_each = var.provision_resources ? local.control_plane_secret_ids : {}

  project   = var.project_id
  secret_id = google_secret_manager_secret.runtime[each.key].id
  role      = "roles/secretmanager.secretVersionAdder"
  member    = "serviceAccount:${google_service_account.github_secret_importer[0].email}"
}

# Keep the already-live add-only bindings during this additive migration. The
# version-manager role subsumes those permissions, so retaining them adds no
# effective capability and keeps this IAM binding change create-only.
resource "google_secret_manager_secret_iam_member" "github_version_manager" {
  for_each = var.provision_resources ? local.control_plane_secret_ids : {}

  project   = var.project_id
  secret_id = google_secret_manager_secret.runtime[each.key].id
  role      = "roles/secretmanager.secretVersionManager"
  member    = google_secret_manager_secret_iam_member.github_version_adder[each.key].member
}

resource "google_secret_manager_secret_iam_member" "gateway_access" {
  for_each = local.runtime_count == 1 ? {
    for purpose, ref in var.secret_versions : purpose => ref
    if contains(["gateway_tls_cert", "gateway_tls_ca", "gateway_tls_key", "input_unwrap_key", "internal_model_token", "tunnel_hmac"], purpose)
  } : {}

  project   = var.project_id
  secret_id = google_secret_manager_secret.runtime[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime["gateway"].email}"

  condition {
    title       = "azylgo-exact-${replace(each.key, "_", "-")}"
    description = "Permit the gateway to read only the reviewed numeric secret version."
    expression  = "resource.name == \"projects/${data.google_project.current[0].number}/secrets/${each.value.secret_id}/versions/${each.value.version}\""
  }
}

resource "google_secret_manager_secret_iam_member" "model_token_access" {
  for_each = local.runtime_count == 1 ? toset(["ocr", "translation", "retrieval", "gpu"]) : toset([])

  project   = var.project_id
  secret_id = google_secret_manager_secret.runtime["internal_model_token"].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime[each.key].email}"

  condition {
    title       = "azylgo-exact-internal-token-${each.key}"
    description = "Permit only the reviewed internal model token version."
    expression  = "resource.name == \"projects/${data.google_project.current[0].number}/secrets/${var.secret_versions.internal_model_token.secret_id}/versions/${var.secret_versions.internal_model_token.version}\""
  }
}

resource "google_secret_manager_secret_iam_member" "connector_token_access" {
  count = local.connector_count

  project   = var.project_id
  secret_id = google_secret_manager_secret.runtime["tunnel_token"].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime["connector"].email}"

  condition {
    title       = "azylgo-exact-cloudflare-tunnel-token"
    description = "Permit only the reviewed Cloudflare Tunnel token version."
    expression  = "resource.name == \"projects/${data.google_project.current[0].number}/secrets/${var.secret_versions.tunnel_token.secret_id}/versions/${var.secret_versions.tunnel_token.version}\""
  }
}

resource "google_storage_bucket" "runtime_state" {
  count = local.enabled_count

  project                     = var.project_id
  name                        = var.state_bucket_name
  location                    = local.region
  storage_class               = "STANDARD"
  force_destroy               = false
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = merge(var.labels, local.protected_labels, { purpose = "runtime-cas-metadata" })

  encryption {
    default_kms_key_name = google_kms_crypto_key.runtime_state[0].id
  }

  versioning {
    enabled = true
  }

  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  lifecycle_rule {
    condition {
      days_since_noncurrent_time = 1
      matches_prefix = [
        "${local.metadata_object_prefix}/records/",
        "${local.metadata_object_prefix}/job-pointers/",
      ]
    }
    action {
      type = "Delete"
    }
  }

  lifecycle_rule {
    condition {
      age = 30
      matches_prefix = [
        "${local.metadata_object_prefix}/records/",
        "${local.metadata_object_prefix}/job-pointers/",
      ]
    }
    action {
      type = "Delete"
    }
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [
    google_kms_crypto_key_iam_member.gcs_state_encrypter,
    google_project_service.required,
  ]
}

resource "google_kms_crypto_key_iam_member" "gcs_state_encrypter" {
  count = local.enabled_count

  crypto_key_id = google_kms_crypto_key.runtime_state[0].id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${data.google_storage_project_service_account.gcs[0].email_address}"
}

resource "google_kms_crypto_key_iam_member" "gcs_runtime_manifest_encrypter" {
  count = local.enabled_count

  crypto_key_id = google_kms_crypto_key.runtime_manifest[0].id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${data.google_storage_project_service_account.gcs[0].email_address}"
}

resource "google_storage_bucket_iam_member" "gateway_state" {
  count = local.runtime_count

  bucket = google_storage_bucket.runtime_state[0].name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.runtime["gateway"].email}"
}

resource "google_storage_bucket_iam_member" "artifact_reader" {
  for_each = local.runtime_count == 1 ? toset(["gateway", "ocr", "translation", "retrieval", "gpu"]) : toset([])

  bucket = var.artifact_bucket_name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.runtime[each.key].email}"
}

resource "google_iam_workload_identity_pool" "github" {
  count = local.enabled_count

  project                   = var.project_id
  workload_identity_pool_id = "azylgo-github-main"
  display_name              = "AzylGo GitHub main"
  description               = "Only exact azylgo/azylgo refs/heads/main OIDC tokens are accepted."
  disabled                  = false

  depends_on = [google_project_service.required]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  count = local.enabled_count

  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github[0].workload_identity_pool_id
  workload_identity_pool_provider_id = "azylgo-github-main"
  display_name                       = "AzylGo GitHub main provider"
  description                        = "Exact repository and main-branch provider for Cloudflare-to-GCP secret handoff."

  attribute_mapping = {
    "google.subject"                = "assertion.sub"
    "attribute.repository"          = "assertion.repository"
    "attribute.repository_id"       = "assertion.repository_id"
    "attribute.repository_owner"    = "assertion.repository_owner"
    "attribute.repository_owner_id" = "assertion.repository_owner_id"
    "attribute.ref"                 = "assertion.ref"
  }

  attribute_condition = "(${local.github_subject_condition}) && assertion.repository == '${local.github_repo}' && assertion.repository_id == '${local.github_repository_id}' && assertion.repository_owner == '${local.github_repo_owner}' && assertion.repository_owner_id == '${local.github_repository_owner_id}' && assertion.ref == '${local.github_ref}'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com/"
  }
}

resource "google_service_account_iam_member" "github_wif" {
  count = local.enabled_count

  service_account_id = google_service_account.github_secret_importer[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/subject/${local.github_environment_subjects.production}"
}

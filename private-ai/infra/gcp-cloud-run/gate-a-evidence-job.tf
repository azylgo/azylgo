locals {
  gate_a_evidence_job_name              = "azylgo-private-ai-gate-a-evidence"
  gate_a_evidence_service_account_email = "azylgo-ai-gate-a-evidence@${var.project_id}.iam.gserviceaccount.com"
  gate_a_evidence_output_prefix         = "runtime-evidence/${var.runtime_image_source_sha}/gate-a/"
  gate_a_evidence_manifest_prefix       = "runtime-candidates/${var.runtime_image_source_sha}/gate-a/"
  gate_a_evidence_state_prefix          = "gate-a/${var.runtime_image_source_sha}/"
  gate_a_evidence_artifact_lock_objects = distinct([
    "${var.artifact_paths.ocr}/artifact-lock.json",
    "${var.artifact_paths.translation}/artifact-lock.json",
    "${var.artifact_paths.retrieval}/artifact-lock.json",
    "${var.artifact_paths.gpu}/artifact-lock.json",
  ])
}

resource "google_service_account" "gate_a_evidence" {
  count = local.runtime_count

  project      = var.project_id
  account_id   = "azylgo-ai-gate-a-evidence"
  display_name = "AzylGo Gate-A live evidence"
  description  = "One-shot synthetic-only R tooling identity; it is never a serving identity."

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.required]
}

resource "google_project_iam_custom_role" "gate_a_evidence_object_io" {
  count = local.runtime_count

  project     = var.project_id
  role_id     = "azylgoGateAEvidenceObjectIo"
  title       = "AzylGo Gate-A evidence create and exact get"
  description = "Creates and reads exact immutable Gate-A evidence objects without list, update, or delete."
  permissions = ["storage.objects.create", "storage.objects.get"]
  stage       = "GA"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_iam_custom_role" "gate_a_evidence_observer" {
  count = local.runtime_count

  project     = var.project_id
  role_id     = "azylgoGateAEvidenceObserver"
  title       = "AzylGo Gate-A bounded live observer"
  description = "Reads only monitoring time series and firewall log entries required for the live Gate-A exercise."
  permissions = [
    "logging.logEntries.list",
    "monitoring.timeSeries.list",
  ]
  stage = "GA"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_iam_member" "gate_a_evidence_observer" {
  count = local.runtime_evidence_authority_count

  project = var.project_id
  role    = google_project_iam_custom_role.gate_a_evidence_observer[0].name
  member  = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"
}

resource "google_storage_bucket_iam_member" "gate_a_evidence_release_io" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = google_project_iam_custom_role.gate_a_evidence_object_io[0].name
  member = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"

  condition {
    title       = "exact-source-bound-gate-a-evidence"
    description = "Create and get only immutable content-free evidence below the exact S0 Gate-A prefix."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${local.release_evidence_bucket_name}/objects/${local.gate_a_evidence_output_prefix}\")"
  }
}

resource "google_storage_bucket_iam_member" "gate_a_evidence_manifest_reader" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.runtime_manifest[0].name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"

  condition {
    title       = "exact-gate-a-manifest-inputs"
    description = "Get only the staged S0 manifest and source-bound R tooling descriptors; no object listing is allowed."
    expression  = "resource.name == \"projects/_/buckets/${local.runtime_manifest_bucket_name}/objects/${var.runtime_manifest_object_path}\" || resource.name.startsWith(\"projects/_/buckets/${local.runtime_manifest_bucket_name}/objects/${local.gate_a_evidence_manifest_prefix}\")"
  }
}

resource "google_storage_bucket_iam_member" "gate_a_evidence_artifact_lock_reader" {
  count = local.runtime_evidence_authority_count

  bucket = var.artifact_bucket_name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"

  condition {
    title       = "exact-gate-a-artifact-locks"
    description = "Get only the four reviewed artifact-lock objects; no model bytes or object listing is allowed."
    expression = join(" || ", [
      for object_name in local.gate_a_evidence_artifact_lock_objects :
      "resource.name == \"projects/_/buckets/${var.artifact_bucket_name}/objects/${object_name}\""
    ])
  }
}

resource "google_storage_bucket_iam_member" "gate_a_evidence_state_cas" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.runtime_state[0].name
  role   = google_project_iam_custom_role.runtime_evidence_cas[0].name
  member = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"

  condition {
    title       = "exact-source-bound-gate-a-synthetic-cas"
    description = "Create, get and generation-delete only synthetic Gate-A recovery state below the exact S0 prefix."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${var.state_bucket_name}/objects/${local.gate_a_evidence_state_prefix}\")"
  }
}

resource "google_secret_manager_secret_iam_member" "gate_a_evidence_internal_token" {
  count = local.runtime_evidence_authority_count

  project   = var.project_id
  secret_id = var.secret_versions.internal_model_token.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"

  condition {
    title       = "exact-gate-a-internal-token-version"
    description = "Mount only the already reviewed immutable internal model token version."
    expression  = "resource.name == \"projects/${data.google_project.current[0].number}/secrets/${var.secret_versions.internal_model_token.secret_id}/versions/${var.secret_versions.internal_model_token.version}\""
  }
}

resource "google_secret_manager_secret_iam_member" "gate_a_evidence_hmac" {
  count = local.runtime_evidence_authority_count

  project   = var.project_id
  secret_id = var.secret_versions.tunnel_hmac.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"

  condition {
    title       = "exact-gate-a-hmac-version"
    description = "Mount only the reviewed immutable private-origin HMAC version."
    expression  = "resource.name == \"projects/${data.google_project.current[0].number}/secrets/${var.secret_versions.tunnel_hmac.secret_id}/versions/${var.secret_versions.tunnel_hmac.version}\""
  }
}

resource "google_artifact_registry_repository_iam_member" "gate_a_evidence_tooling_reader" {
  count = local.runtime_evidence_authority_count

  project    = var.project_id
  location   = google_artifact_registry_repository.image_release[0].location
  repository = google_artifact_registry_repository.image_release[0].repository_id
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.gate_a_evidence[0].email}"
}

resource "google_compute_firewall" "gate_a_evidence_models" {
  count = local.runtime_evidence_authority_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-gate-a-models"
  direction          = "EGRESS"
  priority           = 706
  destination_ranges = ["${google_compute_address.models[0].address}/32"]
  target_tags        = ["azylgo-ai-gate-a-evidence"]

  allow {
    protocol = "tcp"
    ports    = ["18081-18084"]
  }
}

resource "google_compute_firewall" "gate_a_evidence_origin" {
  count = local.runtime_evidence_authority_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-gate-a-origin"
  direction          = "EGRESS"
  priority           = 707
  destination_ranges = ["${google_compute_address.origin[0].address}/32"]
  target_tags        = ["azylgo-ai-gate-a-evidence"]

  allow {
    protocol = "tcp"
    ports    = ["8443"]
  }
}

resource "google_cloud_run_v2_job" "gate_a_evidence" {
  count = local.runtime_count

  project             = var.project_id
  location            = local.region
  name                = local.gate_a_evidence_job_name
  description         = "Inert placeholder for exact-R synthetic-only Gate-A evidence tooling."
  launch_stage        = "GA"
  deletion_protection = true
  labels              = merge(var.labels, local.protected_labels, { purpose = "gate-a-live-evidence" })

  template {
    parallelism = 1
    task_count  = 1

    template {
      service_account       = google_service_account.gate_a_evidence[0].email
      execution_environment = "EXECUTION_ENVIRONMENT_GEN2"
      timeout               = "14400s"
      max_retries           = 0

      containers {
        name    = "gate-a-evidence"
        image   = var.images.gateway_runtime
        command = ["/bin/sh"]
        args    = ["-c", "exit 64"]

        env {
          name  = "AZYLGO_GATE_A_SOURCE_SHA"
          value = var.runtime_image_source_sha
        }
        env {
          name  = "AZYLGO_GATE_A_PROJECT_ID"
          value = var.project_id
        }
        env {
          name  = "AZYLGO_GATE_A_REGION"
          value = local.region
        }
        env {
          name  = "AZYLGO_GATE_A_PRIVATE_ORIGIN"
          value = "https://${local.origin_hostname}:8443"
        }
        env {
          name  = "AZYLGO_GATE_A_MODEL_ADDRESS"
          value = google_compute_address.models[0].address
        }
        env {
          name  = "AZYLGO_GATE_A_OUTPUT_BUCKET"
          value = local.release_evidence_bucket_name
        }
        env {
          name  = "AZYLGO_GATE_A_OUTPUT_PREFIX"
          value = local.gate_a_evidence_output_prefix
        }
        env {
          name  = "AZYLGO_GATE_A_INTERNAL_TOKEN_PATH"
          value = "/runtime-secrets/internal/internal_model_token"
        }
        env {
          name  = "AZYLGO_GATE_A_HMAC_PATH"
          value = "/runtime-secrets/hmac/tunnel_hmac_secret"
        }

        resources {
          limits = {
            cpu    = "2"
            memory = "2Gi"
          }
        }

        volume_mounts {
          name       = "gate-a-internal-token"
          mount_path = "/runtime-secrets/internal"
        }
        volume_mounts {
          name       = "gate-a-hmac"
          mount_path = "/runtime-secrets/hmac"
        }
      }

      volumes {
        name = "gate-a-internal-token"
        secret {
          secret = var.secret_versions.internal_model_token.secret_id
          items {
            version = var.secret_versions.internal_model_token.version
            path    = "internal_model_token"
            mode    = 256
          }
        }
      }

      volumes {
        name = "gate-a-hmac"
        secret {
          secret = var.secret_versions.tunnel_hmac.secret_id
          items {
            version = var.secret_versions.tunnel_hmac.version
            path    = "tunnel_hmac_secret"
            mode    = 256
          }
        }
      }

      vpc_access {
        egress = "ALL_TRAFFIC"
        network_interfaces {
          network    = google_compute_network.runtime[0].name
          subnetwork = google_compute_subnetwork.runtime[0].name
          tags       = ["azylgo-ai-runtime", "azylgo-ai-gate-a-evidence"]
        }
      }
    }
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes = [
      template[0].template[0].containers[0].image,
      template[0].template[0].containers[0].command,
      template[0].template[0].containers[0].args,
      template[0].template[0].containers[0].env,
    ]
  }

  depends_on = [
    google_project_iam_member.gate_a_evidence_observer,
    google_storage_bucket_iam_member.gate_a_evidence_release_io,
    google_storage_bucket_iam_member.gate_a_evidence_manifest_reader,
    google_storage_bucket_iam_member.gate_a_evidence_artifact_lock_reader,
    google_storage_bucket_iam_member.gate_a_evidence_state_cas,
    google_secret_manager_secret_iam_member.gate_a_evidence_internal_token,
    google_secret_manager_secret_iam_member.gate_a_evidence_hmac,
    google_artifact_registry_repository_iam_member.gate_a_evidence_tooling_reader,
    google_compute_firewall.gate_a_evidence_models,
    google_compute_firewall.gate_a_evidence_origin,
  ]
}

resource "google_cloud_run_v2_job_iam_member" "phase_b_updates_gate_a_evidence" {
  count = local.runtime_evidence_authority_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.gate_a_evidence[0].name
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_cloud_run_v2_job_iam_member" "phase_b_executes_gate_a_evidence" {
  count = local.runtime_evidence_authority_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.gate_a_evidence[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_service_account_iam_member" "phase_b_acts_as_gate_a_evidence" {
  count = local.runtime_evidence_authority_count

  service_account_id = google_service_account.gate_a_evidence[0].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_cloud_run_v2_service_iam_member" "phase_b_updates_gate_a_model_services" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_services : {}

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_service.model[each.key].name
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_cloud_run_v2_service_iam_member" "phase_b_updates_gate_a_gpu_service" {
  count = local.runtime_evidence_authority_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_service.gpu[0].name
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_service_account_iam_member" "phase_b_acts_as_gate_a_model_runtime" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_services : {}

  service_account_id = google_service_account.runtime[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_service_account_iam_member" "phase_b_acts_as_gate_a_gpu_runtime" {
  count = local.runtime_evidence_authority_count

  service_account_id = google_service_account.runtime["gpu"].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

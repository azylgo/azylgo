locals {
  distributed_preflight_job_name = "azylgo-private-ai-distributed-preflight"

  # Resolved once from Google's public Cloud Run hello image on 2026-09-01.
  # This revision is never executed: the managed image release replaces only
  # the image field with the signed distributed-preflight digest before the
  # first and only execution.
  distributed_preflight_placeholder_image = "us-docker.pkg.dev/cloudrun/container/hello@sha256:4229c16c0c549905376c79943d0c122a728901330d10a080ec8ceb52e3f21f3e"

  distributed_preflight_job_policy = {
    schemaVersion  = "azylgo.private-ai.distributed-preflight-job-policy.v1"
    projectId      = var.project_id
    region         = local.region
    jobName        = local.distributed_preflight_job_name
    containerName  = "distributed-preflight"
    serviceAccount = "azylgo-ai-preflight@${var.project_id}.iam.gserviceaccount.com"
    execution      = { taskCount = 1, parallelism = 1, maxRetries = 0, timeoutSeconds = 7200 }
    resources      = { cpu = 4, memory = "16Gi" }
    mounts = {
      modelArtifacts  = { bucket = var.artifact_bucket_name, path = "/models", readOnly = true }
      releaseEvidence = { bucket = "${var.project_id}-release-evidence-eu", path = "/evidence", readOnly = false }
    }
    network = {
      directVpcEgress = "ALL_TRAFFIC"
      networkTag      = "azylgo-ai-runtime"
      generalInternet = "denied"
      googleApis      = "restricted.googleapis.com"
    }
    evidencePrecondition      = "ifGenerationMatch=0"
    candidatePromotionAllowed = false
  }
  distributed_preflight_job_policy_sha256 = sha256(jsonencode(local.distributed_preflight_job_policy))
}

resource "google_cloud_run_v2_job" "distributed_preflight" {
  count = local.enabled_count

  project             = var.project_id
  location            = local.region
  name                = local.distributed_preflight_job_name
  launch_stage        = "GA"
  deletion_protection = true
  labels              = merge(var.labels, local.protected_labels, { purpose = "one-shot-release-preflight" })
  annotations = {
    "azylgo.pl/private-ai-policy-sha256" = local.distributed_preflight_job_policy_sha256
  }

  template {
    parallelism = 1
    task_count  = 1

    template {
      service_account       = google_service_account.distributed_preflight[0].email
      execution_environment = "EXECUTION_ENVIRONMENT_GEN2"
      timeout               = "7200s"
      max_retries           = 0

      containers {
        name  = "distributed-preflight"
        image = local.distributed_preflight_placeholder_image

        resources {
          limits = {
            cpu    = "4"
            memory = "16Gi"
          }
        }

        volume_mounts {
          name       = "model-artifacts"
          mount_path = "/models"
        }

        volume_mounts {
          name       = "release-evidence"
          mount_path = "/evidence"
        }
      }

      volumes {
        name = "model-artifacts"
        gcs {
          bucket        = var.artifact_bucket_name
          read_only     = true
          mount_options = ["implicit-dirs"]
        }
      }

      volumes {
        name = "release-evidence"
        gcs {
          bucket        = google_storage_bucket.release_evidence[0].name
          read_only     = false
          mount_options = ["implicit-dirs"]
        }
      }

      vpc_access {
        egress = "ALL_TRAFFIC"
        network_interfaces {
          network    = google_compute_network.runtime[0].name
          subnetwork = google_compute_subnetwork.runtime[0].name
          tags       = ["azylgo-ai-runtime"]
        }
      }
    }
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes = [
      client,
      client_version,
      template[0].template[0].containers[0].image,
      template[0].template[0].containers[0].command,
      template[0].template[0].containers[0].args,
    ]
  }

  depends_on = [
    google_project_service.required,
    google_storage_bucket_iam_member.preflight_model_reader,
    google_storage_bucket_iam_member.preflight_evidence_creator,
    google_storage_bucket_iam_member.preflight_evidence_viewer,
  ]
}

# The legacy Terraform addresses are intentionally retained so the reviewed
# builder-to-Phase-B authority handoff cannot leave orphan IAM members in state.
resource "google_cloud_run_v2_job_iam_member" "builder_updates_preflight" {
  count = local.enabled_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.distributed_preflight[0].name
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_cloud_run_v2_job_iam_member" "builder_executes_preflight" {
  count = local.enabled_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.distributed_preflight[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

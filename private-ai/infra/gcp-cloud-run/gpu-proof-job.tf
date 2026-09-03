locals {
  production_gpu_proof_job_name = "azylgo-private-ai-production-gpu-proof"

  # Provisioning placeholder only. Phase B must replace this field with the
  # exact Phase-A signed gpu-supervisor digest and verify the described Job
  # before the first and only execution.
  production_gpu_proof_placeholder_image = "us-docker.pkg.dev/cloudrun/container/hello@sha256:4229c16c0c549905376c79943d0c122a728901330d10a080ec8ceb52e3f21f3e"

  production_gpu_proof_dynamic_env_keys = [
    "AZYLGO_GPU_PROOF_ARTIFACT_ID",
    "AZYLGO_GPU_PROOF_ARTIFACT_PATH",
    "AZYLGO_GPU_PROOF_ARTIFACT_ROOT_DIGEST",
    "AZYLGO_GPU_PROOF_BUILD_SET_SHA256",
    "AZYLGO_GPU_PROOF_EVIDENCE_BUCKET",
    "AZYLGO_GPU_PROOF_EVIDENCE_OBJECT",
    "AZYLGO_GPU_PROOF_IMAGE_REFERENCE",
    "AZYLGO_GPU_PROOF_MANIFEST_PATH",
    "AZYLGO_GPU_PROOF_MANIFEST_SHA256",
    "AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT",
    "AZYLGO_GPU_PROOF_PHASE_A_INDEX_SHA256",
    "AZYLGO_GPU_PROOF_SIGNATURE_BUNDLE_SHA256",
    "AZYLGO_GPU_PROOF_SIGNER_PUBLIC_KEY_SHA256",
    "AZYLGO_GPU_PROOF_SOURCE_SHA",
    "AZYLGO_GPU_PROOF_SPEC_SHA256",
  ]

  production_gpu_proof_job_policy = {
    schemaVersion  = "azylgo.private-ai.production-gpu-proof-job-policy.v1"
    projectId      = var.project_id
    region         = local.region
    jobName        = local.production_gpu_proof_job_name
    containerName  = "gpu-proof"
    serviceAccount = "azylgo-ai-gpu-proof@${var.project_id}.iam.gserviceaccount.com"
    execution = {
      taskCount      = 1
      parallelism    = 1
      maxRetries     = 0
      timeoutSeconds = 1800
      commandArgs    = ["--one-shot-proof"]
    }
    resources = {
      cpu                        = 8
      memory                     = "32Gi"
      gpuCount                   = 1
      accelerator                = "nvidia-l4"
      gpuZonalRedundancyDisabled = true
    }
    mounts = {
      modelArtifacts = { bucket = var.artifact_bucket_name, path = "/models", readOnly = true }
      releaseInputs  = { bucket = "${var.project_id}-release-evidence-eu", path = "/release-inputs", readOnly = true }
      scratch        = { path = "/tmp", medium = "MEMORY", sizeLimit = "4Gi" }
    }
    network = {
      directVpcEgress = "ALL_TRAFFIC"
      networkTag      = "azylgo-ai-runtime"
      generalInternet = "denied"
      googleApis      = "restricted.googleapis.com"
    }
    proof = {
      candidateStatus       = "candidate-disabled"
      activationAllowed     = false
      servingAllowed        = false
      applicationTokenMount = false
      evidencePrecondition  = "ifGenerationMatch=0"
      dynamicEnvKeys        = local.production_gpu_proof_dynamic_env_keys
    }
  }

  production_gpu_proof_job_policy_sha256 = sha256(jsonencode(local.production_gpu_proof_job_policy))
}

resource "google_cloud_run_v2_job" "production_gpu_proof" {
  count = local.enabled_count

  project             = var.project_id
  location            = local.region
  name                = local.production_gpu_proof_job_name
  launch_stage        = "GA"
  deletion_protection = true
  labels              = merge(var.labels, local.protected_labels, { purpose = "one-shot-production-gpu-proof" })
  annotations = {
    "azylgo.pl/private-ai-policy-sha256" = local.production_gpu_proof_job_policy_sha256
  }

  template {
    parallelism = 1
    task_count  = 1

    template {
      service_account               = google_service_account.production_gpu_proof[0].email
      execution_environment         = "EXECUTION_ENVIRONMENT_GEN2"
      timeout                       = "1800s"
      max_retries                   = 0
      gpu_zonal_redundancy_disabled = true

      node_selector {
        accelerator = "nvidia-l4"
      }

      containers {
        name  = "gpu-proof"
        image = local.production_gpu_proof_placeholder_image
        args  = ["--one-shot-proof"]

        env {
          name  = "AZYLGO_GPU_PROOF_PROFILE_ID"
          value = local.profile_id
        }
        env {
          name  = "AZYLGO_GPU_PROOF_REGION"
          value = local.region
        }
        env {
          name  = "HF_HUB_OFFLINE"
          value = "1"
        }
        env {
          name  = "TRANSFORMERS_OFFLINE"
          value = "1"
        }
        env {
          name  = "VLLM_NO_USAGE_STATS"
          value = "1"
        }
        env {
          name  = "VLLM_LOGGING_LEVEL"
          value = "WARNING"
        }
        env {
          name  = "DO_NOT_TRACK"
          value = "1"
        }
        env {
          name  = "CUDA_VISIBLE_DEVICES"
          value = "0"
        }
        env {
          name  = "NVIDIA_DRIVER_CAPABILITIES"
          value = "compute,utility"
        }

        resources {
          limits = {
            cpu              = "8"
            memory           = "32Gi"
            "nvidia.com/gpu" = "1"
          }
        }

        volume_mounts {
          name       = "model-artifacts"
          mount_path = "/models"
        }
        volume_mounts {
          name       = "release-inputs"
          mount_path = "/release-inputs"
        }
        volume_mounts {
          name       = "proof-scratch"
          mount_path = "/tmp"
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
        name = "release-inputs"
        gcs {
          bucket        = google_storage_bucket.release_evidence[0].name
          read_only     = true
          mount_options = ["implicit-dirs"]
        }
      }
      volumes {
        name = "proof-scratch"
        empty_dir {
          medium     = "MEMORY"
          size_limit = "4Gi"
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
      template[0].template[0].containers[0].args,
      template[0].template[0].containers[0].env,
    ]
  }

  depends_on = [
    google_project_service.required,
    google_storage_bucket_iam_member.gpu_proof_model_reader,
    google_storage_bucket_iam_member.gpu_proof_evidence_creator,
    google_storage_bucket_iam_member.gpu_proof_evidence_viewer,
  ]
}

resource "google_cloud_run_v2_job_iam_member" "phase_b_updates_gpu_proof" {
  count = local.enabled_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.production_gpu_proof[0].name
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_cloud_run_v2_job_iam_member" "phase_b_executes_gpu_proof" {
  count = local.enabled_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.production_gpu_proof[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

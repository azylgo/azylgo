locals {
  runtime_evidence_job_name              = "azylgo-private-ai-runtime-evidence"
  runtime_evidence_service_account_email = "azylgo-ai-runtime-evidence@${var.project_id}.iam.gserviceaccount.com"
  runtime_evidence_phase_b_object_name = trimprefix(
    split("#", var.phase_b_evidence_object)[0],
    "gs://${local.release_evidence_bucket_name}/",
  )
  runtime_evidence_output_object_name = "runtime-evidence/${var.runtime_image_source_sha}/evidence.json"
  runtime_evidence_output_object      = "gs://${local.release_evidence_bucket_name}/${local.runtime_evidence_output_object_name}"
  runtime_evidence_launch_bucket_name = "${var.project_id}-runtime-evidence-launch-eu"
  runtime_evidence_launch_object_name = "runtime-evidence-launch/${var.runtime_image_source_sha}/launch.json"
  runtime_evidence_launch_object      = "gs://${local.runtime_evidence_launch_bucket_name}/${local.runtime_evidence_launch_object_name}"
  runtime_evidence_state_prefix       = "private-ai-evidence/synthetic/v1/${var.runtime_image_source_sha}/"

  runtime_evidence_job_policy = local.runtime_count == 1 ? {
    schemaVersion  = "azylgo.private-ai.runtime-evidence-job-policy.v1"
    projectId      = var.project_id
    region         = local.region
    jobName        = local.runtime_evidence_job_name
    serviceAccount = local.runtime_evidence_service_account_email
    candidateOnly  = true
    execution = {
      taskCount                 = 1
      parallelism               = 1
      maxRetries                = 0
      externalTimeoutSeconds    = 2700
      internalDeadlineSeconds   = 2400
      executionOverridesAllowed = false
    }
    runtime = {
      image                = var.images.gateway_runtime
      command              = ["node"]
      args                 = ["src/runtime-evidence-probe.mjs"]
      executionEnvironment = "EXECUTION_ENVIRONMENT_GEN2"
      cpu                  = "1"
      memory               = "1Gi"
    }
    network = {
      directVpcEgress = "ALL_TRAFFIC"
      network         = google_compute_network.runtime[0].name
      subnetwork      = google_compute_subnetwork.runtime[0].name
      tags            = ["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"]
      privateOrigin   = "https://${local.origin_hostname}:8443"
      gatewayService  = google_cloud_run_v2_service.gateway[0].name
      publicIngress   = false
      connectorUsed   = false
      privateOriginEgress = {
        address  = google_compute_address.origin[0].address
        port     = 8443
        protocol = "tcp"
        priority = 705
      }
      restrictedGoogleApis = {
        dnsTarget        = "restricted.googleapis.com"
        destinationRange = "199.36.153.4/30"
        priority         = 700
        targetTag        = "azylgo-ai-runtime"
        protocol         = "tcp"
        port             = 443
      }
      defaultDeny = {
        destinationRange = "0.0.0.0/0"
        priority         = 1000
        targetTag        = "azylgo-ai-runtime"
        protocol         = "all"
      }
    }
    inputs = {
      candidateManifestBucket = var.runtime_manifest_bucket_name
      candidateManifestObject = var.runtime_manifest_object_path
      candidateManifestSha    = var.runtime_evidence_candidate_manifest_sha256
      candidateProfileBucket  = var.runtime_manifest_bucket_name
      candidateProfileSha     = var.runtime_evidence_candidate_profile_sha256
      candidateProfileObject  = var.runtime_evidence_profile_object_path
      launchDescriptorBucket  = local.runtime_evidence_launch_bucket_name
      launchDescriptorObject  = local.runtime_evidence_launch_object_name
      phaseBEvidenceObject    = var.phase_b_evidence_object
      phaseBEvidenceSha256    = var.phase_b_evidence_sha256
      hmacSecretId            = var.secret_versions.tunnel_hmac.secret_id
      hmacSecretVersion       = var.secret_versions.tunnel_hmac.version
      hmacSecretPath          = "/runtime-secrets/tunnel_hmac_secret"
      hmacSecretFileMode      = 256
      sourceSha               = var.runtime_image_source_sha
    }
    output = {
      releaseEvidenceBucket = local.release_evidence_bucket_name
      object                = local.runtime_evidence_output_object
      createPrecondition    = "ifGenerationMatch=0"
      contentFree           = true
    }
    state = {
      bucket = var.state_bucket_name
      prefix = local.runtime_evidence_state_prefix
    }
    authority = {
      active                  = local.runtime_evidence_authority_count == 1
      revokedWhenActivated    = true
      callerServiceAccount    = google_service_account.phase_b_orchestrator[0].email
      callerRole              = "roles/run.invoker"
      monitoringPermissions   = ["monitoring.timeSeries.list"]
      exactInputPermissions   = ["storage.objects.get"]
      exactOutputPermissions  = ["storage.objects.create", "storage.objects.get"]
      syntheticCasPermissions = ["storage.objects.create", "storage.objects.get", "storage.objects.delete"]
      hmacSecretRole          = "roles/secretmanager.secretAccessor"
    }
    launchBucketSecurity = {
      location               = local.region
      storageClass           = "STANDARD"
      forceDestroy           = false
      uniformBucketAccess    = true
      publicAccessPrevention = "enforced"
      defaultKmsKey          = google_kms_crypto_key.runtime_state[0].id
      versioning             = true
      softDeleteSeconds      = 604800
      retentionPeriodSeconds = 2592000
      workloadWriterGranted  = false
    }
  } : null
  runtime_evidence_job_policy_sha256 = local.runtime_count == 1 ? sha256(jsonencode(local.runtime_evidence_job_policy)) : null
}

check "runtime_evidence_profile_is_digest_addressed" {
  assert {
    condition = !var.provision_runtime_candidate || strcontains(
      var.runtime_evidence_profile_object_path,
      var.runtime_evidence_candidate_profile_sha256,
    )
    error_message = "The immutable candidate-profile object path must contain its exact canonical SHA-256."
  }
}

resource "google_storage_bucket" "runtime_evidence_launch" {
  count = local.runtime_count

  project                     = var.project_id
  name                        = local.runtime_evidence_launch_bucket_name
  location                    = local.region
  storage_class               = "STANDARD"
  force_destroy               = false
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = merge(var.labels, local.protected_labels, { purpose = "runtime-evidence-launch" })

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

resource "google_service_account" "runtime_evidence" {
  count = local.runtime_count

  project      = var.project_id
  account_id   = "azylgo-ai-runtime-evidence"
  display_name = "AzylGo private AI runtime evidence"
  description  = "Candidate-only one-shot identity for content-free private-runtime evidence."

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.required]
}

resource "google_project_iam_custom_role" "runtime_evidence_monitoring" {
  count = local.runtime_count

  project     = var.project_id
  role_id     = "azylgoRuntimeEvidenceMonitoring"
  title       = "AzylGo runtime evidence Monitoring reader"
  description = "Lists only the Cloud Run instance-count time series required by candidate evidence."
  permissions = ["monitoring.timeSeries.list"]
  stage       = "GA"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_iam_custom_role" "runtime_evidence_object_reader" {
  count = local.runtime_count

  project     = var.project_id
  role_id     = "azylgoRuntimeEvidenceObjectReader"
  title       = "AzylGo runtime evidence exact object reader"
  description = "Reads only an IAM-conditioned release evidence object."
  permissions = ["storage.objects.get"]
  stage       = "GA"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_iam_custom_role" "runtime_evidence_object_writer" {
  count = local.runtime_count

  project     = var.project_id
  role_id     = "azylgoRuntimeEvidenceObjectWriter"
  title       = "AzylGo runtime evidence create and verify"
  description = "Creates and reads back only IAM-conditioned content-free evidence objects."
  permissions = ["storage.objects.create", "storage.objects.get"]
  stage       = "GA"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_iam_custom_role" "runtime_evidence_cas" {
  count = local.runtime_count

  project     = var.project_id
  role_id     = "azylgoRuntimeEvidenceCas"
  title       = "AzylGo runtime evidence synthetic CAS"
  description = "Creates, reads and deletes only IAM-conditioned synthetic CAS objects."
  permissions = ["storage.objects.create", "storage.objects.get", "storage.objects.delete"]
  stage       = "GA"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_iam_member" "runtime_evidence_monitoring" {
  count = local.runtime_evidence_authority_count

  project = var.project_id
  role    = google_project_iam_custom_role.runtime_evidence_monitoring[0].name
  member  = "serviceAccount:${google_service_account.runtime_evidence[0].email}"
}

resource "google_storage_bucket_iam_member" "runtime_evidence_manifest_reader" {
  count = local.runtime_evidence_authority_count

  bucket = var.runtime_manifest_bucket_name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.runtime_evidence[0].email}"

  condition {
    title       = "exact-runtime-evidence-input-objects"
    description = "Read only the generated manifest and immutable candidate profile; no object listing is allowed."
    expression  = "resource.name == \"projects/_/buckets/${var.runtime_manifest_bucket_name}/objects/${var.runtime_manifest_object_path}\" || resource.name == \"projects/_/buckets/${var.runtime_manifest_bucket_name}/objects/${var.runtime_evidence_profile_object_path}\""
  }
}

resource "google_storage_bucket_iam_member" "runtime_evidence_phase_b_reader" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.runtime_evidence[0].email}"

  condition {
    title       = "exact-phase-b-generation-parent"
    description = "Read only the exact Phase-B object name; runtime code additionally requires its exact generation and SHA-256."
    expression  = "resource.name == \"projects/_/buckets/${local.release_evidence_bucket_name}/objects/${local.runtime_evidence_phase_b_object_name}\""
  }
}

resource "google_storage_bucket_iam_member" "runtime_evidence_launch_reader" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.runtime_evidence_launch[0].name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.runtime_evidence[0].email}"

  condition {
    title       = "exact-runtime-evidence-launch-object"
    description = "Read only the exact post-apply launch descriptor object; no listing or mutation is allowed."
    expression  = "resource.name == \"projects/_/buckets/${local.runtime_evidence_launch_bucket_name}/objects/${local.runtime_evidence_launch_object_name}\""
  }
}

resource "google_storage_bucket_iam_member" "phase_b_runtime_evidence_launch_reader" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.runtime_evidence_launch[0].name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"

  condition {
    title       = "exact-phase-b-runtime-evidence-launch-object"
    description = "Allow the Phase-B controller to get only the exact source-bound launch descriptor before Job execution; no listing or mutation is allowed."
    expression  = "resource.name == \"projects/_/buckets/${local.runtime_evidence_launch_bucket_name}/objects/${local.runtime_evidence_launch_object_name}\""
  }
}

resource "google_storage_bucket_iam_member" "runtime_evidence_output_writer" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = google_project_iam_custom_role.runtime_evidence_object_writer[0].name
  member = "serviceAccount:${google_service_account.runtime_evidence[0].email}"

  condition {
    title       = "exact-runtime-evidence-output-object"
    description = "Create and read back only the exact source-bound runtime evidence object."
    expression  = "resource.name == \"projects/_/buckets/${local.release_evidence_bucket_name}/objects/${local.runtime_evidence_output_object_name}\""
  }
}

# The protected R workflow receives only generation-qualified object references.
# Its Phase-B identity may read those exact source-bound objects, but cannot list,
# create, update, or delete anything below the evidence prefix.
resource "google_storage_bucket_iam_member" "phase_b_runtime_evidence_review_reader" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.release_evidence[0].name
  role   = google_project_iam_custom_role.runtime_evidence_object_reader[0].name
  member = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"

  condition {
    title       = "source-bound-runtime-evidence-review"
    description = "Get only generation-qualified Gate-A inputs below the exact S0 runtime-evidence prefix; no object listing or mutation is allowed."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${local.release_evidence_bucket_name}/objects/runtime-evidence/${var.runtime_image_source_sha}/\")"
  }
}

resource "google_storage_bucket_iam_member" "runtime_evidence_state_cas" {
  count = local.runtime_evidence_authority_count

  bucket = google_storage_bucket.runtime_state[0].name
  role   = google_project_iam_custom_role.runtime_evidence_cas[0].name
  member = "serviceAccount:${google_service_account.runtime_evidence[0].email}"

  condition {
    title       = "runtime-evidence-synthetic-cas-prefix"
    description = "Create, read and delete only synthetic execution-owned CAS evidence."
    expression  = "resource.name.startsWith(\"projects/_/buckets/${var.state_bucket_name}/objects/${local.runtime_evidence_state_prefix}\")"
  }
}

resource "google_secret_manager_secret_iam_member" "runtime_evidence_hmac_access" {
  count = local.runtime_evidence_authority_count

  project   = var.project_id
  secret_id = var.secret_versions.tunnel_hmac.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime_evidence[0].email}"

  condition {
    title       = "exact-runtime-evidence-hmac-version"
    description = "Access only the reviewed immutable HMAC secret version used by the candidate evidence probe."
    expression  = "resource.name == \"projects/${data.google_project.current[0].number}/secrets/${var.secret_versions.tunnel_hmac.secret_id}/versions/${var.secret_versions.tunnel_hmac.version}\""
  }
}

resource "google_compute_firewall" "runtime_evidence_private_origin" {
  count = local.runtime_evidence_authority_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-evidence-origin"
  direction          = "EGRESS"
  priority           = 705
  destination_ranges = ["${google_compute_address.origin[0].address}/32"]
  target_tags        = ["azylgo-ai-runtime-evidence"]

  allow {
    protocol = "tcp"
    ports    = ["8443"]
  }
}

resource "google_cloud_run_v2_job" "runtime_evidence" {
  count = local.runtime_count

  project             = var.project_id
  location            = local.region
  name                = local.runtime_evidence_job_name
  launch_stage        = "GA"
  deletion_protection = true
  labels              = merge(var.labels, local.protected_labels, { purpose = "candidate-runtime-evidence" })
  annotations = {
    "azylgo.pl/private-ai-policy-sha256" = local.runtime_evidence_job_policy_sha256
  }

  template {
    parallelism = 1
    task_count  = 1

    template {
      service_account       = google_service_account.runtime_evidence[0].email
      execution_environment = "EXECUTION_ENVIRONMENT_GEN2"
      timeout               = "2700s"
      max_retries           = 0

      containers {
        name    = "runtime-evidence"
        image   = var.images.gateway_runtime
        command = ["node"]
        args    = ["src/runtime-evidence-probe.mjs"]

        env {
          name  = "AZYLGO_EVIDENCE_SOURCE_SHA"
          value = var.runtime_image_source_sha
        }
        env {
          name  = "AZYLGO_EVIDENCE_JOB_NAME"
          value = local.runtime_evidence_job_name
        }
        env {
          name  = "AZYLGO_EVIDENCE_JOB_POLICY_SHA256"
          value = local.runtime_evidence_job_policy_sha256
        }
        env {
          name  = "AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT"
          value = local.runtime_evidence_launch_object
        }
        env {
          name  = "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_SHA256"
          value = var.runtime_evidence_candidate_manifest_sha256
        }
        env {
          name  = "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_SHA256"
          value = var.runtime_evidence_candidate_profile_sha256
        }
        env {
          name  = "AZYLGO_EVIDENCE_PHASE_B_OBJECT"
          value = var.phase_b_evidence_object
        }
        env {
          name  = "AZYLGO_EVIDENCE_PHASE_B_SHA256"
          value = var.phase_b_evidence_sha256
        }
        env {
          name  = "AZYLGO_EVIDENCE_REGION"
          value = local.region
        }
        env {
          name  = "AZYLGO_EVIDENCE_PROJECT_ID"
          value = var.project_id
        }
        env {
          name  = "AZYLGO_EVIDENCE_GATEWAY_SERVICE"
          value = google_cloud_run_v2_service.gateway[0].name
        }
        env {
          name  = "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_GCS_OBJECT"
          value = "gs://${var.runtime_manifest_bucket_name}/${var.runtime_manifest_object_path}"
        }
        env {
          name  = "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_GCS_OBJECT"
          value = "gs://${var.runtime_manifest_bucket_name}/${var.runtime_evidence_profile_object_path}"
        }
        env {
          name  = "AZYLGO_EVIDENCE_HMAC_SECRET_PATH"
          value = "/runtime-secrets/tunnel_hmac_secret"
        }
        env {
          name  = "AZYLGO_EVIDENCE_PRIVATE_ORIGIN"
          value = "https://${local.origin_hostname}:8443"
        }
        env {
          name  = "AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT"
          value = local.runtime_evidence_output_object
        }
        env {
          name  = "AZYLGO_EVIDENCE_CAS_BUCKET"
          value = google_storage_bucket.runtime_state[0].name
        }

        resources {
          limits = {
            cpu    = "1"
            memory = "1Gi"
          }
        }

        volume_mounts {
          name       = "tunnel-hmac"
          mount_path = "/runtime-secrets"
        }
      }

      volumes {
        name = "tunnel-hmac"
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
          tags       = ["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"]
        }
      }
    }
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [
    google_project_service.required,
    google_project_iam_member.runtime_evidence_monitoring,
    google_storage_bucket_iam_member.runtime_evidence_manifest_reader,
    google_storage_bucket_iam_member.runtime_evidence_phase_b_reader,
    google_storage_bucket_iam_member.runtime_evidence_launch_reader,
    google_storage_bucket_iam_member.runtime_evidence_output_writer,
    google_storage_bucket_iam_member.runtime_evidence_state_cas,
    google_secret_manager_secret_iam_member.runtime_evidence_hmac_access,
    google_compute_firewall.runtime_evidence_private_origin,
  ]
}

resource "google_cloud_run_v2_job_iam_member" "phase_b_executes_runtime_evidence" {
  count = local.runtime_evidence_authority_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.runtime_evidence[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

resource "google_project_iam_custom_role" "phase_b_runtime_evidence_reader" {
  count = local.enabled_count

  project     = var.project_id
  role_id     = "azylgoRuntimeEvidenceRead"
  title       = "AzylGo runtime evidence read"
  description = "Get only the exact runtime-evidence Job and its executions; no list, update or delete permission."
  stage       = "GA"
  permissions = [
    "run.executions.get",
    "run.jobs.get",
  ]
}

resource "google_cloud_run_v2_job_iam_member" "phase_b_reads_runtime_evidence" {
  count = local.runtime_evidence_authority_count

  project  = var.project_id
  location = local.region
  name     = google_cloud_run_v2_job.runtime_evidence[0].name
  role     = google_project_iam_custom_role.phase_b_runtime_evidence_reader[0].name
  member   = "serviceAccount:${google_service_account.phase_b_orchestrator[0].email}"
}

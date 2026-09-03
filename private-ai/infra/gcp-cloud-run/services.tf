resource "google_storage_bucket_iam_member" "runtime_manifest_reader" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? toset([
    "gateway", "ocr", "translation", "retrieval", "gpu",
  ]) : toset([])

  bucket = var.runtime_manifest_bucket_name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.runtime[each.key].email}"
}

resource "google_cloud_run_v2_service" "model" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_services : {}

  project              = var.project_id
  location             = local.region
  name                 = each.value.service_name
  description          = "AzylGo offline-only ${each.key} specialist behind a private regional load balancer."
  ingress              = "INGRESS_TRAFFIC_INTERNAL_ONLY"
  default_uri_disabled = true
  invoker_iam_disabled = true
  deletion_protection  = true
  launch_stage         = "GA"
  labels               = merge(var.labels, local.protected_labels, { slice = each.key })

  template {
    service_account                  = google_service_account.runtime[each.key].email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    max_instance_request_concurrency = 1
    timeout                          = "1800s"

    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    vpc_access {
      egress = "ALL_TRAFFIC"
      network_interfaces {
        network    = google_compute_network.runtime[0].name
        subnetwork = google_compute_subnetwork.runtime[0].name
        tags       = ["azylgo-ai-runtime"]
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
      name = "runtime-manifest"
      gcs {
        bucket        = var.runtime_manifest_bucket_name
        read_only     = true
        mount_options = ["implicit-dirs"]
      }
    }

    volumes {
      name = "runtime-secrets"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "1Mi"
      }
    }

    volumes {
      name = "runtime-scratch"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "1Gi"
      }
    }

    containers {
      name  = "immediate-listening-proxy"
      image = var.images.model_proxy

      depends_on = ["secret-bootstrap"]

      ports {
        container_port = 8080
      }

      env {
        name = "AZYLGO_PROXY_ROUTES_JSON"
        value = jsonencode([{
          name                = "${each.key}-runtime"
          listenPort          = 8080
          targetProtocol      = "http"
          targetHost          = "127.0.0.1"
          targetPort          = each.value.adapter_port
          tlsServerName       = ""
          tlsCaPath           = ""
          startupRetrySeconds = 1200
          allowedPaths        = ["/health/live", "/health/ready", "/v1/infer"]
        }])
      }

      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = each.value.proxy_cpu
          memory = each.value.proxy_memory
        }
      }

      startup_probe {
        failure_threshold     = 12
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/health/live"
          port = 8080
        }
      }
    }

    containers {
      name  = "secret-bootstrap"
      image = var.images.secret_bootstrap

      env {
        name  = "AZYLGO_SECRET_OUTPUT_DIRECTORY"
        value = "/runtime-secrets"
      }

      env {
        name = "AZYLGO_SECRET_INTERNAL_MODEL_TOKEN"
        value_source {
          secret_key_ref {
            secret  = var.secret_versions.internal_model_token.secret_id
            version = var.secret_versions.internal_model_token.version
          }
        }
      }

      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = "1"
          memory = each.value.secret_memory
        }
      }

      startup_probe {
        failure_threshold     = 12
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/health/ready"
          port = 18000
        }
      }

      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
    }

    containers {
      name       = "specialist-adapter"
      image      = each.value.image
      args       = ["--role", each.value.role]
      depends_on = ["secret-bootstrap"]

      env {
        name  = "AZYLGO_ADAPTER_MODE"
        value = "inference-only"
      }
      env {
        name  = "AZYLGO_TRAINING_ALLOWED"
        value = "false"
      }
      env {
        name  = "AZYLGO_MODEL_ROLE"
        value = each.value.role
      }
      env {
        name  = "AZYLGO_MODEL_ID"
        value = each.value.model_id
      }
      env {
        name  = "AZYLGO_MODEL_PATH"
        value = "/artifacts/${each.value.artifact_path}"
      }
      env {
        name  = "AZYLGO_MANIFEST_PATH"
        value = local.runtime_manifest_path
      }
      dynamic "env" {
        for_each = local.runtime_stage_environment
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name  = "AZYLGO_INTERNAL_TOKEN_PATH"
        value = "/runtime-secrets/internal_model_token"
      }
      env {
        name  = "AZYLGO_ADAPTER_PORT"
        value = tostring(each.value.adapter_port)
      }
      env {
        name  = "AZYLGO_EXECUTION_DEVICE"
        value = "cpu"
      }
      env {
        name  = "AZYLGO_JOB_DEADLINE_MS"
        value = "1200000"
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
        name  = "HF_DATASETS_OFFLINE"
        value = "1"
      }
      env {
        name  = "HF_HUB_DISABLE_TELEMETRY"
        value = "1"
      }
      env {
        name  = "PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"
        value = "1"
      }
      env {
        name  = "DO_NOT_TRACK"
        value = "1"
      }
      env {
        name  = "HOME"
        value = "/tmp"
      }
      env {
        name  = "HF_HOME"
        value = "/tmp/hf"
      }
      env {
        name  = "XDG_CACHE_HOME"
        value = "/tmp"
      }
      env {
        name  = "CUDA_VISIBLE_DEVICES"
        value = ""
      }

      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = each.value.cpu
          memory = each.value.memory
        }
      }

      volume_mounts {
        name       = "model-artifacts"
        mount_path = "/artifacts"
      }
      volume_mounts {
        name       = "runtime-manifest"
        mount_path = "/runtime-manifest"
      }
      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
      volume_mounts {
        name       = "runtime-scratch"
        mount_path = "/tmp"
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.runtime_profile_gate_satisfied
      error_message = "The Cloud Run model services require the exact candidate-disabled Gate-A profile or the exact release-approved Gate-B profile."
    }
  }

  depends_on = [
    google_project_service.required,
    google_secret_manager_secret_iam_member.model_token_access,
    google_storage_bucket_iam_member.artifact_reader,
    google_storage_bucket_iam_member.runtime_manifest_reader,
  ]
}

resource "google_cloud_run_v2_service" "gpu" {
  count = local.runtime_count

  project              = var.project_id
  location             = local.region
  name                 = "azylgo-private-ai-gpu"
  description          = "AzylGo offline-only one-L4 reasoning and drafting service behind a private regional load balancer."
  ingress              = "INGRESS_TRAFFIC_INTERNAL_ONLY"
  default_uri_disabled = true
  invoker_iam_disabled = true
  deletion_protection  = true
  launch_stage         = "GA"
  labels               = merge(var.labels, local.protected_labels, { slice = "gpu" })

  template {
    service_account                  = google_service_account.runtime["gpu"].email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    max_instance_request_concurrency = 1
    timeout                          = "1800s"
    gpu_zonal_redundancy_disabled    = true

    node_selector {
      accelerator = "nvidia-l4"
    }

    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    vpc_access {
      egress = "ALL_TRAFFIC"
      network_interfaces {
        network    = google_compute_network.runtime[0].name
        subnetwork = google_compute_subnetwork.runtime[0].name
        tags       = ["azylgo-ai-runtime"]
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
      name = "runtime-manifest"
      gcs {
        bucket        = var.runtime_manifest_bucket_name
        read_only     = true
        mount_options = ["implicit-dirs"]
      }
    }
    volumes {
      name = "runtime-secrets"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "1Mi"
      }
    }
    volumes {
      name = "runtime-scratch"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "6Gi"
      }
    }

    containers {
      name       = "immediate-listening-proxy"
      image      = var.images.model_proxy
      depends_on = ["secret-bootstrap"]

      ports {
        container_port = 8080
      }
      env {
        name = "AZYLGO_PROXY_ROUTES_JSON"
        value = jsonencode([{
          name                = "gpu-runtime"
          listenPort          = 8080
          targetProtocol      = "http"
          targetHost          = "127.0.0.1"
          targetPort          = 8000
          tlsServerName       = ""
          tlsCaPath           = ""
          startupRetrySeconds = 900
          allowedPaths        = ["/health/live", "/health/ready", "/v1/evidence-probe", "/v1/chat/completions"]
        }])
      }
      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = "1"
          memory = "4Gi"
        }
      }
      startup_probe {
        failure_threshold     = 12
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/health/live"
          port = 8080
        }
      }
    }

    containers {
      name  = "secret-bootstrap"
      image = var.images.secret_bootstrap
      env {
        name  = "AZYLGO_SECRET_OUTPUT_DIRECTORY"
        value = "/runtime-secrets"
      }
      env {
        name = "AZYLGO_SECRET_INTERNAL_MODEL_TOKEN"
        value_source {
          secret_key_ref {
            secret  = var.secret_versions.internal_model_token.secret_id
            version = var.secret_versions.internal_model_token.version
          }
        }
      }
      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = "1"
          memory = "4Gi"
        }
      }
      startup_probe {
        failure_threshold     = 12
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/health/ready"
          port = 18000
        }
      }
      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
    }

    containers {
      name       = "gpu-supervisor"
      image      = var.images.gpu_supervisor
      depends_on = ["secret-bootstrap"]

      env {
        name  = "AZYLGO_INTERNAL_TOKEN_PATH"
        value = "/runtime-secrets/internal_model_token"
      }
      env {
        name  = "AZYLGO_GPU_MODEL_PATH"
        value = "/artifacts/${var.artifact_paths.gpu}"
      }
      env {
        name  = "AZYLGO_MANIFEST_PATH"
        value = local.runtime_manifest_path
      }
      dynamic "env" {
        for_each = local.runtime_stage_environment
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name  = "AZYLGO_GPU_SUPERVISOR_PORT"
        value = "8000"
      }
      env {
        name  = "AZYLGO_GPU_MAX_MODEL_LEN"
        value = "8192"
      }
      env {
        name  = "AZYLGO_GPU_MEMORY_UTILIZATION"
        value = "0.80"
      }
      env {
        name  = "AZYLGO_JOB_DEADLINE_MS"
        value = "1200000"
      }
      env {
        name  = "AZYLGO_VLLM_STARTUP_TIMEOUT_SECONDS"
        value = "900"
      }
      env {
        name  = "HOME"
        value = "/tmp"
      }
      env {
        name  = "LOGNAME"
        value = "azylgo-runtime"
      }
      env {
        name  = "USER"
        value = "azylgo-runtime"
      }
      env {
        name  = "XDG_CACHE_HOME"
        value = "/tmp/.cache"
      }
      env {
        name  = "TORCHINDUCTOR_CACHE_DIR"
        value = "/tmp/torchinductor"
      }
      env {
        name  = "TRITON_CACHE_DIR"
        value = "/tmp/triton"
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
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu              = "6"
          memory           = "24Gi"
          "nvidia.com/gpu" = "1"
        }
      }
      volume_mounts {
        name       = "model-artifacts"
        mount_path = "/artifacts"
      }
      volume_mounts {
        name       = "runtime-manifest"
        mount_path = "/runtime-manifest"
      }
      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
      volume_mounts {
        name       = "runtime-scratch"
        mount_path = "/tmp"
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.runtime_profile_gate_satisfied
      error_message = "The one-L4 service requires the exact candidate-disabled Gate-A profile or the exact release-approved Gate-B profile."
    }
  }

  depends_on = [
    google_project_service.required,
    google_secret_manager_secret_iam_member.model_token_access,
    google_storage_bucket_iam_member.artifact_reader,
    google_storage_bucket_iam_member.runtime_manifest_reader,
  ]
}

resource "google_cloud_run_v2_service" "gateway" {
  count = local.runtime_count

  project              = var.project_id
  location             = local.region
  name                 = "azylgo-private-ai-gateway"
  description          = "AzylGo private dossier gateway; reachable only through the internal HTTPS origin."
  ingress              = "INGRESS_TRAFFIC_INTERNAL_ONLY"
  default_uri_disabled = true
  invoker_iam_disabled = true
  deletion_protection  = true
  launch_stage         = "GA"
  labels               = merge(var.labels, local.protected_labels, { slice = "gateway" })

  template {
    service_account                  = google_service_account.runtime["gateway"].email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    max_instance_request_concurrency = 1
    timeout                          = "1800s"

    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    vpc_access {
      egress = "ALL_TRAFFIC"
      network_interfaces {
        network    = google_compute_network.runtime[0].name
        subnetwork = google_compute_subnetwork.runtime[0].name
        tags       = ["azylgo-ai-runtime", "azylgo-ai-gateway"]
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
      name = "runtime-manifest"
      gcs {
        bucket        = var.runtime_manifest_bucket_name
        read_only     = true
        mount_options = ["implicit-dirs"]
      }
    }
    volumes {
      name = "runtime-secrets"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "2Mi"
      }
    }
    volumes {
      name = "runtime-scratch"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "512Mi"
      }
    }
    containers {
      name       = "immediate-boundary-and-model-router"
      image      = var.images.boundary_proxy
      depends_on = ["secret-bootstrap"]

      ports {
        container_port = 8080
      }
      env {
        name = "AZYLGO_PROXY_ROUTES_JSON"
        value = jsonencode([
          {
            name                = "gateway-boundary"
            listenPort          = 8080
            targetProtocol      = "https"
            targetHost          = "127.0.0.1"
            targetPort          = 8443
            tlsServerName       = local.origin_hostname
            tlsCaPath           = "/runtime-secrets/gateway_tls_ca"
            startupRetrySeconds = 120
            allowedPaths = [
              "/health/live",
              "/v1/evidence-probe",
              "/v1/capabilities",
              "/v1/job-inputs/{id}",
              "/v1/jobs",
              "/v1/jobs/{id}",
              "/v1/jobs/{id}/result",
              "/v1/jobs/{id}/result-ack",
            ]
          },
          {
            name                = "ocr-router"
            listenPort          = 18081
            targetProtocol      = "http"
            targetHost          = google_compute_address.models[0].address
            targetPort          = 18081
            tlsServerName       = ""
            tlsCaPath           = ""
            startupRetrySeconds = 1200
            allowedPaths        = ["/health/live", "/health/ready", "/v1/infer"]
          },
          {
            name                = "translation-router"
            listenPort          = 18082
            targetProtocol      = "http"
            targetHost          = google_compute_address.models[0].address
            targetPort          = 18082
            tlsServerName       = ""
            tlsCaPath           = ""
            startupRetrySeconds = 1200
            allowedPaths        = ["/health/live", "/health/ready", "/v1/infer"]
          },
          {
            name                = "retrieval-router"
            listenPort          = 18083
            targetProtocol      = "http"
            targetHost          = google_compute_address.models[0].address
            targetPort          = 18083
            tlsServerName       = ""
            tlsCaPath           = ""
            startupRetrySeconds = 1200
            allowedPaths        = ["/health/live", "/health/ready", "/v1/infer"]
          },
          {
            name                = "gpu-router"
            listenPort          = 18084
            targetProtocol      = "http"
            targetHost          = google_compute_address.models[0].address
            targetPort          = 18084
            tlsServerName       = ""
            tlsCaPath           = ""
            startupRetrySeconds = 900
            allowedPaths        = ["/health/live", "/health/ready", "/v1/evidence-probe", "/v1/chat/completions"]
          },
        ])
      }
      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
      }
      startup_probe {
        failure_threshold     = 12
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/health/live"
          port = 8080
        }
      }
      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
    }

    containers {
      name  = "secret-bootstrap"
      image = var.images.secret_bootstrap

      env {
        name  = "AZYLGO_SECRET_OUTPUT_DIRECTORY"
        value = "/runtime-secrets"
      }

      dynamic "env" {
        for_each = {
          AZYLGO_SECRET_GATEWAY_TLS_CERT     = var.secret_versions.gateway_tls_cert
          AZYLGO_SECRET_GATEWAY_TLS_CA       = var.secret_versions.gateway_tls_ca
          AZYLGO_SECRET_GATEWAY_TLS_KEY      = var.secret_versions.gateway_tls_key
          AZYLGO_SECRET_INPUT_UNWRAP_KEY     = var.secret_versions.input_unwrap_key
          AZYLGO_SECRET_INTERNAL_MODEL_TOKEN = var.secret_versions.internal_model_token
          AZYLGO_SECRET_TUNNEL_HMAC          = var.secret_versions.tunnel_hmac
        }
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value.secret_id
              version = env.value.version
            }
          }
        }
      }

      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }
      startup_probe {
        failure_threshold     = 12
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/health/ready"
          port = 18000
        }
      }
      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
    }

    containers {
      name       = "gateway-runtime"
      image      = var.images.gateway_runtime
      depends_on = ["secret-bootstrap"]

      env {
        name  = "AZYLGO_RUNTIME_MODE"
        value = "inference-only"
      }
      env {
        name  = "AZYLGO_TRAINING_ALLOWED"
        value = "false"
      }
      env {
        name  = "AZYLGO_DEPLOYMENT_PROFILE"
        value = local.profile_id
      }
      env {
        name  = "AZYLGO_MANIFEST_PATH"
        value = local.runtime_manifest_path
      }
      dynamic "env" {
        for_each = local.runtime_stage_environment
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name  = "AZYLGO_PREFLIGHT_ATTESTATION_PATH"
        value = "/artifacts/${var.artifact_paths.distributed_attestation}"
      }
      env {
        name  = "AZYLGO_BIND_HOST"
        value = "127.0.0.1"
      }
      env {
        name  = "AZYLGO_GATEWAY_BIND_IP"
        value = "127.0.0.1"
      }
      env {
        name  = "AZYLGO_PORT"
        value = "8443"
      }
      env {
        name  = "AZYLGO_HEALTH_PORT"
        value = "9090"
      }
      env {
        name  = "AZYLGO_METADATA_STORE_ADAPTER"
        value = "gcs-generation-cas-v1"
      }
      env {
        name  = "AZYLGO_METADATA_BUCKET"
        value = google_storage_bucket.runtime_state[0].name
      }
      env {
        name  = "AZYLGO_METADATA_OBJECT_PREFIX"
        value = local.metadata_object_prefix
      }
      env {
        name  = "AZYLGO_SCRATCH_DIRECTORY"
        value = "/runtime-scratch"
      }
      env {
        name  = "AZYLGO_TLS_CERT_PATH"
        value = "/runtime-secrets/gateway_tls_cert"
      }
      env {
        name  = "AZYLGO_TLS_KEY_PATH"
        value = "/runtime-secrets/gateway_tls_key"
      }
      env {
        name  = "AZYLGO_TRANSPORT_PROFILE"
        value = "private-tunnel-hmac"
      }
      env {
        name  = "AZYLGO_HMAC_SECRET_PATH"
        value = "/runtime-secrets/tunnel_hmac_secret"
      }
      env {
        name  = "AZYLGO_HMAC_CLOCK_SKEW_SECONDS"
        value = "30"
      }
      env {
        name  = "AZYLGO_HMAC_NONCE_TTL_SECONDS"
        value = "120"
      }
      env {
        name  = "AZYLGO_HMAC_MAXIMUM_NONCES"
        value = "50000"
      }
      env {
        name  = "AZYLGO_INPUT_UNWRAP_KEY_PATH"
        value = "/runtime-secrets/input_unwrap_key"
      }
      env {
        name  = "AZYLGO_INPUT_KEY_ID"
        value = "gcp-sm:${var.secret_versions.input_unwrap_key.secret_id}:v${var.secret_versions.input_unwrap_key.version}"
      }
      env {
        name  = "AZYLGO_INTERNAL_TOKEN_PATH"
        value = "/runtime-secrets/internal_model_token"
      }
      env {
        name  = "AZYLGO_INTERNAL_MODEL_HOSTS"
        value = "localhost"
      }
      env {
        name  = "AZYLGO_OCR_ENDPOINT"
        value = "http://localhost:18081"
      }
      env {
        name  = "AZYLGO_TRANSLATION_ENDPOINT"
        value = "http://localhost:18082"
      }
      env {
        name  = "AZYLGO_RETRIEVAL_ENDPOINT"
        value = "http://localhost:18083"
      }
      env {
        name  = "AZYLGO_REASONING_ENDPOINT"
        value = "http://localhost:18084"
      }
      env {
        name  = "AZYLGO_DRAFTING_ENDPOINT"
        value = "http://localhost:18084"
      }
      env {
        name  = "AZYLGO_MODEL_STARTUP_TIMEOUT_MS"
        value = "1800000"
      }
      env {
        name  = "AZYLGO_JOB_DEADLINE_MS"
        value = "1200000"
      }
      env {
        name  = "AZYLGO_MAX_QUEUE_DEPTH"
        value = "1"
      }
      env {
        name  = "AZYLGO_RESULT_TTL_MS"
        value = "900000"
      }
      env {
        name  = "AZYLGO_STAGED_INPUT_TTL_MS"
        value = "300000"
      }

      resources {
        cpu_idle          = false
        startup_cpu_boost = true
        limits = {
          cpu    = "4"
          memory = "8Gi"
        }
      }
      volume_mounts {
        name       = "model-artifacts"
        mount_path = "/artifacts"
      }
      volume_mounts {
        name       = "runtime-manifest"
        mount_path = "/runtime-manifest"
      }
      volume_mounts {
        name       = "runtime-secrets"
        mount_path = "/runtime-secrets"
      }
      volume_mounts {
        name       = "runtime-scratch"
        mount_path = "/runtime-scratch"
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.runtime_profile_gate_satisfied
      error_message = "The dossier gateway requires the exact candidate-disabled Gate-A profile or the exact release-approved Gate-B profile."
    }
  }

  depends_on = [
    google_project_service.required,
    google_secret_manager_secret_iam_member.gateway_access,
    google_storage_bucket_iam_member.artifact_reader,
    google_storage_bucket_iam_member.runtime_manifest_reader,
    google_storage_bucket_iam_member.gateway_state,
  ]
}

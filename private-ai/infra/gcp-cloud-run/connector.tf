resource "google_cloud_run_v2_worker_pool" "cloudflare_connector" {
  count = local.traffic_count

  project             = var.project_id
  location            = local.region
  name                = "azylgo-private-ai-cloudflared"
  description         = "Outbound-only Cloudflare Tunnel connector; no HTTP endpoint is exposed."
  launch_stage        = "GA"
  deletion_protection = true
  labels              = merge(var.labels, local.protected_labels, { slice = "connector" })

  scaling {
    scaling_mode          = "MANUAL"
    manual_instance_count = 1
  }

  template {
    service_account = google_service_account.runtime["connector"].email

    vpc_access {
      egress = "ALL_TRAFFIC"
      network_interfaces {
        network    = google_compute_network.runtime[0].name
        subnetwork = google_compute_subnetwork.connector[0].name
        tags       = ["azylgo-ai-connector"]
      }
    }

    containers {
      name    = "cloudflared"
      image   = var.images.cloudflared
      command = ["cloudflared"]
      args = [
        "tunnel",
        "--no-autoupdate",
        "--protocol", "quic",
        "--edge-ip-version", "4",
        "--metrics", "0.0.0.0:2000",
        "run",
      ]

      env {
        name = "TUNNEL_TOKEN"
        value_source {
          secret_key_ref {
            secret  = var.secret_versions.tunnel_token.secret_id
            version = var.secret_versions.tunnel_token.version
          }
        }
      }
      env {
        name  = "TUNNEL_TRANSPORT_PROTOCOL"
        value = "quic"
      }
      env {
        name  = "TUNNEL_EDGE_IP_VERSION"
        value = "4"
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }

      startup_probe {
        failure_threshold     = 24
        period_seconds        = 5
        timeout_seconds       = 2
        initial_delay_seconds = 0
        http_get {
          path = "/ready"
          port = 2000
        }
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.deployment_profile.status == "release-approved" && local.deployment_profile.activation.allowed == true
      error_message = "The outbound connector remains physically locked while profile.release.json is candidate-disabled."
    }
  }

  depends_on = [
    google_compute_router_nat.connector,
    google_secret_manager_secret_iam_member.connector_token_access,
  ]
}

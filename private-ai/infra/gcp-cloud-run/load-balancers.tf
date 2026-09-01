locals {
  model_frontends = merge(
    {
      for key, service in local.model_services : key => {
        service_name  = service.service_name
        frontend_port = service.frontend_port
      }
    },
    {
      gpu = {
        service_name  = "azylgo-private-ai-gpu"
        frontend_port = 18084
      }
    },
  )
}

resource "google_compute_region_network_endpoint_group" "model" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_frontends : {}

  project               = var.project_id
  region                = local.region
  name                  = "azylgo-ai-${each.key}-serverless-neg"
  description           = "Private serverless NEG for the ${each.key} Cloud Run slice."
  network_endpoint_type = "SERVERLESS"

  cloud_run {
    service = each.value.service_name
  }

  depends_on = [google_cloud_run_v2_service.model, google_cloud_run_v2_service.gpu]
}

resource "google_compute_region_backend_service" "model" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_frontends : {}

  project               = var.project_id
  region                = local.region
  name                  = "azylgo-ai-${each.key}-backend"
  description           = "Content-free private backend for the ${each.key} Cloud Run slice."
  load_balancing_scheme = "INTERNAL_MANAGED"
  protocol              = "HTTP"
  timeout_sec           = 1800
  enable_cdn            = false
  session_affinity      = "NONE"

  backend {
    group = google_compute_region_network_endpoint_group.model[each.key].id
  }

  log_config {
    enable      = false
    sample_rate = 0
  }
}

resource "google_compute_region_url_map" "model" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_frontends : {}

  project         = var.project_id
  region          = local.region
  name            = "azylgo-ai-${each.key}-routes"
  description     = "Single-backend private route for ${each.key}."
  default_service = google_compute_region_backend_service.model[each.key].id
}

resource "google_compute_region_target_http_proxy" "model" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_frontends : {}

  project     = var.project_id
  region      = local.region
  name        = "azylgo-ai-${each.key}-http-proxy"
  description = "Internal-only HTTP proxy for ${each.key}."
  url_map     = google_compute_region_url_map.model[each.key].id
}

resource "google_compute_forwarding_rule" "model" {
  for_each = var.provision_resources && var.provision_runtime_candidate ? local.model_frontends : {}

  project               = var.project_id
  region                = local.region
  name                  = "azylgo-ai-${each.key}-internal"
  description           = "Private ${each.key} listener on the shared model VIP."
  load_balancing_scheme = "INTERNAL_MANAGED"
  ip_protocol           = "TCP"
  network_tier          = "PREMIUM"
  network               = google_compute_network.runtime[0].id
  subnetwork            = google_compute_subnetwork.frontend[0].id
  ip_address            = google_compute_address.models[0].address
  ports                 = [tostring(each.value.frontend_port)]
  target                = google_compute_region_target_http_proxy.model[each.key].id
  allow_global_access   = false
  no_automate_dns_zone  = true
  labels                = merge(var.labels, local.protected_labels, { slice = each.key })
}

resource "google_compute_region_network_endpoint_group" "gateway" {
  count = local.runtime_count

  project               = var.project_id
  region                = local.region
  name                  = "azylgo-ai-gateway-serverless-neg"
  description           = "Private serverless NEG for the dossier gateway."
  network_endpoint_type = "SERVERLESS"

  cloud_run {
    service = google_cloud_run_v2_service.gateway[0].name
  }
}

resource "google_compute_region_backend_service" "gateway" {
  count = local.runtime_count

  project               = var.project_id
  region                = local.region
  name                  = "azylgo-ai-gateway-backend"
  description           = "Content-free internal backend for the dossier gateway."
  load_balancing_scheme = "INTERNAL_MANAGED"
  protocol              = "HTTP"
  timeout_sec           = 1800
  enable_cdn            = false
  session_affinity      = "NONE"

  backend {
    group = google_compute_region_network_endpoint_group.gateway[0].id
  }

  log_config {
    enable      = false
    sample_rate = 0
  }
}

resource "google_compute_region_url_map" "gateway" {
  count = local.runtime_count

  project         = var.project_id
  region          = local.region
  name            = "azylgo-ai-gateway-routes"
  description     = "Single-backend route for the private dossier gateway."
  default_service = google_compute_region_backend_service.gateway[0].id
}

resource "google_compute_region_ssl_policy" "origin" {
  count = local.runtime_count

  project         = var.project_id
  region          = local.region
  name            = "azylgo-ai-origin-modern-tls"
  description     = "Modern public-CA TLS policy for Cloudflare verify_full to the private origin."
  profile         = "MODERN"
  min_tls_version = "TLS_1_2"
}

resource "google_compute_region_target_https_proxy" "gateway" {
  count = local.runtime_count

  project                          = var.project_id
  region                           = local.region
  name                             = "azylgo-ai-gateway-https-proxy"
  description                      = "Private HTTPS origin termination for Cloudflare Workers VPC."
  url_map                          = google_compute_region_url_map.gateway[0].id
  certificate_manager_certificates = [google_certificate_manager_certificate.origin[0].id]
  ssl_policy                       = google_compute_region_ssl_policy.origin[0].id

  lifecycle {
    precondition {
      condition     = !var.activate_runtime || google_certificate_manager_certificate.origin[0].managed[0].state == "ACTIVE"
      error_message = "Gate B requires the origin certificate ACTIVE after the exact Cloudflare validation CNAME is published."
    }
  }
}

resource "google_compute_forwarding_rule" "gateway" {
  count = local.runtime_count

  project               = var.project_id
  region                = local.region
  name                  = "azylgo-ai-origin-https-8443"
  description           = "Private RFC1918 HTTPS origin; no external forwarding rule exists."
  load_balancing_scheme = "INTERNAL_MANAGED"
  ip_protocol           = "TCP"
  network_tier          = "PREMIUM"
  network               = google_compute_network.runtime[0].id
  subnetwork            = google_compute_subnetwork.frontend[0].id
  ip_address            = google_compute_address.origin[0].address
  ports                 = ["8443"]
  target                = google_compute_region_target_https_proxy.gateway[0].id
  allow_global_access   = false
  no_automate_dns_zone  = true
  labels                = merge(var.labels, local.protected_labels, { purpose = "private-origin" })
}

resource "google_dns_managed_zone" "origin" {
  count = local.runtime_count

  project     = var.project_id
  name        = "azylgo-private-ai-origin"
  dns_name    = "${local.origin_hostname}."
  description = "Private-only origin name; this zone never creates a public dossier route."
  visibility  = "private"

  private_visibility_config {
    networks {
      network_url = google_compute_network.runtime[0].id
    }
  }
}

resource "google_dns_record_set" "origin" {
  count = local.runtime_count

  project      = var.project_id
  managed_zone = google_dns_managed_zone.origin[0].name
  name         = "${local.origin_hostname}."
  type         = "A"
  ttl          = 60
  rrdatas      = [google_compute_address.origin[0].address]
}

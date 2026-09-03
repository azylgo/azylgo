resource "google_compute_network" "runtime" {
  count = local.enabled_count

  project                 = var.project_id
  name                    = "azylgo-ai-cloud-run-private"
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"
  mtu                     = 1460

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_subnetwork" "runtime" {
  count = local.enabled_count

  project                  = var.project_id
  region                   = local.region
  name                     = "azylgo-ai-run-runtime-eu"
  network                  = google_compute_network.runtime[0].self_link
  ip_cidr_range            = var.network_cidrs.runtime
  stack_type               = "IPV4_ONLY"
  private_ip_google_access = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_subnetwork" "connector" {
  count = local.runtime_count

  project                  = var.project_id
  region                   = local.region
  name                     = "azylgo-ai-run-connector-eu"
  network                  = google_compute_network.runtime[0].self_link
  ip_cidr_range            = var.network_cidrs.connector
  stack_type               = "IPV4_ONLY"
  private_ip_google_access = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_subnetwork" "frontend" {
  count = local.enabled_count

  project                  = var.project_id
  region                   = local.region
  name                     = "azylgo-ai-run-frontend-eu"
  network                  = google_compute_network.runtime[0].self_link
  ip_cidr_range            = var.network_cidrs.frontend
  stack_type               = "IPV4_ONLY"
  private_ip_google_access = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_subnetwork" "proxy" {
  count = local.runtime_count

  project       = var.project_id
  region        = local.region
  name          = "azylgo-ai-run-proxy-eu"
  network       = google_compute_network.runtime[0].self_link
  ip_cidr_range = var.network_cidrs.proxy
  purpose       = "REGIONAL_MANAGED_PROXY"
  role          = "ACTIVE"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_address" "origin" {
  count = local.enabled_count

  project      = var.project_id
  region       = local.region
  name         = "azylgo-private-ai-origin"
  address_type = "INTERNAL"
  purpose      = "SHARED_LOADBALANCER_VIP"
  subnetwork   = google_compute_subnetwork.frontend[0].self_link

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_address" "models" {
  count = local.runtime_count

  project      = var.project_id
  region       = local.region
  name         = "azylgo-private-ai-models"
  address_type = "INTERNAL"
  purpose      = "SHARED_LOADBALANCER_VIP"
  subnetwork   = google_compute_subnetwork.frontend[0].self_link
}

resource "google_compute_router" "connector" {
  count = local.runtime_count

  project = var.project_id
  region  = local.region
  name    = "azylgo-ai-run-connector-router"
  network = google_compute_network.runtime[0].self_link
}

resource "google_compute_router_nat" "connector" {
  count = local.runtime_count

  project                            = var.project_id
  region                             = local.region
  name                               = "azylgo-ai-run-connector-nat"
  router                             = google_compute_router.connector[0].name
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"

  subnetwork {
    name                    = google_compute_subnetwork.connector[0].self_link
    source_ip_ranges_to_nat = ["PRIMARY_IP_RANGE"]
  }

  log_config {
    enable = true
    filter = "ERRORS_ONLY"
  }
}

resource "google_dns_managed_zone" "restricted_googleapis" {
  count = local.enabled_count

  project     = var.project_id
  name        = "azylgo-ai-run-restricted-googleapis"
  dns_name    = "googleapis.com."
  description = "Route supported Google APIs over Private Google Access; runtime has no general NAT."
  visibility  = "private"

  private_visibility_config {
    networks {
      network_url = google_compute_network.runtime[0].self_link
    }
  }
}

resource "google_dns_record_set" "restricted_googleapis" {
  count = local.enabled_count

  project      = var.project_id
  managed_zone = google_dns_managed_zone.restricted_googleapis[0].name
  name         = "restricted.googleapis.com."
  type         = "A"
  ttl          = 300
  rrdatas      = ["199.36.153.4", "199.36.153.5", "199.36.153.6", "199.36.153.7"]
}

resource "google_dns_record_set" "wildcard_googleapis" {
  count = local.enabled_count

  project      = var.project_id
  managed_zone = google_dns_managed_zone.restricted_googleapis[0].name
  name         = "*.googleapis.com."
  type         = "CNAME"
  ttl          = 300
  rrdatas      = ["restricted.googleapis.com."]
}

resource "google_compute_firewall" "runtime_restricted_googleapis" {
  count = local.enabled_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-runtime-googleapis"
  direction          = "EGRESS"
  priority           = 700
  destination_ranges = ["199.36.153.4/30"]
  target_tags        = ["azylgo-ai-runtime"]

  allow {
    protocol = "tcp"
    ports    = ["443"]
  }
}

resource "google_compute_firewall" "gateway_models" {
  count = local.runtime_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-gateway-models"
  direction          = "EGRESS"
  priority           = 710
  destination_ranges = ["${google_compute_address.models[0].address}/32"]
  target_tags        = ["azylgo-ai-gateway"]

  allow {
    protocol = "tcp"
    ports    = ["18081-18084"]
  }
}

resource "google_compute_firewall" "runtime_deny_other_egress" {
  count = local.enabled_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-runtime-deny-egress"
  direction          = "EGRESS"
  priority           = 1000
  destination_ranges = ["0.0.0.0/0"]
  target_tags        = ["azylgo-ai-runtime"]

  deny {
    protocol = "all"
  }

  log_config {
    metadata = "EXCLUDE_ALL_METADATA"
  }
}

resource "google_compute_firewall" "connector_origin" {
  count = local.runtime_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-connector-origin"
  direction          = "EGRESS"
  priority           = 700
  destination_ranges = ["${google_compute_address.origin[0].address}/32"]
  target_tags        = ["azylgo-ai-connector"]

  allow {
    protocol = "tcp"
    ports    = ["8443"]
  }
}

resource "google_compute_firewall" "connector_cloudflare_quic" {
  count = local.runtime_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-connector-cloudflare-quic"
  direction          = "EGRESS"
  priority           = 710
  destination_ranges = local.cloudflare_tunnel_ipv4_cidrs
  target_tags        = ["azylgo-ai-connector"]

  allow {
    protocol = "udp"
    ports    = ["7844"]
  }
}

resource "google_compute_firewall" "connector_restricted_googleapis" {
  count = local.runtime_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-connector-googleapis"
  direction          = "EGRESS"
  priority           = 720
  destination_ranges = ["199.36.153.4/30"]
  target_tags        = ["azylgo-ai-connector"]

  allow {
    protocol = "tcp"
    ports    = ["443"]
  }
}

resource "google_compute_firewall" "connector_deny_other_egress" {
  count = local.runtime_count

  project            = var.project_id
  network            = google_compute_network.runtime[0].self_link
  name               = "azylgo-ai-run-connector-deny-egress"
  direction          = "EGRESS"
  priority           = 1000
  destination_ranges = ["0.0.0.0/0"]
  target_tags        = ["azylgo-ai-connector"]

  deny {
    protocol = "all"
  }
}

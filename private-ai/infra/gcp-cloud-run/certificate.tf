resource "google_certificate_manager_dns_authorization" "origin" {
  count = local.enabled_count

  project     = var.project_id
  location    = local.region
  name        = "azylgo-private-ai-origin"
  description = "Per-project DNS authorization for the private regional AzylGo origin certificate."
  domain      = local.origin_hostname
  type        = "PER_PROJECT_RECORD"
  labels      = merge(var.labels, local.protected_labels, { purpose = "private-origin-dns-authorization" })

  deletion_policy = "PREVENT"

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate" "origin" {
  count = local.enabled_count

  project     = var.project_id
  location    = local.region
  name        = "azylgo-private-ai-origin"
  description = "Regional publicly trusted managed certificate for the internal HTTPS origin only."
  labels      = merge(var.labels, local.protected_labels, { purpose = "private-origin-tls" })

  managed {
    domains            = [local.origin_hostname]
    dns_authorizations = [google_certificate_manager_dns_authorization.origin[0].id]
  }

  deletion_policy = "PREVENT"

  depends_on = [google_project_service.required]
}

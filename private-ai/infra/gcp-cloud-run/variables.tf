variable "provision_resources" {
  description = "Explicit foundation mutation/cost gate. False is the safe default and creates nothing."
  type        = bool
  default     = false
}

variable "provision_runtime_candidate" {
  description = "Gate A: provision the private, traffic-disconnected runtime candidate. Requires exact immutable runtime inputs but does not create the Cloudflare connector."
  type        = bool
  default     = false
}

variable "provision_connector_candidate" {
  description = "Connector candidate gate: after Gate A, create only the outbound Worker Pool and its exact-version tunnel-token accessor. This does not activate the application-serving runtime or authorize user traffic."
  type        = bool
  default     = false
}

variable "activate_runtime" {
  description = "Gate B: activate an already provisioned runtime and connector candidate. Requires complete activation evidence."
  type        = bool
  default     = false
}

variable "project_id" {
  description = "Existing paid GCP project ID."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id)) && !strcontains(lower(var.project_id), "replace")
    error_message = "project_id must be an explicit GCP project ID."
  }
}

variable "deployment_region" {
  description = "Immutable reviewed EU Cloud Run region."
  type        = string
  default     = "europe-west4"

  validation {
    condition     = var.deployment_region == "europe-west4"
    error_message = "deployment_region is fixed to europe-west4."
  }
}

variable "artifact_bucket_name" {
  description = "Existing private EU GCS bucket containing only immutable model artifacts and the production preflight attestation."
  type        = string
  default     = "disabled-until-reviewed"

  validation {
    condition     = !var.provision_runtime_candidate || (can(regex("^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$", var.artifact_bucket_name)) && !strcontains(lower(var.artifact_bucket_name), "replace") && !strcontains(lower(var.artifact_bucket_name), "disabled"))
    error_message = "provision_runtime_candidate requires the exact existing model artifact bucket."
  }
}

variable "runtime_manifest_bucket_name" {
  description = "Foundation-managed fixed private GCS bucket containing immutable candidate, profile and production runtime manifests. The bucket is mounted read-only by runtime services."
  type        = string
  default     = "azylgo-private-ai-20260831-runtime-manifest-eu"

  validation {
    condition     = var.runtime_manifest_bucket_name == "azylgo-private-ai-20260831-runtime-manifest-eu"
    error_message = "runtime_manifest_bucket_name is fixed to the foundation-managed production runtime-manifest bucket."
  }
}

variable "runtime_manifest_object_path" {
  description = "Exact relative object path of the generated runtime manifest inside runtime_manifest_bucket_name."
  type        = string
  default     = "disabled"

  validation {
    condition = !var.provision_runtime_candidate || (
      can(regex(
        "^runtime-candidates/${var.runtime_image_source_sha}/[a-f0-9]{64}/model-manifest\\.json$",
        var.runtime_manifest_object_path,
      ))
    )
    error_message = "provision_runtime_candidate requires runtime-candidates/<source-sha>/<manifest-canonical-sha>/model-manifest.json."
  }
}

variable "runtime_image_source_sha" {
  description = "Exact lowercase Git source SHA shared by every Gate-A runtime image and embedded in the candidate manifest."
  type        = string
  default     = ""

  validation {
    condition     = !var.provision_runtime_candidate || can(regex("^[a-f0-9]{40}$", var.runtime_image_source_sha))
    error_message = "provision_runtime_candidate requires the exact 40-character lowercase runtime image source SHA."
  }
}

variable "runtime_candidate_stage_receipt_object" {
  description = "Generation-qualified create-only controller stage receipt bound to the exact runtime source SHA."
  type        = string
  default     = ""

  validation {
    condition = !var.provision_runtime_candidate || can(regex(
      "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/${var.runtime_image_source_sha}/[a-f0-9]{64}/stage-candidate-receipt\\.json#[1-9][0-9]*$",
      var.runtime_candidate_stage_receipt_object,
    ))
    error_message = "Gate A requires the generation-qualified source-bound stage-candidate receipt in the fixed runtime-manifest bucket."
  }
}

variable "runtime_candidate_stage_receipt_sha256" {
  description = "Raw lowercase SHA-256 of runtime_candidate_stage_receipt_object."
  type        = string
  default     = ""

  validation {
    condition     = !var.provision_runtime_candidate || can(regex("^[a-f0-9]{64}$", var.runtime_candidate_stage_receipt_sha256))
    error_message = "Gate A requires the exact raw SHA-256 of the stage-candidate receipt."
  }
}

variable "runtime_review_sha" {
  description = "Exact immutable R Git commit whose reviewed workflows produced the 12 real activation records and promotion request."
  type        = string
  default     = ""

  validation {
    condition = !var.activate_runtime || (
      can(regex("^[a-f0-9]{40}$", var.runtime_review_sha)) &&
      var.runtime_review_sha != var.runtime_image_source_sha
    )
    error_message = "activate_runtime requires a distinct exact 40-character lowercase R review SHA."
  }
}

variable "runtime_promotion_sha" {
  description = "Exact P Git commit containing the deterministic production artifacts. It must differ from both S0 and R."
  type        = string
  default     = ""

  validation {
    condition = !var.activate_runtime || (
      can(regex("^[a-f0-9]{40}$", var.runtime_promotion_sha)) &&
      var.runtime_promotion_sha != var.runtime_image_source_sha &&
      var.runtime_promotion_sha != var.runtime_review_sha
    )
    error_message = "activate_runtime requires a distinct exact 40-character lowercase P promotion SHA."
  }
}

variable "runtime_production_manifest_canonical_sha256" {
  description = "Canonical SHA-256 recorded by the verified stage-production receipt and embedded in the immutable production manifest object path."
  type        = string
  default     = ""

  validation {
    condition     = !var.activate_runtime || can(regex("^[a-f0-9]{64}$", var.runtime_production_manifest_canonical_sha256))
    error_message = "activate_runtime requires the exact canonical production-manifest SHA-256."
  }
}

variable "runtime_production_manifest_raw_sha256" {
  description = "Raw SHA-256 of the exact generation-qualified canonical production manifest bytes, including their canonical newline."
  type        = string
  default     = ""

  validation {
    condition     = !var.activate_runtime || can(regex("^[a-f0-9]{64}$", var.runtime_production_manifest_raw_sha256))
    error_message = "activate_runtime requires the exact raw production-manifest SHA-256."
  }
}

variable "runtime_production_manifest_object" {
  description = "Exact generation-qualified stage-production manifest object, bound to S0, R, P and its canonical digest. Runtime services mount the corresponding immutable object name only after activation."
  type        = string
  default     = ""

  validation {
    condition = !var.activate_runtime || can(regex(
      "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/${var.runtime_image_source_sha}/reviews/${var.runtime_review_sha}/promotions/${var.runtime_promotion_sha}/${var.runtime_production_manifest_canonical_sha256}/model-manifest\\.production\\.json#[1-9][0-9]*$",
      var.runtime_production_manifest_object,
    ))
    error_message = "activate_runtime requires the exact generation-qualified S0/R/P production manifest object."
  }
}

variable "runtime_stage_production_receipt_sha256" {
  description = "Raw SHA-256 of the exact canonical stage-production receipt bytes."
  type        = string
  default     = ""

  validation {
    condition     = !var.activate_runtime || can(regex("^[a-f0-9]{64}$", var.runtime_stage_production_receipt_sha256))
    error_message = "activate_runtime requires the exact raw stage-production receipt SHA-256."
  }
}

variable "runtime_stage_production_receipt_object" {
  description = "Exact generation-qualified stage-production receipt whose immutable path binds S0, R, P, workflow run/attempt and raw receipt digest."
  type        = string
  default     = ""

  validation {
    condition = !var.activate_runtime || can(regex(
      "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/${var.runtime_image_source_sha}/reviews/${var.runtime_review_sha}/promotions/${var.runtime_promotion_sha}/release-controller/stage-production/[1-9][0-9]*/[1-9][0-9]*/${var.runtime_stage_production_receipt_sha256}/receipt\\.json#[1-9][0-9]*$",
      var.runtime_stage_production_receipt_object,
    ))
    error_message = "activate_runtime requires the exact generation-qualified S0/R/P stage-production receipt object with its raw digest in the path."
  }
}

variable "phase_b_evidence_object" {
  description = "Exact generation-qualified, content-free Phase-B evidence object in the append-only release-evidence bucket, bound into the isolated runtime candidate."
  type        = string
  default     = ""

  validation {
    condition = !var.provision_runtime_candidate || (
      can(regex("^gs://[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]/[A-Za-z0-9][A-Za-z0-9._/-]{2,900}\\.json#[1-9][0-9]*$", var.phase_b_evidence_object)) &&
      !strcontains(trimprefix(var.phase_b_evidence_object, "gs://"), "//") &&
      !contains(split("/", split("#", var.phase_b_evidence_object)[0]), "..")
    )
    error_message = "provision_runtime_candidate requires an exact generation-qualified Phase-B JSON object."
  }
}

variable "phase_b_evidence_sha256" {
  description = "Raw lowercase SHA-256 of phase_b_evidence_object."
  type        = string
  default     = ""

  validation {
    condition     = !var.provision_runtime_candidate || can(regex("^[a-f0-9]{64}$", var.phase_b_evidence_sha256))
    error_message = "provision_runtime_candidate requires the exact Phase-B evidence SHA-256."
  }
}

variable "runtime_evidence_candidate_manifest_sha256" {
  description = "Canonical lowercase SHA-256 of the base candidate manifest before isolated-evidence enrichment."
  type        = string
  default     = ""

  validation {
    condition     = !var.provision_runtime_candidate || can(regex("^[a-f0-9]{64}$", var.runtime_evidence_candidate_manifest_sha256))
    error_message = "Gate A requires the exact canonical base candidate-manifest SHA-256 for runtime evidence."
  }
}

variable "runtime_evidence_profile_object_path" {
  description = "Exact immutable relative object path of profile.release.json inside runtime_manifest_bucket_name."
  type        = string
  default     = "disabled"

  validation {
    condition = !var.provision_runtime_candidate || (
      can(regex(
        "^runtime-candidates/${var.runtime_image_source_sha}/${var.runtime_evidence_candidate_profile_sha256}/profile\\.release\\.json$",
        var.runtime_evidence_profile_object_path,
      ))
    )
    error_message = "Gate A requires runtime-candidates/<source-sha>/<profile-canonical-sha>/profile.release.json."
  }
}

variable "runtime_evidence_candidate_profile_sha256" {
  description = "Canonical lowercase SHA-256 of the candidate profile mounted into the runtime-evidence Job."
  type        = string
  default     = ""

  validation {
    condition     = !var.provision_runtime_candidate || can(regex("^[a-f0-9]{64}$", var.runtime_evidence_candidate_profile_sha256))
    error_message = "Gate A requires the exact canonical candidate-profile SHA-256 for runtime evidence."
  }
}

variable "artifact_paths" {
  description = "Immutable object prefixes inside the read-only model bucket."
  type = object({
    active_manifest         = string
    distributed_attestation = string
    ocr                     = string
    translation             = string
    retrieval               = string
    gpu                     = string
  })
  default = {
    active_manifest         = "disabled"
    distributed_attestation = "disabled"
    ocr                     = "disabled"
    translation             = "disabled"
    retrieval               = "disabled"
    gpu                     = "disabled"
  }

  validation {
    condition = !var.provision_runtime_candidate || alltrue([
      for key in ["ocr", "translation", "retrieval", "gpu"] :
      can(regex("^[A-Za-z0-9][A-Za-z0-9._/-]{2,500}$", var.artifact_paths[key])) &&
      !startswith(var.artifact_paths[key], "/") && !strcontains(var.artifact_paths[key], "\\") &&
      !contains(split("/", var.artifact_paths[key]), "..") &&
      !strcontains(lower(var.artifact_paths[key]), "replace") &&
      !strcontains(lower(var.artifact_paths[key]), "disabled")
    ])
    error_message = "provision_runtime_candidate requires exact immutable model artifact paths without traversal or placeholders."
  }

  validation {
    condition = !var.activate_runtime || can(regex(
      "^release/activation-preflight/${var.runtime_image_source_sha}/reviews/${var.runtime_review_sha}/promotions/${var.runtime_promotion_sha}/${var.runtime_production_manifest_canonical_sha256}/[a-f0-9]{64}/[a-f0-9]{64}/preflight\\.json$",
      var.artifact_paths.distributed_attestation,
    ))
    error_message = "activate_runtime requires the exact S0/R/P/manifest-bound production preflight attestation path."
  }
}

variable "images" {
  description = "Exact digest-qualified EU Artifact Registry images. Tags are rejected."
  type = object({
    gateway_runtime  = string
    boundary_proxy   = string
    secret_bootstrap = string
    model_proxy      = string
    ocr              = string
    translation      = string
    retrieval        = string
    gpu_supervisor   = string
    cloudflared      = string
  })
  default = {
    gateway_runtime  = "disabled"
    boundary_proxy   = "disabled"
    secret_bootstrap = "disabled"
    model_proxy      = "disabled"
    ocr              = "disabled"
    translation      = "disabled"
    retrieval        = "disabled"
    gpu_supervisor   = "disabled"
    cloudflared      = "disabled"
  }

  validation {
    condition = !var.provision_runtime_candidate || alltrue([
      for name, image in var.images : can(regex(
        "^europe-west4-docker\\.pkg\\.dev/[a-z][a-z0-9-]{4,28}[a-z0-9]/[a-z][a-z0-9._-]{1,254}/[a-z][a-z0-9._/-]{1,254}@sha256:[a-f0-9]{64}$",
        image,
      )) && !strcontains(lower(image), "replace") if name != "cloudflared"
    ])
    error_message = "provision_runtime_candidate requires every non-connector runtime image in europe-west4 Artifact Registry pinned by sha256 digest."
  }

  validation {
    condition = !(var.provision_connector_candidate || var.activate_runtime) || (
      can(regex(
        "^europe-west4-docker\\.pkg\\.dev/[a-z][a-z0-9-]{4,28}[a-z0-9]/[a-z][a-z0-9._-]{1,254}/[a-z][a-z0-9._/-]{1,254}@sha256:[a-f0-9]{64}$",
        var.images.cloudflared,
      )) && !strcontains(lower(var.images.cloudflared), "replace")
    )
    error_message = "provision_connector_candidate and activate_runtime require the exact digest-qualified cloudflared image."
  }
}

variable "secret_versions" {
  description = "Secret Manager IDs and immutable numeric versions only. Payloads never enter Terraform."
  type = object({
    gateway_tls_cert     = object({ secret_id = string, version = string })
    gateway_tls_ca       = object({ secret_id = string, version = string })
    gateway_tls_key      = object({ secret_id = string, version = string })
    input_unwrap_key     = object({ secret_id = string, version = string })
    internal_model_token = object({ secret_id = string, version = string })
    tunnel_hmac          = object({ secret_id = string, version = string })
    tunnel_token         = object({ secret_id = string, version = string })
  })
  default = {
    gateway_tls_cert     = { secret_id = "azylgo-private-ai-gateway-tls-cert", version = "0" }
    gateway_tls_ca       = { secret_id = "azylgo-private-ai-gateway-tls-ca", version = "0" }
    gateway_tls_key      = { secret_id = "azylgo-private-ai-gateway-tls-key", version = "0" }
    input_unwrap_key     = { secret_id = "azylgo-private-ai-input-unwrap-key", version = "0" }
    internal_model_token = { secret_id = "azylgo-private-ai-internal-model-token", version = "0" }
    tunnel_hmac          = { secret_id = "azylgo-private-ai-tunnel-hmac", version = "0" }
    tunnel_token         = { secret_id = "azylgo-cloudflare-tunnel-token", version = "0" }
  }

  validation {
    condition = !var.provision_runtime_candidate || alltrue([
      for purpose, ref in var.secret_versions :
      can(regex("^[A-Za-z][A-Za-z0-9_-]{0,254}$", ref.secret_id)) &&
      can(regex("^[1-9][0-9]*$", ref.version)) && lower(ref.version) != "latest" &&
      !strcontains(lower(ref.secret_id), "replace") if purpose != "tunnel_token"
    ])
    error_message = "provision_runtime_candidate requires real secret IDs and immutable numeric versions for every runtime secret except the tunnel token."
  }

  validation {
    condition = !(var.provision_connector_candidate || var.activate_runtime) || (
      can(regex("^[A-Za-z][A-Za-z0-9_-]{0,254}$", var.secret_versions.tunnel_token.secret_id)) &&
      can(regex("^[1-9][0-9]*$", var.secret_versions.tunnel_token.version)) &&
      lower(var.secret_versions.tunnel_token.version) != "latest" &&
      !strcontains(lower(var.secret_versions.tunnel_token.secret_id), "replace")
    )
    error_message = "provision_connector_candidate and activate_runtime require the exact immutable numeric Cloudflare tunnel-token version."
  }

  validation {
    condition     = length(distinct([for ref in values(var.secret_versions) : ref.secret_id])) == length(values(var.secret_versions))
    error_message = "Every secret purpose must use a distinct Secret Manager secret."
  }
}

variable "state_bucket_name" {
  description = "Dedicated private bucket for generation-CAS job metadata and idempotency pointers under the exact reviewed prefix. Inputs and results remain tmpfs-only."
  type        = string
  default     = "disabled"

  validation {
    condition     = !var.provision_resources || (can(regex("^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$", var.state_bucket_name)) && var.state_bucket_name != "disabled" && !strcontains(lower(var.state_bucket_name), "replace"))
    error_message = "provision_resources requires an explicit globally unique state bucket name."
  }
}

variable "evidence_digests" {
  description = "Content-free reviewed evidence digests. Values are gates, never claims generated by Terraform."
  type = object({
    profile_contract       = string
    runtime_compatibility  = string
    image_signatures       = string
    artifact_locks         = string
    distributed_preflight  = string
    gcs_cas_store          = string
    private_routing_tls    = string
    hmac_replay            = string
    no_egress              = string
    scale_to_zero_recovery = string
    multilingual_eval      = string
    dpia_approval          = string
  })
  default = {
    profile_contract       = ""
    runtime_compatibility  = ""
    image_signatures       = ""
    artifact_locks         = ""
    distributed_preflight  = ""
    gcs_cas_store          = ""
    private_routing_tls    = ""
    hmac_replay            = ""
    no_egress              = ""
    scale_to_zero_recovery = ""
    multilingual_eval      = ""
    dpia_approval          = ""
  }

  validation {
    condition     = !var.activate_runtime || alltrue([for digest in values(var.evidence_digests) : can(regex("^[a-f0-9]{64}$", digest))])
    error_message = "activate_runtime requires every reviewed evidence digest."
  }
}

variable "network_cidrs" {
  description = "Dedicated, non-overlapping RFC1918 ranges for Cloud Run egress, connector, load-balancer frontends and regional managed proxies."
  type = object({
    runtime   = string
    connector = string
    frontend  = string
    proxy     = string
  })
  default = {
    runtime   = "10.94.0.0/24"
    connector = "10.94.1.0/26"
    frontend  = "10.94.2.0/28"
    proxy     = "10.94.4.0/23"
  }

  validation {
    condition = alltrue([
      for cidr in values(var.network_cidrs) :
      can(cidrhost(cidr, 0)) && cidrhost(cidr, 0) == split("/", cidr)[0] && can(regex("^(10\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|192\\.168\\.)", cidr))
    ])
    error_message = "Every network_cidrs value must be an aligned RFC1918 IPv4 CIDR."
  }

  validation {
    condition     = can(tonumber(split("/", var.network_cidrs.connector)[1])) && tonumber(split("/", var.network_cidrs.connector)[1]) <= 26
    error_message = "The Direct VPC connector subnet must be /26 or larger so a Worker Pool instance can reserve its required addresses."
  }
}

variable "labels" {
  description = "Additional non-sensitive labels. Protected labels cannot be overridden."
  type        = map(string)
  default     = {}

  validation {
    condition = alltrue([
      for key, value in var.labels :
      can(regex("^[a-z][a-z0-9_-]{0,62}$", key)) && can(regex("^[a-z0-9_-]{0,63}$", value)) &&
      !contains(["application", "data_class", "environment", "managed_by"], key)
    ])
    error_message = "labels must be valid and cannot replace protected labels."
  }
}

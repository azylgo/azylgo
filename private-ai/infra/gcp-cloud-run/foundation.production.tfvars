# Reviewed non-secret production foundation inputs. The wrapper controls all three gates independently.
provision_resources         = false
provision_runtime_candidate = false
activate_runtime            = false

project_id                   = "azylgo-private-ai-20260831"
state_bucket_name            = "azylgo-private-ai-state-eu-20260901"
artifact_bucket_name         = "azylgo-private-ai-models-eu-20260831"
runtime_manifest_bucket_name = "disabled-until-reviewed"
runtime_manifest_object_path = "disabled"
runtime_image_source_sha     = ""
phase_b_evidence_object      = ""
phase_b_evidence_sha256      = ""

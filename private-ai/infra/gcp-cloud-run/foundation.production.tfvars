# Reviewed non-secret production foundation inputs. The wrapper controls all three gates independently.
provision_resources           = false
provision_runtime_candidate   = false
provision_connector_candidate = false
activate_runtime              = false

project_id                                   = "azylgo-private-ai-20260831"
state_bucket_name                            = "azylgo-private-ai-state-eu-20260901"
artifact_bucket_name                         = "azylgo-private-ai-models-eu-20260831"
runtime_manifest_bucket_name                 = "azylgo-private-ai-20260831-runtime-manifest-eu"
runtime_manifest_object_path                 = "disabled"
runtime_image_source_sha                     = ""
runtime_candidate_stage_receipt_object       = ""
runtime_candidate_stage_receipt_sha256       = ""
runtime_review_sha                           = ""
runtime_promotion_sha                        = ""
runtime_production_manifest_object           = ""
runtime_production_manifest_raw_sha256       = ""
runtime_production_manifest_canonical_sha256 = ""
runtime_stage_production_receipt_object      = ""
runtime_stage_production_receipt_sha256      = ""
phase_b_evidence_object                      = ""
phase_b_evidence_sha256                      = ""

# Private AI release material

This directory contains machine-readable candidate contracts for the AzylGo Private
AI Plane. It does not contain model weights, adapters, prompts, user data or secrets.

- `model-manifest.candidate.json` fixes the selected roles, exact upstream revisions
  and verified staged artifact digests while keeping runtime activation disabled.
- `contracts/job-request.schema.json` is the control-plane envelope. It carries an
  opaque job reference, never inline dossier text.
- `contracts/grounded-result.schema.json` requires immutable source attribution for
  every generated claim.
- `infra/gcp/` preserves the legacy fail-closed G2/L4 candidate and compatibility
  proof; `infra/gcp-cloud-run/` is the governed split Cloud Run production plane.
- `governance/dpia-and-operational-approval.2026-09-01.json` records the controller's
  inference-only risk decision, mandatory privacy controls and operational ownership.

The manifest is not an activation switch. `status` must remain `candidate-disabled`
until a separately reviewed promotion records signed runtime images, synthetic eval,
live no-egress/recovery evidence and the exact active deployment profile. The running
Cloudflare capability remains fail-closed in the meantime.

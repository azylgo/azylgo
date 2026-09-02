# Private AI managed Cloud Build handoff

The image release uses managed Cloud Build only in Phase A. GitHub first checks the exact main commit, canonical release-spec SHA-256 and Phase-A confirmation phrase. It then federates through the repository/main-restricted WIF provider to the dedicated submitter service account; no service-account JSON key is accepted.

The submitter starts exactly one asynchronous build in `europe-west4`. The build runs as the distinct image-builder service account with the canonical execution profile: `E2_HIGHCPU_32`, 500 GB ephemeral disk, 7,200 second timeout, 600 second queue TTL, Cloud Logging only, retry count zero and the digest-pinned executor `cimg/gcp:2026.07.1@sha256:d2dca4da0c46ab4aa0760d14b9260229a40b75ec9842136201ab63af99686526`. The workflow streams that one build, captures the stream exit code, always describes the build and preserves terminal control evidence. There is no submit retry loop.

Before the sole submission, the workflow reads the raw source-staging bucket metadata and requires both its exact name and `projectNumber` to match the reviewed project/WIF binding. The explicit source-staging prefix is unique to the commit, workflow run and attempt. This avoids a project-wide bucket-list permission while retaining a fail-closed ownership check and bucket-scoped create-only source upload.

The trusted toolchain is byte-locked: Buildx 0.21.2, Cosign 3.1.3, Syft 1.51.1, the CPython wheelhouse and BuildKit 0.20.0 (`moby/buildkit:v0.20.0@sha256:a0d92faca92274d3d5326ce911b9ec7bb89e4ce86596de38c836777353f35049`). The signing identity is the non-exportable KMS key version `gcpkms://projects/azylgo-private-ai-20260831/locations/europe-west4/keyRings/azylgo-private-ai-eu/cryptoKeys/image-signing/cryptoKeyVersions/1`, with normalized Cosign public-key SHA-256 `de3da7f7099b80adbb261585c9524cf8c9328c64e2b6bc722e9e96522868b033`.

Inside Cloud Build, `run-managed-cloud-build-release.mjs` performs only image build, SBOM/provenance generation, KMS signing/verification and network-none runtime probes. It neither consumes post-build production evidence nor mutates a Cloud Run Job. It uses create-only GCS evidence writes using `ifGenerationMatch=0`, and the Phase-A index is written last.

Phase B is deliberately outside Cloud Build. It consumes the exact generation-qualified Phase-A index and build set under a separate WIF-capable orchestrator identity, runs the pre-provisioned one-L4 proof Job once, scrubs its dynamic configuration, and only then runs the signed distributed-preflight Job once. Phase B contains no build command and cannot silently rebuild after a proof failure.

Both phases keep the release spec, model manifest and Cloud Run profile disabled. Their evidence explicitly records `activationAllowedByThisRecordAlone:false`; real execution evidence and a separate activation review are still required.

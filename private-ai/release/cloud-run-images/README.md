# Cloud Run immutable image release: two-phase contract

This directory is an offline, candidate-disabled release contour. No command run while preparing it built, pushed, signed, provisioned or executed anything in GCP. `image-release-spec.json` remains `candidate-disabled` with `activation.allowed=false`; neither release phase can promote the model manifest or Cloud Run profile.

## Phase A: build evidence, no production evidence inputs

`validate-image-release-spec.mjs confirm-phase-a` binds the exact `azylgo/azylgo` main commit, canonical spec SHA-256 and Phase-A phrase before GitHub requests OIDC. The workflow submits exactly one asynchronous regional managed Cloud Build with retry count zero. It then streams that one build, always describes its terminal state, and never resubmits it.

The build identity builds nine deployable images plus `specialist_runtime_base` and `distributed_preflight`. Every runtime record must bind the exact Artifact Registry project/repository/target digest, expected runtime-version key set, offline probe results, SPDX SBOM digest, SLSA provenance digest, KMS Cosign signature bundle and signer-public-key digest. Buildx 0.21.2 uses the exact BuildKit `moby/buildkit:v0.20.0@sha256:a0d92faca92274d3d5326ce911b9ec7bb89e4ce86596de38c836777353f35049`; all other executable and wheel bytes are locked in `toolchain-lock.json` and `specialist-runtime.requirements.lock`.

`run-managed-cloud-build-release.mjs` ends after build/sign/verify/network-none probes. It does not read GPU, network, governance or preflight evidence and contains no Cloud Run mutation. It uploads each content-free record with `ifGenerationMatch=0`, then uploads `azylgo.private-ai.cloud-run-phase-a-evidence.v1` last. The index binds repository/ref, source SHA, spec SHA, managed-build ID/profile, exact disabled-candidate manifest/profile digests, build-set digest and a generation-qualified URI plus raw SHA-256 for every object.

`verify-phase-a-evidence.mjs` recursively verifies the index and build set. Phase B accepts only an exact `phase-a-evidence.json#GENERATION` and raw index SHA-256; a tag, wrong target, wrong project/region/repository, stale runtime-version key, changed source/spec or unqualified object is rejected before paid GPU work.

The keyless submitter can call enabled project services through only `roles/serviceusage.serviceUsageConsumer`. Before submission, the workflow reads the exact existing `gs://azylgo-private-ai-20260831_cloudbuild` bucket metadata and requires its raw `name` and `projectNumber` to match the reviewed project and WIF provider. It then uses an explicit, per-commit/run/attempt source-staging prefix. This preserves the bucket-squatting check without granting project-wide `storage.buckets.list`: the submitter keeps only bucket-scoped metadata/object-list access through `roles/storage.legacyBucketReader` and create-only upload access through `roles/storage.objectCreator`. It has no object update/delete role, no `roles/storage.objectUser`, and no project-wide Storage role. The dedicated build service account remains distinct and executes the submitted build. Source resolution receives only bucket-scoped `roles/storage.legacyObjectReader`, whose sole permission is `storage.objects.get`; it cannot list or mutate staging objects. KMS authority is also resource-scoped: the builder receives `roles/cloudkms.signerVerifier` and `roles/cloudkms.viewer` only on the exact `image-signing` CryptoKey, never at project scope. The viewer role supplies the CryptoKey and CryptoKeyVersion metadata reads required by Cosign; Phase B retains its separate, narrower public-key-viewer authority.

## Phase B: GPU proof, then distributed preflight

`validate-image-release-spec.mjs confirm-phase-b` has its own exact phrase and WIF identity. The Phase-B orchestrator is distinct from the Cloud Build submitter, image builder and workload service accounts. Phase B contains zero Cloud Build submissions.

`materialize-phase-b-release.mjs` consumes the verified Phase-A artifact and creates a deterministic execution contract. `run-phase-b-release.mjs` first verifies all generation-qualified read-only inputs, then creates a deterministic `intent.json` with `ifGenerationMatch=0`. An existing intent fails closed before GPU execution.

The pre-provisioned GPU Job is updated only after its exact policy annotation, service account, one task, parallelism one, retries zero and one L4 are verified. Job-level flags precede `--container gpu-proof`; the exact Phase-A signed `gpu_supervisor@sha256` is run with `--one-shot-proof`. The 15 dynamic proof variables are removed before the exact new set is applied, preserving and re-verifying the nine Terraform-owned static offline/GPU variables. The proof reads the exact disabled candidate and read-only staged artifact, performs one synthetic offline inference, terminates vLLM, and writes content-free evidence through the GCS JSON API with `ifGenerationMatch=0`. It never mounts an application token or starts a serving endpoint. Phase B downloads the exact observed generation, verifies source/spec/Phase-A/image/signature/artifact/job/execution/L4 bindings, then scrubs dynamic variables and restores the immutable placeholder image before continuing.

Only a verified GPU proof permits the second Job update. The signed `distributed_preflight@sha256` verifies all four staged artifact roots and bytes, every image/dependency record, exact disabled manifest/profile blocker sets, GPU/network/governance evidence and Phase-A bindings. Its result is uploaded directly with `ifGenerationMatch=0`; the final Phase-B index is written last and still says `activationAllowedByThisRecordAlone:false`.

## Remaining live inputs

Phase A bootstrap values now recorded in the spec are the exact-main WIF provider, distinct submitter/builder accounts, Artifact Registry repository, KMS signing key/public-key digest, release-evidence bucket, executor and toolchain locks. They are recorded evidence, not a claim that a build has run.

Phase B stays blocked until the checked-in spec records real Terraform/bootstrap outputs for:

- the separate WIF-capable Phase-B orchestrator service account;
- the pre-provisioned GPU proof Job, workload service account and exact policy SHA-256;
- the distributed-preflight deny-default network/Job policy SHA-256;
- generation-qualified distributed-network and governance evidence objects plus raw SHA-256 values.

GPU evidence is deliberately not a static bootstrap input: it is an output of Phase B bound to the exact Phase-A `gpu_supervisor` digest. Candidate manifest/profile bytes come from the exact checked-out source and remain disabled. No production-readiness or activation claim is valid until both live phases and the separate activation review produce real evidence.

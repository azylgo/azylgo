# Private AI Cloud Run runtime release controller

This directory contains the fail-closed bridge from immutable image Phase A/B evidence to a later, separately reviewed production promotion. The bridge stages immutable records; it does not run Terraform, activate Cloud Run services, deploy the Cloudflare Worker, or connect the main cabinet by itself.

## Source semantics

- **S0** is the exact merged `main` SHA whose checked-in `candidate-disabled` manifest and profile produced Phase A, Phase B, and the isolated live runtime evidence. Every S0 receipt has `sourceSha=S0` and has no `promotionSha` field.
- **S1** is a later `main` SHA containing the exact reviewed `production-active` manifest, `release-approved` profile, and `deploymentReady=true` Cloudflare boundary. The stage-production receipt has both `sourceSha=S0` and `promotionSha=S1`.
- S0 and S1 must differ. S0 operations require `GITHUB_SHA=S0`; stage-production requires `GITHUB_SHA=S1`. The controller never predicts or fabricates S1.

The workflow is `.github/workflows/private-ai-runtime-release.yml`. It is `workflow_dispatch` only, rejects non-`main` refs, uses the Phase-B protected environment and orchestrator WIF identity, pins every action by commit, and binds local artifacts to operation, S0, S1-or-no-S1, run ID, and run attempt.

## S0 candidate preflight

`prepare-s0-candidate` is local and read-only. It rejects null, absent, inferred, or post-Phase-B-enriched runtime fields. The fully populated base must exist in S0 before Phase A/B.

The required fields and reviewed sources are:

| Candidate field | Exact S0 value | Reviewed immutable source |
| --- | --- | --- |
| OCR runtime | `paddle-inference`, `paddleocr-3.7.0+paddlepaddle-3.3.1`, `none`, `cpu`, `0 MiB` | specialist requirements lock plus CPU role contract |
| Translation runtime | `transformers`, `transformers-5.16.1+torch-2.13.0`, `none`, `cpu`, `0 MiB` | specialist requirements lock plus CPU role contract |
| Retrieval runtime | `sentence-transformers`, `sentence-transformers-6.0.1+transformers-5.16.1+torch-2.13.0`, `none`, `cpu`, `0 MiB` | specialist requirements lock plus CPU role contract |
| Both GPU roles | `vllm`, `vllm-0.12.0+cuda-12.9`, `MXFP4`, `serial-gpu`, `19276 MiB` | digest-pinned vLLM base, immutable GPT-OSS artifact format, saved L4 compatibility proof |
| `deploymentProfile.evidenceDigest` and compatibility proof SHA | `b91abae409833432d07db67689194c14b93a13e487eeb341b7a738ae6d6846d6` | `infra/gcp/cloud-run-proof/evidence.2026-09-01.json` |

The preflight records these source mappings. It never writes an enriched manifest. `stage-candidate` calls the existing `materialize-isolated-manifest` implementation and adds only `isolatedEvidence`; removing that property must reproduce the exact canonical S0 base digest that Phase B recorded.

Confirmation phrase: `PREPARE_S0_PRIVATE_AI_CANDIDATE`.

## Operations

### `stage-candidate`

Input is the exact generation-qualified canonical Phase-B evidence object plus its raw bytes SHA-256. The operation:

1. verifies source, Phase-B schema/state, S0 base manifest digest, profile digest, GPU proof, distributed preflight, and raw canonical bytes;
2. follows and validates the complete canonical Phase-B chain: checked-in release-spec digest, Phase-A index, image build set, production GPU evidence, distributed preflight, fixed network evidence, and fixed governance evidence, including every generation-qualified reference, raw SHA, digest-pinned image, Job, and execution identity;
3. reuses `materialize-isolated-manifest`;
4. creates the generated isolated manifest and unchanged profile with `if-generation-match=0`, or on safe resume verifies that the already-existing deterministic object has byte-identical content; it never replaces an object;
5. describes each exact object, downloads its exact generation, and compares raw bytes;
6. publishes a create-only, content-free S0 receipt.

Exact object paths:

- `runtime-candidates/<S0>/<isolatedManifestCanonicalSha>/model-manifest.json`
- `runtime-candidates/<S0>/<profileCanonicalSha>/profile.release.json`
- `runtime-candidates/<S0>/<stageReceiptRawSha>/stage-candidate-receipt.json`

Confirmation phrase: `STAGE_PRIVATE_AI_RUNTIME_CANDIDATE`.

### `run-evidence`

Input is the foundation wrapper's generation-qualified, raw-SHA-bound `azylgo.private-ai.runtime-evidence-job-contract-receipt.v1`. It must bind the stage receipt, applied saved plan, launch descriptor, candidate objects, Phase B, fixed output, job policy, digest-pinned image, exact HMAC version, and exact Direct VPC settings.

The controller reads the live Job and rejects any drift in identity, policy annotation, service account, task count, parallelism, retry count, timeout, execution environment, image, command, arguments, resource limits, all 17 environment variables, secret mount/version/mode, or VPC interface/tags. It then makes exactly one call equivalent to:

Immediately before that call it first commits a durable, create-only intent at `runtime-candidates/<S0>/<jobContractRawSha>/runtime-evidence-execution-intent.json`. The canonical intent binds the full generation-qualified job-contract receipt, Job policy, S0, workflow SHA, run ID, and run attempt. Any existing intent is a hard stop, including a rerun after cancellation or failure following Job start; the controller never infers that a second execution is safe.

```text
gcloud run jobs execute <job> --project <project> --region <region> --wait --format=json --quiet
```

There are no overrides and no controller retry. Both the waited result and an exact execution readback must show one successful task, zero failures, and zero retries. The fixed `runtime-evidence/<S0>/evidence.json` output is generation-qualified, downloaded, checked for canonical bytes and raw SHA, and recursively validated before the content-free receipt is published.

Confirmation phrase: `RUN_PRIVATE_AI_RUNTIME_EVIDENCE`.

### `verify-receipt`

Input is the exact run-evidence receipt. The operation re-downloads and verifies the complete stage/job/launch/Phase-B/manifest/profile/runtime-output chain and reads the live Job again. It performs no non-receipt cloud mutation. The verification receipt remains activation-ineligible because runtime evidence deliberately does not itself prove applied topology, default-deny enforcement, restart-safe replay protection, or independent activation review.

Confirmation phrase: `VERIFY_PRIVATE_AI_RUNTIME_EVIDENCE`.

### `stage-production`

Input is a canonical `azylgo.private-ai.runtime-promotion-request.v1` with S0, S1, the exact stage and verification receipt references, and exactly 12 generation-qualified reviewed evidence records. Every evidence key has a distinct exact schema. Each reviewed envelope must bind S0, S1, the runtime receipt chain, the producing workflow, and an approved protected-environment reviewer, and must reference a separate generation-qualified underlying measurement with its raw SHA, producer identity, implementation digest, and matching observations. Claims-only/self-declared envelopes, unknown keys, content-like fields, and naked hex digests are rejected.

The controller deterministically constructs the only accepted S1 manifest/profile/boundary and compares those values to the checked-in S1 files. A mismatch fails before upload. It then creates, or byte-exactly verifies on safe resume, the three deterministic artifacts and promotion bundle under:

`runtime-candidates/<S0>/promotions/<S1>/...`

It never replaces those deterministic objects. The stage-production receipt remains strictly create-only, contains both S0 and S1, and is itself activation-ineligible: staging reviewed production artifacts is not a substitute for the separately reviewed Terraform activation and Worker deployment.

Confirmation phrase: `STAGE_PRIVATE_AI_RUNTIME_PRODUCTION`.

## Canonical Terraform-to-Worker evidence mapping

The promotion request has exactly these 12 Terraform keys:

`profile_contract`, `runtime_compatibility`, `image_signatures`, `artifact_locks`, `distributed_preflight`, `gcs_cas_store`, `private_routing_tls`, `hmac_replay`, `no_egress`, `scale_to_zero_recovery`, `multilingual_eval`, and `dpia_approval`.

Worker digests are SHA-256 values of canonical projection records containing the actual reviewed generation-qualified references, not user-supplied hex strings:

| Worker field | Terraform record input |
| --- | --- |
| `licenseReviewDigest` | `artifact_locks` |
| `sbomDigest` | `image_signatures` |
| `containerSignatureDigest` | `image_signatures` |
| `syntheticEvalDigest` | `multilingual_eval` |
| `noEgressTestDigest` | `no_egress` |
| `recoveryExerciseDigest` | `scale_to_zero_recovery` |
| `dpiaApprovalDigest` | `dpia_approval` |
| `independentReviewDigest` | all 12 records in fixed order |

## Required Terraform and IAM interface

The controller depends on the foundation-managed interface below; it does not create or modify it:

- bucket `azylgo-private-ai-20260831-runtime-manifest-eu`, CMEK, uniform access, public-access prevention, versioning, 30-day retention, and 7-day soft delete;
- Phase-B principal `azylgo-ai-release-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com` with only `storage.objects.create` and `storage.objects.get` on exact prefix `projects/_/buckets/azylgo-private-ai-20260831-runtime-manifest-eu/objects/runtime-candidates/`;
- `roles/run.invoker` on the exact runtime-evidence Job plus only `run.jobs.get` and `run.executions.get` for strict readback;
- Gate-A inputs for the generation-qualified stage-candidate receipt object and raw SHA;
- a create-only wrapper receipt at `runtime-candidates/<S0>/<jobPolicySha256>/runtime-evidence-job-contract.json` with top-level exact keys `schemaVersion`, `status`, `sourceSha`, `activationAllowedByThisRecordAlone`, `stageCandidateReceipt`, `terraform`, `launchDescriptor`, `job`, and `contentFree`;
- `launchDescriptor.object` and the wrapper receipt object generation-qualified, each accompanied by its raw bytes SHA.

No role may grant list, delete, update, bucket administration, service update, or execution override permissions.

## Safe release order

1. Merge the completely populated candidate-disabled S0 base and run `prepare-s0-candidate`.
2. Run image Phase A and Phase B at that exact S0.
3. Run `stage-candidate` with the Phase-B generation and raw SHA.
4. Apply the reviewed candidate-only Terraform plan with the exact stage receipt and `activate_runtime=false`; consume its job-contract wrapper receipt.
5. Run `run-evidence`, then `verify-receipt`.
6. Produce and independently review the 12 source-bound evidence records and the promotion request.
7. Commit the deterministic promotion artifacts as a later S1 and run `stage-production` at that exact S1.
8. Use the resulting S0+S1 promotion receipt as an input to separately reviewed Terraform activation and route-free Cloudflare Worker deployment. Connect the main cabinet only after those live receipts succeed.

Focused tests:

```text
node --test tests/private-ai-runtime-release-controller.test.mjs
```

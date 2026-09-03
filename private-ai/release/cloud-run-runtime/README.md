# Private AI Cloud Run runtime release controller

This directory contains the fail-closed bridge from immutable image Phase A/B evidence to a later, separately reviewed production promotion. The bridge stages immutable records; it does not run Terraform, activate Cloud Run services, deploy the Cloudflare Worker, or connect the main cabinet by itself.

## Source semantics

- **S0** is the exact merged `main` SHA whose checked-in `candidate-disabled` manifest and profile produced Phase A, Phase B, and the isolated live runtime evidence. Every S0 receipt has `sourceSha=S0` and has no `promotionSha` field.
- **R** is a later immutable `main` SHA containing the final measurement/review workflow implementations. The 12 measurements, authorization-bound envelopes, and promotion request are produced after R exists, are stored as generation-qualified objects, and bind `reviewSha=R` plus the exact workflow blob at R. They are never checked into R and therefore do not self-reference its Git SHA.
- **P** is a descendant of R containing the exact deterministic `production-active` manifest, `release-approved` profile, and `deploymentReady=true` Cloudflare boundary prepared from the R-bound request. None of those three checked-in artifact bytes contains P. The stage-production receipt is created only after P exists and binds `sourceSha=S0`, `reviewSha=R`, and `promotionSha=P`.
- S0, R, and P must be distinct and ordered ancestors. The workflow checks out full history using the existing read-only repository permission and verifies `S0` is an ancestor of `R` and `R` is an ancestor of `P` locally with Git before WIF authentication. The complete R-to-P diff must contain modifications to exactly the three recorded production artifact paths and nothing else. No API write scope or additional token permission is used.

The workflow is `.github/workflows/private-ai-runtime-release.yml`. It is `workflow_dispatch` only, rejects non-`main` refs, uses the Phase-B protected environment and orchestrator WIF identity, pins every action by commit, and binds local artifacts to operation, S0, R-or-no-R, P-or-no-P, run ID, and run attempt. The machine-readable policy is `runtime-promotion-spec.json`.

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

### `prepare-promotion-artifacts`

This read-only preparation operation runs at R. Its input is a canonical `azylgo.private-ai.runtime-promotion-request.v3` with S0, R, the exact stage and verification receipt references, an exact `.github/workflows/private-ai-runtime-evidence-review.yml` environment binding at R, and exactly 12 generation-qualified authorization-bound evidence records. Every evidence key has a distinct v3 schema. Each envelope and underlying measurement binds S0, R, the runtime receipt chain, the exact producing workflow, the common evidence-set digest, and either an independent protected-environment review or an explicit repository-owner break-glass authorization that records `independentReviewCompleted: false`. The controller reads the workflow and, for break-glass, the authorization record blobs at R and verifies their SHA-256 bindings before promotion.

Independent protected-environment review is the preferred authorization mode. Repository-owner break-glass is exceptional and is allowed only when required reviewer protection is unavailable: its authorization must be explicit, expire at a finite `expiresAt`, remain valid when the workflow run starts, and bind the exact S0, R, evidence set, workflow run and first run attempt. It preserves every technical, DPIA and operational gate, records `independentReviewCompleted: false`, and is neither an independent review, a legal opinion nor a reusable standing waiver.

The `dpia_approval` measurement additionally requires the human-governance recorder kind and exact raw-SHA bindings to the v2 repository governance record and current Polish privacy policy at R. The governance record must approve `S1-sealed-document-analysis` and real-dossier evaluation, retain human confirmation, training and hosted-AI prohibitions, name operational/privacy/cost owners, accept residual risk, and explicitly claim no legal-counsel opinion. Its signature type is `repository-record-bound-by-review-evidence-at-review-commit`: the external R-bound measurement supplies the digest, so the repository record does not self-reference a future commit. The production boundary carries those two exact digests and permits real-dossier evaluation only after all 12 records pass. Claims-only/self-declared envelopes, unknown keys, missing real records, content-like fields, naked hex digests, workflow files absent from R, the old v1 governance record, or a stale privacy-policy digest are rejected.

The operation writes four local workflow artifacts: the three deterministic production files plus `promotion-artifact-plan.json`. The plan binds S0 and R but deliberately has no P field. Copy the three files to the exact target paths recorded in the plan and commit them as P. Confirmation phrase: `PREPARE_PRIVATE_AI_RUNTIME_PROMOTION_ARTIFACTS`.

### `stage-production`

This operation runs only at P and consumes the same R-bound promotion request. It repeats the complete 12-record verification and constructs the only accepted production manifest/profile/boundary. A mismatch with the checked-in P files fails before any upload. It then creates, or byte-exactly verifies on safe resume, the three deterministic artifacts and promotion bundle under:

`runtime-candidates/<S0>/reviews/<R>/promotions/<P>/...`

It never replaces those deterministic objects. The v4 stage-production receipt remains strictly create-only, contains S0, R, and P, and is itself activation-ineligible: staging release-authorized production artifacts is not a substitute for the separately reviewed Terraform activation and Worker deployment.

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
| `independentReviewDigest` | all 12 authorization-bound records in fixed order |

`independentReviewDigest` is the existing Worker boundary field name. Under owner break-glass it still binds the complete 12-record set, but the bound records explicitly state that independent review was not completed.

## Required Terraform and IAM interface

The controller depends on the foundation-managed interface below; it does not create or modify it:

- bucket `azylgo-private-ai-20260831-runtime-manifest-eu`, CMEK, uniform access, public-access prevention, versioning, 30-day retention, and 7-day soft delete;
- Phase-B principal `azylgo-ai-release-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com` with only `storage.objects.create` and `storage.objects.get` on exact prefix `projects/_/buckets/azylgo-private-ai-20260831-runtime-manifest-eu/objects/runtime-candidates/`;
- `roles/run.invoker` on the exact runtime-evidence Job plus only `run.jobs.get` and `run.executions.get` for strict readback;
- Gate-A inputs for the generation-qualified stage-candidate receipt object and raw SHA;
- a create-only wrapper receipt at `runtime-candidates/<S0>/<jobPolicySha256>/runtime-evidence-job-contract.json` with top-level exact keys `schemaVersion`, `status`, `sourceSha`, `activationAllowedByThisRecordAlone`, `stageCandidateReceipt`, `terraform`, `launchDescriptor`, `job`, and `contentFree`; foundation bootstrap v1 serializes this record as exact compact single-line UTF-8 JSON plus LF, so the controller requires a lossless compact round trip, the exact raw SHA-256 and the complete semantic contract (pretty JSON, CRLF, BOM and duplicate-key encodings fail closed);
- `launchDescriptor.object` and the wrapper receipt object generation-qualified, each accompanied by its raw bytes SHA.

No role may grant list, delete, update, bucket administration, service update, or execution override permissions.

## Safe release order

1. Merge the completely populated candidate-disabled S0 base and run `prepare-s0-candidate`.
2. Run image Phase A and Phase B at that exact S0.
3. Run `stage-candidate` with the Phase-B generation and raw SHA.
4. Apply the reviewed candidate-only Terraform plan with the exact stage receipt and `activate_runtime=false`; consume its job-contract wrapper receipt.
5. Run `run-evidence`, then `verify-receipt`.
6. Commit the exact evidence/review workflow implementation, the truthful v2 S1 governance reapproval, and the current privacy notice as R. Produce all 12 R-bound measurement/envelope pairs and the R-bound promotion request, then authorize that complete evidence set through the preferred independent protected-environment review or the exceptional explicit, unexpired, run-bound owner break-glass mode described above. Until those real objects exist, `TWELVE_REAL_REVIEWED_ACTIVATION_RECORDS_REQUIRED` and `APPROVED_DPIA_AND_OPERATIONS_GATES_REQUIRED` remain explicit blockers. Owner break-glass is recorded as owner authorization with `independentReviewCompleted: false`; it is not represented as an independent reviewer or legal opinion.
7. Run `prepare-promotion-artifacts` at R. Copy its three deterministic outputs to the recorded repository paths and commit only those promotion artifacts as descendant P.
8. Run `stage-production` at P with the same request. Use the resulting S0+R+P receipt as an input to separately reviewed Terraform activation and route-free Cloudflare Worker deployment. Connect the main cabinet only after those live receipts succeed.

Focused tests:

```text
node --test tests/private-ai-runtime-release-controller.test.mjs
```

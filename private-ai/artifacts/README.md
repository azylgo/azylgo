# Deterministic private-AI model artifacts

This directory is the only networked acquisition boundary for the private-AI runtime. Production adapters do not resolve model repositories: they accept only a local regular-file tree whose canonical `artifact-lock.json` v2 digest is pinned by the active model manifest.

The source specification is `model-artifact-source-spec.json`. Its canonical JSON SHA-256 is `97160b39ebbad6e1d093157302dd343cffbabd344e64f65051c855af81882a04`. A read-only upstream verification on 2026-09-01 resolved all five public, ungated components at the exact commit and license below.

| Artifact/component | Exact revision | License | Repository | Selected runtime set |
| --- | --- | --- | ---: | ---: |
| `openai/gpt-oss-20b` | `6cee5e81ee83917806bbde320786a8fb61efebee` | Apache-2.0 | 18 files / 41,301,465,516 B | 13 files / 13,789,263,104 B |
| `BAAI/bge-m3` | `5617a9f61b028005a4858fdac845db406aefb181` | MIT | 30 files / 4,587,317,404 B | 11 files / 2,293,331,623 B |
| `google/madlad400-3b-mt` | `fa184c675da0b5c9e1c8694fccd4e12e2d422094` | Apache-2.0 | 13 files / 15,666,842,819 B | 9 files / 11,782,656,552 B |
| `PaddlePaddle/PP-DocLayoutV3` | `7b48a7566925fa464281f930c58eee04fe2c862a` | Apache-2.0 | 5 files / 132,018,596 B | 4 files / 132,017,021 B |
| `PaddlePaddle/PaddleOCR-VL-1.6` | `c5630abae1d940eafe0697512a0325494b02ab42` | Apache-2.0 | 20 files / 1,930,462,423 B | 18 files / 1,930,459,435 B |

The four final artifact roots contain 55 upstream files and total 29,927,727,735 bytes before their four lock files. The GCS staging set therefore has 59 artifact/lock objects plus one separate evidence object.

## Safety and provenance rules

`stage_model_artifacts.py` is standard-library-only and fails closed when repository identity, exact revision, license, public/gated state, complete repository count/size, selected file identity, or the 32 GB selected-byte ceiling drifts. Each selected LFS file must match the upstream LFS SHA-256; each non-LFS file must match its Git blob OID. Downloads are attempted once and bounded by a global deadline.

Every production weight uses safetensors when the pinned adapter-compatible repository provides it. The sole reviewed unsafe-extension exception is BGE-M3 `pytorch_model.bin`: the pinned SentenceTransformer checkpoint has no safetensors alternative, its primary upstream security status is `safe`, and its LFS SHA-256 is `b5e0ce3470abf5ef3831aa1bd5553b486803e83251590ab7ff35a117cf6aad38`. Unused BGE `colbert_linear.pt` and `sparse_linear.pt` are excluded.

PaddleOCR is deliberately one combined artifact. The offline adapter requires both `/layout` and `/vl`; the lock binds the official PP-DocLayoutV3 component under `layout/` and the unchanged PaddleOCR-VL-1.6 primary revision under `vl/`. No runtime component may download a layout model implicitly. The selected layout weight `inference.pdiparams` has upstream LFS SHA-256 `70bd316b0582769ec968829fd1feb1a6a58b7c941b938327e551b6b12b45c137`.

The canonical v2 lock binds artifact ID, primary source, all source repositories/revisions/licenses, full repository and selected counts/sizes, component roots, the safetensors policy, reviewed exceptions, every local file SHA-256/size, and its upstream Git/LFS identity. JS and Python activation validators reject v1 locks, unknown keys, symlinks, non-regular files, path escape, unreviewed unsafe files, missing safetensors, incomplete component roots, and any manifest/root-digest mismatch.

Do not fill candidate manifest artifact digests from a plan. Fill them only from a complete remote staging evidence record after all 59 objects have been independently described at their recorded GCS generations.

## Read-only upstream plan

This contacts only the five public Hugging Face repositories and writes nothing:

```powershell
& 'C:\Users\viach\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe' -B '.\private-ai\artifacts\stage_model_artifacts.py' --spec '.\private-ai\artifacts\model-artifact-source-spec.json' --plan-only --deadline-seconds 300
```

## One bounded paid GCP staging run

`run-one-shot-gcp-staging.ps1` is pinned to project `azylgo-private-ai-20260831` (project number `291639796625`), `europe-west4-c`, the explicitly allowlisted attempt ID, and bucket `azylgo-private-ai-models-eu-20260831`. It requires an explicit paid-run switch and authenticated SDK directory, records a local one-shot marker before its first mutation, and refuses a pre-existing VM, service account, evidence object, attempt prefix, or incompatible bucket.

The runner creates one Shielded `e2-standard-8` CPU VM with an 80 GB auto-delete disk, a six-hour hard deletion deadline, and a temporary bucket-scoped `roles/storage.objectCreator` identity. No GPU, Cloud Build, Artifact Registry, Cloud Run, Cloudflare, application data, or dossier data is in scope.

Before download, the bucket has EU residency, uniform bucket-level access, public-access prevention, and recovery controls disabled so a failed partial attempt can be physically removed. After all 59 create-only (`ifGenerationMatch=0`) uploads and the evidence object are independently verified by name, generation, size, MD5, CRC32C, metadata, artifact root, and exact expected object set, the runner enables seven-day soft delete, object versioning, and an unlocked 30-day bucket retention policy. Locking the retention policy is intentionally excluded because Bucket Lock is irreversible and requires a separate compliance-owner decision.

The VM, boot disk, temporary service account, and bucket IAM binding are removed and their absence is verified on both success and failure. On a pre-retention failure, only the exact attempt prefix and evidence object are removed; an empty bucket created by this attempt is then deleted. There is no automatic retry.

Attempt `staging-20260901-1` stopped before service-account/VM creation and before any model download or upload. `gcloud storage buckets describe` had returned standardized metadata, which omits the JSON API `projectNumber`; the ownership validator therefore failed closed. Its cleanup report also had a false negative because a zero-result disk query returned exit 0 and empty stdout but emitted a warning on stderr. The bucket was deleted, and an independent final query confirmed VM, disk, service account, and bucket counts of zero. The immutable local marker/evidence hashes and sanitized incident record are in `attempts/staging-20260901-1.failure.json`; this attempt must never be retried.

The corrected runner uses `--raw` for every bucket/object metadata contract, separates gcloud stdout from stderr, preserves the primary failure code when cleanup is also incomplete, and is allowlisted only for `staging-20260901-2`. The following historical command was separately authorized and executed successfully. Do not run it again; its local marker and remote evidence make a repeat fail closed, and no third attempt is allowed.

```powershell
& 'C:\Users\viach\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe' -NoLogo -NoProfile -File '.\private-ai\artifacts\run-one-shot-gcp-staging.ps1' -ExecuteSinglePaidStaging -AttemptId 'staging-20260901-2' -ProjectId 'azylgo-private-ai-20260831' -Region 'europe-west4' -Zone 'europe-west4-c' -GcloudPath 'C:\Users\viach\AppData\Local\Temp\azylgo-google-cloud-sdk-581.0.0\google-cloud-sdk\bin\gcloud.cmd' -CloudSdkConfig 'C:\Users\viach\AppData\Local\Temp\azylgo-gcloud-config'
```

Attempt `staging-20260901-2` completed with terminal code `OK`. The four immutable root digests are:

- GPT-OSS: `32395c5d84410744e0b8f0f94f2002050ae7aa9d385ca4a3af723532ce46d234`
- BGE-M3: `d97d4e83377faf480c71eb38fcb31d40bebcafe6457efd8e9962942d49e04804`
- MADLAD: `78c1734730f94f99175a075bf0027aa7be7c09638095a502c6a509eb821dd685`
- PaddleOCR-VL plus PP-DocLayoutV3: `18d2cf089025fd5259c6172b05ce2875b4f091e1825b572568537210b49f0862`

The create-only remote evidence object is `_evidence/staging-20260901-2.json`, generation `1788270751415528`, SHA-256 `db5c80493faea92a5c8d93945dc0e3f58a9c914b693a4a3bf4a2c36cee6be908`. The full sanitized terminal record, bucket controls, and final zero temporary-resource inventory are in `attempts/staging-20260901-2.success.json`.

Each local terminal record is written to `.<attempt-id>-orchestrator-evidence.json` and is intentionally ignored by Git. The authoritative successful evidence is the create-only bucket object `_evidence/<attempt-id>.json` plus its independently captured generation in that local terminal record.

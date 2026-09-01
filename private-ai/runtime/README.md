# AzylGo Private AI runtime

This directory is the deployable, inference-only foundation of the private AI
plane. It is deliberately unable to use the repository's candidate manifest:
startup requires a separately reviewed `production-active` manifest, immutable
container references, exact model revisions, verified local artifact files, keys
and private GPU capacity. Missing evidence blocks startup; there is no hosted-AI
fallback.

## Boundary

The only published port is the TLS 1.3 gateway, bound by Compose to an explicit
private address. Preflight requires exactly one authenticated transport profile.
`mtls` requires a client certificate signed by the mounted control-plane CA plus an
allowlisted SHA-256 certificate fingerprint. `private-tunnel-hmac` is the target
for Cloudflare Tunnel plus Workers VPC: TLS authenticates the private server, while
every request is HMAC-bound to method, path, timestamp, nonce and body digest. Its
secret exists only in a mounted file; bounded clock skew and a replay cache are
enforced with constant-time signature comparison. A job
  request contains only the opaque `jobId`, distinct `attemptId`, operation, manifest identity, private
input reference and digests.
The authenticated capability response publishes the active RSA public JWK and its
versioned `keyId`; the private unwrap key never leaves the runtime. `keyId` is also
bound into AES-GCM authenticated data so rotation cannot silently select another
key.

Dossier bytes use a different request: the control plane encrypts the canonical
input bundle with a random 256-bit AES-GCM key, wraps that key with the private
plane's RSA-OAEP-256 public key and uploads only the ciphertext. The authenticated
additional data binds schema, job ID and input digest. Plaintext is decrypted into
a memory-backed Compose `tmpfs`, re-hashed, processed, and deleted. Results are
available over the same mTLS channel until the authenticated control plane
acknowledges the exact result digest, and are then deleted. The persistent
idempotency volume stores only job identifiers, manifest/operation identifiers,
digests, state and error codes—never source text, prompts, model output or keys.

All five model services share only the Docker network marked `internal: true`; it
has no default route to the internet. Model caches are offline, weights are
read-only and no model port is published. The preflight service runs with
`network_mode: none`. Host firewall rules must preserve the same default-deny
property and are release evidence, not an optional optimization.
On the target one-GPU GCP G2 profile, OCR, translation and retrieval adapters run
on CPU. One local `openai/gpt-oss-20b` MXFP4 artifact serves both structured
reasoning and grounded drafting through one L4 supervisor. Requests remain
serialized, but there is no fake model-switching lifecycle: both logical roles are
bound to the same immutable model revision, artifact digest, runtime version,
quantization and measured residency. Before opening its serving port, the
supervisor loads that artifact and verifies its served identity through vLLM
`/v1/models`; readiness is false if the load fails or the child exits. Preflight
probes the actual GPU count/model/VRAM and rejects any manifest whose measured
resident model exceeds the 24 GB L4 after the fixed 4 GiB safety reserve.

## Deterministic activation

For each model directory create `artifact-lock.json`:

```json
{
  "schemaVersion": "azylgo.private-ai.artifact-lock.v2",
  "artifactId": "the reviewed artifact identity",
  "primary": {
    "sourceId": "model",
    "modelId": "the exact model ID from the active manifest",
    "revision": "the immutable upstream commit"
  },
  "sourceSpecSha256": "sha256 of the canonical reviewed acquisition spec",
  "sources": [
    {
      "sourceId": "model",
      "modelId": "the exact upstream repository",
      "revision": "the immutable upstream commit",
      "license": "apache-2.0",
      "root": "",
      "repositoryUrl": "the exact commit tree URL",
      "repositoryFileCount": 1,
      "repositoryBytes": 1,
      "requiresSafetensors": true,
      "selectedFileCount": 1,
      "selectedBytes": 1,
      "reviewedUnsafeFiles": []
    }
  ],
  "files": [
    {
      "path": "a/relative/file.safetensors",
      "bytes": 1,
      "sha256": "the downloaded file digest",
      "sourceId": "model",
      "upstream": { "gitOid": "the Git blob OID", "lfsSha256": "the upstream LFS digest" }
    }
  ]
}
```

Sort `sources` by source ID and `files` by path. The manifest's `artifact.sha256`
is the SHA-256 of canonical JSON for the complete lock. Preflight rejects symlinks,
path traversal, missing files, changed bytes, floating revisions, unpinned images,
unreviewed pickle-like weights, incomplete source counts, missing required
safetensors, public bind addresses, any training mode, an inactive manifest or an outstanding
activation blocker. It also rejects an ambiguous transport profile or a deployment
that is not the approved single-L4 shared-model lifecycle. It writes a short content-free attestation to a shared volume;
the gateway refuses to start without the matching manifest digest.

Build the runtime image from a verified, digest-pinned Node base image:

```text
docker build --build-arg NODE_IMAGE=<registry/node@sha256:verified> -t <private-runtime-tag> private-ai/runtime
```

Build the serial GPU supervisor from a separately verified vLLM digest; a floating
vLLM tag is not accepted:

```text
docker build -f private-ai/runtime/gpu-supervisor.Dockerfile --build-arg VLLM_IMAGE=<registry/vllm@sha256:verified> -t <private-supervisor-tag> private-ai/runtime
```

Build each CPU specialist from a separately reviewed, digest-pinned base that
already contains the exact runtime packages recorded in the image SBOM. The
generic adapter Dockerfile never installs packages or contacts a registry during
the build:

```text
docker build -f private-ai/runtime/specialist-adapter.Dockerfile --build-arg SPECIALIST_BASE_IMAGE=<verified-offline-base@sha256:digest> -t <ocr-or-translation-or-retrieval-tag> private-ai/runtime
```

Model acquisition is a separate, network-enabled operation. The source spec pins
every repository, commit, license, complete repository size and selected runtime
file. Validate it without downloading weights:

```text
python private-ai/artifacts/stage_model_artifacts.py \
  --spec private-ai/artifacts/model-artifact-source-spec.json \
  --plan-only
```

The paid staging command is documented separately under `private-ai/artifacts/`.
It performs one attempt per exact file, rejects symlinks and unreviewed unsafe
formats, verifies Git or LFS identity while streaming, writes the v2 lock, and
uses create-only GCS object generations. It never resolves `main` or replaces an
existing lock/object. Root digests may enter an active manifest only after the
full set is uploaded and verified. Run preflight afterwards; it independently
re-hashes every listed file. For
PaddleOCR-VL-1.6, the staged root must contain the complete reviewed local
pipeline: `layout/` for PP-DocLayoutV3 and `vl/` for the PaddleOCR-VL-1.6
recognizer. Supplying only the VLM checkpoint is deliberately rejected because it
does not provide grounded layout parsing. The optional Paddle nested-image OCR
path remains disabled until every additional model it needs is separately pinned
inside the same reviewed artifact tree; the adapter never lets Paddle fetch an
implicit dependency at runtime.

Scan and sign the runtime, supervisor and three CPU-adapter images, push them to the
private registry, and put every immutable digest reference in a copy of
`deploy/runtime.env.example`. Then use the reviewed host's Compose implementation:
All mounted private keys, HMAC material and the internal token must be owned for
runtime UID 10001 and have mode 0400 or 0600; preflight/runtime reject broader
permissions. The transport-auth directory contains credentials for exactly the
selected profile, never both profiles.

```text
docker compose --env-file <private-env-file> -f private-ai/runtime/deploy/compose.yaml up -d
```

Do not substitute a tag for a digest, mount a Hugging Face cache, enable model
downloads, or set a proxy in these containers. Training, adapters, LoRA endpoints,
online learning and collection of user corrections are intentionally absent.

## Internal inference contract

OCR, translation and retrieval adapters expose `GET /health/ready` and
`POST /v1/infer`. They accept `azylgo.private-ai.internal-inference.v1` and return
`azylgo.private-ai.internal-result.v1`, echoing the exact model ID and immutable
revision. The response `output` contains only `claims` and `unknowns`.

Both internal routes require the exact `X-Azylgo-Runtime-Protocol:
private-ai-runtime-v1` header and the mounted bearer token. At startup every
adapter verifies the active manifest, its approved role/model, the immutable
revision and root digest, and each file digest in `artifact-lock.json`. It also
requires CPU-only inference, all offline flags, no proxy environment, and the
inference-only/no-training policy. Readiness is not published until the actual
local engine is loaded. Request and response content is never logged.

The OCR adapter uses the full local PaddleOCR-VL v1.6 pipeline and emits region
anchors for each recognized layout block. Translation uses the MADLAD target token
present in the pinned tokenizer and anchors each result to the complete original
text span. Retrieval chunks text without losing offsets, ranks with BGE-M3, and
emits exact UTF-16 text spans compatible with the JavaScript control-plane
validator. Unsupported languages, absent source text and illegible pages remain
explicit `unknowns`; truncation is never presented as a complete result.

Reasoning and drafting use the same pinned `openai/gpt-oss-20b` artifact through vLLM's local OpenAI-compatible
`POST /v1/chat/completions` endpoint with strict JSON-schema output. Request logging,
telemetry and online model access are disabled. The orchestrator—not the model—adds
the job/manifest/input identity and result digest. It rejects every claim whose
document version, page, source digest and text/region span are not present in the
decrypted input bundle. Unknown stays unknown.

The runtime never confirms a legal deadline, submits a filing, changes testimony,
grants dossier access, deletes source material or promotes a model. Those remain
application-side human-authority workflows.

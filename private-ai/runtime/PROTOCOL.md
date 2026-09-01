# Private transport protocol v1

All calls use the private TLS 1.3 gateway and `Cache-Control: no-store`. Query strings
are rejected. With the `mtls` profile, the gateway additionally verifies the client
certificate CA and fingerprint. With `private-tunnel-hmac`, every request carries
`X-Azylgo-Auth-Version: hmac-sha256-v1`, Unix-seconds timestamp, random base64url
nonce, lowercase body SHA-256 and base64url HMAC-SHA256 signature. The signed text
is version, uppercase method, path, timestamp, nonce and body digest joined by
newlines. The gateway allows bounded clock skew, consumes a nonce only after a
constant-time valid signature, and rejects replay. The job ID is a random 20–120 character opaque value and must not
encode a person, dossier number or filename. Every execution also has a distinct
opaque `attemptId`; it must not equal the logical `jobId`.

## 1. Stage encrypted input

`PUT /v1/job-inputs/{jobId}` with `Content-Type: application/octet-stream` sends
AES-256-GCM ciphertext and these headers:

- `X-Azylgo-Schema: azylgo.private-ai.sealed-input.v1`
- `X-Azylgo-Job-Id: {jobId}`
- `X-Azylgo-Input-Digest: sha256:{digest of plaintext canonical input JSON}`
- `X-Azylgo-Key-Id: {keyId returned by the active runtime capability}`
- `X-Azylgo-Key-Algorithm: RSA-OAEP-256`
- `X-Azylgo-Content-Algorithm: A256GCM`
- `X-Azylgo-Wrapped-Key: {base64url RSA-OAEP-wrapped 32-byte AES key}`
- `X-Azylgo-Iv: {base64url 12-byte IV}`
- `X-Azylgo-Auth-Tag: {base64url 16-byte GCM tag}`

GCM authenticated additional data is canonical JSON with exactly
`schemaVersion`, `jobId`, `inputDigest` and `keyId`, in sorted-key order. The plaintext is
`azylgo.private-ai.input.v1`: one or more immutable page sources and an optional
bounded task object. Each page carries either original text or base64 bytes, never
both. Nationality is not accepted as a language field.

## 2. Submit opaque work

`POST /v1/jobs` accepts the repository's `azylgo.private-ai.job.v1` envelope.
`attemptId` and `idempotencyKey` are mandatory at runtime. `inputRef` must equal
`private://job-input/{jobId}`, the manifest must be the active manifest, and the
staged plaintext digest must match. Reusing an idempotency key with any changed
field returns a conflict. Backpressure returns 429 without invoking a model.
The gateway derives one absolute deadline from the accepted record and sends it
to every internal model as `X-Azylgo-Deadline-Unix-Ms`; a deadline aborts the
gateway fetch and the GPU supervisor terminates the active vLLM child.

## 3. Poll, fetch and acknowledge

`GET /v1/jobs/{jobId}` returns content-free state. After `succeeded`,
`GET /v1/jobs/{jobId}/result` returns the grounded result. After durable receipt,
the control plane posts `azylgo.private-ai.result-ack.v1` with the exact job,
attempt and result digest to `POST /v1/jobs/{jobId}/result-ack`. The idempotent acknowledgement
moves the record to `delivered` and erases the result from tmpfs. An unacknowledged
result expires after the configured bounded TTL. Interrupted jobs
are failed closed on restart because plaintext tmpfs is intentionally non-durable;
the control plane must re-stage the input and submit the same logical `jobId`
with a fresh `attemptId` and fresh idempotency key rather than silently resume
with partial content. Only a retryable terminal attempt may be superseded; a
successful, delivered, or non-retryable failed attempt remains immutable.
If the control plane committed the exact result before a runtime restart but had
not yet acknowledged it, the same attempt/digest ACK may close the
`RUNTIME_RESTARTED` record as delivered; it cannot recover or change result bytes.

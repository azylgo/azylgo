# One-shot Cloud Run L4 proof

This directory contains a synthetic-only compatibility proof for the pinned
`openai/gpt-oss-20b` candidate. It is not a production deployment and it cannot
receive dossier content.

The proof uses a Cloud Run GPU **Job**, not a service. A job has no request endpoint.
Its one task starts the pinned vLLM image on loopback, downloads exactly the pinned
model revision, validates one constant JSON-schema response, measures the attached
GPU and VRAM, emits one content-free JSON record and exits. The orchestration script
sets one task, parallelism one, zero retries and a 30-minute task deadline. It creates
a temporary Artifact Registry repository and no-role service account, executes the
job once, then deletes the job, repository/images and identity and verifies their
absence. Cloud Run and Cloud Build APIs and immutable provider-managed build history
remain after cleanup.

The proof necessarily has outbound internet access while it downloads the public
model artifact. That is acceptable only for this synthetic compatibility check. It
does not prove the production no-egress boundary, artifact lock, evaluation, DPIA or
activation gates. The production manifest therefore remains `candidate-disabled`.

Run only once from an already authenticated owner profile:

```powershell
./run-one-shot-proof.ps1 `
  -ExecuteSinglePaidProof `
  -GcloudPath "C:\path\to\gcloud.cmd" `
  -CloudSdkConfig "C:\path\to\authenticated-config"
```

The local attempt marker prevents a second paid execution in the same environment.
Do not delete or bypass it to repeat an unchanged candidate.

## Production private transport candidate

The proof job deliberately does not solve the online transport. The smallest
production topology that fits the existing Cloudflare contract is:

1. A separate Cloud Run GPU service in `europe-west4`, one L4, 8 CPU, 32 GiB,
   concurrency one, minimum instances zero and maximum instances one. Restrict its
   ingress to `internal`, disable its default `run.app` URL and retain the existing
   request HMAC, timestamp, nonce/replay and deadline checks. No hosted model API is
   involved.
2. A regional serverless NEG points to that service. A regional internal HTTPS
   Application Load Balancer owns a reserved RFC1918 frontend address on port 8443
   and a certificate whose SAN is `private-ai-origin.azylgo.pl`. This gives the
   Cloudflare VPC service the stable address, SNI and Host tuple it already requires;
   Cloud Run instance addresses are never used as origins.
3. A minimal, outbound-only `cloudflared` connector in the same VPC reaches the
   internal load balancer. The Cloudflare VPC service targets the reserved address
   and port 8443 with `verify_full`. Only the tunnel path can route to the frontend.
4. The Cloud Run application accepts a request only after the application HMAC and
   replay controls pass. Internal ingress makes the load-balancer path private; the
   HMAC makes it authenticated even though the serverless NEG itself does not mint an
   AzylGo application credential.

Google documents that an internal Application Load Balancer with a serverless NEG
can front a Cloud Run service, that traffic from that load balancer is considered
internal, and that the default `run.app` URL can be disabled:

- <https://cloud.google.com/load-balancing/docs/l7-internal/setting-up-l7-internal-serverless>
- <https://cloud.google.com/run/docs/securing/ingress#disable-url>
- <https://cloud.google.com/run/docs/securing/private-networking>

This topology is still a candidate. It must be implemented as reviewed IaC and pass
private routing, TLS, HMAC/replay, scale-to-zero and no-egress recovery tests before
the production manifest can be activated.

## Measured result (2026-09-01)

The one permitted `europe-west4` execution passed. It used the exact gpt-oss revision
and immutable vLLM base image recorded above, validated the constant structured JSON
response and measured one NVIDIA L4 with 23,034 MiB total VRAM. Peak observed VRAM
was 19,276 MiB; model readiness took 708,128 ms and the structured generation took
7,571 ms. The full task took 736,435 ms. The content-free record and immutable image
digest are in `evidence.2026-09-01.json`.

After the measurement, the proof Job and execution, temporary repository and image,
and temporary no-role service account were deleted. A final inventory returned zero
proof Jobs, services, repositories and service accounts. The Cloud Run and Cloud
Build APIs remain enabled, and Google retains immutable build history.

This result proves only that the pinned model/image combination loads and performs
schema-constrained generation on a managed L4. It does not activate the model or
prove the production artifact digest, default-deny egress, internal HTTPS/Cloudflare
transport, multilingual product evals or privacy approval.

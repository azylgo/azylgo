# AzylGo private AI on GCP Cloud Run

Status: **foundation provisioned, runtime candidate disabled**. On 2026-09-01 the digest-confirmed foundation plan `eac1f349c0d7f15b486d22887209078e733bb5622d31783eea36d6ebb1efccc4` applied 63 creates, zero updates and zero deletes in `azylgo-private-ai-20260831`; `activate_runtime=false`, so no production model service was activated. The stable frontend reservation, managed runtime-manifest bucket and bridge gates described below are source changes and are not claimed as already applied. `provision_resources=false`, `provision_runtime_candidate=false`, `provision_connector_candidate=false` and `activate_runtime=false` remain the checked-in defaults. Even if an operator sets `activate_runtime=true`, `profile.release.json` keeps every runtime resource physically locked until the profile has a valid release authorization, its blocker list is empty, and `activation.allowed` is explicitly promoted. Independent protected-environment review is preferred. Only when required reviewer protection is unavailable may an explicit, time-limited repository-owner break-glass authorization bound to the exact release evidence, workflow run and first run attempt replace that condition; it preserves every other gate and must record that independent review was not completed.

This is a new Cloud Run profile. It is deliberately not the existing GCE profile `gcp-g2-single-l4-24gb` / `g2-standard-32` and must never reuse that profile's evidence.

## Production contour

The current gateway, three CPU models and the one-L4 model do not fit honestly inside one Cloud Run instance. The reviewed contour therefore has exactly five internal-only, scale-to-zero Cloud Run services:

| Service | Total bounded allocation | Containers | Scaling |
| --- | --- | --- | --- |
| gateway | 6 CPU / 9.5 GiB | gateway runtime, immediate boundary/router, secret bootstrap | min 0, max 1, concurrency 1 |
| OCR | 8 CPU / 32 GiB | 6 CPU / 30 GiB adapter, 1 CPU / 1 GiB proxy, 1 CPU / 1 GiB bootstrap | min 0, max 1, concurrency 1 |
| translation | 8 CPU / 32 GiB | 6 CPU / 30 GiB adapter, 1 CPU / 1 GiB proxy, 1 CPU / 1 GiB bootstrap | min 0, max 1, concurrency 1 |
| retrieval | 6 CPU / 16 GiB | 4 CPU / 14 GiB adapter, 1 CPU / 1 GiB proxy, 1 CPU / 1 GiB bootstrap | min 0, max 1, concurrency 1 |
| GPU | **8 CPU / 32 GiB / one NVIDIA L4** | 6 CPU / 30 GiB supervisor with the L4, 1 CPU / 1 GiB proxy, 1 CPU / 1 GiB bootstrap | min 0, max 1, concurrency 1 |

All five services use instance-based CPU allocation while an instance exists and startup CPU boost. Request-based allocation is intentionally forbidden: an ingress proxy can listen immediately, but request-based CPU throttling would otherwise stop a sidecar's asynchronous model load after the proxy responded. Minimum instances remain zero, so the five inference services still scale to zero. The GPU service has exactly one L4 and `max_instance_count=1`; there is no second GPU service or hidden failover GPU.

The separate `cloudflared` connector is a GA Cloud Run Worker Pool with Direct VPC egress, manual instance count one and no endpoint. `provision_connector_candidate=true` may create it only after Gate A already exists, while the profile remains `candidate-disabled` and `activate_runtime=false`. That gate creates exactly the Worker Pool plus its one required `roles/secretmanager.secretAccessor` binding conditioned to the reviewed numeric tunnel-token version. It does not change a load balancer, DNS record, runtime stage or traffic-activation flag. The connector is the one deliberate always-on component and is billed for its full instance lifetime.

```text
Cloudflare Worker (HMAC-signed request)
    -> Workers VPC / remotely managed Tunnel
    -> outbound-only cloudflared Worker Pool (QUIC UDP 7844)
    -> private DNS private-ai-origin.azylgo.pl
    -> regional internal HTTPS ALB, RFC1918 :8443, public-CA verify_full
    -> internal-only gateway Cloud Run service, default run.app URL disabled
    -> local TLS gateway runtime
    -> localhost router ports 18081..18084
    -> shared private model ILB
    -> internal-only CPU/GPU Cloud Run services
```

No external forwarding rule, public origin A/AAAA record, public Cloud Run URL, hosted-AI call, or public dossier endpoint is created. The only public DNS value emitted by the foundation is Certificate Manager's validation-only CNAME. It is not an origin route.

## Cold start contract

The measured one-L4 proof needed `708128ms` before model readiness. Cloud Run startup probes allow at most 240 seconds, so the current GPU supervisor cannot be used as the ingress container.

Each service instead has a small digest-pinned proxy that listens on `$PORT` immediately and passes a bounded `/health/live` startup probe. Before forwarding the first real request, it holds that request without consuming its body and retries a local TCP or verified TLS connection until the backend binds, up to the route's reviewed bound. This keeps a request allocated while a model initializes. The gateway's existing model-readiness polling then remains inside the same outer processing attempt. A connection-refused cold start is not reported immediately as a terminal failure.

This proxy source is present, but its image digest, signature, load evidence and failure/recovery evidence are still blockers. The GPU supervisor now verifies the production-active manifest, both shared logical roles, runtime identity, the artifact-lock root and every locked file before vLLM can become ready; real image and cold-start evidence remain required.

## Private networking and egress

- All services use Direct VPC egress with `ALL_TRAFFIC` through the dedicated runtime subnet.
- Runtime instances have no Cloud NAT. Firewall priority 1000 denies every other destination.
- The only runtime internet-shaped route is TCP 443 to `199.36.153.4/30`. Private Cloud DNS maps `*.googleapis.com` to `restricted.googleapis.com`; Private Google Access is enabled. Application-side calls use the fixed `storage.googleapis.com` JSON API for generation-CAS metadata and the GCS artifact mount. Workload identity tokens come only from `metadata.google.internal`. The gateway has no KMS permission: GCS applies the bucket CMEK through the GCS service agent.
- Gateway-to-model egress is only the shared RFC1918 model VIP on ports 18081-18084.
- The connector has its own subnet and NAT. It can reach only the private origin on 8443, restricted Google APIs on 443, and Cloudflare's 20 documented IPv4 tunnel endpoints on UDP 7844. QUIC and IPv4 are forced; TCP fallback and auto-update are disabled.
- `cloudflared` makes outbound connections only. The Worker Pool exposes no service URL.

GCS artifact mounts are read-only and `HF_HUB_OFFLINE`, `TRANSFORMERS_OFFLINE`, telemetry-disable flags and no-general-egress rules are set. GCS FUSE load time and recovery with the locked artifacts still require real evidence; a successful mount is not treated as model-readiness evidence.

## TLS, HMAC and replay boundary

Foundation reserves the stable regional RFC1918 frontend address before Gate A. The `private_origin_reservation` output is deliberately non-serving at this stage: `reserved=true`, while `forwardingRuleAttached=false`, `connectorAttached=false`, `userTrafficActivated=false` and `publicRouteCreated=false`. The resource keeps the same Terraform address when Gate A later attaches the forwarding rule, so an already managed reservation is not replaced or renumbered by that transition.

The regional internal HTTPS load balancer uses a regional Certificate Manager `PER_PROJECT_RECORD` DNS authorization and a Google-managed publicly trusted certificate whose only requested domain is `private-ai-origin.azylgo.pl`. The target HTTPS proxy cannot be created until the refreshed certificate state is `ACTIVE`. Cloudflare Workers VPC must use:

- hostname/SNI: `private-ai-origin.azylgo.pl`;
- private IPv4 from the `private_origin` output;
- port `8443`;
- TLS mode `verify_full`;
- no public origin route.

The gateway's loopback TLS certificate, CA and private key are separate Secret Manager inputs needed only because the current gateway runtime itself serves TLS on 8443. They do not replace the public-CA certificate on the load balancer. The boundary proxy verifies the loopback server name and the pinned CA before forwarding.

The Cloudflare Worker must sign method, exact path, timestamp, nonce and body digest with the imported tunnel-HMAC version. The gateway already validates that envelope and keeps a bounded nonce set, but reset-safe replay evidence does not exist yet. Activation therefore remains blocked until the reviewed replay design covers scale-to-zero/restart boundaries and the same key-version/attempt semantics are proven end to end.

## Durable metadata: implemented GCS generation CAS, not GCS FUSE POSIX

The dedicated metadata bucket is private, uniform-access, public-access-prevented, regional, CMEK-protected and versioned. The gateway receives only bucket-scoped `roles/storage.objectUser`; the GCS service agent, not the gateway, receives the key permission needed to apply the default CMEK. Non-current generations are deleted after one day, current metadata after 30 days, and soft delete retains deleted generations for seven days.

The runtime now has a `gcs-generation-cas-v1` metadata backend. This module selects the exact object prefix `private-ai-runtime/v1`; the backend obtains a workload-identity token, uses the GCS JSON API, creates with `ifGenerationMatch=0`, and replaces or deletes only at the exact observed generation. Its only persistent object families are hashed `records/` and `job-pointers/` below that prefix.

Persistent records contain bounded workflow metadata only: opaque job/attempt identifiers, hashed idempotency and request bindings, manifest/input/result digests, operation, timestamps, lease state, status and error codes. Dossier input bytes and result bodies are never written to GCS. They remain in the bounded `/runtime-scratch` memory volume, are deleted on normal completion/acknowledgement or TTL, and disappear on instance restart. Restart recovery marks interrupted or no-longer-readable results as `RUNTIME_RESTARTED`; the control plane must durably publish a result before acknowledging that exact attempt and digest.

This avoids pretending GCS FUSE has POSIX locking semantics and avoids an always-on Filestore. Local focused tests, including a two-instance CAS conflict case, now pass. They are not production evidence: activation still requires real workload-identity, restricted-Google-API, CMEK, restart, result-publication and scale-to-zero recovery evidence, recorded by the `gcs_cas_store` and recovery evidence digests.

## Foundation-managed immutable runtime manifests

Foundation also owns the fixed `azylgo-private-ai-20260831-runtime-manifest-eu` bucket and its dedicated CMEK. It is regional, uniform-access, public-access-prevented, versioned, soft-delete protected for seven days and protected by a 30-day retention policy. It is separate from both the Terraform-state and runtime generation-CAS buckets.

The Phase-B orchestrator receives one bucket-scoped custom role containing only `storage.objects.create` and `storage.objects.get`, conditioned to `projects/_/buckets/azylgo-private-ai-20260831-runtime-manifest-eu/objects/runtime-candidates/`. It has no list, update, delete or bucket-admin permission. The only controller-written candidate payloads are create-only objects at:

- `runtime-candidates/<S0>/<manifestCanonicalSha256>/model-manifest.json`;
- `runtime-candidates/<S0>/<profileCanonicalSha256>/profile.release.json`.

Gate A accepts only a generation-qualified, source-bound stage receipt `{object,sha256}`. After the exact candidate saved plan applies, the wrapper publishes and byte-verifies a content-free `azylgo.private-ai.runtime-evidence-job-contract-receipt.v1` object at `runtime-candidates/<S0>/<jobPolicySha256>/runtime-evidence-job-contract.json`. Foundation bootstrap v1 writes that object as compact single-line UTF-8 JSON plus LF; consumers require a lossless compact round trip, its exact `rawSha256`, the generation-qualified launch descriptor and the applied saved-plan SHA-256. Pretty JSON, CRLF, BOM and duplicate-key encodings are rejected. This receipt proves the deployed Job contract and publication/readback only; it never claims that the Job ran or that runtime evidence passed.

Final activation does not reuse the Gate A candidate manifest. It requires the ordered three-commit contract: immutable candidate S0, descendant review implementation R, and descendant production-artifact commit P. It consumes the exact generation-qualified `runtime-candidates/<S0>/reviews/<R>/promotions/<P>/<canonicalSha256>/model-manifest.production.json`, its raw and canonical SHA-256 values, and the v4 stage-production receipt whose immutable path contains S0, R, P, workflow run/attempt and raw receipt SHA-256. Activation preflight downloads both exact generations read-only, verifies their raw bytes and the receipt's S0/R/P/workflow/manifest contract, and only then lets runtime services switch their read-only manifest path from the candidate object to the production object. R-bound evidence and request bytes are created only after R exists; P is absent from the checked-in production artifact bytes, removing the former Git-hash fixed point.

## Current runtime incompatibilities

The Cloud Run runtime integration now accepts only the exact `localhost` router contract on ports 18081-18084 for this profile and rejects non-loopback endpoints. No model DNS name is placed in the runtime allowlist: the router sidecar is the only process that knows the shared private model ILB address. The separate private DNS hostname `private-ai-origin.azylgo.pl` is only the Cloudflare-to-gateway TLS origin and is not a model endpoint.

The capability-first Cloudflare boundary is now checked in. It has no public wake endpoint or sixth service. Its Cloud Run flow is:

1. send the first signed VPC `GET /v1/capabilities` probe, which scales the gateway from zero;
2. retry only binding connection failures and HTTP 503 within the reviewed bounded deadline;
3. reuse the same processing attempt and idempotency key while readiness is pending;
4. submit the job only after the capability/profile digest matches.

Focused boundary tests cover the signed first probe, bounded readiness retry, unchanged attempt/idempotency binding and the rule that dossier bytes are neither consumed nor submitted before readiness. This closes the old implementation blocker, but it does not satisfy the separate real-infrastructure scale-to-zero, routing, TLS, replay or recovery evidence gates.

The distributed verifier and immutable-image workflow are now implemented offline, but no real one-shot production verification has run. `CLOUD_RUN_DISTRIBUTED_PREFLIGHT_NOT_EXECUTED` therefore remains an activation blocker until its content-free evidence is generated and covered by the valid release authorization described above.

Other blockers are listed verbatim in `profile.release.json`. The shared activation preflight now recognizes the distinct Cloud Run profile ID, but its evidence model is still single-host/local: one local GPU inventory and local artifact directories cannot attest five independently built services, their image signatures, regional placement, one-L4 allocation, private routing and no-egress results.

## Exact shared-code changes required later

These shared integration points are intentionally outside this infrastructure module. The profile/config/GCS CAS foundations have landed; the remaining release work is:

1. `private-ai/runtime/src/activation-preflight.mjs`: extend the existing Cloud Run branch to validate five signed service attestations, exact image and artifact digests, region, per-service budgets, one L4, private routing and no-egress evidence. Do not weaken or rename the existing GCE profile.
2. Runtime/GCS integration evidence: preserve `gcs-generation-cas-v1`, the exact `private-ai-runtime/v1` prefix and the existing exact Cloud Run `localhost` ports; prove workload-identity GCS CAS, two-instance conflict handling, restart/result-publication and scale-to-zero recovery against real infrastructure.
3. `private-ai/runtime/gpu-supervisor/supervisor.py`: verify the full artifact lock/root digest and distributed attestation before becoming ready; preserve offline/no-telemetry operation.
4. `private-ai/model-manifest.candidate.json`: keep this profile candidate-disabled until all required Cloud Run evidence exists; then record exact image/artifact/eval evidence and clear blockers through the release-authorization workflow without borrowing the GCE machine-type proof.
5. Production workflow: in a separate reviewed change, add Terraform plan/apply gates, keyless WIF secret-version handoff, Certificate Manager CNAME/ACTIVE checks and Cloudflare Workers VPC evidence. This module does not edit the workflow.

## Keyless GitHub-to-GCP handoff

Foundation provisioning creates one Workload Identity Pool provider and three capability-separated service accounts. This repository was created after GitHub's 2026-07-15 immutable-subject cutoff, so its default OIDC subject includes the permanent owner and repository IDs. GitHub environments replace the branch-shaped context, and the provider accepts only one of these exact immutable environment subjects:

- `sub == repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-a`;
- `sub == repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-b`;
- `sub == repo:azylgo@311873853/azylgo@1319572211:environment:production`.

Every accepted subject must also satisfy all of these independent claims:

- `repository == azylgo/azylgo`;
- `repository_id == 1319572211`;
- `repository_owner == azylgo`;
- `repository_owner_id == 311873853`;
- `ref == refs/heads/main`.

Each subject has one exact `principal://.../subject/...` service-account binding: Phase A can impersonate only the image-build submitter, Phase B only the Phase-B orchestrator, and `production` only the Cloudflare secret importer. There is no repository-wide `principalSet` binding, so one protected environment cannot borrow another environment's authority.

The service account receives secret-level IAM bindings on only these two fixed secret containers:

- `azylgo-cloudflare-tunnel-token`;
- `azylgo-private-ai-tunnel-hmac`.

The bindings are `roles/secretmanager.secretVersionAdder` and `roles/secretmanager.secretVersionManager`. Version Manager is the narrow predefined role that supplies the required `disable` and `destroy` operations for numeric versions created by a failed cross-provider attempt. As defined by Google it also permits add, enable, version-metadata get/list and rotation on those same two containers, but it does not grant `secretmanager.versions.access` or payload reads. Secret-level IAM cannot restrict lifecycle management to a version number created by the current run, so the role can manage any version inside these two containers; the workflow's fixed IDs and fsync journal enforce the narrower per-attempt compensation rule. The older Adder binding is retained only so this IAM binding migration is create-only; it is a strict permission subset of Version Manager and adds no effective capability.

The identity has no service-account key, payload accessor, project-wide Secret Manager role, permission on TLS/input/model secrets, or permission to delete a secret container. A GitHub job must use `permissions: {contents: read, id-token: write}`, pin the Google auth action to a reviewed full commit SHA, use the `github_wif_handoff` output, and stream each payload from a protected temporary file:

```sh
gcloud secrets versions add azylgo-cloudflare-tunnel-token --project "$GCP_PROJECT_ID" --data-file "$RUNNER_TEMP/tunnel-token"
gcloud secrets versions add azylgo-private-ai-tunnel-hmac --project "$GCP_PROJECT_ID" --data-file "$RUNNER_TEMP/tunnel-hmac"
```

Never put payloads in Terraform variables, action inputs, command-line literals, workflow logs or outputs. Record only the returned numeric version identifiers, then pass those reviewed numbers in `secret_versions`. If the same attempt later fails, compensate only those journaled numeric versions in reverse order by disabling and then destroying them; never use `latest` or a caller-supplied version. Terraform never creates a `google_secret_manager_secret_version` resource and never fetches secret data.

## Activation sequence

The first local foundation provision was executed once on 2026-09-01 with the exact recorded digest above. Every non-serving foundation, Gate A or connector-candidate transition follows `plan` -> `preflight` -> `provision`; final activation follows the separate `activation-plan` -> `activation-preflight` -> `activate` family. A local mutation uses a short-lived token from the already authenticated `gcloud` user only in `GOOGLE_OAUTH_ACCESS_TOKEN`, restores the prior process environment in `finally`, and never writes that token to Terraform state or evidence. The provisioned GitHub WIF identities are used for repeatable releases instead of the local bootstrap identity.

### Safe first-run foundation wrapper on Windows

`bootstrap-foundation.ps1` is the only supported first-run wrapper for this module. It uses Application Default Credentials and accepts no service-account key, access token, secret value or secret payload parameter. The checked-in Terraform root declares a partial `gcs` backend; the wrapper writes only `bucket` and the fixed `azylgo/private-ai/gcp-cloud-run/foundation/v1` prefix to a temporary `.gcs.tfbackend` file and removes that file after the run.

The fixed provision lock is a cooperative protocol honored only by `bootstrap-foundation.ps1`. It does not serialize a principal that runs Terraform or writes the backend out of band, so direct Terraform against this backend is unsupported. A stale or unverifiable lock is never stolen or bypassed automatically and requires manual administrator review before another provision attempt.

The Terraform backend bucket is not `state_bucket_name`. They must be different:

- the backend bucket stores Terraform state only;
- `state_bucket_name` is created by the module for bounded runtime generation-CAS metadata only.

The backend bucket name must contain `terraform-state` or `tfstate`. If absent, only the digest-confirmed `provision` action may create it. Creation is fixed to `europe-west4`, `STANDARD`, uniform bucket-level access, enforced public-access prevention, seven-day soft delete, object versioning and four exact non-sensitive labels. An existing bucket is reused only when its project number and every reviewed property match; any unreadable or conflicting bucket fails closed.

Prepare an operator-private evidence directory and a reviewed `.tfvars` copied from the example. The file must still contain `provision_resources=false` and `activate_runtime=false`; the wrapper supplies those two mutation gates only while creating its saved plan. `provision_runtime_candidate` and `provision_connector_candidate` remain explicit stage selectors in the reviewed file. The connector selector is valid only together with the runtime-candidate selector and only after the Gate A Job already exists in remote state.

```powershell
$module = "private-ai/infra/gcp-cloud-run"
$tfvars = Join-Path $module "terraform.tfvars"
$evidence = Join-Path $env:TEMP "azylgo-gcp-foundation-evidence"
New-Item -ItemType Directory -Path $evidence -ErrorAction Stop | Out-Null

pwsh -File "$module/bootstrap-foundation.ps1" `
  -Action plan `
  -ProjectId "azylgo-private-ai-20260831" `
  -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" `
  -TfvarsPath $tfvars `
  -EvidenceOut (Join-Path $evidence "plan.json")

$planDigest = (Get-Content -Raw -LiteralPath (Join-Path $evidence "plan.json") |
  ConvertFrom-Json).planDigest

pwsh -File "$module/bootstrap-foundation.ps1" `
  -Action preflight `
  -ProjectId "azylgo-private-ai-20260831" `
  -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" `
  -TfvarsPath $tfvars `
  -ConfirmPlanDigest $planDigest `
  -EvidenceOut (Join-Path $evidence "preflight.json")

pwsh -File "$module/bootstrap-foundation.ps1" `
  -Action provision `
  -ProjectId "azylgo-private-ai-20260831" `
  -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" `
  -TfvarsPath $tfvars `
  -ConfirmPlanDigest $planDigest `
  -EvidenceOut (Join-Path $evidence "provision.json")
```

`plan` is completely offline. Its digest directly binds the wrapper, every root Terraform file, the provider lockfile, profile, reviewed tfvars hash and stage selectors, project, region, the distinct Terraform-state and runtime-state bucket identities, and the backend prefix. The fixed runtime-manifest and dedicated runtime-evidence launch-bucket contracts are bound through the module source digest. `preflight` performs only tool/version checks, `terraform fmt -check` and GCP reads. `provision` repeats preflight, creates and hardens the backend bucket only when proven absent, initializes the remote backend in a fresh OS-temporary `TF_DATA_DIR`, validates the module, creates a saved Terraform plan with `provision_resources=true`, the reviewed candidate selectors and `activate_runtime=false`, validates its exact allowed changes, and applies only that saved plan. Any root `terraform.tfstate` or `terraform.tfstate.backup` is a conflict: the wrapper refuses to guess or migrate local state.

`activation-plan` is also offline and produces a distinct source/input digest. `activation-preflight` performs read-only checks, including that the backend is exact-existing and `vpcaccess.googleapis.com` is already enabled by foundation Terraform; it never enables an API. `activate` requires the runtime and connector candidates to exist before planning, forces all four Terraform gates true, validates and applies one saved plan, re-hashes it after apply, and then verifies the private origin, connector, production runtime stage, traffic flag, inert candidate authority and exact runtime-manifest bucket. The only delete actions permitted are the 35 exact, delete-only candidate-authority revocations. The only in-place changes permitted are the five runtime services and the now-inert runtime-evidence Job; the connector must be an exact no-op. Every other create, update, deletion, replacement, unexpected IAM removal or secret-payload field fails closed.

Every evidence file uses create-new semantics. Evidence contains identifiers, digests, booleans and aggregate action counts only; it never contains tfvars content, Terraform plan JSON, provider responses, credentials or secret payloads. Temporary backend, binary-plan and isolated Terraform data files are removed only after their resolved paths are verified inside the OS temporary directory. A failed provision never deletes the state bucket or remote state.

### 0. Offline verification

```powershell
terraform -chdir=private-ai/infra/gcp-cloud-run fmt -check -recursive
terraform -chdir=private-ai/infra/gcp-cloud-run init -backend=false -input=false -lockfile=readonly
terraform -chdir=private-ai/infra/gcp-cloud-run validate
node --test tests/private-ai-gcp-cloud-run-plane.test.mjs tests/private-ai-gcp-foundation-bootstrap.test.mjs tests/private-ai-gcp-runtime-candidate-gate.test.mjs tests/private-ai-gcp-runtime-production-bridge.test.mjs
```

### 1. Foundation only

Keep both candidate selectors and `activate_runtime` false. Set the exact project, existing regional KMS key ring and unique metadata bucket, then run the wrapper's three non-serving actions. This phase enables the exact API allowlist, including `vpcaccess.googleapis.com`, and creates identities, empty secret containers, WIF, the CMEK metadata bucket, the fixed CMEK runtime-manifest bucket, regional DNS authorization, managed-certificate request, frontend subnet and stable RFC1918 origin reservation. It creates no Cloud Run service, forwarding rule/listener, NAT or Worker Pool. The reservation remains at the same Terraform resource address when Gate A attaches the forwarding rule; no state move or recreate is expected.

Publish only the `cloudflare_validation_cname` name/type/data as a proxied-off Cloudflare DNS validation record. Do not create a public A/AAAA/CNAME for `private-ai-origin.azylgo.pl`. Check CAA compatibility and wait for the exact regional certificate to report `ACTIVE`; save content-free evidence. Materialize the exact non-secret handoff artifact after the foundation output exists:

```powershell
terraform -chdir=private-ai/infra/gcp-cloud-run output -json cloudflare_dns_authorization_contract |
  node private-ai/infra/gcp-cloud-run/materialize-cloudflare-dns-authorization.mjs
```

The writer refuses arguments, malformed/extra fields and overwrites. Its only output file is `private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json`, which the Cloudflare provision/check command consumes explicitly. The file contains `projectId`, region, hostname and the validation CNAME only; it contains no credential or public origin route.

### 2. Release inputs, Cloudflare control plane and secret versions

Build every image from reviewed sources and pin the `europe-west4-docker.pkg.dev/...@sha256:<64 hex>` reference. Phase B writes and reads back the two create-only runtime-manifest objects under the exact source/canonical-digest paths above. Create/review the remotely managed Tunnel and Workers VPC service with the reserved private-origin contract, then use the keyless WIF identity to add the two fixed secret versions. Supply only the returned numeric versions to Terraform. Separately add reviewed numeric versions for the loopback TLS chain/key, input unwrap key and internal model token without putting payloads in state.

Secret-version ownership is exclusive and intentionally split:

- `provision-runtime-secrets.ps1` owns only the five base runtime versions: `gateway_tls_ca`, `gateway_tls_cert`, `gateway_tls_key`, `input_unwrap_key`, and `internal_model_token`;
- `.github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml` owns both transport versions: `tunnel_hmac` and `tunnel_token`.

The base provisioner neither reads nor mutates either transport-secret container. Its v2 plan/evidence contract records the external owner and the two excluded secret IDs so an operator cannot mistake one contour for the other. Run its read-only `plan`, review the exact phrase, and then run `provision` against the same empty five-container state:

```powershell
$secretPlan = Join-Path $evidence "runtime-secrets-plan.json"
$secretProvision = Join-Path $evidence "runtime-secrets-provision.json"
$gcloud = (Get-Command gcloud -ErrorAction Stop).Source
$gcloudConfig = "<existing-private-gcloud-config-directory>"

pwsh -File "$module/provision-runtime-secrets.ps1" -Action plan `
  -ProjectId "azylgo-private-ai-20260831" -GcloudPath $gcloud `
  -GcloudConfigPath $gcloudConfig -EvidenceOut $secretPlan
$secretPlanRecord = Get-Content -Raw -LiteralPath $secretPlan | ConvertFrom-Json
$secretConfirmation = "PROVISION FIVE AZYLGO PRIVATE AI BASE RUNTIME SECRET VERSIONS IN azylgo-private-ai-20260831 FOR PLAN $($secretPlanRecord.planDigest)"
pwsh -File "$module/provision-runtime-secrets.ps1" -Action provision `
  -ProjectId "azylgo-private-ai-20260831" -GcloudPath $gcloud `
  -GcloudConfigPath $gcloudConfig -EvidenceOut $secretProvision `
  -ConfirmMutation $secretConfirmation
```

After the foundation has reserved `private_origin.private_ipv4`, provision the Cloudflare control plane and use only its `handoff.json` numeric `tunnelHmac` and `tunnelToken` versions in `secret_versions`. Never substitute a base-provisioner version for either transport field. Because the two producers touch disjoint secret containers, base-secret provisioning may run in parallel with the Cloudflare handoff once their respective prerequisites are satisfied.

### 3. Gate A: isolated runtime candidate

Set `provision_runtime_candidate=true`, keep `provision_connector_candidate=false` and `activate_runtime=false`, and supply exact source SHA, generation-qualified Phase-B/stage-receipt objects and SHA-256 values, candidate manifest/profile objects and canonical digests, digest-pinned non-connector images, locked artifact paths and numeric non-tunnel secret versions. Run `plan`, `preflight` and `provision` with fresh evidence filenames and the new plan digest. This creates the isolated runtime candidate and runtime-evidence Job but no connector or user traffic. The wrapper publishes the generation-qualified launch descriptor and job-contract receipt only after the exact saved plan applies and byte readback succeeds.

### 4. Connector candidate

After Gate A exists, keep `provision_runtime_candidate=true`, set `provision_connector_candidate=true`, keep `activate_runtime=false`, and add the digest-pinned `cloudflared` image plus the exact numeric tunnel-token version. Repeat `plan`, `preflight` and `provision`. With an otherwise converged Gate A plan, the only new functional resources are the Worker Pool and its exact-version token accessor; no DNS, forwarding rule, service stage or traffic flag changes. The wrapper rejects a connector plan unless the runtime-evidence Job already exists.

If a failed Gate-A attempt requires a new source candidate while the connector already exists, do not reuse the old launch descriptor and do not run the ordinary connector follow-up path. Prepare new candidate inputs and run the three rotation actions with the exact prior S0 bound into the offline digest:

```powershell
pwsh -File "$module/bootstrap-foundation.ps1" -Action rotation-plan -ProjectId "azylgo-private-ai-20260831" -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" -TfvarsPath $tfvars -RotateFromSourceSha $priorS0 -EvidenceOut (Join-Path $evidence "rotation-plan.json")
$rotationDigest = (Get-Content -Raw -LiteralPath (Join-Path $evidence "rotation-plan.json") | ConvertFrom-Json).planDigest
pwsh -File "$module/bootstrap-foundation.ps1" -Action rotation-preflight -ProjectId "azylgo-private-ai-20260831" -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" -TfvarsPath $tfvars -RotateFromSourceSha $priorS0 -ConfirmPlanDigest $rotationDigest -EvidenceOut (Join-Path $evidence "rotation-preflight.json")
pwsh -File "$module/bootstrap-foundation.ps1" -Action rotate-candidate -ProjectId "azylgo-private-ai-20260831" -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" -TfvarsPath $tfvars -RotateFromSourceSha $priorS0 -ConfirmPlanDigest $rotationDigest -EvidenceOut (Join-Path $evidence "rotation.json")
```

Rotation keeps both candidate selectors true and activation false. It requires exactly six isolated-candidate updates, both connector resources as exact no-ops, and only the 11 source-bound IAM condition replacements (plus the artifact-lock binding when its reviewed paths changed). All identities, roles, buckets, condition grammar, old/new source markers and replacement paths are checked before applying the saved plan. A new source-qualified launch descriptor and Job contract are published only after apply and plan re-hash; the old immutable objects remain audit history.

### 5. Live evidence and profile promotion

Invoke the exact Gate A runtime-evidence Job through the Phase-B identity, which has `run.jobs.run`, plus only `run.jobs.get` and `run.executions.get` for live verification. Lock every model artifact path/digest and produce the twelve real evidence records required by `evidence_digests`; a contract receipt is not execution evidence.

The governance path is `private-ai/governance/dpia-and-operational-approval.2026-09-01.json`. S0's Phase-B v1 record remains historical input evidence. Before promotion, R must contain a truthful v2 reapproval for the `S1-sealed-document-analysis` application profile with real-dossier evaluation explicitly allowed, plus the exact raw SHA-256 of `app/content/privacy-policy-pl.ts`. The R-bound `dpia_approval` measurement must carry authorization-bound raw digests for both files. The record covers data categories, retention/purge, incident response, key rotation, rollback, on-call ownership and cost ownership while explicitly claiming neither an independent reviewer identity nor an external legal opinion from the owner's authorization alone.

Only after a valid release authorization may `profile.release.json` become `release-approved`, `activation.allowed` become true and its blocker list become empty. Use the preferred independent protected-environment review whenever it is available. Only when required reviewer protection is unavailable may the exceptional owner break-glass path be used; it must be explicit, unexpired and bound to the exact release/run, must record `independentReviewCompleted: false`, and is not an independent review or legal opinion. Promote the shared manifest/preflight in the same release-authorized candidate; never copy the old GCE evidence.

### 6. Runtime activation

After the activation tfvars still declare `provision_resources=false` and `activate_runtime=false`, run `activation-plan`, confirm its digest through `activation-preflight`, then pass the same digest to `activate`. The wrapper forces all four gates only in the saved plan and applies it only after validating all 35 exact candidate-authority revocations, including the Gate-A Job, CPU/GPU mutation grants and both Phase-B read paths, plus the exact six runtime transition updates. The checked-in candidate-disabled profile must make this fail today; do not replace missing live evidence with placeholder digests or edit the profile outside the release-authorization workflow.

```powershell
pwsh -File "$module/bootstrap-foundation.ps1" -Action activation-plan -ProjectId "azylgo-private-ai-20260831" -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" -TfvarsPath $tfvars -EvidenceOut (Join-Path $evidence "activation-plan.json")
$activationDigest = (Get-Content -Raw -LiteralPath (Join-Path $evidence "activation-plan.json") | ConvertFrom-Json).planDigest
pwsh -File "$module/bootstrap-foundation.ps1" -Action activation-preflight -ProjectId "azylgo-private-ai-20260831" -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" -TfvarsPath $tfvars -ConfirmPlanDigest $activationDigest -EvidenceOut (Join-Path $evidence "activation-preflight.json")
pwsh -File "$module/bootstrap-foundation.ps1" -Action activate -ProjectId "azylgo-private-ai-20260831" -TerraformStateBucket "azylgo-private-ai-terraform-state-eu-20260901" -TfvarsPath $tfvars -ConfirmPlanDigest $activationDigest -EvidenceOut (Join-Path $evidence "activation.json")
```

After a successful activation, prove before any dossier traffic:

- all five default `run.app` URLs are disabled and ingress is internal-only;
- origin resolves privately, presents the exact public-CA SAN and passes Workers VPC `verify_full` on 8443;
- no public origin route exists;
- one signed capability probe scales the gateway and each model from zero without a public wake service;
- GPU inventory is exactly one L4 and the full load/attestation completes within the 30-minute request bound;
- general egress and hosted-model calls fail closed while workload-identity GCS reads/CAS succeed only through restricted Google APIs, and the bucket's GCS-service-agent CMEK binding remains valid;
- HMAC replay, restart, CAS conflict, result acknowledgement/TTL purge and key rotation tests pass;
- rollback deletes no protected state, certificate, secret or key.

## Cost and operational boundary

Scale-to-zero does not mean free. While an inference instance exists, instance-based CPU/memory and the L4 are billed for its full lifetime, including cold loading. Internal load balancing, NAT, Worker Pool, GCS, KMS, Secret Manager and logging can also incur charges. The connector Worker Pool intentionally remains at one instance and is continuously billed. Current pricing and quotas must be checked immediately before activation; this offline module contains no cost estimate and made no paid call.

## Official capability references

The design was checked against current official documentation on 2026-09-01:

- Cloud Run GPU configuration: https://docs.cloud.google.com/run/docs/configuring/services/gpu
- Cloud Run multi-container deployment: https://docs.cloud.google.com/run/docs/deploying
- Cloud Run health/startup probes: https://docs.cloud.google.com/run/docs/configuring/healthchecks
- Cloud Run GCS read-only volume mounts: https://docs.cloud.google.com/run/docs/configuring/services/cloud-storage-volume-mounts
- Cloud Run Direct VPC egress: https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc
- Cloud Run ingress: https://docs.cloud.google.com/run/docs/securing/ingress
- Regional internal ALB with serverless NEGs: https://docs.cloud.google.com/load-balancing/docs/l7-internal/setting-up-l7-internal-serverless
- Cloud Run release notes, including Worker Pool GA: https://docs.cloud.google.com/run/docs/release-notes
- GitHub Workload Identity Federation: https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines
- GCS backend and state locking: https://developer.hashicorp.com/terraform/language/backend/gcs
- Partial backend configuration: https://developer.hashicorp.com/terraform/language/backend#partial-configuration
- Cloud Storage bucket creation: https://docs.cloud.google.com/storage/docs/creating-buckets
- Cloudflare Tunnel firewall endpoints: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/
- Cloudflare Workers VPC services and `verify_full`: https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/

# Private AI Cloudflare Worker release

This package deploys one route-free Worker named azylgo-private-ai-eu. It is
not the full-cabinet deployment: it owns no D1 database, migration, queue, R2
bucket, public route, Workers AI binding, or custom domain.

## Fixed boundary

- PRIVATE_AI_RUNTIME is one pre-existing Workers VPC Service supplied by the
  non-secret production variable AZYLGO_PRIVATE_AI_VPC_SERVICE_ID.
- The service must be azylgo-private-ai-runtime, target one RFC1918 IPv4,
  expose HTTPS 8443 only, and use certificate verification mode verify_full.
- Every request uses https://private-ai-origin.azylgo.pl:8443; that exact
  hostname is the Host value and TLS SNI checked against the origin certificate.
- PRIVATE_AI_TUNNEL_HMAC_SECRET is the exact Secrets Store entry
  azylgo-private-ai-tunnel-hmac in the store selected by
  AZYLGO_SECRETS_STORE_ID (or the existing
  CLOUDFLARE_SECRETS_STORE_ID compatibility variable).
- The Worker has no public URL. It is invoked only through the
  PRIVATE_AI_SERVICE service binding of an authorized internal Worker.
- `workers_dev` and `preview_urls` are both false. The release controller also
  enumerates every zone in the Cloudflare account, deletes only routes whose
  `script` is exactly `azylgo-private-ai-eu`, detaches only custom domains whose
  `service` is exactly that Worker, disables the script subdomain through the
  Workers API, then repeats the full inventory after deployment. The Wrangler
  file intentionally has no `routes` property: an empty local array is not
  treated as authoritative evidence about live routes or custom domains.
- HMAC material and request bodies are never logged or written into release
  evidence.

The first operation for every route is a signed GET /v1/capabilities through
the VPC binding. Dossier bytes are not read or streamed until that request
returns HTTP 200. Connection errors and 503 responses have a fixed retry budget;
after that, the upstream queue retry remains responsible for recovery.

## Fail-closed release sequence

Run the manual workflow .github/workflows/deploy-private-ai-cloudflare-worker.yml
on the exact main commit.

1. Select plan and provide the exact commit as source_sha.
2. Download the content-free plan artifact. A disabled manifest or profile is a
   valid plan result, but it has activationEligible: false and cannot render
   or deploy.
3. Promotion must make the governed manifest production-active, include the
   exact eight activation evidence digests, make the Cloudflare boundary
   deployment-ready with no blockers, and make the Cloud Run profile
   release-approved with no blockers.
4. Run plan again for the promoted commit and retain its plan digest and the
   three canonical document digests.
5. Select deploy on that same commit. Supply the exact plan, manifest,
   boundary, and profile digests plus the phrase
   DEPLOY_PRIVATE_AI_CLOUDFLARE_WORKER.

The deploy path reruns the contract tests, reconstructs the same plan, renders
all placeholders, generates binding types, performs a strict local Wrangler
dry-run, and reads the live VPC Service configuration. It then captures the
exact active deployment ID and its complete one- or two-version percentage
distribution before any Worker upload, and authoritatively eliminates live
public-surface drift. Only an exact verify_full service can reach the single
final Wrangler deploy command.

The deployment uses the immutable version tag `private-ai-<40-character source
SHA>`. After Wrangler returns, the controller reads the active deployment,
requires one new version at 100%, reads that version from the Workers Versions
API, verifies the exact tag, and repeats route/domain/subdomain elimination and
inventory. The Worker has a Version Metadata binding and refuses to use its
Secrets Store or VPC binding unless the runtime version tag is exactly the
rendered source tag.

The repository secret CLOUDFLARE_API_TOKEN is used only by live VPC, Workers,
zone-route, custom-domain, remote Service Binding, and deployment operations.
The token therefore needs Zone Read, Workers Routes Write, and Workers Scripts
Write for this exact account. It is never passed to the planner or renderer and
is never written into evidence.

## Live capability evidence

There is deliberately no public preview or workers.dev route for probing this
Worker. The workflow starts a local-only Wrangler smoke process on `127.0.0.1`.
Its sole binding is a remote production Service Binding to
`azylgo-private-ai-eu`; it is not uploaded or deployed. The process sends
`GET https://private-ai.internal/v1/capabilities` with Cloudflare's documented
version-override header, verifies the exact version ID returned by the target's
Version Metadata binding, and validates the capability body in memory. That
target request performs the signed HMAC traversal through the verified
`verify_full` VPC Service. The local process returns only an empty 204 and
content-free result headers. Neither Wrangler output nor release evidence
contains the capability body, HMAC, signature, request headers, or dossier data.

If any post-upload step fails or the job is cancelled before the smoke succeeds,
the always-run cleanup compares the live exact version tag with this release.
For an existing Worker it recreates a deployment with the complete exact
predeploy version-percentage distribution through the Deployments API and reads
the active deployment back to verify it. For a first deployment it deletes only
the exact newly tagged Worker, after route/domain/subdomain elimination, and
verifies that the Worker and all public surfaces are absent. A foreign or
concurrently changed deployment is never overwritten or deleted.

Every live-state capture, public-surface mutation, postdeploy identity, service
smoke, and rollback result is uploaded as a content-free JSON artifact. These
files contain only resource IDs, version percentages, canonical digests, status,
and safe failure codes.

The API behavior used here follows Cloudflare's current documentation for
[routes](https://developers.cloudflare.com/api/resources/workers/subresources/routes/),
[custom domains](https://developers.cloudflare.com/api/resources/workers/subresources/domains/),
[script subdomains](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/subdomain/),
[deployments](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/),
[remote bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/),
and [version overrides](https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/).

# Private AI Cloudflare-to-GCP handoff workflow

`.github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml` is the reviewed, manual-only bridge between the existing Cloudflare control-plane tool and the two fixed GCP Secret Manager containers. It never provisions the GCP runtime and does not activate traffic. Every operation is restricted to `azylgo/azylgo`, `refs/heads/main`, `workflow_dispatch`, the production environment, and a unique run ID/run attempt.

## Fixed keyless identity

The workflow uses the already provisioned Terraform `github_wif_handoff` contract:

- project: `azylgo-private-ai-20260831`;
- provider: `projects/291639796625/locations/global/workloadIdentityPools/azylgo-github-main/providers/azylgo-github-main`;
- service account: `azylgo-cf-secret-import@azylgo-private-ai-20260831.iam.gserviceaccount.com`;
- allowed secret containers: `azylgo-private-ai-tunnel-hmac` and `azylgo-cloudflare-tunnel-token`.

The service account has no payload-read permission and no long-lived key. Terraform grants `roles/secretmanager.secretVersionManager` at secret level on only the two listed containers. This narrow predefined role supplies the required add/disable/destroy operations and also permits enable, version-metadata get/list and rotation on those same containers, but never `secretmanager.versions.access`; there is no project-wide Secret Manager role. Secret-level IAM cannot restrict lifecycle management to the version number created by one run, so the role can manage any version inside the two containers; the workflow's fixed secret IDs and fsync journal are what restrict an invocation to compensating its own recorded versions. The existing resource-level `roles/secretmanager.secretVersionAdder` bindings remain only for a create-only IAM migration and add no effective permission beyond Version Manager. The identity has no authority on TLS, input, model, or any other secret. The workflow checks the tracked project/provider contract before WIF and uses full-SHA-pinned GitHub Actions.

## Operations and exact inputs

The former standalone `import-hmac` operation is retired and unreachable. It must not be used before `provision`, because splitting the two provider writes would permit an unbound or duplicate HMAC version. The protected production secret `AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE` must be canonical unpadded base64url encoding of exactly 32 bytes.

`preflight` and `check` require `origin_ipv4`. They use `CLOUDFLARE_API_TOKEN`, the protected HMAC value, the repository variable `AZYLGO_SECRETS_STORE_ID`, and the fixed account ID. They issue only the existing tool's GET operations and receive no GCP identity token. The HMAC is hashed locally; only its content-free SHA-256 binding is compared with the versioned Cloudflare secret comment. `preflight` is suitable before mutation; `check` requires the already exact, bound, and healthy control plane.

`provision` is run after the foundation has reserved the private origin and before runtime Gate A, because Gate A must consume the exact HMAC version produced by this handoff. It requires:

- exact foundation `private_origin.private_ipv4` as `origin_ipv4`;
- exact reviewed offline `planDigest` as `confirm_plan_digest`.

The confirmation is checked before WIF. The job then performs one GET-only preflight and one digest-confirmed invocation of the existing `provision` action. This workflow operation is deliberately one-shot: it requires the managed Cloudflare HMAC to be missing, so redispatching an already successful provision cannot add another pair of GCP versions. On the first run, the same protected HMAC value is written exactly once to the missing Cloudflare secret and exactly once to the GCP HMAC container; the Cloudflare evidence binding must equal the locally calculated digest before either GCP add. The underlying GET-only checks and CLI recognize an existing secret only when its versioned comment proves that same binding; legacy-unbound or mismatched secrets fail before mutation. An already bound installation uses `check`, while a failed attempt whose rollback did not complete must use evidence-bound `rollback` before any retry. The Cloudflare Tunnel token and HMAC are written create-new outside the artifact directory, added to their fixed GCP containers, and removed. No caller-supplied HMAC version is trusted.

This handoff is the exclusive producer of the `azylgo-private-ai-tunnel-hmac` and `azylgo-cloudflare-tunnel-token` versions. `private-ai/infra/gcp-cloud-run/provision-runtime-secrets.ps1` owns only the five base runtime versions and must never add, rotate, disable, or destroy either transport version. Conversely, this workflow has no authority on those five base containers. The resulting `handoff.json` numeric versions are the only accepted Terraform inputs for `secret_versions.tunnel_hmac` and `secret_versions.tunnel_token`.

There are no submission or mutation retry loops. Each successful GCP add is immediately fsync-journaled by fixed secret ID and numeric version before any later verification or evidence step. Any subsequent failure disables and destroys, in reverse order, only the versions in that attempt journal, then runs Cloudflare rollback only from the exact provision evidence and its embedded journal. The resulting write-once sanitized `POST_MUTATION_FAILURE` evidence contains the plan digest, Cloudflare mutation journal, created IDs, GCP numeric-version journal, per-version compensation results, and automatic rollback evidence or sanitized failure—but no provider payload or secret value. Thus failed retries cannot accumulate enabled orphan versions. The unique provision artifact is uploaded even on failure, while the always-cleanup step removes both private files. Do not retry a failed attempt until its compensation evidence shows both GCP destruction and Cloudflare rollback passed.

`rollback` is a separate manual operation. It requires `origin_ipv4`, `rollback_source_run_id`, `rollback_source_run_attempt`, `rollback_source_sha`, `rollback_artifact_id`, and the exact `rollback_confirmation_digest` recorded by the source provision/failure evidence. Before any Cloudflare mutation, the workflow verifies the completed source run through the GitHub API, verifies the immutable artifact ID/name/run/SHA, downloads only that source-run artifact, checks its source binding, plan digest, exact journal IDs and confirmation, and checks out the exact source commit that produced the journal. It then performs one rollback using the same protected `CLOUDFLARE_API_TOKEN`. Rollback or rollback-failure evidence is always uploaded under a new run-ID/run-attempt artifact; no arbitrary path, unbound journal or caller-supplied resource ID is accepted.

## Immutable outputs

Successful runs upload `private-ai-cloudflare-gcp-<operation>-<run-id>-<run-attempt>`. The artifact contains only Cloudflare's content-free evidence, the numeric-only `gcp-created-versions.jsonl` attempt journal, and `handoff.json`. The handoff binds:

- repository, ref, exact source SHA, workflow path, run ID and run attempt;
- operation, exact plan digest and origin IPv4 where applicable;
- SHA-256 of each Cloudflare evidence file;
- fixed GCP project and secret IDs with exact enabled numeric versions and content-free HMAC SHA-256 binding;
- the SHA-256 and exact two entries of the numeric-only GCP attempt journal;
- explicit `secretFilesRemoved=true`, `secretPayloadsRecorded=false`, and `rawProviderPayloadRecorded=false` claims.

The artifact never contains the Cloudflare API token, Tunnel token, HMAC value, generated ADC file, raw provider payloads, or Terraform secret payloads. Numeric versions from the artifact are the only values copied into reviewed Gate-A/Gate-B Terraform inputs.

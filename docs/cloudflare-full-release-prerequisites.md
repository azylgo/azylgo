# Cloudflare full control-plane bootstrap

This is the single manually dispatched repository authority for the persistent Cloudflare resources required by the full AzylGo cabinet release. It extends the earlier Secrets Store/lifecycle bootstrap rather than creating a second owner. It does not deploy Workers, configure the private-AI Tunnel/VPC Service, send email, or promote production.

## Exact owned scope

The immutable top-level plan is `infra/cloudflare/full-control-plane.release.json`. Queue names and DLQ relationships come only from `infra/cloudflare/resource-manifest.json`. `infra/cloudflare/full-release-prerequisites.release.json` is a read-only adapter to the already authoritative `infra/cloudflare/private-ai-prerequisites.release.json`; it contains no duplicate mutation authority.

The bootstrap owns:

- EU-jurisdiction D1 database `azylgo-audit-eu`, with read replication disabled;
- EU-jurisdiction R2 buckets `azylgo-exports-eu` and `azylgo-audit-archive-eu`;
- disabled `r2.dev` and disabled custom-domain public access on those two owned buckets;
- the exact all-prefix indefinite object-lock rule on the audit archive;
- four primary Queues and their four exact DLQs from the resource manifest;
- one self-hosted Access application at `staff.azylgo.pl`, using the one existing One-Time PIN provider and one allow policy for one exact email address;
- read-only verification that the externally owned derivatives bucket has disabled public access.

The existing application D1 database `azylgo-portal` is an external, read-only prerequisite. The bootstrap requires its exact ID from `AZYLGO_CORE_D1_ID`, proves the matching EU database exists with read replication disabled, and binds release schema `0040` plus the reviewed migration suffix `0027_dossier_core_and_legacy_links.sql` through `0040_dossier_document_packages_and_translation.sql` into the plan. It never creates, migrates, restores, or deletes that database. The existing private-AI prerequisite authority owns the derivatives bucket and lifecycle, three non-PII Secrets Store entries, and Certificate Manager validation CNAME. The separately owned private-AI control plane owns its Tunnel, VPC Service, HMAC, Worker configuration, workflows, and manifests. The full bootstrap verifies both boundaries but mutates neither.

Existing resources with a conflicting name, jurisdiction, Access rule, DNS value, or ambiguous identity stop preflight. There is no `Everyone`, email-domain, email-list, bypass, or service-token fallback in the staff Access policy.

Cloudflare's current contracts are the [D1 jurisdiction API](https://developers.cloudflare.com/d1/configuration/data-location/), [R2 bucket/domain/lifecycle/lock APIs](https://developers.cloudflare.com/api/resources/r2/), [Queues API](https://developers.cloudflare.com/api/resources/queues/), [Access application and policy APIs](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/), and [D1 Time Travel API](https://developers.cloudflare.com/api/resources/d1/subresources/database/subresources/time_travel/).

## Required non-secret inputs

The production environment must expose:

- `AZYLGO_CORE_D1_ID` as an Actions variable containing the exact existing `azylgo-portal` D1 ID;
- `AZYLGO_SECRETS_STORE_ID` as an Actions variable;
- `AZYLGO_STAFF_ACCESS_EMAIL` as a production-environment Actions secret containing one exact protected staff identity, with no wildcard;
- the tracked file `private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json` unchanged at the checked-out `main` commit. Its reviewed raw SHA-256 is pinned in `infra/cloudflare/full-control-plane.release.json`; schema, digest, project, region, certificate hostname, CNAME namespace, Certificate Manager target, validation-only flag, and no-public-origin flag are all fail-closed. No unavailable GCP artifact-producing workflow is assumed.

The workflow uses an existing production Cloudflare credential selected as `deploy` or `legacy`. It discovers the exact active `azylgo.pl` zone and the Access team domain by read-only API calls. It never writes provider responses or the protected email address into evidence.

## Safe operating sequence

The workflow `.github/workflows/bootstrap-cloudflare-full-release-prerequisites.yml` is `workflow_dispatch` only, rejects every ref except `main`, and uses one non-cancelling concurrency group.

1. Run `plan` from the exact `main` commit. It validates the tracked GCP DNS contract and its pinned digest, release schema `0040`, every migration filename in the reviewed `0027–0040` suffix, and the exact application D1 input. The plan performs no Cloudflare call and emits a write-once, redacted `plan.json`.
2. Run `preflight` for the same commit and inputs. Preflight is bounded `GET` only. `ready-to-provision` means only declared owned changes are absent or drifted; a missing/conflicting application D1, DNS provenance, or other external identity fails closed.
3. Review the artifact, then run `provision` once with the exact 64-hex `planDigest`. A mismatched digest stops before any Cloudflare request.
4. On a non-exact initial state, provision first performs the D1 restore drill on a newly created temporary EU database. It creates a schema and sentinel, captures a Time Travel bookmark, mutates the sentinel, restores the same temporary database to the bookmark, verifies the original value, and deletes the temporary database in `finally`. It never restores `azylgo-audit-eu` or any other existing database.
5. Provision creates or safely reconciles only its owned persistent resources, confirms the external prerequisites remain exact, and uploads `provision.json` plus `rollback-journal.json` as a unique v4 artifact.
6. Run `check` once at the release capability boundary and select the exact prior run ID and attempt containing the successful temporary D1 drill. Before download, GitHub's API must prove that run is the successful, completed, same-repository, same-workflow, `main`, same-commit attempt. The selected artifact must expose exactly one `d1-restore-drill.json` or one `provision.json` with that drill, and the assembler must independently bind it to the current plan digest and all restore/cleanup gates. `check` remains GET-only. It emits the exact non-secret variables `AZYLGO_CORE_D1_ID`, `AZYLGO_AUDIT_D1_ID`, `AZYLGO_SECRETS_STORE_ID`, `AZYLGO_ACCESS_APPLICATION_AUD`, and `AZYLGO_ACCESS_TEAM_DOMAIN`, plus the zone and Queue IDs needed by render/deploy integration.
7. The successful check artifact contains `render-outputs.json` plus `release-bootstrap.json`. The latter binds the current GET-only check, the historical successful drill, current contract-file digests, `main` source SHA, workflow path, run ID and run attempt. It contains no credential or protected identity plaintext.

Production selects that immutable artifact with the non-secret Actions variables `AZYLGO_CF_FULL_CP_SOURCE_SHA`, `AZYLGO_CF_FULL_CP_RUN_ID`, and `AZYLGO_CF_FULL_CP_RUN_ATTEMPT`. Before download it re-reads that exact run attempt through the GitHub Actions API and requires the selected workflow path, `main` head SHA, repository and successful conclusion. Resource IDs are read from the verified artifact; they are not copied into GitHub Secrets. The release-SHA attestation is assembled inside the production run from the artifact sources, the current rendered bindings and the current Email Sending check, before application deployment starts. This avoids requiring an attestation that can exist only after the same release has rendered.

An already exact control plane is idempotent: `provision` performs only GETs, does not regenerate secrets, and does not repeat the restore drill.

The separate GET-only workflow `.github/workflows/check-private-ai-cloudflare-control-plane.yml` consumes the existing private-AI checker as an external prerequisite. It passes the protected value only through the existing GitHub secret name `AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE`; it never prints or persists that value. The resulting private-AI bootstrap evidence must agree with the full-control-plane evidence on `AZYLGO_SECRETS_STORE_ID` before release outputs can be consumed.

## Exact release evidence commands

The bootstrap `check` path runs these validations in this order (paths below are illustrative runner paths, not persistent credentials):

```text
node scripts/manage-cloudflare-full-control-plane.mjs check --gcp-dns-authorization private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json --evidence-out <evidence>/check.json
node scripts/assemble-cloudflare-full-release-attestation.mjs verify-d1-drill --d1-drill <historical>/d1-restore-drill.json --plan-digest <planDigest> --out <evidence>/d1-restore-drill-validation.json
node scripts/assemble-cloudflare-full-release-attestation.mjs render-outputs --control-plane <evidence>/check.json --out <evidence>/render-outputs.json
node scripts/manage-cloudflare-production-bootstrap-artifacts.mjs full --source-sha <main-sha> --repository <owner/repo> --ref refs/heads/main --run-id <run-id> --run-attempt <attempt> --control-plane <evidence>/check.json --d1-drill <historical>/d1-restore-drill.json --render-outputs <evidence>/render-outputs.json --out <evidence>/release-bootstrap.json
```

The production release must then assemble and verify the release-SHA attestation before deployment:

```text
node scripts/assemble-cloudflare-full-release-attestation.mjs attest --release <release-sha> --checked-at <UTC-ISO-timestamp> --control-plane <evidence>/check.json --d1-drill <historical>/d1-restore-drill.json --email-verification <evidence>/email.json --rendered-bindings <evidence>/rendered-bindings.json --out <evidence>/full-release-attestation.json
node scripts/verify-cloudflare-data-boundary-full-release.mjs --evidence <evidence>/full-release-attestation.json --expected-release <release-sha> --live --manifest infra/cloudflare/resource-manifest.json --config-dir <rendered-config-dir> --apex-config <rendered-apex-config>
```

`d1-restore-drill-validation.json` proves the selected historical drill is successful, belongs to the current exact plan digest, used only a temporary EU database, restored its sentinel, and deleted the temporary database. `render-outputs.json` exposes only the exact non-secret binding variables listed above plus zone and Queue IDs. `release-bootstrap.json` binds those outputs, current contract digests, the tracked DNS SHA-256, and immutable workflow provenance. `full-release-attestation.json` is the input to the live data-boundary verifier; merely downloading any of these files is not acceptance.

## Failure and rollback

Before every persistent mutation, the workflow writes a content-free checkpoint to `rollback-journal.json`; returned resource IDs are checkpointed immediately after confirmation. A post-mutation failure triggers one automatic bounded rollback. Attempt-only entries without a confirmed returned identity are retained as evidence but are never guessed into deletion targets. Rollback can:

- delete only the Access policy/application, Queue/DLQ, owned R2 bucket, and audit D1 identities created by this run;
- restore only exact managed-domain, custom-domain, or object-lock before/after snapshots made on reused owned buckets.

Rollback re-reads each identity first. If a reused configuration changed after provision, rollback refuses to overwrite it. It does not delete a resource merely because a create request may have been attempted without a confirmed returned identity.

Explicit rollback requires the exact run ID and run attempt containing the immutable journal artifact, plus its exact `journalDigest`. Before download, GitHub's API must prove that the source is a completed same-repository, same-workflow, `main`, same-commit run with a success or failure conclusion. Artifact names include both GitHub values, so a re-run creates a new write-once artifact instead of colliding with or overwriting the original.

## Evidence and remaining authorities

Evidence contains names, IDs needed for rendering, state labels, plan/journal/policy digests, method counts, and the D1 drill gates. It contains no authorization headers, API tokens, generated secret values, protected email plaintext, raw Cloudflare payloads, or dossier data.

Still outside this bootstrap:

- application D1 schema migration execution (the current reviewed release suffix is `0027–0040` and is applied by the production release workflow);
- the existing originals bucket and intake PII key rotation;
- the derivatives bucket lifecycle, three shared HMAC prerequisites, and Certificate Manager validation DNS record owned by the existing private-AI prerequisite workflow;
- private-AI Tunnel, Workers VPC Service, runtime secrets, existing private-AI Worker, and live TLS capability proof;
- Worker deployment and Queue consumer/producer bindings;
- notification sender verification;
- WAF/rate-limit policy, Logpush, application deployment, and production promotion.

Those authorities remain separately gated. A green bootstrap is control-plane evidence, not a production health attestation.

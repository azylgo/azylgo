# Private-AI Cloudflare prerequisites

This contour owns only four production prerequisites needed before the separate private-AI
Cloudflare control-plane release:

- the existing account Secrets Store selected by `AZYLGO_SECRETS_STORE_ID`;
- three named Workers-scoped HMAC entries, each created from an independent 32-byte random value
  only when absent;
- the EU-jurisdiction R2 bucket `azylgo-derivatives-eu` and the exact lifecycle rule that aborts
  incomplete multipart uploads after 24 hours;
- the unproxied validation-only CNAME supplied by the tracked GCP Certificate Manager contract at
  `private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json`.

It does not create or delete a Secrets Store, overwrite or rotate an existing secret, deploy a
Worker, Tunnel or Workers VPC service, expose an origin, mutate GCP, or touch unrelated DNS records
or R2 buckets. Secret values are sent only in the Cloudflare create request; they are never printed,
written to evidence, returned from helpers, or stored in the rollback journal.

## Operating sequence

The workflow `.github/workflows/bootstrap-private-ai-cloudflare-prerequisites.yml` is manual,
`main`-only, non-cancelling, and uses commit-pinned actions.

1. Run `plan`. It builds the deterministic non-secret plan, then uses GET requests to discover
   the exact production zone and list every DNS record type for the exact
   `private-ai-origin.azylgo.pl` hostname. Any A, AAAA, CNAME or other record blocks the plan.
   Evidence records only the absence/status and count; it never records record IDs, types or
   content.
2. Run `preflight`. It performs bounded GET requests only. A result of `ready-to-provision`
   means the declared resources are absent or their owned lifecycle rule needs reconciliation.
   Conflicting DNS or secret identities and any public-origin hostname record fail closed.
3. Review the plan artifact and run `provision` once with its exact 64-hex `planDigest`.
   The digest is checked before the first Cloudflare request.
4. Provision creates only missing resources, preserves unrelated lifecycle rules, confirms the
   exact final state, and emits `provision.json` plus `rollback-journal.json`.
5. Run `check` at the release boundary. It is GET-only and succeeds only when all four
   prerequisites are exact and active.

An exact existing state is idempotent: provision performs GETs only, generates no random material,
and makes no mutation request.

Plan, preflight and provision each perform a fresh live all-record-type absence check for
`private-ai-origin.azylgo.pl`. This contour has no code path that deletes or edits a public-origin
record; a collision requires separate investigation and remains a release blocker.

## Rollback and evidence

Every created identity and lifecycle before/after digest is bound into the write-once journal. The
journal and provision evidence also carry the exact 40-hex source commit. Provision performs one
automatic bounded rollback after a post-mutation failure.

Explicit rollback requires the exact prior run ID, run attempt, source SHA, immutable artifact ID,
and journal digest. Before it executes any code from the source commit or sends a destructive
Cloudflare request, the workflow uses the GitHub API to require that the source is a completed
`workflow_dispatch` run of this exact workflow on `refs/heads/main`, with the supplied SHA and a
terminal `success`, `failure`, or `cancelled` conclusion. The artifact ID must be unexpired, belong
to that run and SHA, and have the exact name for that run attempt. Its extracted contents must be
exactly `provision.json` and `rollback-journal.json`, both regular bounded files. The provision
evidence, journal source SHA, reconstructed source-commit plan digest, canonical journal digest,
account, Secrets Store, and operator confirmation must all agree before rollback can continue. A
content-free `rollback-source.json` records those bindings and raw file hashes for review.

Rollback deletes only DNS and secret IDs created by that run. It deletes the R2 bucket only if that
run created it and its lifecycle still matches the journal; Cloudflare itself rejects deletion if
the bucket is non-empty. For a reused bucket, rollback restores the prior lifecycle policy only
when the current policy is still the exact policy written by the same run. Any intervening change
causes a fail-closed refusal.

Evidence contains resource names, status labels, bounded method counts and hashes needed for review.
It contains no API token, generated HMAC value, authorization header, raw Cloudflare response,
origin route, user data or GCP credential.

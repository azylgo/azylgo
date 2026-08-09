# Intake R1 production release gates (working)

Status: implementation-ready, but deployment is deliberately blocked until every protected environment value and external Cloudflare control below has been verified. This document does not authorize a deployment.

## Release boundary

Intake R1 handles real applicant data. Production is fail-closed:

- traffic is accepted only on `https://azylgo.pl` and `https://app.azylgo.pl` as Worker custom domains;
- `workers.dev` and preview URLs are disabled in source config and verified disabled after deployment;
- the existing D1 database and R2 bucket must both be verified in Cloudflare jurisdiction `eu`; the workflow never creates or substitutes a default-jurisdiction resource;
- the R2 bucket remains private: its managed `r2.dev` domain is disabled and it has no enabled custom domain;
- review and post-review UI flags remain `false`;
- Workers AI, global Queue bindings and global Cron triggers are absent from the public Worker;
- document bytes are uploaded directly to the private EU R2 bucket, with an exact CORS and multipart cleanup policy;
- PII encryption key material is resolved only through Cloudflare Secrets Store; a normal Worker secret or plaintext variable is rejected;
- Enterprise Data Localization Suite controls are an external hard gate, not something this repository claims to configure.

Any missing, unreadable, ambiguous or mismatched check stops the workflow before publication. Post-deploy verification is also blocking.

## Protected production environment inputs

GitHub Environment `production` must provide these protected variables:

| Name | Meaning | Required form |
| --- | --- | --- |
| `CLOUDFLARE_D1_DATABASE_ID` | Existing Intake D1 database | Exact UUID already created with `jurisdiction=eu` |
| `CLOUDFLARE_SECRETS_STORE_ID` | Existing production Secrets Store | 32 hexadecimal characters |
| `INTAKE_PII_KEY_CURRENT_SECRET_NAME` | Current AES key secret name | Active secret in that store with `workers` scope |
| `INTAKE_PII_KEY_ID` | Non-secret ciphertext key identifier | `[A-Za-z0-9_-]{1,32}` |
| `INTAKE_PII_KEY_PREVIOUS_SECRET_NAME` | Optional previous key secret name | Set only together with `INTAKE_PII_PREVIOUS_KEY_ID` |
| `INTAKE_PII_PREVIOUS_KEY_ID` | Optional previous non-secret key ID | Set only together with the previous secret name |
| `AZYLGO_CF_EU_DATA_LOCALIZATION_VERIFIED` | Human-controlled DLS attestation | Exactly `enterprise-dls:regional-services-eu:cmb-eu` |
| `AZYLGO_RECONCILE_SCHEDULER_ARM_VERIFIED` | Manual internal-only alarm bootstrap evidence | Exactly `eu-do-alarm:intake-processing-reconcile-r1:armed-and-healthy` |

The repository intentionally does not contain the Secrets Store ID, secret name or key value. Optional rotation requires the same atomic pair: `INTAKE_PII_KEY_PREVIOUS` as a Secrets Store binding and `INTAKE_PII_PREVIOUS_KEY_ID` as a distinct non-secret variable. A half-configured pair is rejected.

GitHub Environment `production` must provide two different API-token secrets:

| Secret | Purpose | Least-privilege boundary |
| --- | --- | --- |
| `CLOUDFLARE_AUDIT_TOKEN` | Read-only preflight and postflight | Read the selected D1/R2 resources, R2 domains/CORS/lifecycle, active zone and Regional Hostnames, account CMB configuration, Worker settings/subdomain/schedules/secrets, and Secrets Store metadata. It must not deploy or mutate resources. |
| `CLOUDFLARE_DEPLOY_TOKEN` | Wrangler dry run, additive D1 migrations and Worker deployment | Worker Scripts edit, D1 migration access and the Secrets Store permission required to bind an existing secret. It does not need to create D1/R2 resources or change R2 domains/CORS/lifecycle. |

The workflow rejects an empty token and rejects reuse of the same token for both roles. Do not use a global API key or the broad all-account token shown during initial setup.

These Worker secrets must already exist; the workflow verifies names only and never prints or generates values:

- `AUTH_EMAIL_FROM`
- `BETTER_AUTH_SECRET`
- `BREVO_API_KEY`
- `INTAKE_R2_S3_ACCESS_KEY_ID`
- `INTAKE_R2_S3_SECRET_ACCESS_KEY`

The two R2 S3 credentials are a dedicated Object Read & Write key scoped only to `azylgo-documents`. They are not a Cloudflare management API token.

## External Cloudflare hard gates

The repository can audit these controls but cannot purchase, enable or truthfully attest them on the account owner’s behalf:

1. The account has the Enterprise Data Localization Suite entitlement needed for the selected controls.
2. Regional Services is configured with region key `eu` for both `azylgo.pl` and `app.azylgo.pl`.
3. Customer Metadata Boundary is configured for region `eu` with out-of-region access disabled.
4. The exact existing D1 database `azylgo-portal` was created with `jurisdiction=eu`.
5. The exact existing R2 bucket `azylgo-documents` was created with `jurisdiction=eu`; there is no same-named default-jurisdiction bucket selected as a fallback.
6. The R2 bucket is private and the exact CORS/lifecycle policies below have been applied.
7. All required Worker secrets exist, and the PII key exists as an active Secrets Store secret with `workers` scope.
8. Internal services `azylgo-intake-processing-eu` and `azylgo-intake-processing-reconcile-eu` are already deployed with the exact EU processor/DO/service bindings, no workers.dev/preview, no public custom domain or AzylGo zone route, and no global Cron.
9. The protected `production` GitHub Environment requires an authorized reviewer and contains the exact attestation strings only after DLS and the internal-only scheduler arm/health checks were completed.

D1 and R2 jurisdiction is fixed at resource creation. A failed jurisdiction check requires creating an approved EU resource and an explicit migration plan outside this workflow; the workflow must never silently create or use a default resource.

## Exact direct-upload R2 policy

The read-only release verifier accepts exactly one CORS rule:

```json
{
  "allowed": {
    "origins": ["https://azylgo.pl", "https://app.azylgo.pl"],
    "methods": ["PUT"],
    "headers": ["Content-Type", "If-None-Match", "x-amz-meta-upload"]
  },
  "exposeHeaders": ["ETag"],
  "maxAgeSeconds": 900
}
```

Wildcards, extra origins, extra methods or missing signed headers are rejected. Browser HTML receives `connect-src 'self' https://<INTAKE_R2_ACCOUNT_ID>.eu.r2.cloudflarestorage.com` only when the account ID is a valid 32-character hexadecimal ID; invalid or missing input adds no R2 origin.

An enabled lifecycle rule must cover the whole bucket (`prefix` empty) and contain:

```json
{
  "abortMultipartUploadsTransition": {
    "condition": { "type": "Age", "maxAge": 86400 }
  }
}
```

This aborts incomplete multipart uploads after exactly 24 hours. It does not shorten the separate retention policy for completed documents.

## Workflow order and failure safety

1. Validate checked-in fail-closed config without credentials.
2. Build and run tests.
3. Generate a deployment-only Wrangler config using protected identifiers; no key material is written. Local `secrets.required` metadata is removed before strict Wrangler and actual deployed secret names are verified through the read-only API.
4. Use the audit token to verify EU D1/R2, private R2, exact CORS/lifecycle, DLS/CMB, Secrets Store metadata and required Worker secrets.
5. Run strict Wrangler dry run with the deploy token.
6. Validate the direct-deployment payload locally.
7. Apply D1 migrations before new code is published.
8. Deploy the Worker on the two branded custom domains.
9. Use the audit token to verify deployed bindings/variables, required secrets, disabled workers.dev/previews, no public-Worker Cron and no Queue/AI capability.
10. Verify both branded hostnames over TLS and publish a commit status.

All migrations in this release must be additive and backward compatible with the previously deployed Worker. This ordering means a failed deployment leaves old code running against a compatible expanded schema. Destructive or rename migrations require a separately reviewed expand/migrate/contract release and are not allowed in this job.

## Identifier-free OCR reconciliation

The public Worker remains Cron-free. It binds `INTAKE_PROCESSING_SCHEDULER` to internal service `azylgo-intake-processing-reconcile-eu`; the scheduler binds `INTAKE_PROCESSING_RECONCILE_SCHEDULER` to class `IntakeProcessingReconcileScheduler` and `INTAKE_PROCESSING_SERVICE` to `azylgo-intake-processing-eu`. The named instance is `intake-processing-reconcile-r1` and must be obtained through `.jurisdiction("eu")`.

The idempotent internal arm request is `POST https://intake-processing-scheduler.internal/v1/reconcile/scheduler/arm` with exactly `{"protocolVersion":1,"command":"ARM_RECONCILE_SCHEDULER"}`. Manual bootstrap evidence is accepted only after HTTP 200 with exactly `{"code":"ARMED","jurisdiction":"eu","alarmScheduled":true}`. The alarm sends only `{"protocolVersion":1,"command":"RECONCILE"}` to `https://intake-processing.internal/v1/reconcile`. No request contains a case ID, upload ID, object key, filename, text, user identifier or other PII. There is deliberately no public bootstrap route; the protected arm attestation is an external hard gate.

## Logging and evidence

Release checks may log only non-sensitive resource names, jurisdictions, binding/secret names, boolean control states and gate outcomes. They must not log token values, S3 credentials, Secrets Store values, document identifiers, object keys, filenames, applicant fields or document content.

Keep the successful workflow run, protected-environment approval and Cloudflare control screenshots/API audit evidence with the release record. A repository test or a literal string is not evidence that Enterprise DLS is active.

## Operator decision before first production run

The account owner must explicitly confirm all external hard gates above, create the two distinct least-privilege tokens, configure the protected variables/secrets, apply the exact R2 policies, and approve only additive migrations. Until both internal services pass the read-only binding/privacy audit and the one-time internal-only alarm arm/health evidence is attested, real-data production must remain blocked.

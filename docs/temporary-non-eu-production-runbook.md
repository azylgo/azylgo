# Temporary non-EU production release

This is a separate, manual-only bridge for publishing the current V2 intake while the strict EU production prerequisites are unresolved. It does not modify or weaken the strict deploy-cloudflare-production.yml workflow, and it must not be presented as EU-localized or as proof of GDPR compliance.

The bridge uses only these reviewed existing resources:

- Cloudflare account 1838cabc3da8f0c0a3cc1df697d60ec3
- D1 database azylgo-portal (8461e55b-993f-4800-b973-d34a3bf7979e)
- default-jurisdiction R2 bucket azylgo-documents
- Worker azylgo on azylgo.pl and app.azylgo.pl

Document processing is intentionally deferred. The main Worker has no processor or scheduler service binding, Queue, AI binding, or Cron trigger. The user flow may accept an intake and documents and move the case to waiting, but this bridge does not perform automated processing.

## Protected production prerequisites

Configure these in the GitHub production environment before dispatching:

- secret CLOUDFLARE_API_TOKEN
- variable CLOUDFLARE_SECRETS_STORE_ID
- variable INTAKE_PII_KEY_CURRENT_SECRET_NAME
- variable INTAKE_PII_KEY_ID
- variable AZYLGO_SECRETS_STORE_DEPLOY_PERMISSION_VERIFIED with the exact value account-secrets-store-edit:verified

The referenced Secrets Store secret must already be active, must include the workers scope, and must contain the PII encryption key. Its value must never be committed or copied into a GitHub variable. The Cloudflare API token must be scoped to the reviewed account and have the permissions needed to read account/resource state, deploy the Worker and custom domains, apply D1 migrations, update R2 CORS/lifecycle, and bind the secret. Cloudflare requires Account Secrets Store Edit permission for a CI deployment that creates a Secrets Store binding.

The existing Worker must already contain these ordinary Worker secrets:

- AUTH_EMAIL_FROM
- BETTER_AUTH_SECRET
- BREVO_API_KEY
- INTAKE_R2_S3_ACCESS_KEY_ID
- INTAKE_R2_S3_SECRET_ACCESS_KEY

The verifier stops before deployment when any resource, binding, secret metadata, policy, route, or attestation differs from the reviewed values.

## Dispatch

After this branch has been reviewed and merged into main, open **Actions → Deploy temporary non-EU Cloudflare production → Run workflow** on main.

Enter this exact approval phrase:

**I_APPROVE_TEMPORARY_NON_EU_DATA_RESIDENCY**

No push event can start this workflow. A dispatch from any ref other than main, a different phrase, or a missing protected prerequisite fails closed. The phrase records an operator release authorization; it is not an end-user privacy notice or consent.

## What the workflow does

1. Builds and runs the full test suite.
2. Generates a deployment-only Wrangler config with branded domains, the exact D1/default-R2 resources, a Secrets Store PII key, explicit temporary-non-eu-owner-approved residency, and deferred processing.
3. Captures the currently active Worker version for rollback.
4. Performs a strict Wrangler dry run.
5. Applies the checked-in exact R2 CORS policy and the lifecycle rule that aborts incomplete multipart uploads after 24 hours. It does not add deletion or storage-transition rules for completed objects.
6. Verifies Cloudflare state and all required secrets.
7. Applies the already-reviewed additive D1 migrations.
8. Deploys the exact Git commit with its SHA as the Worker version tag.
9. Verifies deployed bindings, exact SHA, branded domains, and public health.
10. Rolls the Worker back to the captured version if deployment or post-deploy verification fails, then verifies public health again.

Cloudflare Worker rollback does not roll back D1 or R2. This is why the release only applies additive database migrations and a non-destructive completed-object lifecycle policy.

## Exit condition

This bridge is temporary. Replace it with the strict EU workflow once EU D1/R2, data-localization controls, processor/scheduler deployment, and the separate production credentials satisfy the strict verifier. Do not delete or migrate stored user data until the legally validated GDPR retention and deletion process exists.

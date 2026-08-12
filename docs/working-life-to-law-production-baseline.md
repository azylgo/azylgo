# Working brief: Life → Law production baseline

## Goal

Release the verified Life → Law workflows for the ten UdSC procedures without enabling unfinished Intake R1 infrastructure.

## Release boundary

- Public hosts remain `azylgo.pl` and `app.azylgo.pl`.
- DNS and mail records are outside this change.
- Life → Law is enabled independently from Intake R1.
- Intake R1, admin, review and post-review unlock remain disabled.
- Account-owned proof documents use a same-origin authenticated upload route that streams at most 10 MB directly to the existing R2 binding.
- The baseline uses the existing D1 database and R2 bucket, preserves the existing Secrets Store PII key binding, and keeps the existing Worker authentication secret.
- The advanced Intake R1 deployment is preserved as a manual-only workflow and still fails closed on its external prerequisites.

## Verification

The pull request must pass the full build, tests, lint, strict Wrangler dry run, baseline configuration verifier and Intake R1 source verifier. Production deployment captures the previous Worker version, runs additive D1 migrations, deploys the exact commit, checks required secrets and branded health endpoints, and rolls back on failed post-deploy verification.

# Release wiring handoff

## Completed release identity repair

- Added `scripts/strip-legacy-env.mjs`, the deterministic generated-staff-config normalizer referenced by `package.json`.
- Reconciled the production workflow release identity with schema `0039`.
- Extended the fail-closed D1 pending-migration suffix to the exact reviewed sequence through `0039` without weakening its parser or ordering check.
- Updated current release documentation to schema `0039`; historical deployment evidence remains historical.

## Next release-control task

The full-topology orchestration is not yet wired into the production workflow. The next change must render placeholder-free production configs, prove prerequisites, and deploy the auxiliary, staff, and public Workers in dependency order before this release is promoted.

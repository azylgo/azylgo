# AzylGo v1 handoff

Use this handoff to continue the release; do not begin by rediscovering old checkouts or inventing a new version plan.

## Start here

1. Work only in the canonical repository `https://github.com/azylgo/azylgo`.
2. Use `main` for production integration and `codex/v1` for the active release until it is reviewed and merged.
3. Record the actual HEAD and `git status` before editing. Preserve coordinated uncommitted changes; never reset them just to obtain a clean tree.
4. Read [the source-of-truth map](architecture/source-of-truth.md), [the v1 release contract](releases/v1.md), `AGENTS.md` and `docs/codex-release-workflow.md`.
5. Run `npm run verify:release` before broader validation.

## Release identity and current boundary

- Public release: `v1`
- Package version: `1.0.0`
- Release date: `2026-08-27`
- Required schema: `0023`
- Minimum code rollback commit: `b3c18dc70192d5788d922162c9bed5f485823a33`
- Active release branch at handoff creation: `codex/v1`
- Onboarding baseline commit at handoff creation: `5a6651fdd62ff7eca54a08c7946713d585375bea`; this is not the final v1 or deployed SHA.

The v1 release is not considered deployed until a final handoff records the deployed commit, Worker version, D1 migration result and production smoke evidence. A local passing build is not deployment evidence.

## Product facts that must survive integration

- A new self-managed account must complete onboarding before `/konto`.
- Liberty/detention and procedure state are separate questions; only procedure state includes an explicit `unknown` answer.
- E-mail confirmation must return the user to onboarding.
- Registration, password management, Google/Apple entry and confirmation mail must share safe account and return-path rules.
- The public version is unconditional `v1`; historical `v1.13` through `v1.27` names remain only where they are history, migrations or module contracts.

## Do not do this

- Do not deploy from the old Sites checkout or treat `.openai/hosting.json` as release authority.
- Do not treat the workspace Travel/`podroz` service as AzylGo core or delete it during core cleanup.
- Do not create a second production Worker, database or object bucket for the same v1 application.
- Do not delete or reverse D1/R2 data as part of refactoring or an application-code rollback.
- Do not change Proton root MX records while configuring transactional authentication mail.
- Do not deploy, migrate or tag a release from a dirty or partially reviewed integration state.

## Final release handoff must add

- merged and deployed commit SHA;
- review results and complete release-gate output;
- D1 backup identifier and migration result;
- production Worker/version identifier and domain/callback preflight;
- synthetic registration, confirmation, onboarding and account-workspace smoke results;
- explicit rollback or forward-repair decision and any remaining risk.

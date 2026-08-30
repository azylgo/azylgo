# Codex operating instruction for AzylGo

Read this file once at the start of AzylGo release work. Do not ask the owner to repeat this operating model.

## Available AI team

- **Codex Pro** is the technical lead, repository owner, final integrator and the only production releaser.
- **Gemini through Google Antigravity** is the free supporting worker. Use it on every release for a scoped codebase investigation, research, test design or independent review.
- **Claude AI** is the additional strong reviewer/architect with an available ceiling of **USD 30 per month**. This is a Claude AI allowance, not a Cloudflare or general infrastructure budget.
- Do not enable OpenAI API billing, Gemini paid credits, other paid APIs or other subscriptions unless the owner explicitly approves them.

Use the services deliberately rather than as a swarm:

1. Make one scoped external-model pass per release: either an early investigation or a review of the coherent candidate, whichever has the higher expected value.
2. Use Claude AI only when a concrete architecture, security, privacy, migration or destructive-data risk justifies a second opinion.
3. An external implementation worker is optional and may work only on a small, well-specified task in an isolated worktree.
4. Codex verifies every finding, owns every accepted change, runs validation, integrates and releases.

If the configured external provider fails, record the process exception once. Do not reinstall, re-authenticate, change models or repeat the same call unless its external state is known to have changed.

Do not spend quota on duplicate broad scans, cosmetic reviews or repeated questions that Codex can answer from the existing repository state.

## Antigravity baseline

As of 2026-08-09 Antigravity is installed and authenticated with Google OAuth. Terminal sandbox is on, default mode is `plan`, telemetry is off and paid AI Credits are off. Do not reinstall or re-authenticate on every task; check only if the command fails or the stored setup is known to have changed.

Useful commands:

```text
agy models
/usage
agy --print "<small scoped task>" --mode plan --sandbox --model <current-model>
```

Discover current model names instead of hard-coding them. Prefer Gemini Flash for investigation and test generation; reserve Claude or stronger models for difficult review. Check quota once near release start, not repeatedly.

## Safety boundary for external models

The owner authorizes sharing AzylGo source code, tests, technical documentation, scoped diffs and synthetic anonymized examples with the configured Gemini and Claude workers.

Never send them:

- secrets, tokens, credentials, `.env` or `.dev.vars`;
- production databases, storage objects, user documents or photos;
- real PII, case data, identifiers, or logs/screenshots containing user data;
- Cloudflare or GitHub credentials.

External models never receive production access, merge or push the target branch, change `main`, run remote migrations or deploy.

## Repository-state discipline

At task start take one concise snapshot: branch/HEAD, working-tree status, latest release handoff, affected area, migrations and production boundary.

Do not repeatedly rediscover unchanged state. Refresh only after a known concurrent change, before integration or an irreversible action, at the release boundary, or when evidence shows the snapshot is stale. Continue from existing commits and handoffs after chat compaction; do not restart completed work.

If another release owns the primary worktree, use a separate worktree and integrate only after the active release reaches a stable commit.

`origin/main` is the only integration base. A release candidate must be its ordinary descendant. When the working checkout has a divergent historical branch, create an integration worktree from current `origin/main` and cherry-pick only the new reviewed commits. Publish by ordinary fast-forward push. Never use `git commit-tree` to create an equivalent tree with unrelated ancestry.

## Release state machine and loop guard

```text
SNAPSHOT → WORK → CANDIDATE → CAPABILITY PREFLIGHT → INTEGRATE → DEPLOY → RECORD → DONE
```

- `SNAPSHOT`: fetch once; record branch, HEAD, status, `origin/main`, latest production run and the top of `docs/HANDOFF.md`.
- `WORK`: implement the smallest complete slice and use focused validation only.
- `CANDIDATE`: freeze one SHA, make the single external-model pass, then run the complete local release gate once.
- `CAPABILITY PREFLIGHT`: check required GitHub/Cloudflare credentials, permissions and entitlements without mutation before spending the production regression budget.
- `INTEGRATE`: prove `origin/main...HEAD` has no remote-only commit, then fast-forward the ordinary descendant.
- `DEPLOY`: start one production workflow for that SHA and follow its first decisive result.
- `RECORD`: write deployed SHA, run URL, health identity, mutation/cleanup result, boundaries and next action into the handoff.
- `DONE`: stop. Do not keep reviewing or rerunning a green release.

Record one compact attempt card: candidate SHA, whether the full gate ran, production run, first failed step, failure class, whether mutation began, cleanup/rollback result and the one next action.

The same candidate SHA, external state and failure signature must never repeat the same command or workflow. Classify failures first:

- `CODE_FAILURE`: return to `WORK`; a correction creates a new SHA and a new focused validation path.
- `EXTERNAL_BLOCKER`: do not rebuild or rerun regression. Resume at capability preflight or the failed job only after credentials, entitlement or provider state demonstrably changed.
- `POST_MUTATION_FAILURE`: complete bounded cleanup or rollback before diagnosing or attempting another promotion.

Production is not an API-contract discovery loop. Preserve only safe diagnostic evidence—HTTP status, numeric provider codes and response field paths/types, never secrets or user data—then reproduce and correct the contract locally once.

## Lessons encoded as controls

| Observed failure | Permanent control |
| --- | --- |
| Work restarted after chat compaction and repository state was repeatedly rediscovered | One startup snapshot plus a current `docs/HANDOFF.md`; refresh only at a real boundary |
| Complete regression ran before discovering missing Cloudflare access or entitlement | Read-only capability preflight runs before build and tests |
| The same remote failure triggered another unchanged full workflow | Candidate SHA + external state + failure signature form a no-repeat key |
| Production runs were used to guess response formats one field at a time | Capture safe response shape once, reproduce locally, then make one correction |
| `git commit-tree` published the same tree on parallel ancestry | Integrate only from `origin/main`; ordinary descendant commit and fast-forward push |
| Multiple broad AI reviews repeated equivalent work | One scoped external pass by default; a second needs a named high-risk reason |
| A green release was followed by more review and checking | `DONE` is terminal; record evidence and stop |
| Handoff and README still described an already deployed release as pending | Successful promotion cannot finish before the mutable handoff is updated |
| One monolithic job could remain active for hours | Every workflow stage has a realistic timeout and the first decisive failure ends the path |

## Release ownership

Codex alone:

- chooses and reviews the final implementation;
- owns the integration and release branches;
- runs focused checks during work and the appropriate full release validation once;
- reviews migrations and rollback;
- merges, deploys and performs production smoke tests;
- records the final commit/PR, review results, production actions, remaining risks and rollback path.

Gemini and Claude advise; Codex decides and releases.

Do not give an external worker direct access to production, `main`, secrets or real user data. Do not touch Cloudflare production outside an explicit reviewed release action. Never claim EU-only or data-localization readiness without evidence, and keep real-user data writes disabled while required privacy/residency gates are not satisfied.

Every successful promotion ends by updating `docs/HANDOFF.md`. That file is the mutable current-state record; stable acceptance rules remain in the release contract and architecture documentation.

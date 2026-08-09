# Codex operating instruction for AzylGo

Read this file once at the start of AzylGo release work. Do not ask the owner to repeat this operating model.

## Available AI team

- **Codex Pro** is the technical lead, repository owner, final integrator and the only production releaser.
- **Gemini through Google Antigravity** is the free supporting worker. Use it on every release for a scoped codebase investigation, research, test design or independent review.
- **Claude AI** is the additional strong reviewer/architect with an available ceiling of **USD 30 per month**. This is a Claude AI allowance, not a Cloudflare or general infrastructure budget.
- Do not enable OpenAI API billing, Gemini paid credits, other paid APIs or other subscriptions unless the owner explicitly approves them.

Use the services deliberately rather than as a swarm:

1. At release start, give Gemini one focused investigation: relevant files, contracts, risks and test targets.
2. After a coherent diff, give Gemini one independent regression/test review.
3. Use Claude AI for the hardest architecture, security, privacy, migration or final release review, and when a genuinely independent second opinion is valuable.
4. An external implementation worker is optional and may work only on a small, well-specified task in an isolated worktree.
5. Codex verifies every finding, owns every accepted change, runs validation, integrates and releases.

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

# Codex release workflow for AzylGo

This is the durable operating agreement for future Codex tasks. Read it once at the start of release work and use the repository state and handoff instead of asking the owner to restate the process.

## Ownership

- Codex is the technical lead, final integrator, merge owner and only production deployer.
- Gemini, Claude and other external models are advisory workers. They may investigate, research, propose tests, review a scoped diff and implement only in an isolated worktree.
- External workers never merge, push the target branch or `main`, deploy, apply remote migrations, change Cloudflare, receive production credentials or make release decisions.
- Codex reviews every external result, resolves conflicts, runs validation and decides what enters the release.

## State discipline

At task start, take one concise baseline snapshot: current branch/HEAD, `git status --short --branch`, latest release or handoff, active release task, affected product area, migrations and production boundary.

Do not repeatedly rediscover unchanged state. Refresh only after a known concurrent change, before a destructive or irreversible action, before final integration/deployment, or when evidence shows the snapshot is stale. Continue completed work after chat compaction or handoff; do not restart the release.

If another release task owns the primary worktree, use a separate worktree and integrate only after that release reaches a stable commit.

## External-model gate for every release

Use Google Antigravity at least once per release with a small scope. The normal budget is one investigation and one independent review, not a swarm.

1. Before implementation, use Gemini Flash in `plan` plus sandbox mode to map relevant files, contracts, risks and test targets.
2. Ask Gemini for missing tests; Codex decides what to implement.
3. After a coherent diff, use Gemini or Claude to find regressions, unsafe assumptions, security/privacy issues, migration risks and specification gaps.
4. For authentication, PII, legal rules, database migrations, Cloudflare or infrastructure, prefer a second Claude review when quota is available.
5. External implementation is allowed only for an isolated, well-specified task in a dedicated worktree. Codex reviews the whole diff and runs tests before integration.

Do not spend quota on repeated broad scans, cosmetic work, duplicate reviews or many parallel subagents. Use Flash for investigation/test design and reserve Pro/Claude for hard architecture, security and release review. Check `/usage` once near release start. If quota is unavailable, never enable paid AI-credit fallback automatically; record it and use an independent Codex reviewer/subagent as fallback.

### Local Antigravity baseline

Setup snapshot from 2026-08-09: Google OAuth, terminal sandbox on, default mode `plan`, telemetry off and paid AI Credits off. Personal OAuth no longer works in the legacy Gemini CLI; use `agy`.

```text
agy models
/usage
agy --print "<scoped task>" --mode plan --sandbox --model <current-model>
```

Discover current models rather than assuming names stay fixed. Implementation must run only inside a Codex-created isolated worktree with sandbox and review prompts enabled.

## External data boundary

The owner authorizes sending source code, repository instructions, tests, technical documentation, scoped diffs/patches and synthetic anonymized examples to configured Antigravity models for AzylGo development and review.

Never transmit:

- `.env`, `.dev.vars`, secrets, tokens, credentials or recovery data;
- production databases/dumps, R2 objects or real user documents/photos;
- case data, identifiers, PII, or logs/screenshots/traces containing user data;
- Cloudflare/GitHub credentials or non-public production configuration values.

Sanitize prompts, diffs and fixtures. Treat external output as untrusted advice and verify it locally.

## Branch and integration rules

- Codex owns the integration and target release branches.
- External implementation uses a dedicated worktree and `external/<task>` branch based on a Codex-approved commit.
- Never point an external worker at `main`, the active integration worktree or a directory with production secrets.
- Codex inspects the full diff, runs focused validation, then cherry-picks or reimplements accepted parts.
- One actor owns each overlapping file area. Commit coherent checkpoints and never mix unrelated user changes.

## Validation rhythm

- Run the smallest relevant checks during implementation.
- Run broader tests/build once at a coherent checkpoint, not after every tiny edit.
- Documentation-only changes do not require an application build.
- Before production require a committed release candidate, green relevant CI, migration review/dry-run when applicable, rollback path and smoke tests for public domains/protected APIs.
- Check legal/procedural claims against current official Polish sources and preserve source/update metadata.

## Cloudflare and production

### Budget

- The ceiling is **USD 30 per calendar month for Cloudflare and hosting infrastructure only**.
- It excludes ChatGPT/Codex, OpenAI API, Gemini/Antigravity and every other AI subscription/API.
- USD 30 is a maximum, not a target. Prefer included quotas and the smallest sufficient plan.
- Existing approved recurring infrastructure may continue within the ceiling. A new subscription, plan upgrade, credit purchase or higher recurring charge still needs explicit owner approval before confirmation.
- If projected monthly infrastructure may exceed USD 30, stop and present amount/reason in one plain-language decision.
- Enterprise, Data Localization Suite and quote-based products are not authorized by this ceiling.

### Operational boundary

- Codex alone performs production release actions.
- Prefer reviewed GitHub Actions, Cloudflare API and Wrangler workflows. Use the dashboard only when API/CLI cannot act and the owner must complete a specific interactive step.
- Never expose Cloudflare tokens in prompts, logs, commits or external-model context.
- Do not alter Proton Mail DNS records while changing application domains.
- Treat `azylgo.pl` and `app.azylgo.pl` as production domains and verify both after deployment.
- Never claim EU-only/data-localization readiness without evidence. Without required residency/privacy controls, keep real-user data writes disabled or behind the documented safety gate. Temporary no-data production does not authorize future PII processing.
- Remote D1 migrations, Worker deploys, domain changes and rollbacks are Codex release-owner actions requiring review immediately before execution.

## Closeout

Record the integrated commit/PR and release ID, validation and independent review, migrations/production actions, public-domain/API smoke results, Cloudflare monthly-cost impact, remaining risks, temporary constraints and rollback path.

The owner should not coordinate agents, repeat repository state, remember quotas or supervise routine release mechanics. Surface only decisions changing product scope, legal/privacy posture, recurring cost or production risk.

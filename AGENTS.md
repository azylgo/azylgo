# AzylGo repository instructions

This repository is maintained through direct collaboration between the product owner and ChatGPT/Codex. These instructions are operational, not a generic prompt pack.

## Release ownership and durable operating workflow

Before planning, implementing, reviewing or deploying an AzylGo release, read `docs/codex-release-workflow.md` and apply it without asking the owner to repeat the workflow.

- Codex is the sole release owner, integrator and production deployer. External models may investigate, propose tests, review diffs or work in an isolated branch/worktree, but they must never merge, push the target branch, access production credentials or deploy.
- Every release attempts one targeted external-model investigation or review through the configured Antigravity CLI, subject to the privacy boundary and quota rules in the workflow document. If the configured provider is unavailable, record that process exception once and continue with repository evidence; do not loop on login, quota or installation. Codex remains accountable for every accepted change.
- Establish repository/release state once at task start. Re-check only when a known external change, failure, destructive action or release boundary makes the earlier snapshot stale; do not repeatedly restart the same audit.
- Codex Pro is the lead and sole releaser; use free Gemini on every release and Claude AI selectively within its USD 30 monthly ceiling. This Claude allowance is not a Cloudflare budget. Do not enable other paid AI services without explicit owner approval.
- Do not send secrets, production data, real user documents, database dumps or PII to external models. The owner authorizes sharing source code, tests, documentation and diffs with the configured review models for AzylGo development.

## Failure-derived operating rules

These rules are mandatory because violating them previously produced long-running loops, duplicate validation and parallel Git histories.

- `origin/main` is the only integration base. Start each slice from its current commit, publish an ordinary descendant with a fast-forward push, and never use `git commit-tree` to manufacture an equivalent parallel history.
- Use this release state machine: `SNAPSHOT → WORK → CANDIDATE → CAPABILITY PREFLIGHT → INTEGRATE → DEPLOY → RECORD → DONE`. A state may be repeated only when its input actually changed.
- Take one state snapshot at the beginning. Do not repeatedly fetch, recount tests, rediscover files or re-audit an unchanged candidate.
- During `WORK`, use focused checks. For one exact candidate SHA, run the complete release gate at most once. A code fix creates a new candidate; documentation of unchanged evidence does not.
- Run read-only external capability and credential preflight before expensive regression. An external access, entitlement or provider outage is not a code failure and does not authorize rebuilding or rerunning the complete suite.
- Launch one production run per candidate SHA. Never run two competing production promotions. The same SHA, external state and failure signature may not trigger the same operation again.
- Classify the first failure before acting: `CODE_FAILURE` returns to `WORK` and requires a new SHA; `EXTERNAL_BLOCKER` waits for a real external-state change and resumes at preflight or the failed job; `POST_MUTATION_FAILURE` performs bounded cleanup or rollback before anything else.
- Production is not an API-contract guessing environment. Capture safe response shape, status and provider error codes once, determine the contract locally, then make one reviewed correction.
- Use one independent review by default. A second independent review is justified only by a concrete high-risk migration, security, privacy or destructive-data concern; elapsed time alone is not a reason.
- Every completed release updates `docs/HANDOFF.md` with the deployed SHA, run, health identity, remaining boundary and exact next start. A future chat reads that record instead of reconstructing the release from logs.

## Required reading for interface work

Before changing UI, UX, product copy, localization, accessibility, visual styling or interaction behavior:

1. Read `AI_DESIGN.md`.
2. Read the relevant files under `docs/design/`.
3. Inspect the current route, nearby components, localized content, `app/globals.css` and all states affected by the change.
4. Use existing brand and product patterns unless the documented rules show that the current pattern is unsafe, inaccessible or unclear.

Do not repeat the design documentation back to the owner. Apply it.

## Product constraints

- AzylGo is an independent digital guide and workspace. It is not a public authority and does not guarantee a legal result.
- Safety, deadlines, privacy, factual accuracy and source freshness outrank conversion and visual polish.
- Explain uncertainty. Distinguish verified facts, user-provided facts, estimates and missing information.
- Show the source and update date for consequential legal or procedural information.
- Ask only for information needed for the current task. Do not put sensitive data in URLs, analytics, logs, demo content or decorative previews.
- Preserve dignity. Never use pity, trauma, fear or manipulative urgency as a design device.

## Implementation defaults

- Work mobile-first and verify the affected flow at 360 px.
- Use semantic tokens and existing components before inventing a new value or variant.
- Use logical CSS properties where direction can change.
- Make every interaction usable with keyboard and visible focus.
- Never communicate status by color alone.
- Define loading, empty, error, blocked and success behavior wherever the operation can reach those states.
- Support long translations, right-to-left direction, text zoom and weak connections.
- Do not add a dependency for a pattern that can be implemented clearly with the existing stack.
- Implement the smallest complete vertical slice. Avoid unrelated redesigns during a narrow feature change.

## Working method

For a new screen or substantial redesign, create a short implementation brief in the working notes or pull request:

- user and context;
- job to be completed;
- primary next action;
- deadline, uncertainty or safety risk;
- information that must be visible before acting;
- chosen component pattern;
- mobile, keyboard and localization behavior;
- required states and validation.

Then implement, review against `docs/design/workflow-and-checklists.md`, and update the design documentation in the same change when a reusable rule changes.

## Validation

Use the smallest relevant validation during implementation. Documentation-only changes do not require an application build. UI code changes require a focused check of the affected flow, keyboard focus, 360 px layout, long text, failure states and any sensitive-data boundary. Run broader repository checks once at a coherent checkpoint rather than repeatedly after every small edit.

Translation validation is fail-fast. User-facing copy uses semantic keys in a declared global, capability-limited or fixed-language catalog. English is the runtime safety fallback and the canonical schema for global UI; it is never a substitute for shipping a required translation. Missing, extra, empty, placeholder-mismatched or copied-English translations block integration and deployment. Rendered JSX, accessible names and input hints must not introduce language literals outside catalogs.

## Source of truth

`AI_DESIGN.md` is the design entrypoint. Detailed rules live in `docs/design/`. Product and legal requirements take precedence, followed by safety and accessibility, these design rules, and then the existing implementation. When implementation and documentation diverge, resolve the divergence or record a deliberate exception; do not silently create a third rule.

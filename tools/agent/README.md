# AzylGo external implementation worker

This directory contains the first bounded implementation-worker contract for AzylGo.
It does not give an external model repository ownership, GitHub access, production
credentials or deployment authority. Codex remains the technical lead, integrator and
only production releaser under `AGENTS.md` and `docs/codex-release-workflow.md`.

## What this runner does

`run-qwen.mjs` accepts a JSON task contract and, by default, performs a dry run. A real
run is permitted only when all of these conditions are true:

- the process is inside an outer disposable container and has
  `AZYLGO_AGENT_ISOLATED=1`;
- the worktree is clean and is on an `agent/`, `worker/` or `agent-worker/` branch;
- `HEAD` exactly equals the task's full `baseSha`;
- Qwen Code is exactly the version pinned in `policy.mjs`;
- the task is `ENG-0` or `ENG-1`; `ENG-2` additionally requires the lead-controlled
  `AZYLGO_AGENT_ALLOW_ENG2=1` switch;
- every allowed write path is narrow and avoids the protected production, security,
  authentication, migration, CI and agent-policy paths;
- wall time, turns, tool calls, file count and diff size are bounded;
- subagents are disabled;
- only fixed, repository-owned validation commands can run after the patch.

The runner never commits, pushes, opens a pull request, merges or deploys. A successful
run produces only a local candidate patch and an ignored report under
`outputs/agent/<task-id>/run.json`.

## Dry run

Copy the example task outside the application worktree, replace `baseSha` with the exact
commit that owns the new worker branch, and narrow the goal and paths.

```bash
cp tools/agent/task.example.json /var/lib/azylgo-agent/tasks/my-task.json
node tools/agent/run-qwen.mjs --task /var/lib/azylgo-agent/tasks/my-task.json
```

A task file should live outside the worktree so the pre-run clean-tree check remains
meaningful.

## Execution environment

The initial worker is Qwen Code in single-shot headless mode. Do not use its daemon,
resume, persistent-goal or agent-team modes. The runner supplies bare startup, structured streaming output, finite turn/tool/time
budgets and a filesystem-only `--core-tools` allowlist. Qwen safe mode is intentionally
not used because Qwen Code 0.21.8 disables the explicit core-tool allowlist in safe mode. Shell,
monitor, web-fetch, web-search, skill and agent tools are explicitly excluded.
It uses `--yolo` only because the entire process must already be contained by an outer
rootless container. `--yolo` is never acceptable directly on the VPS host.

Required variables inside the disposable container:

```text
AZYLGO_AGENT_ISOLATED=1
AZYLGO_AGENT_API_KEY=<disposable key or local-gateway token>
AZYLGO_AGENT_BASE_URL=<OpenAI-compatible HTTPS endpoint or local gateway>
AZYLGO_AGENT_MODEL=<explicit model id>
```

A host-side model gateway is mandatory for live runs. The real prepaid provider
credential stays outside the worker container. The container receives only a non-provider
`local-gateway-*` token and a `host.containers.internal` endpoint. Direct provider keys are
rejected by the runner.

Then execute:

```bash
AZYLGO_AGENT_ISOLATED=1 \
node tools/agent/run-qwen.mjs \
  --task /var/lib/azylgo-agent/tasks/my-task.json \
  --execute
```

The worker child process receives a minimal environment. GitHub, Cloudflare, application,
npm and production-secret variables are not forwarded. Qwen usage statistics are forced
off. The outer container must additionally provide:

- no Docker or Podman socket;
- no SSH agent or host home-directory mount;
- no GitHub or Cloudflare credential mounts;
- no production database, R2 objects, logs or user documents;
- no outbound network except the selected model gateway;
- dropped Linux capabilities, no privilege escalation and finite CPU/RAM/PID limits;
- one writable AzylGo worktree and an isolated disposable home directory.

## Task risk classes

- `ENG-0`: documentation, comments and non-runtime support material.
- `ENG-1`: narrow UI, copy, localization, styles and ordinary regression tests.
- `ENG-2`: ordinary application logic with explicit lead approval and independent review.
- `ENG-3`: authentication, authorization, PII, admin, migrations, storage, dependencies,
  CI, Cloudflare configuration and security boundaries. External models may investigate
  and review, but this runner may not implement them.
- `ENG-4`: production credentials, domains, deployments, destructive actions and real
  data. Codex-only controlled release work.

## Financial boundary

The runner is provider-neutral. Production setup must use one of these payment shapes:

1. fixed-price coding subscription with a known monthly ceiling; or
2. manually purchased prepaid credits with automatic recharge disabled.

Do not attach an unrestricted postpaid account. Do not store a card, billing credential
or provider master key on the VPS. Start with one worker and a small prepaid balance;
add the second write worker only after accepted-patch rate and actual usage are measured.

## Review and release

The expected path is:

```text
Codex task contract
  -> isolated implementation worker
  -> deterministic path/diff/check gate
  -> independent Gemini review through configured Antigravity
  -> Claude review only for difficult architecture/security/privacy work
  -> Codex final review and integration
  -> existing GitHub validation and controlled Cloudflare release
```

A model finding is advice, not authority. A deterministic failure blocks the candidate.
No specification means `DECISION_REQUIRED`, not an invented product rule.

# AI worker foundation for AzylGo

**Status:** proposed foundation, not production-active
**Owner:** Codex technical lead
**Goal:** increase accepted development throughput while reducing lead-model time spent on
mechanical repository work.

## Outcome

AzylGo will use a small controlled AI team rather than an autonomous swarm:

- **Codex** owns architecture, task decomposition, acceptance, integration, merge,
  production deployment and rollback.
- **Gemini through the configured Antigravity CLI** performs a focused investigation at
  the start of a release and an independent regression review of a coherent patch.
- **Qwen Code** is the initial external implementation shell for narrow, bounded tasks.
  The underlying coding model and OpenAI-compatible endpoint remain replaceable.
- **Claude** is reserved for difficult architecture, authentication, authorization,
  privacy, migration and final high-risk review within the existing monthly ceiling.
- **Repository checks** decide objective pass/fail conditions; no model may waive them.

The target is not to make one model think ten times faster. The target is to let Codex
prepare and review work while one or two inexpensive workers perform independent
mechanical implementation and tests in parallel.

## What can produce a tenfold gain

A tenfold gain is plausible only for batches of independent, well-specified work such as:

- localization parity and copy corrections;
- focused regression tests;
- small UI consistency and accessibility repairs;
- documentation and release evidence;
- repetitive narrow refactors;
- investigation of build/test failures.

The expected whole-release improvement starts lower because architecture, authorization,
migrations and production remain deliberately sequential. We measure the result instead
of claiming it:

- accepted tasks per hour of Codex review;
- first-pass deterministic-check rate;
- percentage of worker patches accepted with no or one correction;
- regression and rollback rate;
- model cost per accepted patch;
- elapsed time from task contract to reviewed candidate.

Add a second write worker only after the first worker reaches a stable acceptance rate.
Parallel work must use non-overlapping paths and separate worktrees. Heavy full builds use
one shared semaphore so two workers do not waste CPU repeating the same build.

## Source of truth

The repository remains the durable memory of the project. A worker receives an exact
base SHA, a narrow task contract and only the relevant trusted files. It does not receive
a generic instruction to make the product “better”.

The authority order remains:

1. product and legal requirements;
2. safety, privacy and accessibility boundaries;
3. `AGENTS.md` and `docs/codex-release-workflow.md`;
4. `AI_DESIGN.md`, the relevant `docs/design/` files and durable decisions;
5. the task contract;
6. the existing implementation as evidence, not as permission to invent a third rule.

When the source of truth does not decide a consequential question, the worker must return
`DECISION_REQUIRED`. Codex either resolves the question from existing requirements or
records a durable decision before implementation continues.

## Task contract

Every external implementation has a versioned JSON contract containing:

- exact full `baseSha`;
- engineering risk class;
- one concrete goal;
- explicit allowed write paths;
- required trusted reads;
- fixed check identifiers, never arbitrary shell commands;
- maximum files, changed lines, wall time, tool calls and turns.

The runner refuses path traversal, broad glob syntax, duplicate entries, protected paths,
stale base SHAs, dirty worktrees, `main`, unbounded runs and unknown checks. After the
model exits, the runner independently recomputes changed paths and diff size before any
check runs.

## Risk routing

Use engineering risk classes that do not conflict with AzylGo product-review levels:

| Class | Typical scope | External implementation |
| --- | --- | --- |
| `ENG-0` | documentation and non-runtime material | allowed |
| `ENG-1` | narrow UI, localization, copy, styles and ordinary tests | allowed |
| `ENG-2` | ordinary application logic | explicit Codex opt-in plus independent review |
| `ENG-3` | auth, permissions, PII, admin, schema/migrations, storage, dependencies, CI, Cloudflare and security boundaries | investigation/review only |
| `ENG-4` | production credentials, domains, deployments, destructive actions and real data | Codex only |

The initial rollout permits `ENG-0` and `ENG-1`. `ENG-2` exists in the schema but requires
a lead-controlled environment switch. The runner rejects `ENG-3` and `ENG-4` writes.

## Protected paths

The first policy protects the agent system itself and the areas where a small edit can
change trust, production or cost. This includes:

- GitHub workflows and repository instructions;
- package manifests and dependency lock;
- Cloudflare configuration and deployment/verification scripts;
- database code and migrations;
- Worker and processing-container code;
- authentication, admin and portal-authentication boundaries;
- the agent policy and its acceptance test;
- environment and secret-file names.

Codex may change these paths through the normal reviewed development process. The external
implementation runner cannot.

## Execution boundary

Qwen Code runs in single-shot headless mode inside an outer disposable rootless container.
It is pinned to a reviewed version and launched with:

- safe mode, which disables hooks, extensions, skills, MCP and project memory;
- auto-edit approval rather than YOLO;
- an explicit deny list that leaves only read, search, list and edit tools;
- a runtime check of the emitted initialization tool surface before any edit is accepted;
- streaming structured output and finite wall-time, turn and tool-call budgets.

`write_file` is deliberately unavailable in the initial rollout. Tasks may edit only
files that already exist in the disposable clone; new-file support requires a separate
reviewed host-side placeholder contract.

Do not use daemon, persistent goal, resume, agent-team or computer-use modes in the first
version. They complicate provenance and can bypass per-run budgets.

The container receives one writable worktree and a disposable home. It receives no host
home, Docker socket, SSH agent, GitHub token, Cloudflare token, application secrets,
production resources, user files or production logs. Outbound traffic is restricted to
the selected model gateway.

Live runs must use a host-side gateway that holds the real provider credential. The
worker receives only a non-provider local token and a `host.containers.internal` endpoint.
A real provider key must never enter the worker container, even when prepaid or limited.

## Financial boundary

No unrestricted pay-as-you-go billing is allowed for implementation workers.

Use either:

- a fixed-price coding plan with a known monthly ceiling; or
- manually purchased prepaid credits with auto-recharge disabled.

The VPS stores no payment method. Provider master credentials do not enter the repository
or worker container. The initial deployment uses one worker, a small prepaid balance and
local run limits. A second worker is enabled only after several days of measured accepted
throughput.

## Review pipeline

```text
owner goal
  -> Codex scopes one task and exact base SHA
  -> Gemini/Antigravity investigates affected contracts and test targets
  -> Qwen worker edits one isolated worktree
  -> path, diff and fixed-check gate
  -> Gemini independently reviews the resulting diff
  -> Claude reviews only when risk justifies it
  -> Codex accepts, corrects or rejects the candidate
  -> Codex creates/updates the GitHub pull request
  -> existing release validation
  -> Codex-controlled production deployment and smoke/rollback checks
```

The independent reviewer receives the task, trusted contracts, clean diff and check
results. It should not receive the implementation worker's private rationale. Findings
must identify a file, violated rule or reproducible failure scenario. Stylistic preference
without a project rule does not block a release.

## Rollout

### Stage 0 — foundation

Merge only the policy, runner, tests and operating documentation. No provider key, VPS,
billing change or production behavior is part of this stage.

### Stage 1 — shadow work

Run one worker on several historical or low-risk real tasks. Nothing is pushed by the
worker. Codex records acceptance, corrections, elapsed time and usage.

### Stage 2 — one live low-risk worker

Allow real `ENG-0/1` candidate patches in an isolated worktree. Gemini reviews every
coherent patch. Codex remains the only GitHub writer and releaser.

### Stage 3 — two non-overlapping workers

Enable two simultaneous tasks only when the orchestrator proves their allowed paths do
not overlap. Keep one full-build queue.

### Stage 4 — selected `ENG-2`

Enable per task only after stable measurements. Keep `ENG-3/4` outside external write
scope.

## Current operational gap

This repository foundation can be reviewed and merged without spending money. Activating
the worker still requires two one-time operational actions outside GitHub:

1. provision the chosen VPS or equivalent isolated host;
2. manually create a fixed-price or prepaid model credential with automatic recharge off.

Those actions must not be simulated or claimed as complete until the infrastructure and
billing accounts actually exist. Once available, the runner can be installed without
changing AzylGo application code or production credentials.

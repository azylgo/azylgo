# Agent worker host

This directory is the deployable host-side scaffold for the bounded AzylGo implementation
worker. It is intentionally separate from the Cloudflare application and carries no
production binding or deployment credential.

## Initial host shape

Start with one ordinary CPU server:

- 8 shared vCPU;
- 16 GB RAM;
- roughly 100 GB or more of SSD storage;
- current Debian or Ubuntu;
- rootless Podman;
- no GPU.

A 4 vCPU / 8 GB host can run one worker, but the larger shape leaves room for a second
worktree and avoids making Node/Vinext checks compete with the agent process. Run one
write worker first. Enable a second only after measured acceptance and cost are stable.
Use one host-level lock for full builds.

## Host account

Create a dedicated unprivileged account, for example `azylgo-agent`. It owns only:

```text
/srv/azylgo-agent/repository
/srv/azylgo-agent/worktrees
/srv/azylgo-agent/tasks
/srv/azylgo-agent/provider
/srv/azylgo-agent/logs
```

Do not add the account to `sudo`, `docker` or privileged groups. Do not forward an SSH
agent into worker containers. Do not put Cloudflare credentials, application secrets or
payment data in this account.

The host-side orchestrator may fetch source using a repository-scoped read credential.
The model container must never receive that credential. In the first rollout, Codex—not
the worker—publishes accepted patches to GitHub.

## Build the pinned image

From a reviewed AzylGo checkout:

```bash
podman build \
  --file ops/agent-worker/Containerfile \
  --tag localhost/azylgo-qwen-worker:0.21.8 \
  .
```

The image installs an exact Qwen Code release. Record the resulting image digest on the
host and run with `--pull=never`; do not silently update the coding agent between tasks.
Rebuild only through a reviewed version-change task.

## Prepare one task

Create a branch and worktree from the exact reviewed SHA:

```bash
BASE_SHA="$(git rev-parse origin/main)"
git worktree add \
  "/srv/azylgo-agent/worktrees/example" \
  -b "worker/example" \
  "${BASE_SHA}"
```

Dependency installation is an orchestrator step, not a model decision:

```bash
(
  cd /srv/azylgo-agent/worktrees/example
  npm ci --no-audit --no-fund
)
```

Copy `tools/agent/task.example.json` to `/srv/azylgo-agent/tasks/example.json`, replace
its placeholder SHA with `BASE_SHA`, set one goal, narrow its paths and choose fixed
checks. Keep the task outside the worktree.

## Provider file

Create a host-only file such as `/srv/azylgo-agent/provider/worker.env`:

```text
AZYLGO_AGENT_API_KEY=local-gateway-azylgo-worker
AZYLGO_AGENT_BASE_URL=http://host.containers.internal:8787/v1
AZYLGO_AGENT_MODEL=explicit-coding-model-id
AZYLGO_QWEN_VERSION=0.21.8
```

Then:

```bash
chmod 600 /srv/azylgo-agent/provider/worker.env
```

The launcher rejects unexpected environment keys, direct provider credentials and
external provider URLs. A root-managed local gateway keeps the real provider credential
outside the worker account and container. The local token above is not a provider secret.

Never use an unrestricted postpaid key. Never store a card or billing credential on this
server.

## Run

Use Bash explicitly because executable mode may not survive every archive/export path:

```bash
bash ops/agent-worker/run-container.sh \
  /srv/azylgo-agent/worktrees/example \
  /srv/azylgo-agent/tasks/example.json \
  /srv/azylgo-agent/provider/worker.env
```

The launcher uses a read-only root filesystem, dropped capabilities, no privilege
escalation, private IPC, finite memory/CPU/PID/file limits, disposable home and temporary
filesystems, one writable worktree, one read-only task and no container-engine socket.
The runner independently validates the branch, exact base SHA, write scope and diff after
the model exits.

The bootstrap network uses rootless slirp with host-loopback access enabled. The launcher
pins `host.containers.internal` to `10.0.2.2`, the slirp host-loopback address, because the
default hostname can otherwise resolve to the server's public IPv4 address. The gateway
itself listens only on `127.0.0.1:8787`; no model-gateway port is exposed by the host
firewall. Before real user data exists, replace the bootstrap network with a named network
and an explicit egress policy that can reach only the local gateway and approved package
mirrors. The worker still must not receive real user documents, database exports or
production logs.

## Review and cleanup

A successful task leaves an uncommitted local candidate and a report in the ignored
`outputs/agent/<task-id>/run.json` directory. Inspect:

```bash
cd /srv/azylgo-agent/worktrees/example
git status --short
git diff --stat "${BASE_SHA}"
git diff "${BASE_SHA}"
```

Then give the clean diff and task contract to Gemini through the configured Antigravity
review path. Codex accepts, corrects or rejects the patch. The worker does not push,
merge or deploy.

After acceptance or rejection:

```bash
git worktree remove --force /srv/azylgo-agent/worktrees/example
git branch -D worker/example
rm -f /srv/azylgo-agent/tasks/example.json
```

Delete disposable home and run outputs according to the host retention policy. Keep only
what is needed for the pull-request evidence: task ID, base SHA, changed paths, checks,
model ID, usage and acceptance result. Do not retain prompts containing future real user
data because such data must never be sent to the worker in the first place.

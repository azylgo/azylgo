import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { QWEN_CODE_VERSION, validateTask } from "../tools/agent/policy.mjs";

const containerfileUrl = new URL("../ops/agent-worker/Containerfile", import.meta.url);
const launcherUrl = new URL("../ops/agent-worker/run-container.sh", import.meta.url);
const exampleTaskUrl = new URL("../tools/agent/task.example.json", import.meta.url);

test("worker image pins Qwen Code, disables telemetry and drops to an unprivileged account", async () => {
  const source = await readFile(containerfileUrl, "utf8");
  assert.match(source, new RegExp(`ARG QWEN_CODE_VERSION=${QWEN_CODE_VERSION.replaceAll(".", "\\.")}`));
  assert.match(source, /npm install --global --omit=dev "@qwen-code\/qwen-code@\$\{QWEN_CODE_VERSION\}"/);
  assert.match(source, /USER 10001:10001/);
  assert.match(source, /QWEN_USAGE_STATISTICS_ENABLED=false/);
  assert.doesNotMatch(source, /QWEN_CODE_SAFE_MODE/);
  assert.match(source, /QWEN_CODE_UNATTENDED_RETRY=0/);
  assert.match(source, /GIT_OPTIONAL_LOCKS=0/);
  assert.doesNotMatch(source, /COPY\s+\.\s+/);
});

test("host launcher applies trusted preflight, finite resources and independent postflight", async () => {
  const source = await readFile(launcherUrl, "utf8");
  for (const required of [
    "--read-only",
    "--cap-drop=all",
    "--security-opt=no-new-privileges",
    "--pids-limit=256",
    "--memory=\"${MEMORY}\"",
    "--cpus=\"${CPUS}\"",
    "--ipc=private",
    "--add-host=host.containers.internal:10.0.2.2",
    "--pull=never",
    "--log-driver=none",
    "--tmpfs /home/agent:rw,nosuid,nodev,size=256m,mode=1777",
    "--env-file \"${ENV_FILE}\"",
    "--volume \"${WORKTREE}/.git:/workspace/.git:ro\"",
  ]) {
    assert.ok(source.includes(required), `missing launcher boundary: ${required}`);
  }
  assert.match(source, /MEMORY="\$\{AZYLGO_AGENT_MEMORY:-2g\}"/);
  assert.match(source, /CPUS="\$\{AZYLGO_AGENT_CPUS:-1\.5\}"/);
  assert.doesNotMatch(source, /--tmpfs \/home\/agent[^\n]*(?:uid|gid)=/);
  assert.match(source, /8#\$\{ENV_MODE\} & 077/);
  assert.match(source, /local-gateway-/);
  assert.match(source, /host\.containers\.internal/);
  assert.match(source, /flock -n 9/);
  assert.match(source, /timeout --foreground --signal=TERM --kill-after=20s/);
  assert.match(source, /host-guard\.mjs[\s\S]*--mode preflight/);
  assert.match(source, /host-guard\.mjs[\s\S]*--mode postflight/);
  assert.match(source, /must be a standalone clone with a real \.git directory/);
  assert.match(source, /must have no Git remotes|host-guard/);
  assert.doesNotMatch(source, /exec podman run/);
  assert.doesNotMatch(source, /docker\.sock|podman\.sock|GITHUB_TOKEN|CLOUDFLARE_API_TOKEN/);
});

test("example task is a valid low-risk dry-run contract with mandatory project reads", async () => {
  const raw = JSON.parse(await readFile(exampleTaskUrl, "utf8"));
  const task = validateTask(raw);
  assert.equal(task.risk, "ENG-0");
  assert.equal(task.baseSha, "0000000000000000000000000000000000000000");
  assert.deepEqual(task.requiredReads, ["AGENTS.md", "docs/codex-release-workflow.md"]);
  assert.equal(task.limits.maxFiles, 1);
  assert.equal(task.limits.maxChangedBytes, 100_000);
});

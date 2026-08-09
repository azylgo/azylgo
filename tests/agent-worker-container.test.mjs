import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { QWEN_CODE_VERSION, validateTask } from "../tools/agent/policy.mjs";

test("worker image pins Qwen Code and drops to an unprivileged account", async () => {
  const containerfile = await readFile(
    new URL("../ops/agent-worker/Containerfile", import.meta.url),
    "utf8",
  );
  assert.match(containerfile, new RegExp(`ARG QWEN_CODE_VERSION=${QWEN_CODE_VERSION.replaceAll(".", "\\.")}`));
  assert.match(containerfile, /@qwen-code\/qwen-code@\$\{QWEN_CODE_VERSION\}/);
  assert.doesNotMatch(containerfile, /@latest|:latest/);
  assert.match(containerfile, /USER 10001:10001/);
  assert.match(containerfile, /QWEN_USAGE_STATISTICS_ENABLED=false/);
  assert.doesNotMatch(containerfile, /GITHUB_TOKEN|GH_TOKEN|CLOUDFLARE_API_TOKEN|BETTER_AUTH_SECRET/);
});

test("host launcher applies outer-container isolation and finite resources", async () => {
  const launcher = await readFile(
    new URL("../ops/agent-worker/run-container.sh", import.meta.url),
    "utf8",
  );
  for (const required of [
    "--read-only",
    "--pull=never",
    "--cap-drop=all",
    "--security-opt=no-new-privileges",
    "--pids-limit=256",
    "--memory=",
    "--cpus=",
    "--ipc=private",
    "--log-driver=none",
    "--env-file",
    "AZYLGO_AGENT_ISOLATED=1",
  ]) {
    assert.match(launcher, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(launcher, /8#\$\{ENV_MODE\} & 077/);
  assert.doesNotMatch(launcher, /docker\.sock|podman\.sock|--privileged|--network=host/);
  assert.doesNotMatch(launcher, /GITHUB_TOKEN|GH_TOKEN|CLOUDFLARE_API_TOKEN|BETTER_AUTH_SECRET/);
});

test("example task is a valid low-risk dry-run contract with mandatory project reads", async () => {
  const example = JSON.parse(await readFile(
    new URL("../tools/agent/task.example.json", import.meta.url),
    "utf8",
  ));
  const task = validateTask(example);
  assert.equal(task.risk, "ENG-0");
  assert.ok(task.requiredReads.includes("AGENTS.md"));
  assert.ok(task.requiredReads.includes("docs/codex-release-workflow.md"));
  assert.equal(task.allowedPaths.length, 1);
});

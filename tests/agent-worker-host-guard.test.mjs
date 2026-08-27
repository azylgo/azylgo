import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { AgentPolicyError } from "../tools/agent/policy.mjs";
import { postflight, preflight } from "../tools/agent/host-guard.mjs";

function git(repo, ...args) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: "C.UTF-8",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  }).trim();
}

async function fixture(overrides = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "azylgo-agent-guard-"));
  const repo = path.join(root, "repo");
  const taskPath = path.join(root, "task.json");
  await mkdir(path.join(repo, "docs"), { recursive: true });
  await writeFile(path.join(repo, "AGENTS.md"), "Codex owns release.\n");
  await writeFile(path.join(repo, "docs", "codex-release-workflow.md"), "External workers never deploy.\n");
  await writeFile(path.join(repo, "docs", "working-example.md"), "before\n");

  git(repo, "init", "-b", "worker/example");
  git(repo, "config", "user.name", "Agent Guard Test");
  git(repo, "config", "user.email", "agent-guard@example.invalid");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "fixture");
  const baseSha = git(repo, "rev-parse", "HEAD");

  const taskValue = {
    version: 1,
    id: "example-doc-fix",
    risk: "ENG-0",
    baseSha,
    goal: "Update one explicitly scoped working note without changing application behavior.",
    allowedPaths: ["docs/working-example.md"],
    requiredReads: ["AGENTS.md", "docs/codex-release-workflow.md"],
    checks: ["diff-check", "agent-policy-tests"],
    limits: {
      maxFiles: 1,
      maxDiffLines: 120,
      maxChangedBytes: 4_096,
      maxWallSeconds: 300,
      maxToolCalls: 20,
      maxTurns: 12,
    },
    ...overrides,
  };
  await writeFile(taskPath, `${JSON.stringify(taskValue, null, 2)}\n`);
  return { root, repo, taskPath, baseSha };
}

test("trusted host preflight accepts a clean standalone no-remote clone", async (t) => {
  const value = await fixture();
  t.after(() => rm(value.root, { recursive: true, force: true }));
  const result = await preflight(value.repo, value.taskPath, {});
  assert.equal(result.status, "preflight-ok");
  assert.equal(result.baseSha, value.baseSha);
  assert.equal(result.requiredReads.length, 2);
});

test("trusted host postflight accepts one regular in-scope text change", async (t) => {
  const value = await fixture();
  t.after(() => rm(value.root, { recursive: true, force: true }));
  await preflight(value.repo, value.taskPath, {});
  await writeFile(path.join(value.repo, "docs", "working-example.md"), "after\n");
  const result = await postflight(value.repo, value.taskPath, {});
  assert.equal(result.status, "postflight-ok");
  assert.deepEqual(result.changedPaths, ["docs/working-example.md"]);
  assert.ok(result.changedBytes > 0);
});

test("trusted host postflight detects deletions even when another allowed file changed", async (t) => {
  const value = await fixture();
  t.after(() => rm(value.root, { recursive: true, force: true }));
  await writeFile(path.join(value.repo, "docs", "working-example.md"), "after\n");
  await rm(path.join(value.repo, "AGENTS.md"));
  await assert.rejects(
    () => postflight(value.repo, value.taskPath, {}),
    /may not delete files: AGENTS\.md/,
  );
});

test("trusted host postflight rejects symlinks", async (t) => {
  const symlinkFixture = await fixture();
  t.after(() => rm(symlinkFixture.root, { recursive: true, force: true }));
  await rm(path.join(symlinkFixture.repo, "docs", "working-example.md"));
  try {
    await symlink("AGENTS.md", path.join(symlinkFixture.repo, "docs", "working-example.md"));
  } catch (error) {
    if (error?.code === "EPERM") {
      t.skip("test environment does not permit creating symlinks");
      return;
    }
    throw error;
  }
  await assert.rejects(
    () => postflight(symlinkFixture.repo, symlinkFixture.taskPath, {}),
    /regular non-symlink file|may not delete files, change file modes or create symlinks/,
  );
});

test("trusted host postflight rejects oversized files", async (t) => {
  const largeFixture = await fixture({
    limits: {
      maxFiles: 1,
      maxDiffLines: 120,
      maxChangedBytes: 1_024,
      maxWallSeconds: 300,
      maxToolCalls: 20,
      maxTurns: 12,
    },
  });
  t.after(() => rm(largeFixture.root, { recursive: true, force: true }));
  await writeFile(path.join(largeFixture.repo, "docs", "working-example.md"), "x".repeat(2_048));
  await assert.rejects(
    () => postflight(largeFixture.repo, largeFixture.taskPath, {}),
    /task limit is 1024/,
  );
});

test("trusted host preflight rejects worktrees, remotes and sensitive contract paths", async (t) => {
  const value = await fixture();
  t.after(() => rm(value.root, { recursive: true, force: true }));
  git(value.repo, "remote", "add", "origin", "https://example.invalid/repo.git");
  await assert.rejects(() => preflight(value.repo, value.taskPath, {}), /must have no Git remotes/);

  const sensitive = await fixture({ requiredReads: [".env.local"] });
  t.after(() => rm(sensitive.root, { recursive: true, force: true }));
  await assert.rejects(
    () => preflight(sensitive.repo, sensitive.taskPath, {}),
    AgentPolicyError,
  );
});

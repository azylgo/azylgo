#!/usr/bin/env node

import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  AgentPolicyError,
  MAX_CONTRACT_FILE_BYTES,
  MAX_CONTRACT_TOTAL_BYTES,
  assertChangedByteLimit,
  assertChangedPaths,
  assertDiffLineLimit,
  normalizeRepoPath,
  validateTask,
} from "./policy.mjs";

function usage() {
  return `Usage:
  node tools/agent/host-guard.mjs --mode preflight --repo /absolute/repo --task /absolute/task.json
  node tools/agent/host-guard.mjs --mode postflight --repo /absolute/repo --task /absolute/task.json

Run this script from the reviewed control checkout, never from the disposable worker clone.`;
}

function parseArguments(argv) {
  const options = { mode: "", repoPath: "", taskPath: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--mode") {
      options.mode = argv[index + 1] ?? "";
      index += 1;
    } else if (value === "--repo") {
      options.repoPath = argv[index + 1] ?? "";
      index += 1;
    } else if (value === "--task") {
      options.taskPath = argv[index + 1] ?? "";
      index += 1;
    } else if (value === "--help" || value === "-h") {
      options.help = true;
    } else {
      throw new AgentPolicyError(`Unknown argument: ${value}`);
    }
  }
  if (options.help) return options;
  if (!new Set(["preflight", "postflight"]).has(options.mode)) {
    throw new AgentPolicyError("--mode must be preflight or postflight.");
  }
  if (!options.repoPath || !options.taskPath) {
    throw new AgentPolicyError("--repo and --task are required.");
  }
  return options;
}

function minimalGitEnvironment(source = process.env) {
  const env = {
    PATH: source.PATH || "/usr/bin:/bin",
    HOME: source.HOME || "/tmp",
    LANG: source.LANG || "C.UTF-8",
    LC_ALL: source.LC_ALL || source.LANG || "C.UTF-8",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  };
  return env;
}

function run(command, args, { cwd, allowFailure = false, input } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: minimalGitEnvironment(),
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw new AgentPolicyError(`${command} failed to start: ${result.error.message}`);
  if (!allowFailure && result.status !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
    throw new AgentPolicyError(`${command} ${args.join(" ")} failed${detail ? `: ${detail}` : "."}`);
  }
  return {
    status: result.status ?? 1,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
  };
}

function git(repoRoot, args, options = {}) {
  return run("git", [
    "-c", "core.hooksPath=/dev/null",
    "-c", "core.fsmonitor=false",
    ...args,
  ], { cwd: repoRoot, ...options });
}

function parseNullList(value) {
  return value.split("\u0000").filter(Boolean);
}

function isInside(parentPath, candidatePath) {
  const relative = path.relative(parentPath, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function resolveNonSymlinkPath(inputPath, expectedType, label) {
  const absolutePath = path.resolve(inputPath);
  const stat = await lstat(absolutePath).catch(() => null);
  const typeMatches = expectedType === "directory" ? stat?.isDirectory() : stat?.isFile();
  if (!typeMatches || stat.isSymbolicLink()) {
    throw new AgentPolicyError(`${label} must be a regular non-symlink ${expectedType}.`);
  }
  return realpath(absolutePath);
}

async function readTask(taskPath, allowEng2) {
  const stat = await lstat(taskPath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) {
    throw new AgentPolicyError("Task contract must be a regular non-symlink file.");
  }
  let parsed;
  try {
    parsed = JSON.parse(await readFile(taskPath, "utf8"));
  } catch (error) {
    throw new AgentPolicyError(`Cannot read task JSON: ${error.message}`);
  }
  return validateTask(parsed, { allowEng2 });
}

async function assertRepositoryIdentity(repoRoot, task, { requireClean }) {
  const gitPath = path.join(repoRoot, ".git");
  const gitStat = await lstat(gitPath).catch(() => null);
  if (!gitStat?.isDirectory() || gitStat.isSymbolicLink()) {
    throw new AgentPolicyError("Worker repository must be a standalone clone with a real .git directory.");
  }

  const topLevel = await realpath(git(repoRoot, ["rev-parse", "--show-toplevel"]).stdout.trim());
  if (topLevel !== repoRoot) throw new AgentPolicyError("Worker repository root does not match Git top-level.");

  const branch = git(repoRoot, ["branch", "--show-current"]).stdout.trim();
  if (!branch || ["main", "master"].includes(branch) || !/^(agent|worker|agent-worker)\//.test(branch)) {
    throw new AgentPolicyError("Worker repository must use a named agent/ or worker/ branch, never main.");
  }

  const head = git(repoRoot, ["rev-parse", "HEAD"]).stdout.trim().toLowerCase();
  if (head !== task.baseSha) {
    throw new AgentPolicyError(`Worker HEAD ${head} does not match task base SHA ${task.baseSha}.`);
  }

  const remotes = git(repoRoot, ["remote"]).stdout.trim();
  if (remotes) throw new AgentPolicyError("Disposable worker repository must have no Git remotes.");

  if (requireClean) {
    const status = git(repoRoot, ["status", "--porcelain=v1", "--untracked-files=all"]).stdout.trim();
    if (status) throw new AgentPolicyError("Preflight requires a clean disposable worker repository.");
  }

  return { branch, head };
}

async function assertTrustedContracts(repoRoot, task) {
  let totalBytes = 0;
  const contracts = [];

  for (const relativePath of task.requiredReads) {
    const normalized = normalizeRepoPath(relativePath, "required read");
    const tracked = git(repoRoot, ["ls-files", "--error-unmatch", "--", normalized], {
      allowFailure: true,
    });
    if (tracked.status !== 0) {
      throw new AgentPolicyError(`Required read must be tracked at the task base SHA: ${normalized}`);
    }

    const absolutePath = path.resolve(repoRoot, normalized);
    const stat = await lstat(absolutePath).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink()) {
      throw new AgentPolicyError(`Required read must be a regular non-symlink file: ${normalized}`);
    }
    const resolvedPath = await realpath(absolutePath);
    if (!isInside(repoRoot, resolvedPath)) {
      throw new AgentPolicyError(`Required read escapes the repository: ${normalized}`);
    }
    if (stat.size > MAX_CONTRACT_FILE_BYTES) {
      throw new AgentPolicyError(`Required read is too large: ${normalized}`);
    }
    totalBytes += stat.size;
    if (totalBytes > MAX_CONTRACT_TOTAL_BYTES) {
      throw new AgentPolicyError("Required reads exceed the total trusted-context budget.");
    }
    contracts.push({ path: normalized, bytes: stat.size });
  }

  return { contracts, totalBytes };
}

function collectChangedPaths(repoRoot, baseSha) {
  const tracked = parseNullList(git(repoRoot, [
    "diff",
    "--no-ext-diff",
    "--no-renames",
    "--name-only",
    "-z",
    baseSha,
    "--",
  ]).stdout);
  const untracked = parseNullList(git(repoRoot, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]).stdout);
  return {
    changedPaths: [...new Set([...tracked, ...untracked])],
    untrackedPaths: new Set(untracked),
  };
}

function collectDeletedPaths(repoRoot, baseSha) {
  return parseNullList(git(repoRoot, [
    "diff",
    "--no-ext-diff",
    "--no-renames",
    "--diff-filter=D",
    "--name-only",
    "-z",
    baseSha,
    "--",
  ]).stdout);
}

async function inspectChangedFiles(repoRoot, changedPaths) {
  let changedBytes = 0;
  const files = [];

  for (const relativePath of changedPaths) {
    const normalized = normalizeRepoPath(relativePath, "changed path");
    const absolutePath = path.resolve(repoRoot, normalized);
    const stat = await lstat(absolutePath).catch(() => null);
    if (!stat) throw new AgentPolicyError(`Changed path disappeared during verification: ${normalized}`);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new AgentPolicyError(`Changed path must be a regular non-symlink file: ${normalized}`);
    }
    const resolvedPath = await realpath(absolutePath);
    if (!isInside(repoRoot, resolvedPath)) {
      throw new AgentPolicyError(`Changed path escapes the repository: ${normalized}`);
    }
    if (stat.nlink !== 1) {
      throw new AgentPolicyError(`Changed path must not be a hard link: ${normalized}`);
    }
    if ((stat.mode & 0o111) !== 0) {
      throw new AgentPolicyError(`External worker may not create or modify executable files: ${normalized}`);
    }
    changedBytes += stat.size;
    files.push({ path: normalized, bytes: stat.size });
  }

  return { files, changedBytes };
}

async function countChangedLines(repoRoot, baseSha, untrackedPaths) {
  const numstat = git(repoRoot, [
    "diff",
    "--no-ext-diff",
    "--no-renames",
    "--numstat",
    baseSha,
    "--",
  ]).stdout;
  let total = 0;
  for (const line of numstat.split("\n").filter(Boolean)) {
    const [added, deleted] = line.split("\t");
    if (added === "-" || deleted === "-") return Number.MAX_SAFE_INTEGER;
    total += Number.parseInt(added, 10) + Number.parseInt(deleted, 10);
  }

  for (const relativePath of untrackedPaths) {
    const content = await readFile(path.join(repoRoot, relativePath));
    if (content.includes(0)) return Number.MAX_SAFE_INTEGER;
    total += content.length === 0 ? 0 : content.toString("utf8").split("\n").length;
  }
  return total;
}

function assertNoModeChanges(repoRoot, baseSha) {
  const summary = git(repoRoot, [
    "diff",
    "--no-ext-diff",
    "--no-renames",
    "--summary",
    baseSha,
    "--",
  ]).stdout;
  if (/mode change|create mode 100755|create mode 120000|delete mode/i.test(summary)) {
    throw new AgentPolicyError("External worker patch may not delete files, change file modes or create symlinks.");
  }
}

export async function preflight(repoPath, taskPath, sourceEnv = process.env) {
  const repoRoot = await resolveNonSymlinkPath(repoPath, "directory", "Worker repository");
  const resolvedTaskPath = await resolveNonSymlinkPath(taskPath, "file", "Task contract");
  if (isInside(repoRoot, resolvedTaskPath)) {
    throw new AgentPolicyError("Task contract must live outside the disposable worker repository.");
  }
  const task = await readTask(resolvedTaskPath, sourceEnv.AZYLGO_AGENT_ALLOW_ENG2 === "1");
  const repository = await assertRepositoryIdentity(repoRoot, task, { requireClean: true });
  const context = await assertTrustedContracts(repoRoot, task);

  return {
    status: "preflight-ok",
    taskId: task.id,
    risk: task.risk,
    baseSha: task.baseSha,
    branch: repository.branch,
    requiredReads: context.contracts,
    trustedContextBytes: context.totalBytes,
    limits: task.limits,
  };
}

export async function postflight(repoPath, taskPath, sourceEnv = process.env) {
  const repoRoot = await resolveNonSymlinkPath(repoPath, "directory", "Worker repository");
  const resolvedTaskPath = await resolveNonSymlinkPath(taskPath, "file", "Task contract");
  if (isInside(repoRoot, resolvedTaskPath)) {
    throw new AgentPolicyError("Task contract must live outside the disposable worker repository.");
  }
  const task = await readTask(resolvedTaskPath, sourceEnv.AZYLGO_AGENT_ALLOW_ENG2 === "1");
  const repository = await assertRepositoryIdentity(repoRoot, task, { requireClean: false });

  const deletedPaths = collectDeletedPaths(repoRoot, task.baseSha);
  if (deletedPaths.length > 0) {
    throw new AgentPolicyError(`External worker may not delete files: ${deletedPaths.join(", ")}`);
  }
  assertNoModeChanges(repoRoot, task.baseSha);

  const { changedPaths, untrackedPaths } = collectChangedPaths(repoRoot, task.baseSha);
  if (changedPaths.length === 0) throw new AgentPolicyError("Worker completed without a candidate patch.");
  const acceptedPaths = assertChangedPaths(task, changedPaths);
  const inspection = await inspectChangedFiles(repoRoot, acceptedPaths);
  const changedBytes = assertChangedByteLimit(task, inspection.changedBytes);
  const changedLines = assertDiffLineLimit(
    task,
    await countChangedLines(repoRoot, task.baseSha, untrackedPaths),
  );

  return {
    status: "postflight-ok",
    taskId: task.id,
    risk: task.risk,
    baseSha: task.baseSha,
    branch: repository.branch,
    changedPaths: acceptedPaths,
    changedLines,
    changedBytes,
    files: inspection.files,
    checksExpected: task.checks,
  };
}

export async function main(argv = process.argv.slice(2), sourceEnv = process.env) {
  const options = parseArguments(argv);
  if (options.help) {
    console.log(usage());
    return;
  }
  const result = options.mode === "preflight"
    ? await preflight(options.repoPath, options.taskPath, sourceEnv)
    : await postflight(options.repoPath, options.taskPath, sourceEnv);
  console.log(JSON.stringify(result, null, 2));
}

const invokedUrl = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === invokedUrl) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ status: "failed", error: message }));
    process.exitCode = error instanceof AgentPolicyError ? 2 : 1;
  });
}

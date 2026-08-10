import assert from "node:assert/strict";
import test from "node:test";
import {
  AgentPolicyError,
  QWEN_CODE_VERSION,
  assertChangedByteLimit,
  assertChangedPaths,
  assertDiffLineLimit,
  buildChildEnvironment,
  buildQwenArgs,
  isProtectedPath,
  isSensitiveContextPath,
  selectorMatchesPath,
  selectorsOverlap,
  validateTask,
} from "../tools/agent/policy.mjs";
import { buildPrompt } from "../tools/agent/run-qwen.mjs";

const BASE_SHA = "0123456789abcdef0123456789abcdef01234567";

function task(overrides = {}) {
  return {
    version: 1,
    id: "landing-copy-fix",
    risk: "ENG-1",
    baseSha: BASE_SHA,
    goal: "Correct one localized landing-page message without changing product behavior.",
    allowedPaths: ["app/content/landing-r1.ts", "tests/landing-r1-locale.test.mjs"],
    requiredReads: [
      "AGENTS.md",
      "docs/codex-release-workflow.md",
      "AI_DESIGN.md",
      "docs/design/content-localization-accessibility.md",
    ],
    checks: ["diff-check", "agent-policy-tests"],
    limits: {
      maxFiles: 2,
      maxDiffLines: 120,
      maxChangedBytes: 100_000,
      maxWallSeconds: 600,
      maxToolCalls: 30,
      maxTurns: 18,
    },
    ...overrides,
  };
}

test("validates a narrow low-risk implementation contract", () => {
  const validated = validateTask(task());
  assert.equal(validated.risk, "ENG-1");
  assert.equal(validated.baseSha, BASE_SHA);
  assert.deepEqual(validated.checks, ["diff-check", "agent-policy-tests"]);
  assert.equal(validated.limits.maxFiles, 2);
  assert.equal(validated.limits.maxChangedBytes, 100_000);
});

test("rejects unknown task and limit fields instead of silently ignoring them", () => {
  assert.throws(() => validateTask(task({ surprise: true })), /unknown field: surprise/);
  assert.throws(
    () => validateTask(task({ limits: { ...task().limits, maxDollars: 999 } })),
    /unknown field: maxDollars/,
  );
});

test("rejects high-risk external implementation and gates ENG-2", () => {
  assert.throws(
    () => validateTask(task({ risk: "ENG-3" })),
    /may write only ENG-0, ENG-1 or ENG-2/,
  );
  assert.throws(
    () => validateTask(task({ risk: "ENG-2" })),
    /explicit AZYLGO_AGENT_ALLOW_ENG2=1/,
  );
  assert.equal(validateTask(task({ risk: "ENG-2" }), { allowEng2: true }).risk, "ENG-2");
});

test("rejects traversal, broad globs and protected write scopes", () => {
  for (const allowedPaths of [
    ["../outside.ts"],
    ["app/**/*.tsx"],
    [".github/**"],
    ["tools/agent/**"],
    ["ops/agent-worker/**"],
    ["docs/engineering/**"],
    ["docs/design/**"],
    ["package.json"],
    ["db/**"],
  ]) {
    assert.throws(() => validateTask(task({ allowedPaths })), AgentPolicyError);
  }
});

test("rejects secret, generated and private-key context reads", () => {
  for (const requiredReads of [
    [".env.local"],
    [".dev.vars.production"],
    ["node_modules/pkg/index.js"],
    ["outputs/agent/report.json"],
    ["logs/production.log"],
    ["private-key.pem"],
    ["snapshot.sqlite"],
  ]) {
    assert.throws(() => validateTask(task({ requiredReads })), /sensitive or generated path/);
  }
  assert.equal(isSensitiveContextPath("docs/design/ui-rules.md"), false);
});

test("selector matching is exact unless a terminal directory selector is used", () => {
  assert.equal(selectorMatchesPath("app/content/**", "app/content/example.ts"), true);
  assert.equal(selectorMatchesPath("app/content/example.ts", "app/content/example.ts"), true);
  assert.equal(selectorMatchesPath("app/content/example.ts", "app/content/other.ts"), false);
  assert.equal(selectorsOverlap("app/content/**", "app/content/example.ts"), true);
  assert.equal(selectorsOverlap("app/content/**", "app/components/**"), false);
});

test("post-run gate rejects protected and out-of-scope changes", () => {
  const validated = validateTask(task());
  assert.deepEqual(
    assertChangedPaths(validated, ["app/content/landing-r1.ts"]),
    ["app/content/landing-r1.ts"],
  );
  assert.throws(
    () => assertChangedPaths(validated, ["app/components/LandingR1.tsx"]),
    /outside task scope/,
  );
  assert.equal(isProtectedPath("wrangler.jsonc"), true);
  assert.equal(isProtectedPath("scripts/deploy-cloudflare-direct.mjs"), true);
  assert.equal(isProtectedPath("ops/agent-worker/run-container.sh"), true);
  assert.equal(isProtectedPath("docs/design/decisions.md"), true);
});

test("post-run gate enforces file, line and byte budgets", () => {
  const validated = validateTask(task());
  assert.throws(
    () => assertChangedPaths(validated, [
      "app/content/landing-r1.ts",
      "tests/landing-r1-locale.test.mjs",
      "app/content/extra.ts",
    ]),
    /task limit is 2/,
  );
  assert.equal(assertDiffLineLimit(validated, 120), 120);
  assert.throws(() => assertDiffLineLimit(validated, 121), /task limit is 120/);
  assert.equal(assertChangedByteLimit(validated, 100_000), 100_000);
  assert.throws(() => assertChangedByteLimit(validated, 100_001), /task limit is 100000/);
});

test("child process receives only a minimal environment and a bounded provider credential", () => {
  const child = buildChildEnvironment({
    PATH: "/usr/bin",
    HOME: "/home/agent",
    LANG: "C.UTF-8",
    AZYLGO_AGENT_API_KEY: "local-gateway-azylgo-worker",
    AZYLGO_AGENT_BASE_URL: "http://host.containers.internal:8787/v1",
    AZYLGO_AGENT_MODEL: "coding-model",
    GITHUB_TOKEN: "must-not-pass",
    GH_TOKEN: "must-not-pass",
    CLOUDFLARE_API_TOKEN: "must-not-pass",
    BETTER_AUTH_SECRET: "must-not-pass",
    npm_config_token: "must-not-pass",
    NODE_OPTIONS: "--require malicious.js",
  });

  assert.equal(child.OPENAI_API_KEY, "local-gateway-azylgo-worker");
  assert.equal(child.OPENAI_BASE_URL, "http://host.containers.internal:8787/v1");
  assert.equal(child.OPENAI_MODEL, "coding-model");
  assert.equal(child.QWEN_USAGE_STATISTICS_ENABLED, "false");
  assert.equal("QWEN_CODE_SAFE_MODE" in child, false);
  assert.equal(child.QWEN_CODE_UNATTENDED_RETRY, "0");
  assert.equal(child.GIT_OPTIONAL_LOCKS, "0");
  assert.equal(child.GIT_TERMINAL_PROMPT, "0");
  for (const forbidden of [
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "CLOUDFLARE_API_TOKEN",
    "BETTER_AUTH_SECRET",
    "npm_config_token",
    "NODE_OPTIONS",
  ]) {
    assert.equal(forbidden in child, false);
  }
});

test("child provider configuration rejects direct credentials and external endpoints", () => {
  assert.throws(() => buildChildEnvironment({
    AZYLGO_AGENT_API_KEY: "sk-direct-provider-key",
    AZYLGO_AGENT_BASE_URL: "https://openrouter.ai/api/v1",
    AZYLGO_AGENT_MODEL: "coding-model",
  }), /local-gateway token|local gateway/);
  assert.throws(() => buildChildEnvironment({
    AZYLGO_AGENT_API_KEY: "local-gateway-azylgo-worker",
    AZYLGO_AGENT_BASE_URL: "https://gateway.example/v1",
    AZYLGO_AGENT_MODEL: "coding-model",
  }), /host\.containers\.internal local gateway/);
});

test("Qwen invocation is pinned, bounded and exposes only filesystem tools", () => {
  const validated = validateTask(task());
  const args = buildQwenArgs(validated);
  assert.equal(QWEN_CODE_VERSION, "0.21.8");
  for (const required of [
    "--bare",
    "--yolo",
    "--chat-recording=false",
    "--max-wall-time",
    "--max-tool-calls",
    "--max-subagent-depth",
    "--core-tools",
    "--exclude-tools",
  ]) {
    assert.ok(args.includes(required), `missing Qwen boundary: ${required}`);
  }
  assert.deepEqual(args.slice(args.indexOf("--core-tools"), args.indexOf("--core-tools") + 2), [
    "--core-tools",
    "read_file,write_file,edit,grep_search,glob,list_directory",
  ]);
  assert.deepEqual(args.slice(args.indexOf("--exclude-tools"), args.indexOf("--exclude-tools") + 2), [
    "--exclude-tools",
    "run_shell_command,monitor,web_fetch,web_search,agent,skill",
  ]);
  for (const forbidden of ["--safe-mode", "serve", "--continue", "--resume"]) {
    assert.equal(args.includes(forbidden), false);
  }
});

test("worker prompt preserves decision authority and release boundaries", () => {
  const validated = validateTask(task());
  const prompt = buildPrompt(validated, [
    { path: "AGENTS.md", content: "Codex is the only production releaser." },
  ]);
  assert.match(prompt, /NO SPEC => DECISION_REQUIRED/);
  assert.match(prompt, /Do not use git push, merge/);
  assert.match(prompt, /Do not use gh, wrangler, Cloudflare APIs/);
  assert.match(prompt, /Do not call other agents, create subagents/);
  assert.match(prompt, /BEGIN TRUSTED CONTRACT: AGENTS\.md/);
});

from __future__ import annotations

import json
from pathlib import Path


def read(path: str) -> str:
    return Path(path).read_text(encoding="utf-8")


def write(path: str, content: str) -> None:
    Path(path).write_text(content, encoding="utf-8")


def replace_once(path: str, old: str, new: str) -> None:
    content = read(path)
    count = content.count(old)
    if count != 1:
        raise SystemExit(f"{path}: expected one replacement anchor, found {count}")
    write(path, content.replace(old, new))


def replace_between(path: str, start: str, end: str, replacement: str) -> None:
    content = read(path)
    start_index = content.find(start)
    if start_index < 0:
        raise SystemExit(f"{path}: start marker not found: {start!r}")
    end_index = content.find(end, start_index)
    if end_index < 0:
        raise SystemExit(f"{path}: end marker not found: {end!r}")
    write(path, content[:start_index] + replacement + content[end_index:])


allowed_tools = [
    "edit",
    "glob",
    "grep_search",
    "list_directory",
    "read_file",
]

denied_tools = [
    "write_file",
    "notebook_edit",
    "zoom_image",
    "run_shell_command",
    "monitor",
    "web_fetch",
    "web_search",
    "agent",
    "skill",
    "get_goal",
    "update_goal",
    "tool_search",
    "read_mcp_resource",
    "list_agents",
    "task_stop",
    "task_create",
    "task_update",
    "task_list",
    "team_create",
    "team_delete",
    "team_plan_approval",
    "send_message",
    "todo_write",
    "save_memory",
    "enter_plan_mode",
    "exit_plan_mode",
    "enter_worktree",
    "exit_worktree",
    "workflow",
    "artifact",
    "record_artifact",
    "structured_output",
    "image_gen",
    "display_image",
    "lsp",
    "ask_user_question",
    "cron_create",
    "cron_list",
    "cron_delete",
    "loop_wakeup",
    "create_sub_session",
    "computer_use__bring_to_front",
    "computer_use__check_for_update",
    "computer_use__check_permissions",
    "computer_use__click",
    "computer_use__double_click",
    "computer_use__drag",
    "computer_use__end_session",
    "computer_use__get_accessibility_tree",
    "computer_use__get_agent_cursor_state",
    "computer_use__get_config",
    "computer_use__get_cursor_position",
    "computer_use__get_recording_state",
    "computer_use__get_screen_size",
    "computer_use__get_window_state",
    "computer_use__hotkey",
    "computer_use__kill_app",
    "computer_use__launch_app",
    "computer_use__list_apps",
    "computer_use__list_windows",
    "computer_use__move_cursor",
    "computer_use__page",
    "computer_use__press_key",
    "computer_use__replay_trajectory",
    "computer_use__right_click",
    "computer_use__scroll",
    "computer_use__set_agent_cursor_enabled",
    "computer_use__set_agent_cursor_motion",
    "computer_use__set_agent_cursor_style",
    "computer_use__set_config",
    "computer_use__set_value",
    "computer_use__start_recording",
    "computer_use__start_session",
    "computer_use__stop_recording",
    "computer_use__type_text",
    "computer_use__zoom",
]

policy_constants = (
    'export const QWEN_CODE_VERSION = "0.21.8";\n'
    f"export const QWEN_ALLOWED_TOOLS = Object.freeze({json.dumps(allowed_tools)});\n"
    f"export const QWEN_DENIED_TOOLS = Object.freeze({json.dumps(denied_tools)});\n"
)
replace_once(
    "tools/agent/policy.mjs",
    'export const QWEN_CODE_VERSION = "0.21.8";\n',
    policy_constants,
)

replace_between(
    "tools/agent/policy.mjs",
    "export function buildQwenArgs(task) {",
    "\nexport function buildChildEnvironment",
    '''export function buildQwenArgs(task) {
  return [
    "--safe-mode",
    "--approval-mode",
    "auto-edit",
    "--chat-recording=false",
    "--output-format",
    "stream-json",
    "--max-session-turns",
    String(task.limits.maxTurns),
    "--max-wall-time",
    `${task.limits.maxWallSeconds}s`,
    "--max-tool-calls",
    String(task.limits.maxToolCalls),
    "--max-subagent-depth",
    "1",
    "--exclude-tools",
    QWEN_DENIED_TOOLS.join(","),
  ];
}
''',
)

replace_once(
    "tools/agent/run-qwen.mjs",
    "  QWEN_CODE_VERSION,\n",
    "  QWEN_ALLOWED_TOOLS,\n  QWEN_CODE_VERSION,\n",
)
replace_once(
    "tools/agent/run-qwen.mjs",
    "- Do not call other agents, create subagents or invoke another coding-agent process.\n",
    "- Do not call other agents, create subagents or invoke another coding-agent process.\n"
    "- The write_file tool is unavailable. Edit only files that already exist in the disposable clone.\n",
)

replace_between(
    "tools/agent/run-qwen.mjs",
    "function runQwen(binary, args, { cwd, env, prompt }) {",
    "\nfunction collectChangedPaths",
    '''export function assertQwenInitTools(event) {
  if (!event || event.type !== "system" || event.subtype !== "init") {
    throw new AgentPolicyError("Qwen did not emit the required initialization event.");
  }
  if (!Array.isArray(event.tools) || event.tools.some((tool) => typeof tool !== "string")) {
    throw new AgentPolicyError("Qwen initialization contains an invalid tool list.");
  }
  const expected = [...QWEN_ALLOWED_TOOLS].sort();
  const actual = [...new Set(event.tools)].sort();
  if (actual.length !== expected.length || actual.some((tool, index) => tool !== expected[index])) {
    throw new AgentPolicyError(
      `Qwen exposed an unexpected tool surface. Expected ${expected.join(", ")}; received ${actual.join(", ")}.`,
    );
  }
  if (event.permission_mode !== "auto-edit") {
    throw new AgentPolicyError(
      `Qwen permission mode must be auto-edit; received ${event.permission_mode ?? "unknown"}.`,
    );
  }
  return Object.freeze({ tools: Object.freeze(actual), permissionMode: event.permission_mode });
}

function runQwen(binary, args, { cwd, env, prompt }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let initVerified = false;
    let boundaryError;
    let stdoutBuffer = "";

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error instanceof AgentPolicyError ? error : new AgentPolicyError(String(error)));
    };

    const child = spawn(binary, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "inherit"],
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      stdoutBuffer += chunk;
      let newlineIndex;
      while ((newlineIndex = stdoutBuffer.indexOf("\\n")) >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex).trim();
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        if (!line || initVerified || boundaryError) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          boundaryError = new AgentPolicyError(
            "Qwen emitted non-JSON output before the initialization boundary was verified.",
          );
          child.kill("SIGTERM");
          continue;
        }
        if (event.type === "system" && event.subtype === "init") {
          try {
            assertQwenInitTools(event);
            initVerified = true;
          } catch (error) {
            boundaryError = error;
            child.kill("SIGTERM");
          }
        }
      }
    });
    child.once("error", (error) => fail(new AgentPolicyError(`Qwen Code failed to start: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (settled) return;
      if (boundaryError) return fail(boundaryError);
      if (!initVerified) return fail(new AgentPolicyError("Qwen exited without a verified initialization tool surface."));
      if (code === 0) {
        settled = true;
        resolve();
      } else {
        fail(new AgentPolicyError(`Qwen Code stopped with code ${code ?? "none"} and signal ${signal ?? "none"}.`));
      }
    });
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") fail(new AgentPolicyError(`Cannot provide the task prompt: ${error.message}`));
    });
    child.stdin.end(prompt);
  });
}
''',
)

replace_once(
    "tests/agent-worker-policy.test.mjs",
    "  QWEN_CODE_VERSION,\n",
    "  QWEN_ALLOWED_TOOLS,\n  QWEN_CODE_VERSION,\n  QWEN_DENIED_TOOLS,\n",
)
replace_once(
    "tests/agent-worker-policy.test.mjs",
    'import { buildPrompt } from "../tools/agent/run-qwen.mjs";\n',
    'import { assertQwenInitTools, buildPrompt } from "../tools/agent/run-qwen.mjs";\n',
)

replace_between(
    "tests/agent-worker-policy.test.mjs",
    'test("Qwen invocation is pinned, bounded and exposes only filesystem tools", () => {',
    '\ntest("worker prompt preserves decision authority and release boundaries", () => {',
    '''test("Qwen invocation is pinned, bounded and exposes only the verified edit surface", () => {
  const validated = validateTask(task());
  const args = buildQwenArgs(validated);
  assert.equal(QWEN_CODE_VERSION, "0.21.8");
  for (const required of [
    "--safe-mode",
    "--approval-mode",
    "auto-edit",
    "--chat-recording=false",
    "--max-wall-time",
    "--max-tool-calls",
    "--max-subagent-depth",
    "--exclude-tools",
  ]) {
    assert.ok(args.includes(required), `missing Qwen boundary: ${required}`);
  }
  assert.deepEqual(QWEN_ALLOWED_TOOLS, ["edit", "glob", "grep_search", "list_directory", "read_file"]);
  for (const denied of ["write_file", "run_shell_command", "agent", "computer_use__click"]) {
    assert.ok(QWEN_DENIED_TOOLS.includes(denied), `missing denied tool: ${denied}`);
  }
  assert.equal(args[args.indexOf("--exclude-tools") + 1], QWEN_DENIED_TOOLS.join(","));
  for (const forbidden of ["--bare", "--yolo", "--core-tools", "serve", "--continue", "--resume"]) {
    assert.equal(args.includes(forbidden), false);
  }
});

test("Qwen initialization fails closed on any unexpected tool or permission mode", () => {
  assert.deepEqual(
    assertQwenInitTools({
      type: "system",
      subtype: "init",
      tools: ["read_file", "grep_search", "glob", "edit", "list_directory"],
      permission_mode: "auto-edit",
    }),
    {
      tools: ["edit", "glob", "grep_search", "list_directory", "read_file"],
      permissionMode: "auto-edit",
    },
  );
  assert.throws(() => assertQwenInitTools({
    type: "system",
    subtype: "init",
    tools: ["read_file", "edit", "run_shell_command"],
    permission_mode: "auto-edit",
  }), /unexpected tool surface/);
  assert.throws(() => assertQwenInitTools({
    type: "system",
    subtype: "init",
    tools: ["read_file", "grep_search", "glob", "edit", "list_directory"],
    permission_mode: "yolo",
  }), /permission mode must be auto-edit/);
});
''',
)
replace_once(
    "tests/agent-worker-policy.test.mjs",
    "  assert.match(prompt, /Do not call other agents, create subagents/);\n",
    "  assert.match(prompt, /Do not call other agents, create subagents/);\n"
    "  assert.match(prompt, /write_file tool is unavailable/);\n",
)

replace_between(
    "docs/engineering/ai-worker-foundation.md",
    "Qwen Code runs in single-shot headless mode inside an outer disposable rootless container.",
    "\nDo not use daemon, persistent goal, resume, agent-team or computer-use modes",
    '''Qwen Code runs in single-shot headless mode inside an outer disposable rootless container.
It is pinned to a reviewed version and launched with:

- safe mode, which disables hooks, extensions, skills, MCP and project memory;
- auto-edit approval rather than YOLO;
- an explicit deny list that leaves only read, search, list and edit tools;
- a runtime check of the emitted initialization tool surface before any edit is accepted;
- streaming structured output and finite wall-time, turn and tool-call budgets.

`write_file` is deliberately unavailable in the initial rollout. Tasks may edit only
files that already exist in the disposable clone; new-file support requires a separate
reviewed host-side placeholder contract.
''',
)

replace_between(
    "tools/agent/README.md",
    "The initial worker is Qwen Code in single-shot headless mode.",
    "\nRequired variables inside the disposable container:",
    '''The initial worker is Qwen Code in single-shot headless mode. Do not use its daemon,
resume, persistent-goal or agent-team modes. The runner supplies Qwen safe mode,
auto-edit approval, structured streaming output, finite turn/tool/time budgets and an
explicit deny list. It verifies Qwen's emitted initialization event before proceeding and
accepts only `read_file`, `list_directory`, `grep_search`, `glob` and `edit`.
`write_file`, shell, web, computer-use and subagent tools are denied. Initial tasks may
edit only files that already exist in the disposable clone.
''',
)

write(
    "docs/engineering/agent-host-status.md",
    """# External implementation host status

**Status:** provisioned, audited and connected to a bounded prepaid model gateway; live work remains shadow-only.

The first AzylGo worker host exists outside the application deployment and has passed the
foundation smoke checks. It runs the reviewed Qwen Code worker image under rootless
Podman, with key-only non-root administration, password and root SSH disabled, an active
host firewall, fail2ban, unattended security updates and an 8 GB swap file.

The Qwen process runs in safe single-shot mode with auto-edit approval and chat recording
disabled. The runtime verifies the initialization event before accepting work. The only
permitted model tools are `read_file`, `list_directory`, `grep_search`, `glob` and `edit`.
`write_file`, shell, web, computer-use, persistence, worktree, skill and subagent tools are
denied. Initial tasks may edit only files already present in the disposable clone.

The worker accepts only a non-provider `local-gateway-*` token and a
`host.containers.internal` endpoint. The real OpenRouter credential is readable only by
the root-managed gateway service. The key is non-management, has a lifetime USD 10 limit,
no limit reset, and the gateway is bound only to host loopback.

The host currently contains:

- the reviewed bounded-worker control files;
- a local Git bundle for disposable no-remote worker clones;
- the pinned Qwen Code worker image;
- the host-side model gateway and bounded provider credential;
- no direct-provider-key path in the worker runner;
- no GitHub repository credential in the worker account or container;
- no Cloudflare or production credential;
- no application secret or real user data.

The first runs remain disposable shadow-mode `ENG-0/1` tasks whose patches cannot push,
merge or deploy. A second worker is not enabled until the first worker produces stable,
accepted patches with measured cost.
""",
)

for temporary_path in [
    ".github/agent-hardening/apply_safe_edit_boundary.py",
    ".github/agent-hardening/apply_safe_edit_boundary_v2.py",
    ".github/workflows/apply-safe-edit-boundary.yml",
]:
    Path(temporary_path).unlink(missing_ok=True)

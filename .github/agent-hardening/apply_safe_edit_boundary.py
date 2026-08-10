from pathlib import Path


def replace_once(path: str, old: str, new: str) -> None:
    file_path = Path(path)
    content = file_path.read_text(encoding="utf-8")
    count = content.count(old)
    if count != 1:
        raise SystemExit(f"{path}: expected one replacement anchor, found {count}")
    file_path.write_text(content.replace(old, new), encoding="utf-8")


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
    f'export const QWEN_ALLOWED_TOOLS = Object.freeze({allowed_tools!r});\n'
    f'export const QWEN_DENIED_TOOLS = Object.freeze({denied_tools!r});\n'
)
policy_constants = policy_constants.replace("'", '"')
replace_once(
    "tools/agent/policy.mjs",
    'export const QWEN_CODE_VERSION = "0.21.8";\n',
    policy_constants,
)

old_args = '''export function buildQwenArgs(task) {
  return [
    "--bare",
    "--yolo",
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
    "--core-tools",
    "read_file,write_file,edit,grep_search,glob,list_directory",
    "--exclude-tools",
    "run_shell_command,monitor,web_fetch,web_search,agent,skill",
  ];
}
'''
new_args = '''export function buildQwenArgs(task) {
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
'''
replace_once("tools/agent/policy.mjs", old_args, new_args)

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

old_runner = '''function runQwen(binary, args, { cwd, env, prompt }) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      env,
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.once("error", (error) => reject(new AgentPolicyError(`Qwen Code failed to start: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new AgentPolicyError(`Qwen Code stopped with code ${code ?? "none"} and signal ${signal ?? "none"}.`));
    });
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") reject(new AgentPolicyError(`Cannot provide the task prompt: ${error.message}`));
    });
    child.stdin.end(prompt);
  });
}
'''
new_runner = '''export function assertQwenInitTools(event) {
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
    throw new AgentPolicyError(`Qwen permission mode must be auto-edit; received ${event.permission_mode ?? "unknown"}.`);
  }
  return Object.freeze({ tools: Object.freeze(actual), permissionMode: event.permission_mode });
}

function runQwen(binary, args, { cwd, env, prompt }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let initVerified = false;
    let boundaryError;
    let stdoutBuffer = "";

    const finishReject = (error) => {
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
          boundaryError = new AgentPolicyError("Qwen emitted non-JSON output before initialization.");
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
    child.once("error", (error) => finishReject(new AgentPolicyError(`Qwen Code failed to start: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (settled) return;
      if (boundaryError) return finishReject(boundaryError);
      if (!initVerified) return finishReject(new AgentPolicyError("Qwen exited without a verified initialization tool surface."));
      if (code === 0) {
        settled = true;
        resolve();
      } else {
        finishReject(new AgentPolicyError(`Qwen Code stopped with code ${code ?? "none"} and signal ${signal ?? "none"}.`));
      }
    });
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") finishReject(new AgentPolicyError(`Cannot provide the task prompt: ${error.message}`));
    });
    child.stdin.end(prompt);
  });
}
'''
replace_once("tools/agent/run-qwen.mjs", old_runner, new_runner)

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
old_test = '''test("Qwen invocation is pinned, bounded and exposes only filesystem tools", () => {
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
'''
new_test = '''test("Qwen invocation is pinned, bounded and exposes only the verified edit surface", () => {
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
'''
replace_once("tests/agent-worker-policy.test.mjs", old_test, new_test)
replace_once(
    "tests/agent-worker-policy.test.mjs",
    "  assert.match(prompt, /Do not call other agents, create subagents/);\n",
    "  assert.match(prompt, /Do not call other agents, create subagents/);\n  assert.match(prompt, /write_file tool is unavailable/);\n",
)

replace_once(
    "docs/engineering/ai-worker-foundation.md",
    "Qwen Code runs in single-shot headless mode inside an outer disposable rootless container.\nIt is pinned to a reviewed version and launched with:\n\n- bare startup with no implicit project customizations;\n- streaming structured output;\n- finite wall-time, turn and top-level tool-call budgets;\n- subagent exclusion;\n- automatic tool approval only inside the already-isolated outer container.\n",
    "Qwen Code runs in single-shot headless mode inside an outer disposable rootless container.\nIt is pinned to a reviewed version and launched with:\n\n- safe mode, which disables hooks, extensions, skills, MCP and project memory;\n- auto-edit approval rather than YOLO;\n- an explicit deny list that leaves only read, search, list and edit tools;\n- a runtime check of the emitted initialization tool surface before any edit is accepted;\n- streaming structured output and finite wall-time, turn and tool-call budgets.\n\n`write_file` is deliberately unavailable in the initial rollout. Tasks may edit only\nfiles that already exist in the disposable clone; new-file support requires a separate\nreviewed host-side placeholder contract.\n",
)
replace_once(
    "tools/agent/README.md",
    "The runner supplies bare startup, structured streaming output, finite turn/tool/time\nbudgets and a filesystem-only `--core-tools` allowlist. Qwen safe mode is intentionally\nnot used because Qwen Code 0.21.8 disables the explicit core-tool allowlist in safe mode.\n",
    "The runner supplies Qwen safe mode, auto-edit approval, structured streaming output,\nfinite turn/tool/time budgets and an explicit deny list. It verifies Qwen's emitted init\nevent before proceeding and accepts only `read_file`, `list_directory`, `grep_search`,\n`glob` and `edit`. `write_file`, shell, web, computer-use and subagent tools are denied.\n",
)

Path("docs/engineering/agent-host-status.md").write_text(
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
    encoding="utf-8",
)

Path(".github/agent-hardening/apply_safe_edit_boundary.py").unlink()

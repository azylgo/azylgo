const SHA_PATTERN = /^[a-f0-9]{40}$/;
const TASK_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,79}$/;

export const TASK_VERSION = 1;
export const QWEN_CODE_VERSION = "0.21.8";
export const QWEN_ALLOWED_TOOLS = Object.freeze(["edit", "glob", "grep_search", "list_directory", "read_file"]);
export const QWEN_DENIED_TOOLS = Object.freeze(["write_file", "notebook_edit", "zoom_image", "run_shell_command", "monitor", "web_fetch", "web_search", "agent", "skill", "get_goal", "update_goal", "tool_search", "read_mcp_resource", "list_agents", "task_stop", "task_create", "task_update", "task_list", "team_create", "team_delete", "team_plan_approval", "send_message", "todo_write", "save_memory", "enter_plan_mode", "exit_plan_mode", "enter_worktree", "exit_worktree", "workflow", "artifact", "record_artifact", "structured_output", "image_gen", "display_image", "lsp", "ask_user_question", "cron_create", "cron_list", "cron_delete", "loop_wakeup", "create_sub_session", "computer_use__bring_to_front", "computer_use__check_for_update", "computer_use__check_permissions", "computer_use__click", "computer_use__double_click", "computer_use__drag", "computer_use__end_session", "computer_use__get_accessibility_tree", "computer_use__get_agent_cursor_state", "computer_use__get_config", "computer_use__get_cursor_position", "computer_use__get_recording_state", "computer_use__get_screen_size", "computer_use__get_window_state", "computer_use__hotkey", "computer_use__kill_app", "computer_use__launch_app", "computer_use__list_apps", "computer_use__list_windows", "computer_use__move_cursor", "computer_use__page", "computer_use__press_key", "computer_use__replay_trajectory", "computer_use__right_click", "computer_use__scroll", "computer_use__set_agent_cursor_enabled", "computer_use__set_agent_cursor_motion", "computer_use__set_agent_cursor_style", "computer_use__set_config", "computer_use__set_value", "computer_use__start_recording", "computer_use__start_session", "computer_use__stop_recording", "computer_use__type_text", "computer_use__zoom"]);
export const EXTERNAL_WRITE_RISKS = Object.freeze(["ENG-0", "ENG-1", "ENG-2"]);
export const MAX_CONTRACT_FILE_BYTES = 160_000;
export const MAX_CONTRACT_TOTAL_BYTES = 500_000;

const TASK_KEYS = Object.freeze([
  "version",
  "id",
  "risk",
  "baseSha",
  "goal",
  "allowedPaths",
  "requiredReads",
  "checks",
  "limits",
]);

const LIMIT_KEYS = Object.freeze([
  "maxFiles",
  "maxDiffLines",
  "maxChangedBytes",
  "maxWallSeconds",
  "maxToolCalls",
  "maxTurns",
]);

export const PROTECTED_SELECTORS = Object.freeze([
  ".git/**",
  ".github/**",
  ".openai/**",
  ".qwen/**",
  ".azylgo/**",
  ".gitignore",
  ".gitattributes",
  ".npmrc",
  ".env",
  ".env/**",
  ".dev.vars",
  ".dev.vars/**",
  "AGENTS.md",
  "AI_DESIGN.md",
  "docs/codex-release-workflow.md",
  "docs/design/**",
  "docs/security/**",
  "docs/engineering/**",
  "ops/agent-worker/**",
  "tools/agent/**",
  "tests/agent-worker-policy.test.mjs",
  "tests/agent-worker-container.test.mjs",
  "tests/agent-worker-host-guard.test.mjs",
  "package.json",
  "package-lock.json",
  "wrangler.jsonc",
  "drizzle.config.ts",
  "vite.config.ts",
  "tsconfig.json",
  "eslint.config.mjs",
  "postcss.config.mjs",
  "drizzle/**",
  "db/**",
  "worker/**",
  "containers/**",
  "app/admin/**",
  "app/api/admin/**",
  "app/api/auth/**",
  "lib/auth.ts",
  "lib/portal-auth.ts",
  "scripts/**",
]);

const SENSITIVE_CONTEXT_DIRECTORIES = Object.freeze(new Set([
  ".git",
  ".next",
  ".worker-runtime",
  ".wrangler",
  "coverage",
  "dist",
  "logs",
  "node_modules",
  "out",
  "outputs",
  "temp",
  "tmp",
  "work",
]));

const SENSITIVE_CONTEXT_BASENAMES = Object.freeze(new Set([
  ".env",
  ".dev.vars",
  ".netrc",
  ".npmrc",
  ".pypirc",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
]));

const SENSITIVE_CONTEXT_EXTENSIONS = Object.freeze(new Set([
  ".db",
  ".dump",
  ".key",
  ".p12",
  ".pem",
  ".pfx",
  ".sqlite",
  ".sqlite3",
]));

export const CHECK_IDS = Object.freeze([
  "diff-check",
  "agent-policy-tests",
  "lint",
  "full-test",
]);

const LIMIT_DEFAULTS = Object.freeze({
  maxFiles: 8,
  maxDiffLines: 800,
  maxChangedBytes: 1_000_000,
  maxWallSeconds: 900,
  maxToolCalls: 40,
  maxTurns: 24,
});

const LIMIT_RANGES = Object.freeze({
  maxFiles: [1, 20],
  maxDiffLines: [1, 2_000],
  maxChangedBytes: [1_024, 5_000_000],
  maxWallSeconds: [30, 1_800],
  maxToolCalls: [1, 80],
  maxTurns: [2, 40],
});

export class AgentPolicyError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "AgentPolicyError";
    this.details = details;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function rejectUnknownKeys(value, allowedKeys, field) {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) {
      throw new AgentPolicyError(`${field} contains unknown field: ${key}.`);
    }
  }
}

function requiredString(value, field, min = 1, max = 4_000) {
  if (typeof value !== "string") {
    throw new AgentPolicyError(`${field} must be a string.`);
  }
  const normalized = value.trim();
  if (normalized.length < min || normalized.length > max) {
    throw new AgentPolicyError(`${field} must contain between ${min} and ${max} characters.`);
  }
  return normalized;
}

export function normalizeRepoPath(value, field = "path") {
  let normalized = requiredString(value, field, 1, 500).replaceAll("\\", "/");
  while (normalized.startsWith("./")) normalized = normalized.slice(2);

  if (
    normalized.startsWith("/")
    || /^[A-Za-z]:\//.test(normalized)
    || normalized.includes("\u0000")
  ) {
    throw new AgentPolicyError(`${field} must be repository-relative.`);
  }

  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new AgentPolicyError(`${field} contains an unsafe path segment.`);
  }
  if (parts.some((part) => part.includes("*") || part.includes("?") || part.includes("["))) {
    throw new AgentPolicyError(`${field} cannot contain glob syntax.`);
  }
  return parts.join("/");
}

export function normalizeSelector(value, field = "selector") {
  const raw = requiredString(value, field, 1, 503).replaceAll("\\", "/");
  const directory = raw.endsWith("/**");
  const pathValue = directory ? raw.slice(0, -3) : raw;
  const normalizedPath = normalizeRepoPath(pathValue, field);
  return directory ? `${normalizedPath}/**` : normalizedPath;
}

function selectorParts(selector) {
  const directory = selector.endsWith("/**");
  return {
    directory,
    path: directory ? selector.slice(0, -3) : selector,
  };
}

export function selectorMatchesPath(selector, candidatePath) {
  const normalizedSelector = normalizeSelector(selector);
  const normalizedPath = normalizeRepoPath(candidatePath);
  const parsed = selectorParts(normalizedSelector);
  return parsed.directory
    ? normalizedPath === parsed.path || normalizedPath.startsWith(`${parsed.path}/`)
    : normalizedPath === parsed.path;
}

export function selectorsOverlap(left, right) {
  const a = selectorParts(normalizeSelector(left));
  const b = selectorParts(normalizeSelector(right));

  if (!a.directory && !b.directory) return a.path === b.path;
  if (a.directory && b.directory) {
    return a.path === b.path
      || a.path.startsWith(`${b.path}/`)
      || b.path.startsWith(`${a.path}/`);
  }
  const directory = a.directory ? a : b;
  const exact = a.directory ? b : a;
  return exact.path === directory.path || exact.path.startsWith(`${directory.path}/`);
}

export function isProtectedPath(candidatePath) {
  return PROTECTED_SELECTORS.some((selector) => selectorMatchesPath(selector, candidatePath));
}

export function selectorTouchesProtectedPath(selector) {
  return PROTECTED_SELECTORS.some((protectedSelector) => selectorsOverlap(selector, protectedSelector));
}

export function isSensitiveContextPath(candidatePath) {
  const normalized = normalizeRepoPath(candidatePath, "required read");
  const parts = normalized.split("/");
  const basename = parts.at(-1).toLowerCase();
  const firstPart = parts[0].toLowerCase();

  if (SENSITIVE_CONTEXT_DIRECTORIES.has(firstPart)) return true;
  if (SENSITIVE_CONTEXT_BASENAMES.has(basename)) return true;
  if (basename.startsWith(".env.") || basename.startsWith(".dev.vars.")) return true;
  if (basename.endsWith("~") || basename.endsWith(".bak") || basename.endsWith(".orig")) return true;

  const dotIndex = basename.lastIndexOf(".");
  const extension = dotIndex >= 0 ? basename.slice(dotIndex) : "";
  return SENSITIVE_CONTEXT_EXTENSIONS.has(extension);
}

function normalizeUniqueArray(value, field, itemNormalizer, { min = 0, max = 50 } = {}) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new AgentPolicyError(`${field} must contain between ${min} and ${max} entries.`);
  }
  const normalized = value.map((item, index) => itemNormalizer(item, `${field}[${index}]`));
  if (new Set(normalized).size !== normalized.length) {
    throw new AgentPolicyError(`${field} cannot contain duplicate entries.`);
  }
  return normalized;
}

function normalizeLimits(value) {
  if (value !== undefined && !isPlainObject(value)) {
    throw new AgentPolicyError("limits must be an object.");
  }
  if (value) rejectUnknownKeys(value, LIMIT_KEYS, "limits");

  const limits = {};
  for (const [name, fallback] of Object.entries(LIMIT_DEFAULTS)) {
    const candidate = value?.[name] ?? fallback;
    const [min, max] = LIMIT_RANGES[name];
    if (!Number.isInteger(candidate) || candidate < min || candidate > max) {
      throw new AgentPolicyError(`limits.${name} must be an integer between ${min} and ${max}.`);
    }
    limits[name] = candidate;
  }
  return Object.freeze(limits);
}

export function validateTask(rawTask, { allowEng2 = false } = {}) {
  if (!isPlainObject(rawTask)) throw new AgentPolicyError("Task must be a JSON object.");
  rejectUnknownKeys(rawTask, TASK_KEYS, "Task");
  if (rawTask.version !== TASK_VERSION) {
    throw new AgentPolicyError(`Task version must be ${TASK_VERSION}.`);
  }

  const id = requiredString(rawTask.id, "id", 3, 80).toLowerCase();
  if (!TASK_ID_PATTERN.test(id)) {
    throw new AgentPolicyError("id must use lowercase letters, digits, dots, underscores or hyphens.");
  }

  const risk = requiredString(rawTask.risk, "risk", 5, 5).toUpperCase();
  if (!EXTERNAL_WRITE_RISKS.includes(risk)) {
    throw new AgentPolicyError("External implementation workers may write only ENG-0, ENG-1 or ENG-2 tasks.");
  }
  if (risk === "ENG-2" && !allowEng2) {
    throw new AgentPolicyError("ENG-2 requires an explicit AZYLGO_AGENT_ALLOW_ENG2=1 approval.");
  }

  const baseSha = requiredString(rawTask.baseSha, "baseSha", 40, 40).toLowerCase();
  if (!SHA_PATTERN.test(baseSha)) throw new AgentPolicyError("baseSha must be a full lowercase Git SHA.");

  const goal = requiredString(rawTask.goal, "goal", 20, 4_000);
  const allowedPaths = normalizeUniqueArray(
    rawTask.allowedPaths,
    "allowedPaths",
    normalizeSelector,
    { min: 1, max: 30 },
  );
  for (const selector of allowedPaths) {
    if (selectorTouchesProtectedPath(selector)) {
      throw new AgentPolicyError(`allowedPaths cannot overlap protected path: ${selector}`);
    }
  }

  const requiredReads = normalizeUniqueArray(
    rawTask.requiredReads ?? [],
    "requiredReads",
    normalizeRepoPath,
    { min: 0, max: 30 },
  );
  for (const requiredRead of requiredReads) {
    if (isSensitiveContextPath(requiredRead)) {
      throw new AgentPolicyError(`requiredReads cannot include sensitive or generated path: ${requiredRead}`);
    }
  }

  const checks = normalizeUniqueArray(
    rawTask.checks ?? ["diff-check", "agent-policy-tests"],
    "checks",
    (value, field) => {
      const check = requiredString(value, field, 1, 80);
      if (!CHECK_IDS.includes(check)) throw new AgentPolicyError(`Unknown fixed check: ${check}`);
      return check;
    },
    { min: 1, max: CHECK_IDS.length },
  );

  return Object.freeze({
    version: TASK_VERSION,
    id,
    risk,
    baseSha,
    goal,
    allowedPaths: Object.freeze(allowedPaths),
    requiredReads: Object.freeze(requiredReads),
    checks: Object.freeze(checks),
    limits: normalizeLimits(rawTask.limits),
  });
}

export function assertChangedPaths(task, changedPaths) {
  const normalized = [...new Set(changedPaths.map((value) => normalizeRepoPath(value, "changed path")))];
  if (normalized.length > task.limits.maxFiles) {
    throw new AgentPolicyError(
      `Agent changed ${normalized.length} files; task limit is ${task.limits.maxFiles}.`,
      { changedPaths: normalized },
    );
  }
  for (const changedPath of normalized) {
    if (isProtectedPath(changedPath)) {
      throw new AgentPolicyError(`Agent changed protected path: ${changedPath}`);
    }
    if (!task.allowedPaths.some((selector) => selectorMatchesPath(selector, changedPath))) {
      throw new AgentPolicyError(`Agent changed path outside task scope: ${changedPath}`);
    }
  }
  return normalized;
}

export function assertDiffLineLimit(task, changedLines) {
  if (!Number.isInteger(changedLines) || changedLines < 0) {
    throw new AgentPolicyError("changedLines must be a non-negative integer.");
  }
  if (changedLines > task.limits.maxDiffLines) {
    throw new AgentPolicyError(
      `Agent changed ${changedLines} lines; task limit is ${task.limits.maxDiffLines}.`,
    );
  }
  return changedLines;
}

export function assertChangedByteLimit(task, changedBytes) {
  if (!Number.isInteger(changedBytes) || changedBytes < 0) {
    throw new AgentPolicyError("changedBytes must be a non-negative integer.");
  }
  if (changedBytes > task.limits.maxChangedBytes) {
    throw new AgentPolicyError(
      `Agent changed ${changedBytes} bytes; task limit is ${task.limits.maxChangedBytes}.`,
    );
  }
  return changedBytes;
}

export function buildQwenArgs(task) {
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

export function buildChildEnvironment(source, { requireProvider = true } = {}) {
  const target = {};
  for (const name of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TERM"]) {
    if (typeof source[name] === "string" && source[name]) target[name] = source[name];
  }

  const providerKey = source.AZYLGO_AGENT_API_KEY;
  const baseUrl = source.AZYLGO_AGENT_BASE_URL;
  const model = source.AZYLGO_AGENT_MODEL;
  if (requireProvider && (!providerKey || !baseUrl || !model)) {
    throw new AgentPolicyError(
      "AZYLGO_AGENT_API_KEY, AZYLGO_AGENT_BASE_URL and AZYLGO_AGENT_MODEL are required.",
    );
  }
  if (providerKey && !/^local-gateway-[A-Za-z0-9._-]{8,96}$/.test(providerKey)) {
    throw new AgentPolicyError(
      "The worker may receive only a non-provider local-gateway token.",
    );
  }
  if (baseUrl) {
    let gatewayUrl;
    try {
      gatewayUrl = new URL(baseUrl);
    } catch {
      throw new AgentPolicyError("AZYLGO_AGENT_BASE_URL must be a valid local gateway URL.");
    }
    if (
      gatewayUrl.protocol !== "http:"
      || gatewayUrl.hostname !== "host.containers.internal"
      || !gatewayUrl.port
    ) {
      throw new AgentPolicyError(
        "The worker model endpoint must be an explicit host.containers.internal local gateway.",
      );
    }
  }
  if (providerKey) target.OPENAI_API_KEY = providerKey;
  if (baseUrl) target.OPENAI_BASE_URL = baseUrl;
  if (model) target.OPENAI_MODEL = model;

  target.CI = "true";
  target.NO_COLOR = "1";
  target.GIT_OPTIONAL_LOCKS = "0";
  target.GIT_TERMINAL_PROMPT = "0";
  target.QWEN_CODE_UNATTENDED_RETRY = "0";
  target.QWEN_USAGE_STATISTICS_ENABLED = "false";
  target.QWEN_CODE_SUPPRESS_YOLO_WARNING = "1";
  return target;
}

export function fixedCheckCommand(check, task) {
  switch (check) {
    case "diff-check":
      return ["git", ["diff", "--check", task.baseSha, "--"]];
    case "agent-policy-tests":
      return ["node", ["--test", "tests/agent-worker-policy.test.mjs", "tests/agent-worker-host-guard.test.mjs", "tests/agent-worker-container.test.mjs"]];
    case "lint":
      return ["npm", ["run", "lint"]];
    case "full-test":
      return ["npm", ["test"]];
    default:
      throw new AgentPolicyError(`Unknown fixed check: ${check}`);
  }
}

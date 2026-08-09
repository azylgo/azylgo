const SHA_PATTERN = /^[a-f0-9]{40}$/;
const TASK_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,79}$/;

export const TASK_VERSION = 1;
export const QWEN_CODE_VERSION = "0.21.8";
export const EXTERNAL_WRITE_RISKS = Object.freeze(["ENG-0", "ENG-1", "ENG-2"]);

export const PROTECTED_SELECTORS = Object.freeze([
  ".git/**",
  ".github/**",
  ".qwen/**",
  ".azylgo/**",
  ".env",
  ".env/**",
  ".dev.vars",
  ".dev.vars/**",
  "AGENTS.md",
  "AI_DESIGN.md",
  "docs/codex-release-workflow.md",
  "docs/design/decisions.md",
  "tools/agent/**",
  "package.json",
  "package-lock.json",
  "wrangler.jsonc",
  "drizzle/**",
  "db/**",
  "worker/**",
  "containers/**",
  "app/admin/**",
  "app/api/admin/**",
  "app/api/auth/**",
  "lib/auth.ts",
  "lib/portal-auth.ts",
  "scripts/deploy-**",
  "scripts/ensure-cloudflare-**",
  "scripts/verify-**",
]);

export const CHECK_IDS = Object.freeze([
  "diff-check",
  "agent-policy-tests",
  "lint",
  "full-test",
]);

const LIMIT_DEFAULTS = Object.freeze({
  maxFiles: 8,
  maxDiffLines: 800,
  maxWallSeconds: 900,
  maxToolCalls: 40,
  maxTurns: 24,
});

const LIMIT_RANGES = Object.freeze({
  maxFiles: [1, 20],
  maxDiffLines: [1, 2_000],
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

export function buildQwenArgs(task) {
  return [
    "--safe-mode",
    "--yolo",
    "--output-format",
    "stream-json",
    "--max-session-turns",
    String(task.limits.maxTurns),
    "--max-wall-time",
    `${task.limits.maxWallSeconds}s`,
    "--max-tool-calls",
    String(task.limits.maxToolCalls),
    "--exclude-tools",
    "agent",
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
  if (providerKey) target.OPENAI_API_KEY = providerKey;
  if (baseUrl) target.OPENAI_BASE_URL = baseUrl;
  if (model) target.OPENAI_MODEL = model;

  target.CI = "true";
  target.NO_COLOR = "1";
  target.QWEN_CODE_SAFE_MODE = "true";
  target.QWEN_USAGE_STATISTICS_ENABLED = "false";
  target.QWEN_CODE_SUPPRESS_YOLO_WARNING = "1";
  return target;
}

export function fixedCheckCommand(check, task) {
  switch (check) {
    case "diff-check":
      return ["git", ["diff", "--check", task.baseSha, "--"]];
    case "agent-policy-tests":
      return ["node", ["--test", "tests/agent-worker-policy.test.mjs"]];
    case "lint":
      return ["npm", ["run", "lint"]];
    case "full-test":
      return ["npm", ["test"]];
    default:
      throw new AgentPolicyError(`Unknown fixed check: ${check}`);
  }
}

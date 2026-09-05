import { spawn } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { observeWranglerRunner } from "./wrangler-runner-diagnostics.mjs";

const VERSION_ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const BUILD_SHA_PATTERN = /^[a-f0-9]{40}$/;
const MAX_WRANGLER_OUTPUT_BYTES = 4 * 1024 * 1024;
const DEFAULT_AUTHORIZATION_ATTEMPTS = 6;
const DEFAULT_CONFIRMATION_ATTEMPTS = 12;
const DEFAULT_REQUIRED_BASELINE_CONFIRMATIONS = 3;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

class RetryableWorkerVersionReadError extends Error {
  constructor() {
    super("Worker version metadata could not be read.");
    this.name = "RetryableWorkerVersionReadError";
  }
}
export function parseActiveWorkerVersion(deployment) {
  invariant(
    deployment && typeof deployment === "object" && !Array.isArray(deployment),
    "Production Worker deployment status is invalid.",
  );
  const versions = deployment.versions;
  invariant(
    Array.isArray(versions)
      && versions.length === 1
      && versions[0]
      && typeof versions[0] === "object"
      && !Array.isArray(versions[0])
      && versions[0].percentage === 100,
    "Production must have exactly one Worker version serving 100%.",
  );
  const versionId = versions[0].version_id;
  invariant(
    typeof versionId === "string" && VERSION_ID_PATTERN.test(versionId),
    "The active Worker version ID is missing or invalid.",
  );
  return Object.freeze({ versionId, percentage: 100 });
}

export async function readActiveWorkerVersion(statusPath, { readFileImpl = readFile } = {}) {
  invariant(
    typeof statusPath === "string" && statusPath.length > 0 && statusPath.length <= 4096,
    "Worker deployment status path is invalid.",
  );
  const deployment = JSON.parse(await readFileImpl(statusPath, "utf8"));
  return parseActiveWorkerVersion(deployment);
}

export async function captureActiveWorkerVersion({
  statusPath,
  githubOutputPath,
  readFileImpl = readFile,
  appendFileImpl = appendFile,
}) {
  invariant(
    typeof githubOutputPath === "string"
      && githubOutputPath.length > 0
      && githubOutputPath.length <= 4096,
    "GITHUB_OUTPUT path is invalid.",
  );
  const active = await readActiveWorkerVersion(statusPath, { readFileImpl });
  await appendFileImpl(
    githubOutputPath,
    `version_id=${active.versionId}\nworker_present=true\n`,
    "utf8",
  );
  return active;
}

export function assertExpectedActiveWorkerVersion(deployment, expectedVersionId) {
  invariant(
    typeof expectedVersionId === "string" && VERSION_ID_PATTERN.test(expectedVersionId),
    "Expected Worker version ID is invalid.",
  );
  const active = parseActiveWorkerVersion(deployment);
  invariant(
    active.versionId === expectedVersionId,
    "The active Worker changed after the rollback baseline was captured.",
  );
  return active;
}

export function assertOwnedWorkerVersion(version, {
  expectedVersionId,
  expectedBuildSha,
  expectedTag,
  expectedMessage,
}) {
  invariant(version && typeof version === "object" && !Array.isArray(version), "Worker version is invalid.");
  invariant(
    typeof expectedVersionId === "string" && VERSION_ID_PATTERN.test(expectedVersionId),
    "Expected Worker version ID is invalid.",
  );
  invariant(
    typeof expectedBuildSha === "string" && BUILD_SHA_PATTERN.test(expectedBuildSha),
    "Expected Worker build SHA is invalid.",
  );
  invariant(
    typeof expectedTag === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(expectedTag),
    "Expected Worker version tag is invalid.",
  );
  invariant(
    typeof expectedMessage === "string"
      && expectedMessage.length > 0
      && expectedMessage.length <= 512,
    "Expected Worker version message is invalid.",
  );
  invariant(version.id === expectedVersionId, "Active Worker version metadata does not match its ID.");
  invariant(
    version.annotations?.["workers/tag"] === expectedTag
      && version.annotations?.["workers/message"] === expectedMessage,
    "The active Worker version is not owned by this release.",
  );
  const bindings = version.resources?.bindings;
  invariant(Array.isArray(bindings), "Active Worker version bindings are invalid.");
  const buildBindings = bindings.filter((binding) => binding?.name === "AZYLGO_BUILD_SHA");
  invariant(
    buildBindings.length === 1
      && buildBindings[0]?.type === "plain_text"
      && buildBindings[0]?.text === expectedBuildSha,
    "The active Worker version does not contain this release build identity.",
  );
  return Object.freeze({
    versionId: expectedVersionId,
    buildSha: expectedBuildSha,
    tag: expectedTag,
  });
}

function validateReleaseOwnership({ expectedBuildSha, expectedTag, expectedMessage }) {
  invariant(
    typeof expectedBuildSha === "string" && BUILD_SHA_PATTERN.test(expectedBuildSha),
    "Expected Worker build SHA is invalid.",
  );
  invariant(
    typeof expectedTag === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(expectedTag),
    "Expected Worker version tag is invalid.",
  );
  invariant(
    typeof expectedMessage === "string"
      && expectedMessage.length > 0
      && expectedMessage.length <= 512,
    "Expected Worker version message is invalid.",
  );
  return Object.freeze({ expectedBuildSha, expectedTag, expectedMessage });
}

function boundedInteger(value, { minimum, maximum, label }) {
  invariant(
    Number.isInteger(value) && value >= minimum && value <= maximum,
    `${label} is invalid.`,
  );
  return value;
}

async function classifyRollbackVersion({
  deployment,
  baselineVersionId,
  releaseOwnership,
  readVersion,
}) {
  const active = parseActiveWorkerVersion(deployment);
  if (active.versionId === baselineVersionId) {
    return Object.freeze({ kind: "baseline", versionId: active.versionId });
  }
  let version;
  try {
    version = await readVersion(active.versionId);
  } catch {
    throw new RetryableWorkerVersionReadError();
  }
  assertOwnedWorkerVersion(version, {
    expectedVersionId: active.versionId,
    ...releaseOwnership,
  });
  return Object.freeze({ kind: "owned-release", versionId: active.versionId });
}

export async function restoreActiveWorkerVersion({
  baselineVersionId,
  expectedBuildSha,
  expectedTag,
  expectedMessage,
  readStatus,
  readVersion,
  rollback,
  sleepImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  authorizationAttempts = DEFAULT_AUTHORIZATION_ATTEMPTS,
  confirmationAttempts = DEFAULT_CONFIRMATION_ATTEMPTS,
  requiredBaselineConfirmations = DEFAULT_REQUIRED_BASELINE_CONFIRMATIONS,
  authorizationDelayMs = 1_000,
  confirmationDelayMs = 5_000,
  maxRollbackAttempts = 3,
}) {
  invariant(
    typeof baselineVersionId === "string" && VERSION_ID_PATTERN.test(baselineVersionId),
    "Rollback baseline Worker version ID is invalid.",
  );
  const releaseOwnership = validateReleaseOwnership({
    expectedBuildSha,
    expectedTag,
    expectedMessage,
  });
  invariant(typeof readStatus === "function", "Worker status reader is required.");
  invariant(typeof readVersion === "function", "Worker version reader is required.");
  invariant(typeof rollback === "function", "Worker rollback operation is required.");
  invariant(typeof sleepImpl === "function", "Worker rollback delay is invalid.");
  boundedInteger(authorizationAttempts, {
    minimum: 2,
    maximum: 20,
    label: "Worker rollback authorization attempt count",
  });
  boundedInteger(confirmationAttempts, {
    minimum: 2,
    maximum: 60,
    label: "Worker rollback confirmation attempt count",
  });
  boundedInteger(requiredBaselineConfirmations, {
    minimum: 2,
    maximum: confirmationAttempts,
    label: "Worker rollback stable-baseline confirmation count",
  });
  boundedInteger(authorizationDelayMs, {
    minimum: 0,
    maximum: 30_000,
    label: "Worker rollback authorization delay",
  });
  boundedInteger(confirmationDelayMs, {
    minimum: 0,
    maximum: 30_000,
    label: "Worker rollback confirmation delay",
  });
  boundedInteger(maxRollbackAttempts, {
    minimum: 1,
    maximum: 10,
    label: "Worker rollback operation limit",
  });

  let previousVersionId = "";
  let authorizationAttemptsUsed = 0;
  let authorized = false;
  for (let attempt = 1; attempt <= authorizationAttempts; attempt += 1) {
    authorizationAttemptsUsed = attempt;
    let deployment;
    try {
      deployment = await readStatus();
    } catch {
      previousVersionId = "";
      if (attempt < authorizationAttempts) {
        await sleepImpl(authorizationDelayMs);
        continue;
      }
      break;
    }
    let classified;
    try {
      classified = await classifyRollbackVersion({
        deployment,
        baselineVersionId,
        releaseOwnership,
        readVersion,
      });
    } catch (error) {
      if (!(error instanceof RetryableWorkerVersionReadError)) throw error;
      previousVersionId = "";
      if (attempt < authorizationAttempts) {
        await sleepImpl(authorizationDelayMs);
        continue;
      }
      break;
    }
    if (classified.versionId === previousVersionId) {
      authorized = true;
      break;
    }
    previousVersionId = classified.versionId;
    if (attempt < authorizationAttempts) await sleepImpl(authorizationDelayMs);
  }
  invariant(
    authorized,
    "The active Worker did not stabilize on an authorized version before rollback.",
  );

  let rollbackCount = 1;
  let successfulRollbackCount = 0;
  let successfulFence = false;
  try {
    await rollback(baselineVersionId);
    successfulRollbackCount += 1;
    successfulFence = true;
  } catch {
    // A bounded retry still has to complete before the baseline can be trusted.
  }

  let baselineStreak = 0;
  let ownedVersionId = "";
  let ownedVersionStreak = 0;
  let confirmationAttemptsUsed = 0;
  for (let attempt = 1; attempt <= confirmationAttempts; attempt += 1) {
    confirmationAttemptsUsed = attempt;
    let deployment;
    try {
      deployment = await readStatus();
    } catch {
      baselineStreak = 0;
      ownedVersionId = "";
      ownedVersionStreak = 0;
      if (attempt < confirmationAttempts) {
        await sleepImpl(confirmationDelayMs);
        continue;
      }
      break;
    }
    let classified;
    try {
      classified = await classifyRollbackVersion({
        deployment,
        baselineVersionId,
        releaseOwnership,
        readVersion,
      });
    } catch (error) {
      if (!(error instanceof RetryableWorkerVersionReadError)) throw error;
      baselineStreak = 0;
      ownedVersionId = "";
      ownedVersionStreak = 0;
      if (attempt < confirmationAttempts) {
        await sleepImpl(confirmationDelayMs);
        continue;
      }
      break;
    }
    if (classified.kind === "baseline") {
      ownedVersionId = "";
      ownedVersionStreak = 0;
      if (!successfulFence) {
        baselineStreak = 0;
        if (rollbackCount < maxRollbackAttempts) {
          rollbackCount += 1;
          try {
            await rollback(baselineVersionId);
            successfulRollbackCount += 1;
            successfulFence = true;
          } catch {
            // A later bounded attempt may still establish the required fence.
          }
        }
      } else {
        baselineStreak += 1;
        if (baselineStreak >= requiredBaselineConfirmations) {
          return Object.freeze({
            ok: true,
            rollbackCount,
            successfulRollbackCount,
            authorizationAttemptsUsed,
            confirmationAttemptsUsed,
            stableBaselineConfirmations: baselineStreak,
            sensitiveValuesRecorded: false,
          });
        }
      }
    } else {
      baselineStreak = 0;
      if (classified.versionId === ownedVersionId) {
        ownedVersionStreak += 1;
      } else {
        ownedVersionId = classified.versionId;
        ownedVersionStreak = 1;
      }
      if (ownedVersionStreak >= 2) {
        successfulFence = false;
        if (rollbackCount < maxRollbackAttempts) {
          rollbackCount += 1;
          try {
            await rollback(baselineVersionId);
            successfulRollbackCount += 1;
            successfulFence = true;
          } catch {
            // Confirmation remains authoritative after an ambiguous command response.
          }
        }
        ownedVersionId = "";
        ownedVersionStreak = 0;
      }
    }
    if (attempt < confirmationAttempts) await sleepImpl(confirmationDelayMs);
  }
  throw new Error("Rollback did not restore a stable exact Worker baseline at 100% traffic.");
}

export async function runWranglerCommand(
  args,
  {
    spawnImpl = spawn,
    environment = process.env,
    maxOutputBytes = MAX_WRANGLER_OUTPUT_BYTES,
  } = {},
) {
  invariant(Array.isArray(args) && args.length > 0, "Wrangler arguments are invalid.");
  invariant(
    args.every((argument) => typeof argument === "string" && !argument.includes("\0")),
    "Wrangler argument is invalid.",
  );
  boundedInteger(maxOutputBytes, {
    minimum: 1_024,
    maximum: 16 * 1024 * 1024,
    label: "Wrangler output limit",
  });
  const executable = process.platform === "win32" ? "npx.cmd" : "npx";
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(executable, ["--no-install", "wrangler", ...args], {
        env: { ...environment },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch {
      reject(new Error("Unable to start the scoped Wrangler command."));
      return;
    }
    const stdout = [];
    const commandDiagnostic = observeWranglerRunner(child);
    let outputBytes = 0;
    let settled = false;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // The process may already have exited.
      }
      reject(new Error(message));
    };
    child.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        fail("Scoped Wrangler output exceeded its safety limit.");
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) fail("Scoped Wrangler output exceeded its safety limit.");
    });
    child.once("error", () => fail("Unable to start the scoped Wrangler command."));
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      if (signal || code !== 0) {
        process.stderr.write(JSON.stringify({
          kind: "wrangler-command-failure",
          operation: args[0],
          ...commandDiagnostic(),
        }) + "\n");
        reject(new Error("Scoped Wrangler command failed."));
        return;
      }
      resolve(Buffer.concat(stdout).toString("utf8"));
    });
  });
}

function parseWranglerJson(text, label) {
  invariant(typeof text === "string" && text.length > 0, `${label} response is empty.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} response is invalid.`);
  }
}

export function createWranglerRollbackOperations({
  workerName,
  configPath,
  rollbackMessage,
  runCommandImpl = runWranglerCommand,
}) {
  invariant(
    typeof workerName === "string" && /^[A-Za-z0-9_-]{1,63}$/.test(workerName),
    "Cloudflare Worker name is invalid.",
  );
  invariant(
    typeof configPath === "string"
      && configPath.length > 0
      && configPath.length <= 4096
      && !/[\r\n\0]/.test(configPath),
    "Wrangler config path is invalid.",
  );
  invariant(
    typeof rollbackMessage === "string"
      && rollbackMessage.length > 0
      && rollbackMessage.length <= 512
      && !/[\r\n\0]/.test(rollbackMessage),
    "Worker rollback message is invalid.",
  );
  invariant(typeof runCommandImpl === "function", "Wrangler command runner is invalid.");
  const common = ["--name", workerName, "--config", configPath];
  return Object.freeze({
    readStatus: async () => parseWranglerJson(
      await runCommandImpl(["deployments", "status", ...common, "--json"]),
      "Worker deployment status",
    ),
    readVersion: async (versionId) => {
      invariant(
        typeof versionId === "string" && VERSION_ID_PATTERN.test(versionId),
        "Worker version ID is invalid.",
      );
      return parseWranglerJson(
        await runCommandImpl(["versions", "view", versionId, ...common, "--json"]),
        "Worker version metadata",
      );
    },
    rollback: async (versionId) => {
      invariant(
        typeof versionId === "string" && VERSION_ID_PATTERN.test(versionId),
        "Worker rollback version ID is invalid.",
      );
      await runCommandImpl([
        "rollback",
        versionId,
        ...common,
        "--yes",
        "--message",
        rollbackMessage,
      ]);
    },
  });
}

export async function main(argv = process.argv.slice(2)) {
  const [action, statusPath, expectedVersionId] = argv;
  if (action === "capture" && argv.length === 2) {
    const active = await captureActiveWorkerVersion({
      statusPath,
      githubOutputPath: process.env.GITHUB_OUTPUT,
    });
    console.log(JSON.stringify({
      ok: true,
      action,
      percentage: active.percentage,
      sensitiveValuesRecorded: false,
    }));
    return;
  }
  if (action === "print" && argv.length === 2) {
    const active = await readActiveWorkerVersion(statusPath);
    process.stdout.write(active.versionId);
    return;
  }
  if (action === "assert" && argv.length === 3) {
    const deployment = JSON.parse(await readFile(statusPath, "utf8"));
    assertExpectedActiveWorkerVersion(deployment, expectedVersionId);
    console.log(JSON.stringify({
      ok: true,
      action,
      activeVersionMatchesBaseline: true,
      sensitiveValuesRecorded: false,
    }));
    return;
  }
  if (action === "assert-owned" && argv.length === 3) {
    const version = JSON.parse(await readFile(statusPath, "utf8"));
    assertOwnedWorkerVersion(version, {
      expectedVersionId,
      expectedBuildSha: process.env.GITHUB_SHA,
      expectedTag: process.env.AZYLGO_PRODUCT_VERSION,
      expectedMessage: `AzylGo ${process.env.AZYLGO_PRODUCT_VERSION} package ${process.env.AZYLGO_PACKAGE_VERSION} schema ${process.env.AZYLGO_SCHEMA_VERSION} ${process.env.GITHUB_SHA}`,
    });
    console.log(JSON.stringify({
      ok: true,
      action,
      ownedByCurrentRelease: true,
      sensitiveValuesRecorded: false,
    }));
    return;
  }
  if (action === "restore" && argv.length === 2) {
    const expectedMessage = `AzylGo ${process.env.AZYLGO_PRODUCT_VERSION} package ${process.env.AZYLGO_PACKAGE_VERSION} schema ${process.env.AZYLGO_SCHEMA_VERSION} ${process.env.GITHUB_SHA}`;
    const operations = createWranglerRollbackOperations({
      workerName: process.env.CLOUDFLARE_WORKER_NAME,
      configPath: "dist/server/wrangler.json",
      rollbackMessage: `Automated Worker-only rollback after failed AzylGo v1 verification for ${process.env.GITHUB_SHA}`,
    });
    const result = await restoreActiveWorkerVersion({
      baselineVersionId: statusPath,
      expectedBuildSha: process.env.GITHUB_SHA,
      expectedTag: process.env.AZYLGO_PRODUCT_VERSION,
      expectedMessage,
      ...operations,
    });
    console.log(JSON.stringify({ action, ...result }));
    return;
  }
  throw new Error(
    "Usage: cloudflare-active-deployment.mjs <capture|print|assert|assert-owned|restore> <json-path> [expected-version-id]",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

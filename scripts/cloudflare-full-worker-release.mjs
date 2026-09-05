import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { retainedCabinetWorkers } from "./cloudflare-retained-cabinet.mjs";
import {
  assertExpectedActiveWorkerVersion,
  assertOwnedWorkerVersion,
  createWranglerRollbackOperations,
  parseActiveWorkerVersion,
  restoreActiveWorkerVersion,
  runWranglerCommand,
} from "./cloudflare-active-deployment.mjs";

// The full-cabinet managed set is exactly these seven auxiliary/staff Workers.
// The private AI Worker (azylgo-private-ai-eu) is an external prerequisite with
// its own release pipeline; it is verified for readiness, never deployed or
// rolled back here. The public apex Worker (azylgo) is deployed separately by
// the caller after this cabinet, using the existing apex deploy mechanics.
export const FULL_WORKER_ORDER = Object.freeze([
  "audit.wrangler.jsonc",
  "processing.wrangler.jsonc",
  "export.wrangler.jsonc",
  "deletion.wrangler.jsonc",
  "maintenance.wrangler.jsonc",
  "notifications.wrangler.jsonc",
  "staff.wrangler.jsonc",
]);

const WORKER_NAME = /^[A-Za-z0-9_-]{1,63}$/;
const VERSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA = /^[a-f0-9]{40}$/;
const CLOUDFLARE_WORKER_NOT_FOUND_CODES = new Set([10007, 10090]);
const MAX_PROBE_BODY_BYTES = 32_768;
// `wrangler deploy` applies these settings outside the Worker version. Restoring
// an earlier version therefore cannot restore their previous state. Keep the
// first full-cabinet install available, but fail the complete preflight before
// any mutation when an existing Worker would cross this rollback boundary.
const NON_VERSIONED_TOPOLOGY_FIELDS = Object.freeze([
  "route",
  "routes",
  "triggers",
  "workers_dev",
  "preview_urls",
  "containers",
  "observability",
  "logpush",
  "tail_consumers",
  "streaming_tail_consumers",
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function releaseIdentity(environment = process.env) {
  const buildSha = String(environment.GITHUB_SHA || "").toLowerCase();
  const tag = String(environment.AZYLGO_PRODUCT_VERSION || "");
  const packageVersion = String(environment.AZYLGO_PACKAGE_VERSION || "");
  const schemaVersion = String(environment.AZYLGO_SCHEMA_VERSION || "");
  invariant(SHA.test(buildSha), "GITHUB_SHA is invalid.");
  invariant(/^[A-Za-z0-9._-]{1,64}$/.test(tag), "Release tag is invalid.");
  invariant(/^[A-Za-z0-9._-]{1,64}$/.test(packageVersion), "Package version is invalid.");
  invariant(/^[A-Za-z0-9._-]{1,64}$/.test(schemaVersion), "Schema version is invalid.");
  return Object.freeze({
    buildSha,
    tag,
    message: `AzylGo ${tag} package ${packageVersion} schema ${schemaVersion} ${buildSha}`,
  });
}

export function classifyWorkerProbe(status, body) {
  if (Number.isInteger(status) && status >= 200 && status < 300) {
    return Object.freeze({ state: "existing" });
  }
  const errors = body && typeof body === "object" && Array.isArray(body.errors)
    ? body.errors : [];
  if (
    status === 404
    && body?.success === false
    && errors.length > 0
    && errors.every((error) => (
      error && typeof error === "object"
      && CLOUDFLARE_WORKER_NOT_FOUND_CODES.has(Number(error.code))
    ))
  ) {
    return Object.freeze({ state: "absent" });
  }
  throw new Error("Cloudflare Worker existence could not be classified safely.");
}

async function boundedProbeBody(response) {
  const text = await response.text();
  invariant(new TextEncoder().encode(text).byteLength <= MAX_PROBE_BODY_BYTES, "Worker probe response is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Worker probe response is invalid.");
  }
}

export async function probeWorker(worker, {
  environment = process.env,
  fetchImpl = fetch,
} = {}) {
  invariant(WORKER_NAME.test(worker), "Cloudflare Worker name is invalid.");
  const accountId = String(environment.CLOUDFLARE_ACCOUNT_ID || "");
  const token = String(environment.CLOUDFLARE_API_TOKEN || "");
  invariant(/^[a-f0-9]{32}$/i.test(accountId), "Cloudflare account ID is invalid.");
  invariant(token.length >= 20 && token.length <= 4096 && !/[\r\n\0]/.test(token), "Cloudflare API token is invalid.");
  const response = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(worker)}`,
    {
      method: "GET",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (response.ok) {
    await response.body?.cancel();
    return Object.freeze({ state: "existing" });
  }
  return classifyWorkerProbe(response.status, await boundedProbeBody(response));
}

async function readSpecs(configDir) {
  const specs = [];
  for (const file of FULL_WORKER_ORDER) {
    const configPath = path.join(configDir, file);
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const worker = String(config.name || "");
    invariant(WORKER_NAME.test(worker), `${file} has an invalid Worker name.`);
    specs.push(Object.freeze({ file, configPath, worker, config }));
  }
  invariant(new Set(specs.map((spec) => spec.worker)).size === specs.length, "Full-release Worker names are not unique.");
  return specs;
}

async function currentDeployment(spec, runCommand = runWranglerCommand) {
  return JSON.parse(await runCommand([
    "deployments", "status",
    "--name", spec.worker,
    "--config", spec.configPath,
    "--json",
  ]));
}

async function currentOwnedVersion(spec, identity, runCommand = runWranglerCommand) {
  const active = parseActiveWorkerVersion(await currentDeployment(spec, runCommand));
  const version = JSON.parse(await runCommand([
    "versions", "view", active.versionId,
    "--name", spec.worker,
    "--config", spec.configPath,
    "--json",
  ]));
  assertOwnedWorkerVersion(version, {
    expectedVersionId: active.versionId,
    expectedBuildSha: identity.buildSha,
    expectedTag: identity.tag,
    expectedMessage: identity.message,
  });
  return active;
}

export async function captureFullWorkerBaselines({
  configDir,
  evidenceDir,
  probe = probeWorker,
  runCommand = runWranglerCommand,
}) {
  const specs = await readSpecs(configDir);
  const workers = [];
  for (const spec of specs) {
    const classified = await probe(spec.worker);
    if (classified.state === "absent") {
      workers.push({ config: spec.file, worker: spec.worker, state: "absent" });
      continue;
    }
    const active = parseActiveWorkerVersion(await currentDeployment(spec, runCommand));
    workers.push({
      config: spec.file,
      worker: spec.worker,
      state: "existing",
      versionId: active.versionId,
      percentage: active.percentage,
    });
  }
  const evidence = { result: "pass", workers, sensitiveValuesRecorded: false };
  await writeFile(
    path.join(evidenceDir, "full-worker-baselines.json"),
    JSON.stringify(evidence, null, 2) + "\n",
    "utf8",
  );
  return evidence;
}

function validateBaseline(baseline, spec) {
  invariant(baseline && baseline.worker === spec.worker && baseline.config === spec.file, `${spec.file} baseline is invalid.`);
  invariant(baseline.state === "absent" || baseline.state === "existing", `${spec.file} baseline state is invalid.`);
  if (baseline.state === "existing") invariant(VERSION_ID.test(baseline.versionId), `${spec.file} baseline version is invalid.`);
}

export function nonVersionedRollbackRisks(config) {
  invariant(
    config && typeof config === "object" && !Array.isArray(config),
    "Rendered Worker config is invalid.",
  );
  const risks = NON_VERSIONED_TOPOLOGY_FIELDS.filter((field) => (
    Object.hasOwn(config, field)
  ));
  if (
    config.queues
    && typeof config.queues === "object"
    && !Array.isArray(config.queues)
    && Object.hasOwn(config.queues, "consumers")
  ) {
    risks.push("queues.consumers");
  }
  return Object.freeze(risks);
}

export function assertExistingWorkerRollbackTopologySafe(specs, baselineByConfig) {
  invariant(Array.isArray(specs), "Full-release Worker specs are invalid.");
  invariant(baselineByConfig instanceof Map, "Full-release Worker baselines are invalid.");
  for (const spec of specs) {
    const baseline = baselineByConfig.get(spec.file);
    validateBaseline(baseline, spec);
    if (baseline.state !== "existing") continue;
    const risks = nonVersionedRollbackRisks(spec.config);
    invariant(
      risks.length === 0,
      `${spec.worker}: refusing deployment because an existing Worker config contains `
        + `non-versioned topology that version rollback cannot restore (${risks.join(", ")}).`,
    );
  }
  return true;
}

export async function deployFullWorkers({
  configDir,
  evidenceDir,
  environment = process.env,
  probe = probeWorker,
  runCommand = runWranglerCommand,
}) {
  const identity = releaseIdentity(environment);
  const specs = await readSpecs(configDir);
  const baselineEvidence = JSON.parse(await readFile(path.join(evidenceDir, "full-worker-baselines.json"), "utf8"));
  const baselineByConfig = new Map((baselineEvidence.workers ?? []).map((worker) => [worker.config, worker]));
  invariant(baselineByConfig.size === specs.length, "The private Worker rollback baseline set is incomplete.");
  const retained = retainedCabinetWorkers(environment);
  // These Workers are never deployed in recovery. Prove exact ownership before
  // excluding them from the mutation set; ordinary rollback guards stay intact.
  for (const spec of specs.filter(spec => retained.has(spec.worker))) {
    const record = retained.get(spec.worker);
    const baseline = baselineByConfig.get(spec.file);
    validateBaseline(baseline, spec);
    invariant(baseline.state === "existing" && record.config === spec.file, "Retained Worker is not installed.");
    invariant(baseline.versionId === record.versionId, "Retained Worker version changed.");
    const active = await currentOwnedVersion(spec, { ...identity, buildSha: record.buildSha,
      message: `AzylGo ${identity.tag} package ${environment.AZYLGO_PACKAGE_VERSION} schema ${environment.AZYLGO_SCHEMA_VERSION} ${record.buildSha}` }, runCommand);
    invariant(active.versionId === baseline.versionId, "Retained Worker changed after baseline capture.");
  }
  // This is intentionally a whole-set preflight. A later per-Worker check would
  // discover the rollback gap only after earlier Workers had already mutated.
  assertExistingWorkerRollbackTopologySafe(specs.filter(spec => !retained.has(spec.worker)), baselineByConfig);
  const attempts = [];
  const deployed = [];
  const attemptsPath = path.join(evidenceDir, "full-worker-attempts.json");
  const resultPath = path.join(evidenceDir, "full-worker-deployments.json");
  const saveDeployments = () => writeFile(resultPath, JSON.stringify({
    result: deployed.length === specs.length ? "pass" : "in-progress",
    workers: deployed, sensitiveValuesRecorded: false,
  }, null, 2) + "\n", "utf8");
  for (const spec of specs) {
    const baseline = baselineByConfig.get(spec.file);
    validateBaseline(baseline, spec);
    const before = await probe(spec.worker);
    if (baseline.state === "absent") {
      invariant(before.state === "absent", `${spec.worker} appeared after the absent baseline was captured.`);
    } else {
      invariant(before.state === "existing", `${spec.worker} disappeared after its baseline was captured.`);
      assertExpectedActiveWorkerVersion(await currentDeployment(spec, runCommand), baseline.versionId);
    }
    if (retained.has(spec.worker)) {
      const record = retained.get(spec.worker);
      deployed.push({ config: spec.file, worker: spec.worker, baselineState: "existing",
        deployedVersionId: baseline.versionId, ownershipVerified: true, retained: true,
        buildSha: record.buildSha, runtimeSourceUnchanged: true });
      await saveDeployments();
      process.stdout.write(JSON.stringify({ worker: spec.worker, result: "retained-unchanged", buildSha: record.buildSha }) + "\n");
      continue; // No attempt entry: rollback must not touch a retained Worker.
    }
    attempts.push({
      config: spec.file,
      worker: spec.worker,
      baselineState: baseline.state,
      ...(baseline.versionId ? { baselineVersionId: baseline.versionId } : {}),
    });
    await writeFile(
      attemptsPath,
      JSON.stringify({ workers: attempts, sensitiveValuesRecorded: false }, null, 2) + "\n",
      "utf8",
    );
    await runCommand([
      "deploy",
      "--config", spec.configPath,
      "--strict",
      "--tag", identity.tag,
      "--message", identity.message,
    ]);
    const active = await currentOwnedVersion(spec, identity, runCommand);
    deployed.push({
      config: spec.file,
      worker: spec.worker,
      baselineState: baseline.state,
      ...(baseline.versionId ? { baselineVersionId: baseline.versionId } : {}),
      deployedVersionId: active.versionId,
      ownershipVerified: true,
    });
    await saveDeployments();
    process.stdout.write(JSON.stringify({ worker: spec.worker, result: "deployed" }) + "\n");
  }
  return Object.freeze({ workers: deployed });
}

export async function rollbackFullWorkerAttempts({
  attempts,
  restoreExisting,
  probe,
  assertOwned,
  deleteWorker,
}) {
  invariant(Array.isArray(attempts), "Full-release Worker attempts are invalid.");
  const results = [];
  for (const attempted of attempts.toReversed()) {
    invariant(attempted?.baselineState === "existing" || attempted?.baselineState === "absent", "Worker attempt baseline is invalid.");
    if (attempted.baselineState === "existing") {
      invariant(VERSION_ID.test(attempted.baselineVersionId), "Existing Worker baseline version is invalid.");
      const result = await restoreExisting(attempted);
      results.push({ worker: attempted.worker, baselineState: "existing", restored: result.ok === true });
      continue;
    }
    const current = await probe(attempted.worker);
    if (current.state === "absent") {
      results.push({ worker: attempted.worker, baselineState: "absent", removed: false, alreadyAbsent: true });
      continue;
    }
    await assertOwned(attempted);
    await deleteWorker(attempted);
    const after = await probe(attempted.worker);
    invariant(after.state === "absent", `New Worker ${attempted.worker} was not removed by rollback.`);
    results.push({ worker: attempted.worker, baselineState: "absent", removed: true, alreadyAbsent: false });
  }
  return Object.freeze(results);
}

export async function rollbackFullWorkers({
  configDir,
  evidenceDir,
  environment = process.env,
  probe = probeWorker,
  runCommand = runWranglerCommand,
}) {
  const identity = releaseIdentity(environment);
  let attempts = [];
  try {
    const evidence = JSON.parse(await readFile(path.join(evidenceDir, "full-worker-attempts.json"), "utf8"));
    attempts = Array.isArray(evidence.workers) ? evidence.workers : [];
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const specs = new Map((await readSpecs(configDir)).map((spec) => [spec.file, spec]));
  const rollbackPath = path.join(evidenceDir, "full-worker-rollbacks.json");
  const results = await rollbackFullWorkerAttempts({
    attempts,
    probe,
    restoreExisting: async (attempted) => {
      const spec = specs.get(attempted.config);
      invariant(spec?.worker === attempted.worker, "Existing Worker rollback target is invalid.");
      const operations = createWranglerRollbackOperations({
        workerName: spec.worker,
        configPath: spec.configPath,
        rollbackMessage: `Automated full-cabinet rollback for ${identity.buildSha}`,
        runCommandImpl: runCommand,
      });
      return restoreActiveWorkerVersion({
        baselineVersionId: attempted.baselineVersionId,
        expectedBuildSha: identity.buildSha,
        expectedTag: identity.tag,
        expectedMessage: identity.message,
        ...operations,
      });
    },
    assertOwned: async (attempted) => {
      const spec = specs.get(attempted.config);
      invariant(spec?.worker === attempted.worker, "New Worker rollback target is invalid.");
      await currentOwnedVersion(spec, identity, runCommand);
    },
    deleteWorker: async (attempted) => {
      const spec = specs.get(attempted.config);
      invariant(spec?.worker === attempted.worker, "New Worker deletion target is invalid.");
      await runCommand(["delete", "--name", spec.worker, "--config", spec.configPath, "--force"]);
    },
  });
  await writeFile(
    rollbackPath,
    JSON.stringify({
      result: attempts.length === 0 ? "not-required" : "pass",
      workers: results,
      sensitiveValuesRecorded: false,
    }, null, 2) + "\n",
    "utf8",
  );
  return Object.freeze({ workers: results });
}

export async function main(args = process.argv.slice(2), environment = process.env) {
  const [action] = args;
  if (args.length !== 1 || !new Set(["capture", "deploy", "rollback"]).has(action)) {
    throw new Error("Usage: cloudflare-full-worker-release.mjs <capture|deploy|rollback>");
  }
  const configDir = String(environment.AZYLGO_FULL_RELEASE_CONFIG_DIR || "");
  const evidenceDir = String(environment.AZYLGO_FULL_RELEASE_EVIDENCE_DIR || "");
  invariant(configDir && evidenceDir, "Full-release config and evidence directories are required.");
  if (action === "capture") return captureFullWorkerBaselines({ configDir, evidenceDir });
  if (action === "deploy") return deployFullWorkers({ configDir, evidenceDir, environment });
  return rollbackFullWorkers({ configDir, evidenceDir, environment });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

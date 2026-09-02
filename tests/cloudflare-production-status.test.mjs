import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  assertExpectedActiveWorkerVersion,
  assertOwnedWorkerVersion,
  captureActiveWorkerVersion,
  createWranglerRollbackOperations,
  parseActiveWorkerVersion,
  restoreActiveWorkerVersion,
} from "../scripts/cloudflare-active-deployment.mjs";

const workflowUrl = new URL(
  "../.github/workflows/deploy-cloudflare-production.yml",
  import.meta.url,
);

const BASELINE_VERSION_ID = "11111111-1111-4111-8111-111111111111";
const CURRENT_RELEASE_VERSION_ID = "22222222-2222-4222-8222-222222222222";
const FOREIGN_VERSION_ID = "33333333-3333-4333-8333-333333333333";
const CURRENT_BUILD_SHA = "a".repeat(40);
const CURRENT_RELEASE_TAG = "v1";
const CURRENT_RELEASE_MESSAGE = `AzylGo v1 package 1.0.0 schema 0026 ${CURRENT_BUILD_SHA}`;

function activeDeployment({ versionId = BASELINE_VERSION_ID, percentage = 100 } = {}) {
  return { versions: [{ version_id: versionId, percentage }] };
}

function ownedWorkerVersion({
  versionId = CURRENT_RELEASE_VERSION_ID,
  buildSha = CURRENT_BUILD_SHA,
  tag = CURRENT_RELEASE_TAG,
  message = CURRENT_RELEASE_MESSAGE,
  bindings,
} = {}) {
  return {
    id: versionId,
    annotations: { "workers/tag": tag, "workers/message": message },
    resources: {
      bindings: bindings ?? [
        { name: "UNRELATED_BINDING", type: "plain_text", text: "preserved" },
        { name: "AZYLGO_BUILD_SHA", type: "plain_text", text: buildSha },
      ],
    },
  };
}

function extractNamedWorkflowStep(workflow, name) {
  const normalized = workflow.replace(/\r\n?/g, "\n");
  const marker = `      - name: ${name}\n`;
  assert.equal(normalized.split(marker).length - 1, 1, `expected one step named ${name}`);
  const start = normalized.indexOf(marker);
  const nextStep = normalized.indexOf("\n      - name: ", start + marker.length);
  const nextJob = normalized.indexOf("\n  cutover_aliases:", start + marker.length);
  const boundaries = [nextStep, nextJob].filter((value) => value >= 0);
  return normalized.slice(start, boundaries.length ? Math.min(...boundaries) : undefined);
}

test("active Worker baseline parser accepts only one exact 100% version", () => {
  const parsed = parseActiveWorkerVersion(activeDeployment());
  assert.deepEqual(parsed, { versionId: BASELINE_VERSION_ID, percentage: 100 });
  assert.equal(Object.isFrozen(parsed), true);

  const rejected = [
    ["undefined deployment", undefined],
    ["null deployment", null],
    ["primitive deployment", true],
    ["old list response", [activeDeployment()]],
    ["missing versions", {}],
    ["null versions", { versions: null }],
    ["object versions", { versions: {} }],
    ["empty versions", { versions: [] }],
    ["null version", { versions: [null] }],
    ["primitive version", { versions: [true] }],
    ["array version", { versions: [[BASELINE_VERSION_ID, 100]] }],
    ["split traffic", { versions: [
      { version_id: BASELINE_VERSION_ID, percentage: 50 },
      { version_id: FOREIGN_VERSION_ID, percentage: 50 },
    ] }],
    ["duplicate 100% entries", { versions: [
      { version_id: BASELINE_VERSION_ID, percentage: 100 },
      { version_id: BASELINE_VERSION_ID, percentage: 100 },
    ] }],
    ["missing percentage", { versions: [{ version_id: BASELINE_VERSION_ID }] }],
    ["null percentage", activeDeployment({ percentage: null })],
    ["string percentage", activeDeployment({ percentage: "100" })],
    ["99 percent", activeDeployment({ percentage: 99 })],
    ["zero percent", activeDeployment({ percentage: 0 })],
    ["over 100 percent", activeDeployment({ percentage: 101 })],
    ["non-finite percentage", activeDeployment({ percentage: Number.POSITIVE_INFINITY })],
    ["missing version ID", { versions: [{ percentage: 100 }] }],
    ["null version ID", activeDeployment({ versionId: null })],
    ["numeric version ID", activeDeployment({ versionId: 1 })],
    ["object-coerced version ID", activeDeployment({
      versionId: { toString: () => BASELINE_VERSION_ID },
    })],
    ["malformed version ID", activeDeployment({ versionId: "not-a-version" })],
    ["space-padded version ID", activeDeployment({ versionId: ` ${BASELINE_VERSION_ID}` })],
    ["newline-padded version ID", activeDeployment({ versionId: `${BASELINE_VERSION_ID}\n` })],
  ];
  for (const [label, deployment] of rejected) {
    assert.throws(() => parseActiveWorkerVersion(deployment), undefined, label);
  }

  assert.deepEqual(
    assertExpectedActiveWorkerVersion(activeDeployment(), BASELINE_VERSION_ID),
    parsed,
  );
  assert.throws(() => assertExpectedActiveWorkerVersion(
    activeDeployment({ versionId: FOREIGN_VERSION_ID }), BASELINE_VERSION_ID,
  ));
  assert.throws(() => assertExpectedActiveWorkerVersion(
    activeDeployment(), ` ${BASELINE_VERSION_ID}`,
  ));
});

test("baseline capture writes GitHub output only after a valid parse", async () => {
  const writes = [];
  const captured = await captureActiveWorkerVersion({
    statusPath: "worker-before.json",
    githubOutputPath: "github-output.txt",
    readFileImpl: async (path, encoding) => {
      assert.equal(path, "worker-before.json");
      assert.equal(encoding, "utf8");
      return JSON.stringify(activeDeployment());
    },
    appendFileImpl: async (...args) => writes.push(args),
  });
  assert.deepEqual(captured, { versionId: BASELINE_VERSION_ID, percentage: 100 });
  assert.deepEqual(writes, [[
    "github-output.txt",
    `version_id=${BASELINE_VERSION_ID}\nworker_present=true\n`,
    "utf8",
  ]]);

  for (const [label, statusText] of [
    ["invalid JSON", "{not-json"],
    ["old list response", JSON.stringify([activeDeployment()])],
    ["split traffic", JSON.stringify({ versions: [
      { version_id: BASELINE_VERSION_ID, percentage: 50 },
      { version_id: FOREIGN_VERSION_ID, percentage: 50 },
    ] })],
    ["string percentage", JSON.stringify(activeDeployment({ percentage: "100" }))],
    ["unsafe ID", JSON.stringify(activeDeployment({ versionId: ` ${BASELINE_VERSION_ID}` }))],
  ]) {
    const rejectedWrites = [];
    await assert.rejects(captureActiveWorkerVersion({
      statusPath: "worker-before.json",
      githubOutputPath: "github-output.txt",
      readFileImpl: async () => statusText,
      appendFileImpl: async (...args) => rejectedWrites.push(args),
    }), undefined, label);
    assert.deepEqual(rejectedWrites, [], `${label} must not publish outputs`);
  }
});

test("Worker version ownership requires exact id, tag, message and one plain-text build binding", () => {
  const expected = {
    expectedVersionId: CURRENT_RELEASE_VERSION_ID,
    expectedBuildSha: CURRENT_BUILD_SHA,
    expectedTag: CURRENT_RELEASE_TAG,
    expectedMessage: CURRENT_RELEASE_MESSAGE,
  };
  const exact = ownedWorkerVersion();
  const ownership = assertOwnedWorkerVersion(exact, expected);
  assert.deepEqual(ownership, {
    versionId: CURRENT_RELEASE_VERSION_ID,
    buildSha: CURRENT_BUILD_SHA,
    tag: CURRENT_RELEASE_TAG,
  });
  assert.equal(Object.isFrozen(ownership), true);

  const exactBuild = { name: "AZYLGO_BUILD_SHA", type: "plain_text", text: CURRENT_BUILD_SHA };
  const rejected = [
    ["null metadata", null],
    ["array metadata", []],
    ["missing metadata", {}],
    ["foreign version ID", { ...exact, id: FOREIGN_VERSION_ID }],
    ["missing annotations", { ...exact, annotations: undefined }],
    ["foreign tag", ownedWorkerVersion({ tag: "foreign" })],
    ["foreign message", ownedWorkerVersion({ message: `${CURRENT_RELEASE_MESSAGE}-foreign` })],
    ["missing resources", { ...exact, resources: undefined }],
    ["non-array bindings", { ...exact, resources: { bindings: {} } }],
    ["missing build binding", ownedWorkerVersion({ bindings: [] })],
    ["wrong build type", ownedWorkerVersion({ bindings: [
      { ...exactBuild, type: "secret_text" },
    ] })],
    ["foreign build SHA", ownedWorkerVersion({ bindings: [
      { ...exactBuild, text: "b".repeat(40) },
    ] })],
    ["duplicate exact build binding", ownedWorkerVersion({ bindings: [exactBuild, exactBuild] })],
    ["duplicate mixed build binding", ownedWorkerVersion({ bindings: [
      exactBuild, { ...exactBuild, type: "secret_text" },
    ] })],
  ];
  for (const [label, version] of rejected) {
    assert.throws(() => assertOwnedWorkerVersion(version, expected), undefined, label);
  }

  for (const [label, overrides] of [
    ["unsafe expected ID", { expectedVersionId: ` ${CURRENT_RELEASE_VERSION_ID}` }],
    ["invalid expected SHA", { expectedBuildSha: "A".repeat(40) }],
    ["invalid expected tag", { expectedTag: "bad tag" }],
    ["empty expected message", { expectedMessage: "" }],
  ]) {
    assert.throws(() => assertOwnedWorkerVersion(exact, { ...expected, ...overrides }), undefined, label);
  }
});

function createRollbackHarness(statuses, {
  authorizationAttempts = 6,
  confirmationAttempts = 12,
  requiredBaselineConfirmations = 3,
  maxRollbackAttempts = 3,
  rollbackResults = [],
  versionForId = (versionId) => versionId === FOREIGN_VERSION_ID
    ? ownedWorkerVersion({ versionId, tag: "foreign" })
    : ownedWorkerVersion({ versionId }),
} = {}) {
  let statusIndex = 0;
  const rollbackCalls = [];
  const versionReads = [];
  const delays = [];
  const run = () => restoreActiveWorkerVersion({
    baselineVersionId: BASELINE_VERSION_ID,
    expectedBuildSha: CURRENT_BUILD_SHA,
    expectedTag: CURRENT_RELEASE_TAG,
    expectedMessage: CURRENT_RELEASE_MESSAGE,
    authorizationAttempts,
    confirmationAttempts,
    requiredBaselineConfirmations,
    maxRollbackAttempts,
    authorizationDelayMs: 0,
    confirmationDelayMs: 0,
    readStatus: async () => {
      assert.ok(statusIndex < statuses.length, "unexpected Worker status read");
      const next = statuses[statusIndex];
      statusIndex += 1;
      if (next instanceof Error) throw next;
      return typeof next === "string" ? activeDeployment({ versionId: next }) : next;
    },
    readVersion: async (versionId) => {
      versionReads.push(versionId);
      return versionForId(versionId);
    },
    rollback: async (versionId) => {
      const callIndex = rollbackCalls.length;
      rollbackCalls.push(versionId);
      const outcome = rollbackResults[callIndex];
      if (outcome instanceof Error) throw outcome;
    },
    sleepImpl: async (delay) => delays.push(delay),
  });
  return {
    run,
    rollbackCalls,
    versionReads,
    delays,
    statusReads: () => statusIndex,
  };
}

test("rollback state machine handles baseline-to-owned activation before one exact rollback", async () => {
  const lateOwned = createRollbackHarness([
    BASELINE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  const result = await lateOwned.run();
  assert.deepEqual(lateOwned.rollbackCalls, [BASELINE_VERSION_ID]);
  assert.equal(result.rollbackCount, 1);
  assert.equal(result.stableBaselineConfirmations, 3);
  assert.equal(lateOwned.statusReads(), 6);

  const ownedStable = createRollbackHarness([
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  await ownedStable.run();
  assert.deepEqual(ownedStable.rollbackCalls, [BASELINE_VERSION_ID]);
  assert.deepEqual(ownedStable.versionReads, [
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
  ]);
});

test("rollback state machine rejects foreign or churning state before mutation", async () => {
  for (const [label, statuses, authorizationAttempts] of [
    ["baseline to foreign", [BASELINE_VERSION_ID, FOREIGN_VERSION_ID], 6],
    ["owned to foreign", [CURRENT_RELEASE_VERSION_ID, FOREIGN_VERSION_ID], 6],
    ["authorized churn", [
      BASELINE_VERSION_ID,
      CURRENT_RELEASE_VERSION_ID,
      BASELINE_VERSION_ID,
      CURRENT_RELEASE_VERSION_ID,
    ], 4],
  ]) {
    const harness = createRollbackHarness(statuses, { authorizationAttempts });
    await assert.rejects(harness.run(), undefined, label);
    assert.deepEqual(harness.rollbackCalls, [], `${label} must not mutate Cloudflare`);
  }
});

test("rollback authorization retries transient read-only status failures", async () => {
  const harness = createRollbackHarness([
    new Error("transient authorization status failure"),
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  const result = await harness.run();
  assert.equal(result.authorizationAttemptsUsed, 3);
  assert.deepEqual(harness.rollbackCalls, [BASELINE_VERSION_ID]);
});

test("rollback retries transient owned-version metadata reads without trusting foreign metadata", async () => {
  let authorizationViews = 0;
  const authorization = createRollbackHarness([
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ], {
    versionForId: (versionId) => {
      authorizationViews += 1;
      if (authorizationViews === 1) throw new Error("transient version view failure");
      return ownedWorkerVersion({ versionId });
    },
  });
  const authorizationResult = await authorization.run();
  assert.equal(authorizationResult.authorizationAttemptsUsed, 3);
  assert.deepEqual(authorization.rollbackCalls, [BASELINE_VERSION_ID]);

  let confirmationViews = 0;
  const confirmation = createRollbackHarness([
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ], {
    versionForId: (versionId) => {
      confirmationViews += 1;
      if (confirmationViews === 1) throw new Error("transient version view failure");
      return ownedWorkerVersion({ versionId });
    },
  });
  const confirmationResult = await confirmation.run();
  assert.equal(confirmationResult.rollbackCount, 2);
  assert.deepEqual(confirmation.rollbackCalls, [
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
});
test("ambiguous rollback responses are resolved from authoritative status", async () => {
  const acceptedWithoutResponse = createRollbackHarness([
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ], { rollbackResults: [new Error("response lost")] });
  const acceptedResult = await acceptedWithoutResponse.run();
  assert.equal(acceptedResult.rollbackCount, 2);
  assert.equal(acceptedResult.successfulRollbackCount, 1);
  assert.deepEqual(acceptedWithoutResponse.rollbackCalls, [
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);

  const rejectedWithoutResponse = createRollbackHarness([
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ], { rollbackResults: [new Error("request not accepted")] });
  const retriedResult = await rejectedWithoutResponse.run();
  assert.equal(retriedResult.rollbackCount, 2);
  assert.deepEqual(rejectedWithoutResponse.rollbackCalls, [
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  assert.equal(retriedResult.successfulRollbackCount, 1);

  const neverCompleted = createRollbackHarness([
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ], {
    confirmationAttempts: 4,
    rollbackResults: [
      new Error("local spawn failure"),
      new Error("local spawn failure"),
      new Error("local spawn failure"),
    ],
  });
  await assert.rejects(neverCompleted.run(), /stable exact Worker baseline/);
  assert.deepEqual(neverCompleted.rollbackCalls, [
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
});

test("rollback confirmation tolerates transient and stale owned status but requires stable baseline", async () => {
  const staleOwned = createRollbackHarness([
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  const staleResult = await staleOwned.run();
  assert.equal(staleResult.rollbackCount, 1);
  assert.deepEqual(staleOwned.rollbackCalls, [BASELINE_VERSION_ID]);

  const transient = createRollbackHarness([
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    new Error("transient status failure"),
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  const transientResult = await transient.run();
  assert.equal(transientResult.rollbackCount, 1);
  assert.equal(transientResult.confirmationAttemptsUsed, 4);

  const latePersistentOwned = createRollbackHarness([
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);
  const fencedResult = await latePersistentOwned.run();
  assert.equal(fencedResult.rollbackCount, 2);
  assert.deepEqual(latePersistentOwned.rollbackCalls, [
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
  ]);

  const neverBaseline = createRollbackHarness([
    BASELINE_VERSION_ID,
    BASELINE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
    CURRENT_RELEASE_VERSION_ID,
  ], { confirmationAttempts: 4 });
  await assert.rejects(neverBaseline.run(), /stable exact Worker baseline/);
});

test("Wrangler rollback operations use only bounded exact status, view and rollback commands", async () => {
  const calls = [];
  const outputs = [
    JSON.stringify(activeDeployment()),
    JSON.stringify(ownedWorkerVersion()),
    "rollback complete",
  ];
  const operations = createWranglerRollbackOperations({
    workerName: "azylgo",
    configPath: "dist/server/wrangler.json",
    rollbackMessage: `Automated rollback for ${CURRENT_BUILD_SHA}`,
    runCommandImpl: async (args) => {
      calls.push(args);
      return outputs.shift();
    },
  });
  assert.deepEqual(await operations.readStatus(), activeDeployment());
  assert.deepEqual(
    await operations.readVersion(CURRENT_RELEASE_VERSION_ID),
    ownedWorkerVersion(),
  );
  await operations.rollback(BASELINE_VERSION_ID);
  assert.deepEqual(calls, [
    [
      "deployments", "status",
      "--name", "azylgo",
      "--config", "dist/server/wrangler.json",
      "--json",
    ],
    [
      "versions", "view", CURRENT_RELEASE_VERSION_ID,
      "--name", "azylgo",
      "--config", "dist/server/wrangler.json",
      "--json",
    ],
    [
      "rollback", BASELINE_VERSION_ID,
      "--name", "azylgo",
      "--config", "dist/server/wrangler.json",
      "--yes", "--message", `Automated rollback for ${CURRENT_BUILD_SHA}`,
    ],
  ]);
});
test("production Worker upload and rollback enforce the exact active-version contract", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const captureBlock = extractNamedWorkflowStep(
    workflow, "Capture active Worker version for automatic code rollback",
  );
  const dryRunBlock = extractNamedWorkflowStep(
    workflow, "Verify strict Wrangler production dry run",
  );
  const deployBlock = extractNamedWorkflowStep(
    workflow, "Deploy Worker with complete v1 bindings",
  );
  const rollbackBlock = extractNamedWorkflowStep(
    workflow, "Roll back Worker code after failed deployment verification",
  );

  assert.match(captureBlock, /wrangler deployments status/);
  assert.match(captureBlock, /--json > "\$\{evidence_dir\}\/worker-before\.json"/);
  assert.match(captureBlock, /cloudflare-active-deployment\.mjs capture/);
  assert.doesNotMatch(workflow, /wrangler deployments list/);

  assert.equal(dryRunBlock.match(/wrangler deploy\b/g)?.length, 1);
  assert.match(dryRunBlock, /--config dist\/server\/wrangler-deploy\.json/);
  assert.doesNotMatch(dryRunBlock, /--config dist\/server\/wrangler\.json/);
  assert.match(dryRunBlock, /--dry-run/);
  assert.match(dryRunBlock, /--strict/);

  assert.equal(deployBlock.match(/wrangler deploy\b/g)?.length, 1);
  assert.match(deployBlock, /--secrets-file "\$\{secrets_file\}"/);
  assert.doesNotMatch(deployBlock, /--dry-run|--strict/);
  const lateStatus = deployBlock.indexOf("wrangler deployments status");
  const lateBaselineAssert = deployBlock.indexOf("cloudflare-active-deployment.mjs assert");
  const attempted = deployBlock.indexOf("'attempted=true'");
  const upload = deployBlock.indexOf("npx --no-install wrangler deploy", attempted);
  const actualDeploy = deployBlock.slice(upload);
  assert.ok(lateStatus >= 0 && lateStatus < lateBaselineAssert);
  assert.ok(lateBaselineAssert < attempted && attempted < upload);
  assert.match(actualDeploy, /--config dist\/server\/wrangler-deploy\.json/);
  assert.doesNotMatch(actualDeploy, /--config dist\/server\/wrangler\.json/);
  assert.match(deployBlock, /AZYLGO_PREVIOUS_WORKER_VERSION_ID:/);
  assert.match(
    deployBlock,
    /cloudflare-active-deployment\.mjs assert[\s\\]+.*AZYLGO_PREVIOUS_WORKER_VERSION_ID/s,
  );

  assert.match(rollbackBlock, /AZYLGO_PREVIOUS_WORKER_VERSION_ID:/);
  assert.match(
    rollbackBlock,
    /select-cloudflare-deploy-credential\.mjs run deploy --[\s\\]+node scripts\/cloudflare-active-deployment\.mjs restore/,
  );
  assert.match(
    rollbackBlock,
    /cloudflare-active-deployment\.mjs restore[\s\\]+.*AZYLGO_PREVIOUS_WORKER_VERSION_ID/s,
  );
  assert.match(rollbackBlock, /worker-rollback-restoration\.json/);
  assert.doesNotMatch(
    rollbackBlock,
    /wrangler deployments status|wrangler versions view|wrangler rollback|worker-rollback-current-version/,
  );
  assert.match(rollbackBlock, /timeout-minutes: 10/);
});

function extractPendingMigrationGate(workflow) {
  const startMarker = "// D1_PENDING_MIGRATION_GATE_START";
  const endMarker = "// D1_PENDING_MIGRATION_GATE_END";
  const start = workflow.indexOf(startMarker);
  const end = workflow.indexOf(endMarker);
  assert.ok(start >= 0 && end > start, "pending migration gate markers must be ordered");
  return workflow.slice(start + startMarker.length, end);
}

function wranglerMigrationListOutput(migrations) {
  if (migrations.length === 0) {
    return "\u001B[32m✅ No migrations to apply!\u001B[0m\n";
  }
  const width = Math.max("Name".length, ...migrations.map((name) => name.length));
  const border = (left, fill, right) => `${left}${fill.repeat(width + 2)}${right}`;
  const row = (value) => `│ ${value.padEnd(width)} │`;
  return [
    "Migrations to be applied:",
    border("┌", "─", "┐"),
    row("Name"),
    border("├", "─", "┤"),
    ...migrations.map(row),
    border("└", "─", "┘"),
    "",
  ].join("\n");
}

async function runPendingMigrationGate(gateScript, migrations) {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-d1-migration-gate-"));
  const outputPath = join(directory, "wrangler-output.txt");
  try {
    await writeFile(outputPath, wranglerMigrationListOutput(migrations), "utf8");
    return spawnSync(process.execPath, ["--input-type=module"], {
      input: gateScript,
      encoding: "utf8",
      env: {
        ...process.env,
        D1_PENDING_MIGRATIONS_PATH: outputPath,
      },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("v1 has one production deploy workflow and no competing legacy path", async () => {
  const workflowDirectory = new URL("../.github/workflows/", import.meta.url);
  const workflowNames = await readdir(workflowDirectory);
  const productionDeployWorkflows = workflowNames
    .filter((name) => /^deploy-.*production.*\.ya?ml$/.test(name))
    .sort();

  assert.deepEqual(productionDeployWorkflows, ["deploy-cloudflare-production.yml"]);
  for (const obsolete of [
    "deploy-cloudflare-production-temporary-non-eu.yml",
    "deploy-intake-r1-production.yml",
    "configure-app-sites-domain.yml",
    "configure-poczta-sites-domain.yml",
    "repair-cloudflare-branded-domains.yml",
  ]) {
    await assert.rejects(
      access(new URL(obsolete, workflowDirectory), constants.F_OK),
      (error) => error?.code === "ENOENT",
    );
  }
  for (const obsoleteDirectPath of [
    "../scripts/deploy-cloudflare-direct.mjs",
    "../tests/cloudflare-direct-deploy.test.mjs",
  ]) {
    await assert.rejects(
      access(new URL(obsoleteDirectPath, import.meta.url), constants.F_OK),
      (error) => error?.code === "ENOENT",
    );
  }
});

test("production workflow uses the exact v1 release gates and status contract", async () => {
  const workflow = (await readFile(workflowUrl, "utf8")).replace(/\r\n?/g, "\n");

  assert.match(workflow, /^name: Deploy AzylGo production$/m);
  assert.match(workflow, /group: cloudflare-production/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(
    workflow,
    /deploy:\n\s+name: Build, gate and deploy AzylGo v1\n\s+if: \$\{\{ always\(\) \}\}/,
  );
  assert.match(workflow, /statuses: write/);
  assert.match(workflow, /AZYLGO_PRODUCT_VERSION: "v1"/);
  assert.match(workflow, /AZYLGO_PACKAGE_VERSION: "1\.0\.0"/);
  assert.match(workflow, /AZYLGO_SCHEMA_VERSION: "0026"/);
  assert.match(workflow, /npm run check:i18n/);
  assert.match(workflow, /node scripts\/verify-release\.mjs/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /npm run typegen:cloudflare:artifact/);
  assert.match(workflow, /npm run typecheck/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run test:unit/);
  assert.match(
    workflow,
    /wrangler deploy --config dist\/server\/wrangler-deploy\.json --dry-run --strict/,
  );
  assert.match(workflow, /--tag "\$\{AZYLGO_PRODUCT_VERSION\}"/);
  assert.match(workflow, /--arg context "azylgo\/production"/);
  assert.match(workflow, /node scripts\/ensure-cloudflare-email-sending\.mjs/);
  assert.doesNotMatch(workflow, /config\.ai = \{ binding: "AI" \}/);
  assert.match(workflow, /binding\?\.type === "service"/);
  assert.match(workflow, /binding\?\.type === "workflow"/);
  assert.match(workflow, /PRIVATE_AI_SERVICE/);
  assert.match(workflow, /PRIVATE_AI_DOCUMENT_ANALYSIS/);
  assert.doesNotMatch(workflow, /--keep-vars/);
  assert.match(workflow, /statuses\/\$\{GITHUB_SHA\}/);
  assert.doesNotMatch(workflow, /production-life-to-law|temporary-non-eu-production/);
  assert.doesNotMatch(workflow, /workers\.dev/i);
});

test("manual production dispatch fails closed outside main before privileged work", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const guard = workflow.indexOf("Reject non-main production dispatch");
  const checkout = workflow.indexOf("Check out main");
  const credentials = workflow.indexOf("Probe capabilities and select the scoped Cloudflare credential bundle");
  const firstMutation = workflow.indexOf("Apply reviewed additive D1 migrations");
  const deploy = workflow.indexOf("Deploy Worker with complete v1 bindings");

  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /if: github\.ref != 'refs\/heads\/main'/);
  assert.match(workflow, /production deploys must run from refs\/heads\/main/);
  assert.ok(guard >= 0 && guard < checkout);
  assert.ok(checkout < credentials && credentials < firstMutation && firstMutation < deploy);
});

test("local and pull-request release gates build once and reuse the generated Worker artifact", async () => {
  const [packageJson, pullRequestWorkflow] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(
      new URL("../.github/workflows/validate-pull-request.yml", import.meta.url),
      "utf8",
    ),
  ]);
  const scripts = packageJson.scripts;

  assert.equal(scripts["deploy:cloudflare"], undefined);
  assert.equal(
    scripts["check:cloudflare"],
    "npm run build && npm run check:cloudflare:artifact",
  );
  assert.match(scripts["check:cloudflare:artifact"], /wrangler deploy .* --dry-run --strict/);
  assert.equal(
    scripts["typegen:cloudflare"],
    "npm run build && npm run typegen:cloudflare:artifact",
  );
  assert.match(
    scripts["typegen:cloudflare:artifact"],
    /wrangler types --config dist\/server\/wrangler\.json --env-interface CloudflareEnv/,
  );
  assert.ok(scripts["release:check"].startsWith("npm run check:i18n && "));
  assert.equal(scripts["release:check"].match(/npm run build/g)?.length, 1);
  assert.match(scripts["release:check"], /npm run typegen:cloudflare:artifact/);
  assert.ok(
    scripts["release:check"].indexOf("npm run build")
      < scripts["release:check"].indexOf("npm run typegen:cloudflare:artifact")
      && scripts["release:check"].indexOf("npm run typegen:cloudflare:artifact")
      < scripts["release:check"].indexOf("npm run typecheck"),
  );
  assert.match(scripts["release:check"], /npm run check:cloudflare:artifact$/);

  const translations = pullRequestWorkflow.indexOf("npm run check:i18n");
  const buildAndTests = pullRequestWorkflow.indexOf("npm test");
  const typegen = pullRequestWorkflow.indexOf("npm run typegen:cloudflare:artifact");
  const dryRun = pullRequestWorkflow.indexOf("npm run check:cloudflare:artifact");
  assert.ok(
    translations >= 0
      && translations < buildAndTests
      && buildAndTests < typegen
      && typegen < dryRun,
  );
  assert.equal(pullRequestWorkflow.match(/npm test/g)?.length, 1);
  assert.doesNotMatch(pullRequestWorkflow, /npm run (?:check|typegen):cloudflare\s*$/m);
});

test("production workflow injects and verifies the restricted Cloudflare auth-mail binding", async () => {
  const [workflow, workerSecretHelper] = await Promise.all([
    readFile(workflowUrl, "utf8"),
    readFile(new URL("../scripts/ensure-cloudflare-worker-secrets.mjs", import.meta.url), "utf8"),
  ]);
  const cleanup = workflow.indexOf('"send_email",');
  const injection = workflow.indexOf("config.send_email = [{");
  const postDeploy = workflow.indexOf('binding?.type === "send_email"');

  assert.ok(cleanup >= 0 && injection > cleanup && postDeploy > injection);
  assert.match(workflow, /AZYLGO_AUTH_EMAIL_SENDER: "no-reply@auth\.azylgo\.pl"/);
  assert.match(workflow, /name: "AUTH_EMAIL"/);
  assert.match(workflow, /allowed_sender_addresses: \[authEmailSender\]/);
  assert.match(workflow, /JSON\.stringify\(\["no-reply@auth\.azylgo\.pl"\]\)/);
  assert.match(workflow, /destination_address !== undefined/);
  assert.match(workflow, /allowed_destination_addresses !== undefined/);
  assert.match(workerSecretHelper, /legacyRollbackSecretsPreserved/);
  assert.match(workerSecretHelper, /legacyRollbackSecretsRequired: false/);
  assert.match(workerSecretHelper, /socialProvidersConfigured/);
  assert.match(
    workerSecretHelper,
    /incomplete " \+ provider \+ " OAuth credential pair/,
  );
  assert.match(workerSecretHelper, /requires a complete Google OAuth credential pair/);
  for (const secretName of [
    "BETTER_AUTH_SECRET",
    "AZYLGO_RELEASE_SMOKE_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ]) {
    assert.match(workerSecretHelper, new RegExp(`"${secretName}"`));
  }
  assert.match(workerSecretHelper, /"APPLE_CLIENT_ID",\s*"APPLE_CLIENT_SECRET",/);
  assert.match(workerSecretHelper, /unsupportedSocialSecretsAbsent: \[\.\.\.UNSUPPORTED_SOCIAL_SECRETS\]/);
  assert.match(workerSecretHelper, /Production contains unsupported Apple OAuth Worker secret/);
  assert.match(
    workerSecretHelper,
    /requiredSecretsPresent: \[\.\.\.REQUIRED_SECRET_NAMES\]/,
  );
  assert.match(workflow, /--secrets-file "\$\{secrets_file\}"/);
  assert.match(workflow, /ensure-cloudflare-worker-secrets\.mjs audit/);
  assert.match(workflow, /ensure-cloudflare-worker-secrets\.mjs prepare/);
  assert.match(workflow, /ensure-cloudflare-worker-secrets\.mjs confirm/);
  assert.match(workflow, /for \(const name of requiredSecretNames\)/);
  assert.match(workflow, /Production is missing required Worker secret/);
  assert.doesNotMatch(workflow, /wrangler secret delete|method:\s*"DELETE"/);
});

test("production workflow preserves an exact optional previous PII rotation pair or fails closed", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const preflight = workflow.indexOf('namedBindings("INTAKE_PII_KEY_PREVIOUS")');
  const pairGate = workflow.indexOf("Previous PII key binding and key ID must already exist as one atomic pair");
  const preserveId = workflow.indexOf("config.vars.INTAKE_PII_PREVIOUS_KEY_ID = previousPii.keyId");
  const preserveSecret = workflow.indexOf('binding: "INTAKE_PII_KEY_PREVIOUS"');
  const postExpected = workflow.indexOf("expectedPiiBindings");
  const postDeployed = workflow.indexOf("deployedPiiBindings");

  assert.ok(preflight >= 0 && pairGate > preflight);
  assert.ok(preserveId > pairGate && preserveSecret > preserveId);
  assert.ok(postExpected > preserveSecret && postDeployed > postExpected);
  assert.match(workflow, /namedBindings\("INTAKE_PII_PREVIOUS_KEY_ID"\)/);
  assert.match(workflow, /previousKey\?\.type !== "secrets_store_secret"/);
  assert.match(workflow, /previousKeyId\?\.type !== "plain_text"/);
  assert.match(workflow, /previousId === piiCurrentKeyId/);
  assert.match(workflow, /deployed current PII key ID does not match/);
  assert.match(workflow, /JSON\.stringify\(deployedPiiBindings\) !== JSON\.stringify\(expectedPiiBindings\)/);
  assert.match(workflow, /JSON\.stringify\(deployedPiiIds\) !== JSON\.stringify\(expectedPiiIds\)/);
  assert.match(workflow, /previousPiiRotationPreserved/);
});

test("production D1 gate accepts only an approved pending migration suffix", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const gateScript = extractPendingMigrationGate(workflow);
  const migration0023 = "0023_intake_r1_procedure_unknown.sql";
  const migration0024 = "0024_life_to_law_idempotency.sql";
  const migration0025 = "0025_intake_procedure_rollback_bridge.sql";
  const migration0026 = "0026_private_ai_analysis_receipts.sql";

  for (const migrations of [
    [],
    [migration0026],
    [migration0025, migration0026],
    [migration0024, migration0025, migration0026],
    [migration0023, migration0024, migration0025, migration0026],
  ]) {
    const result = await runPendingMigrationGate(gateScript, migrations);
    assert.equal(
      result.status,
      0,
      `expected approved migration suffix to pass: ${result.stderr}`,
    );
    assert.match(result.stdout, /"pendingMigrationGate":"approved"/);
    assert.match(result.stdout, new RegExp(`"pendingMigrationCount":${migrations.length}`));
  }

  const rejectedCases = [
    ["0027_unreviewed.sql"],
    [migration0025, migration0024],
    ["0022_historical_backlog.sql", migration0023, migration0024, migration0025, migration0026],
    [migration0023, migration0025],
    [migration0023, migration0024],
    [migration0024],
    [migration0025],
  ];
  for (const migrations of rejectedCases) {
    const result = await runPendingMigrationGate(gateScript, migrations);
    assert.notEqual(result.status, 0, "unexpected migration sequence must fail closed");
    assert.match(result.stderr, /not the approved AzylGo v1 suffix/);
    for (const migration of migrations) {
      assert.doesNotMatch(result.stdout + result.stderr, new RegExp(migration.replaceAll(".", "\\.")));
    }
  }

  assert.doesNotMatch(
    workflow,
    /wrangler d1 migrations list[\s\S]*?\| tee "\$\{evidence_dir\}\/d1-pending-migrations-before\.txt"/,
  );
});

test("D1 evidence precedes migration and Worker rollback is followed by an apex smoke", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const previousWorker = workflow.indexOf("Capture active Worker version for automatic code rollback");
  const previousBuild = workflow.indexOf("Capture current apex build identity for exact rollback");
  const bookmark = workflow.indexOf("Capture D1 Time Travel bookmark and pending migrations");
  const emailPreflight = workflow.indexOf("Preflight Cloudflare Email Sending");
  const pending = workflow.indexOf("wrangler d1 migrations list");
  const migration = workflow.indexOf("Apply reviewed additive D1 migrations");
  const deploy = workflow.indexOf("Deploy Worker with complete v1 bindings");
  const postDeploy = workflow.indexOf("Verify required send_email binding and apex production release");
  const publicAuthSmoke = workflow.indexOf("Verify the live public auth surface without mutation");
  const authOnboardingSmoke = workflow.indexOf("Gate promotion on the exact-artifact auth and onboarding smoke");
  const rollback = workflow.indexOf("Roll back Worker code after failed deployment verification");
  const rollbackSmoke = workflow.indexOf("Verify rollback restored healthy apex Worker");

  assert.ok(previousWorker >= 0);
  assert.ok(previousBuild > previousWorker);
  assert.ok(emailPreflight >= 0 && emailPreflight < bookmark);
  assert.ok(bookmark > previousBuild);
  assert.ok(pending > bookmark);
  assert.ok(migration > pending);
  assert.ok(deploy > migration);
  assert.ok(postDeploy > deploy);
  assert.ok(publicAuthSmoke > postDeploy);
  assert.ok(authOnboardingSmoke > publicAuthSmoke);
  assert.ok(rollback > authOnboardingSmoke);
  assert.ok(rollbackSmoke > rollback);
  assert.match(workflow, /wrangler d1 time-travel info/);
  assert.match(workflow, /d1-pending-migrations-before\.txt/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /pre-deploy-apex-health\.json/);
  assert.match(workflow, /post-rollback-health\.json/);
  assert.match(workflow, /cloudflare-active-deployment\.mjs restore/);
  assert.match(workflow, /node scripts\/verify-production-rollback-identity\.mjs capture/);
  assert.match(workflow, /node scripts\/verify-production-rollback-identity\.mjs verify/);
  assert.match(workflow, /AZYLGO_PREVIOUS_BUILD_SHA: \$\{\{ steps\.previous_build\.outputs\.build_sha \}\}/);
  assert.match(workflow, /AZYLGO_NEW_BUILD_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /steps\.previous_build\.outputs\.build_sha != ''/);
  assert.match(workflow, /\(failure\(\) \|\| cancelled\(\)\)/);
  assert.match(workflow, /steps\.deploy\.outputs\.attempted == 'true'/);
  assert.doesNotMatch(workflow, /d1 time-travel restore/);
  assert.match(workflow, /Automatic D1 restore is forbidden/);
});

test("production status and app/www cutover require explicit auth-onboarding smoke evidence", async () => {
  const [workflow, renderedIntegration] = await Promise.all([
    readFile(workflowUrl, "utf8"),
    readFile(new URL("./rendered-html.test.mjs", import.meta.url), "utf8"),
  ]);
  const deploy = workflow.indexOf("Deploy Worker with complete v1 bindings");
  const liveBindings = workflow.indexOf("Verify required send_email binding and apex production release");
  const publicSmoke = workflow.indexOf("Verify the live public auth surface without mutation");
  const livePrepare = workflow.indexOf("Prepare an isolated live auth release identity");
  const liveRoute = workflow.indexOf("Create the isolated Cloudflare release-smoke mail route");
  const liveRouteActivation = workflow.indexOf("Require the Cloudflare mail route to remain stable through activation");
  const liveFlow = workflow.indexOf("Verify live signup, Cloudflare mail, OAuth credentials and mandatory onboarding");
  const liveRouteCleanup = workflow.indexOf("Remove the temporary Cloudflare release-smoke mail route");
  const liveQuiescence = workflow.indexOf("Expire the signed identity and close the late-write window");
  const liveCleanup = workflow.indexOf("Remove all synthetic live auth state after quiescence");
  const smoke = workflow.indexOf("Gate promotion on the exact-artifact auth and onboarding smoke");
  const rollback = workflow.indexOf("Roll back Worker code after failed deployment verification");
  const evidenceUpload = workflow.indexOf("Upload v1 release evidence");
  const apexStatus = workflow.indexOf("Publish apex deployment result");
  const aliasJob = workflow.indexOf("\n  cutover_aliases:");
  const evidenceDownload = workflow.indexOf("Download the gated production release evidence", aliasJob);
  const evidenceGate = workflow.indexOf("Require explicit public auth and onboarding smoke evidence before alias cutover", aliasJob);
  const aliasCutover = workflow.indexOf("Cut over and verify exact canonical redirects", aliasJob);
  const finalStatus = workflow.indexOf("Publish final AzylGo production result");

  assert.ok(deploy >= 0 && liveBindings > deploy);
  assert.ok(publicSmoke > liveBindings && livePrepare > publicSmoke);
  assert.ok(liveRoute > livePrepare && liveRouteActivation > liveRoute && liveFlow > liveRouteActivation);
  assert.ok(liveRouteCleanup > liveFlow && liveQuiescence > liveRouteCleanup);
  assert.ok(liveCleanup > liveQuiescence && smoke > liveCleanup && rollback > smoke);
  assert.ok(evidenceUpload > rollback && apexStatus > evidenceUpload);
  assert.ok(aliasJob > apexStatus);
  assert.ok(evidenceDownload > aliasJob && evidenceGate > evidenceDownload);
  assert.ok(aliasCutover > evidenceGate && finalStatus > aliasCutover);
  assert.match(workflow, /AZYLGO_AUTH_SMOKE_EVIDENCE_PATH:/);
  assert.match(workflow, /AZYLGO_PUBLIC_AUTH_SMOKE_EVIDENCE_PATH:/);
  assert.match(workflow, /node scripts\/verify-production-public-auth-surface\.mjs/);
  assert.match(workflow, /public-auth-surface-smoke\.json/);
  assert.match(workflow, /assertProductionPublicAuthSurfaceEvidence/);
  assert.match(workflow, /assertProductionLiveAuthEvidence/);
  assert.match(workflow, /assertProductionLiveAuthCleanupEvidence/);
  assert.match(workflow, /live-auth-flow\.json/);
  assert.match(workflow, /live-auth-cleanup\.json/);
  assert.match(workflow, /live-auth-quiescence\.json/);
  assert.match(workflow, /inFlightHandlerDrainElapsed !== true/);
  assert.match(workflow, /live-auth-mail-route-activation\.json/);
  assert.match(workflow, /live-auth-mail-route-cleanup\.json/);
  assert.match(workflow.slice(liveRouteActivation, liveFlow), /"45000"/);
  assert.match(workflow.slice(liveRouteActivation, liveFlow), /route\?\.subdomainState !== "verified_existing"/);
  assert.match(workflow.slice(liveRouteActivation, liveFlow), /route\?\.ruleState !== "existing"/);
  assert.match(workflow.slice(liveRouteActivation, liveFlow), /did not remain stable through activation/);
  assert.match(workflow, /priorAccountState !== "verified-onboarding"/);
  assert.match(workflow, /oauthStateRowsDeleted !== 1/);
  assert.doesNotMatch(workflow.slice(livePrepare, liveRoute), /tee .*live-auth-preparation/);
  assert.match(workflow, /--test-name-pattern="\^production release smoke captures verification and initializes the self workspace\$"/);
  assert.match(workflow, /auth-onboarding-smoke\.json/);
  assert.match(workflow, /actions\/download-artifact@v4/);
  assert.match(workflow, /Alias cutover is blocked: auth\/onboarding smoke evidence is missing or invalid/);
  assert.match(workflow, /liveAccountCreated !== false/);
  assert.match(workflow, /secretsOrTokensRecorded !== false/);
  assert.doesNotMatch(
    workflow.slice(smoke, rollback),
    /https:\/\/azylgo\.pl\/api\/auth\/sign-up\/email/,
  );
  assert.doesNotMatch(
    workflow.slice(publicSmoke, livePrepare),
    /method:\s*["']POST["']|sign-up\/email|sign-in\/social/,
  );

  for (const checkpoint of [
    "registration-request-accepted",
    "verification-message-captured",
    "canonical-confirmation-url-extracted",
    "confirmation-created-auto-session",
    "confirmation-page-redirected-to-onboarding",
    "mandatory-account-mode-rendered",
    "unconfigured-intake-blocked-server-side",
    "self-account-configured",
    "intake-workspace-initialized",
  ]) {
    assert.match(workflow, new RegExp(`"${checkpoint}"`));
    assert.match(renderedIntegration, new RegExp(`"${checkpoint}"`));
  }
  assert.match(renderedIntegration, /azylgo-release-smoke@example\.org/);
  assert.match(renderedIntegration, /emailTransport: "in-memory-send-email-capture"/);
  assert.match(renderedIntegration, /liveMailboxRequired: false/);
  assert.match(renderedIntegration, /secretsOrTokensRecorded: false/);
  assert.doesNotMatch(renderedIntegration, /Expected an AzylGo session cookie, received:/);
});

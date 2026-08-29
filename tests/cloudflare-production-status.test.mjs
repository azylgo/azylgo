import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const workflowUrl = new URL(
  "../.github/workflows/deploy-cloudflare-production.yml",
  import.meta.url,
);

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
  const workflow = await readFile(workflowUrl, "utf8");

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
  assert.match(workflow, /AZYLGO_SCHEMA_VERSION: "0025"/);
  assert.match(workflow, /node scripts\/verify-release\.mjs/);
  assert.match(workflow, /npm run build/);
  assert.match(
    workflow,
    /wrangler types \\\n\s+--config dist\/server\/wrangler\.json \\\n\s+--env-interface CloudflareEnv/,
  );
  assert.match(workflow, /npm run typecheck/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run test:unit/);
  assert.match(workflow, /wrangler deploy --config dist\/server\/wrangler\.json --dry-run --strict/);
  assert.match(workflow, /--tag "\$\{AZYLGO_PRODUCT_VERSION\}"/);
  assert.match(workflow, /--arg context "azylgo\/production"/);
  assert.match(workflow, /node scripts\/ensure-cloudflare-email-sending\.mjs/);
  assert.match(workflow, /config\.ai = \{ binding: "AI" \}/);
  assert.match(workflow, /binding\?\.type === "ai"/);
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

test("local release gates inspect the generated Worker config and expose no second deploy command", async () => {
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  const scripts = packageJson.scripts;

  assert.equal(scripts["deploy:cloudflare"], undefined);
  assert.match(
    scripts["check:cloudflare"],
    /wrangler deploy --config dist\/server\/wrangler\.json --dry-run --strict/,
  );
  assert.match(
    scripts["typegen:cloudflare"],
    /wrangler types --config dist\/server\/wrangler\.json --env-interface CloudflareEnv/,
  );
  assert.match(scripts["release:check"], /npm run typegen:cloudflare/);
  assert.ok(
    scripts["release:check"].indexOf("npm run typegen:cloudflare")
      < scripts["release:check"].indexOf("npm run typecheck"),
  );
  assert.match(
    scripts["release:check"],
    /wrangler deploy --config dist\/server\/wrangler\.json --dry-run --strict/,
  );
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

  for (const migrations of [
    [],
    [migration0025],
    [migration0024, migration0025],
    [migration0023, migration0024, migration0025],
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
    ["0026_unreviewed.sql"],
    [migration0025, migration0024],
    ["0022_historical_backlog.sql", migration0023, migration0024, migration0025],
    [migration0023, migration0025],
    [migration0023, migration0024],
    [migration0024],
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
  assert.match(workflow, /wrangler rollback[\s\S]*--yes/);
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
  assert.ok(liveRoute > livePrepare && liveFlow > liveRoute);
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
  assert.match(workflow, /live-auth-mail-route-cleanup\.json/);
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

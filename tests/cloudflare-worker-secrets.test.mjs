import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  auditCloudflareWorkerSecrets,
  confirmCloudflareWorkerSecrets,
  prepareCloudflareWorkerSecrets,
  safeCloudflareFailure,
} from "../scripts/ensure-cloudflare-worker-secrets.mjs";

const accountId = "a".repeat(32);
const workerName = "azylgo";
const token = "scoped-deploy-token-value";
const releaseSmokeSecret = "release-smoke-secret-" + "s".repeat(32);
const secretsFilePath = "/runner/azylgo-release-private/worker-secrets.json";

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function success(result) {
  return { success: true, errors: [], messages: [], result };
}

const baseSecrets = Object.freeze([
  { name: "BETTER_AUTH_SECRET", type: "secret_text" },
  { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
  { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
  { name: "BREVO_API_KEY", type: "secret_text" },
]);

const baseSettings = Object.freeze([
  { name: "BETTER_AUTH_SECRET", type: "secret_text" },
  { name: "GOOGLE_CLIENT_ID", type: "secret_text" },
  { name: "GOOGLE_CLIENT_SECRET", type: "secret_text" },
]);

function secretList(items = baseSecrets) {
  return success([...items]);
}

function settings(bindings = baseSettings) {
  return success({ bindings: [...bindings] });
}

function deployedSecrets() {
  return secretList([
    ...baseSecrets,
    { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
  ]);
}

function deployedSettings() {
  return settings([
    ...baseSettings,
    { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
  ]);
}

function queueFetch(responses, calls) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (responses.length === 0) throw new Error("Unexpected fetch.");
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(url, init) : next;
  };
}

function prepareOptions(fetchImpl, writes, overrides = {}) {
  return {
    accountId,
    workerName,
    releaseSmokeSecret,
    credential: { name: "primary", token },
    secretsFilePath,
    fetchImpl,
    sleepImpl: async () => {},
    writeSecretsFileImpl: async (filePath, content) => {
      writes.push({ filePath, content });
    },
    ...overrides,
  };
}

function confirmOptions(fetchImpl, overrides = {}) {
  return {
    accountId,
    workerName,
    credential: { name: "primary", token },
    fetchImpl,
    sleepImpl: async () => {},
    ...overrides,
  };
}

test("early audit is read-only and records no sensitive values", async () => {
  const calls = [];
  const evidence = await auditCloudflareWorkerSecrets(confirmOptions(queueFetch([
    json(secretList()),
    json(settings()),
  ], calls)));

  assert.deepEqual(calls.map((call) => call.init.method), ["GET", "GET"]);
  assert.equal(evidence.betterAuthSecretPresent, true);
  assert.equal(evidence.releaseSmokeSecretPresent, false);
  assert.deepEqual(evidence.socialProvidersConfigured, { google: true });
  assert.equal(evidence.sensitiveValuesRecorded, false);
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(token));
});

test("prepare audits both Cloudflare views and writes one runner-private additive payload", async () => {
  const calls = [];
  const writes = [];
  const evidence = await prepareCloudflareWorkerSecrets(prepareOptions(
    queueFetch([
      json(secretList()),
      json(settings()),
    ], calls),
    writes,
  ));

  assert.deepEqual(calls.map((call) => call.init.method), ["GET", "GET"]);
  assert.match(calls[0].url, /\/workers\/scripts\/azylgo\/secrets$/);
  assert.match(calls[1].url, /\/workers\/scripts\/azylgo\/settings$/);
  for (const call of calls) assert.equal(call.init.headers.authorization, `Bearer ${token}`);
  assert.deepEqual(writes, [{
    filePath: secretsFilePath,
    content: JSON.stringify({ AZYLGO_RELEASE_SMOKE_SECRET: releaseSmokeSecret }, null, 2) + "\n",
  }]);
  assert.deepEqual(evidence.secretsPreparedForAtomicDeploy, ["AZYLGO_RELEASE_SMOKE_SECRET"]);
  assert.equal(evidence.betterAuthSecretGenerated, false);
  assert.deepEqual(evidence.socialProvidersConfigured, { google: true });
  assert.deepEqual(evidence.legacyRollbackSecretsPreserved, ["BREVO_API_KEY"]);
  assert.equal(evidence.workerSecretCredentialSource, "primary");
  assert.equal(evidence.sensitiveValuesRecorded, false);
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(releaseSmokeSecret));
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(token));
});

test("prepare creates a missing Better Auth secret in the same atomic payload", async () => {
  const calls = [];
  const writes = [];
  const generatedSecret = "b".repeat(43);
  const secretsWithoutBetter = baseSecrets.filter((item) => item.name !== "BETTER_AUTH_SECRET");
  const settingsWithoutBetter = baseSettings.filter((item) => item.name !== "BETTER_AUTH_SECRET");
  let generations = 0;

  const evidence = await prepareCloudflareWorkerSecrets(prepareOptions(
    queueFetch([
      json(secretList(secretsWithoutBetter)),
      json(settings(settingsWithoutBetter)),
    ], calls),
    writes,
    {
      generateBetterAuthSecretImpl: () => {
        generations += 1;
        return generatedSecret;
      },
    },
  ));

  assert.equal(generations, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(JSON.parse(writes[0].content), {
    BETTER_AUTH_SECRET: generatedSecret,
    AZYLGO_RELEASE_SMOKE_SECRET: releaseSmokeSecret,
  });
  assert.deepEqual(evidence.secretsPreparedForAtomicDeploy, [
    "BETTER_AUTH_SECRET",
    "AZYLGO_RELEASE_SMOKE_SECRET",
  ]);
  assert.equal(evidence.betterAuthSecretGenerated, true);
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(generatedSecret));
  assert.ok(calls.every((call) => call.init.method === "GET"));
});

test("late prepare re-audits drift and never overwrites a Better Auth secret added after audit", async () => {
  const auditCalls = [];
  const secretsWithoutBetter = baseSecrets.filter((item) => item.name !== "BETTER_AUTH_SECRET");
  const settingsWithoutBetter = baseSettings.filter((item) => item.name !== "BETTER_AUTH_SECRET");
  const auditEvidence = await auditCloudflareWorkerSecrets(confirmOptions(queueFetch([
    json(secretList(secretsWithoutBetter)),
    json(settings(settingsWithoutBetter)),
  ], auditCalls)));
  assert.equal(auditEvidence.betterAuthSecretPresent, false);

  const prepareCalls = [];
  const writes = [];
  await prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
    json(secretList()),
    json(settings()),
  ], prepareCalls), writes, {
    generateBetterAuthSecretImpl: () => {
      throw new Error("generator must not run after the fresh audit sees Better Auth");
    },
  }));

  assert.deepEqual(JSON.parse(writes[0].content), {
    AZYLGO_RELEASE_SMOKE_SECRET: releaseSmokeSecret,
  });
  assert.deepEqual(auditCalls.map((call) => call.init.method), ["GET", "GET"]);
  assert.deepEqual(prepareCalls.map((call) => call.init.method), ["GET", "GET"]);
});

test("default writer is exclusive, private on POSIX and never overwrites a prepared payload", async () => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "azylgo-worker-secrets-"));
  const filePath = join(temporaryRoot, "private", "worker-secrets.json");
  try {
    const firstCalls = [];
    await prepareCloudflareWorkerSecrets({
      ...prepareOptions(queueFetch([
        json(secretList()),
        json(settings()),
      ], firstCalls), []),
      secretsFilePath: filePath,
      writeSecretsFileImpl: undefined,
    });
    const original = await readFile(filePath, "utf8");
    assert.deepEqual(JSON.parse(original), {
      AZYLGO_RELEASE_SMOKE_SECRET: releaseSmokeSecret,
    });
    if (process.platform !== "win32") {
      assert.equal((await stat(filePath)).mode & 0o777, 0o600);
      assert.equal((await stat(join(temporaryRoot, "private"))).mode & 0o777, 0o700);
    }

    const secondCalls = [];
    await assert.rejects(
      prepareCloudflareWorkerSecrets({
        ...prepareOptions(queueFetch([
          json(secretList()),
          json(settings()),
        ], secondCalls), [], {
          releaseSmokeSecret: "replacement-secret-" + "r".repeat(32),
        }),
        secretsFilePath: filePath,
        writeSecretsFileImpl: undefined,
      }),
      (error) => error?.code === "EEXIST",
    );
    assert.equal(await readFile(filePath, "utf8"), original);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("prepare rotates an existing release-smoke secret without replacing stable secrets", async () => {
  const calls = [];
  const writes = [];
  const alreadyDeployedSecrets = [
    ...baseSecrets,
    { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
  ];
  const alreadyDeployedSettings = [
    ...baseSettings,
    { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
  ];
  await prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
    json(secretList(alreadyDeployedSecrets)),
    json(settings(alreadyDeployedSettings)),
  ], calls), writes));

  assert.deepEqual(JSON.parse(writes[0].content), {
    AZYLGO_RELEASE_SMOKE_SECRET: releaseSmokeSecret,
  });
  assert.ok(calls.every((call) => call.init.method === "GET"));
});

test("preflight rejects cross-view, OAuth, type and duplicate hazards before file creation", async (t) => {
  const scenarios = [
    {
      name: "incomplete Google pair",
      responses: [
        secretList(baseSecrets.filter((item) => item.name !== "GOOGLE_CLIENT_SECRET")),
        settings(),
      ],
      error: /incomplete google OAuth credential pair/,
    },
    {
      name: "missing Google pair",
      responses: [
        secretList(baseSecrets.filter((item) => !item.name.startsWith("GOOGLE_"))),
        settings(baseSettings.filter((item) => !item.name.startsWith("GOOGLE_"))),
      ],
      error: /requires a complete Google OAuth credential pair/,
    },
    {
      name: "Apple secret",
      responses: [
        secretList([...baseSecrets, { name: "APPLE_CLIENT_ID", type: "secret_text" }]),
        settings(),
      ],
      error: /unsupported Apple OAuth Worker secret APPLE_CLIENT_ID/,
    },
    {
      name: "Apple settings collision",
      responses: [
        secretList(),
        settings([...baseSettings, { name: "APPLE_CLIENT_SECRET", type: "plain_text" }]),
      ],
      error: /unsupported Apple OAuth Worker secret APPLE_CLIENT_SECRET/,
    },
    {
      name: "wrong Google type",
      responses: [
        secretList(),
        settings(baseSettings.map((item) => (
          item.name === "GOOGLE_CLIENT_ID" ? { ...item, type: "plain_text" } : item
        ))),
      ],
      error: /invalid GOOGLE_CLIENT_ID binding/,
    },
    {
      name: "Better cross-view mismatch",
      responses: [
        secretList(),
        settings(baseSettings.filter((item) => item.name !== "BETTER_AUTH_SECRET")),
      ],
      error: /inconsistent BETTER_AUTH_SECRET binding/,
    },
    {
      name: "release cross-view mismatch",
      responses: [
        secretList([...baseSecrets, {
          name: "AZYLGO_RELEASE_SMOKE_SECRET",
          type: "secret_text",
        }]),
        settings(),
      ],
      error: /inconsistent AZYLGO_RELEASE_SMOKE_SECRET binding/,
    },
    {
      name: "secret-key collision",
      responses: [
        secretList([...baseSecrets, {
          name: "AZYLGO_RELEASE_SMOKE_SECRET",
          type: "secret_key",
        }]),
        settings(),
      ],
      error: /invalid AZYLGO_RELEASE_SMOKE_SECRET binding/,
    },
    {
      name: "duplicate secret list",
      responses: [secretList([...baseSecrets, baseSecrets[0]])],
      error: /invalid Worker secret list/,
    },
    {
      name: "duplicate restricted setting",
      responses: [
        secretList(),
        settings([...baseSettings, baseSettings[1]]),
      ],
      error: /duplicate restricted Worker binding/,
    },
  ];

  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const writes = [];
      await assert.rejects(
        prepareCloudflareWorkerSecrets(prepareOptions(
          queueFetch(scenario.responses.map((payload) => json(payload)), calls),
          writes,
        )),
        scenario.error,
      );
      assert.equal(writes.length, 0);
      assert.ok(calls.every((call) => call.init.method === "GET"));
    });
  }
});

test("preflight GET retries are bounded and never mutate Cloudflare", async () => {
  const calls = [];
  const writes = [];
  const delays = [];
  await prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
    new Error("temporary network failure"),
    json({ success: false, errors: [{ code: 10001 }] }, 502),
    json(secretList()),
    json(settings()),
  ], calls), writes, {
    sleepImpl: async (delayMs) => delays.push(delayMs),
  }));

  assert.deepEqual(delays, [500, 1_500]);
  assert.equal(writes.length, 1);
  assert.ok(calls.every((call) => call.init.method === "GET"));
});

test("authorization errors expose only safe status and numeric Cloudflare codes", async () => {
  const calls = [];
  const writes = [];
  const privateMessage = "private-" + token + "-" + releaseSmokeSecret;
  await assert.rejects(
    prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
      json({
        success: false,
        errors: [
          { code: 10000, message: privateMessage },
          { code: 10000, message: "duplicate" },
          { code: "unsafe", message: "ignored" },
        ],
      }, 403),
    ], calls), writes)),
    (error) => {
      assert.equal(
        error.message,
        "worker-secret-preflight-secrets failed using primary (HTTP 403; Cloudflare codes 10000).",
      );
      assert.doesNotMatch(error.message, new RegExp(token));
      assert.doesNotMatch(error.message, new RegExp(releaseSmokeSecret));
      assert.doesNotMatch(error.message, /private-|unsafe/);
      return true;
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(writes.length, 0);
});

test("malformed and oversized Cloudflare responses fail closed without secret output", async (t) => {
  await t.test("malformed nominal success", async () => {
    const calls = [];
    const writes = [];
    await assert.rejects(
      prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
        json({ success: true, errors: [], messages: [{ code: 1 }], result: baseSecrets }),
      ], calls), writes)),
      /worker-secret-preflight-secrets failed using primary \(HTTP 200/,
    );
    assert.equal(writes.length, 0);
  });

  await t.test("oversized retry response", async () => {
    const calls = [];
    const writes = [];
    const oversized = `{"success":false,"private":"${"x".repeat(70 * 1024)}"}`;
    await assert.rejects(
      prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
        new Response(oversized, { status: 502 }),
        new Response(oversized, { status: 502 }),
        new Response(oversized, { status: 502 }),
      ], calls), writes)),
      (error) => {
        assert.equal(
          error.message,
          "worker-secret-preflight-secrets failed using primary (HTTP 502).",
        );
        assert.doesNotMatch(error.message, /private|xxxxx/);
        return true;
      },
    );
    assert.equal(calls.length, 3);
    assert.equal(writes.length, 0);
  });
});

test("prepare validates credentials, path and secret material before external work", async (t) => {
  for (const scenario of [
    {
      name: "legacy credential",
      override: { credential: { name: "legacy", token } },
      error: /requires the primary credential/,
    },
    {
      name: "normalized lookalike",
      override: { credential: { name: " Primary ", token } },
      error: /requires the primary credential/,
    },
    {
      name: "invalid token",
      override: { credential: { name: "primary", token: " token " } },
      error: /credential is invalid/,
    },
    {
      name: "invalid release secret",
      override: { releaseSmokeSecret: "short" },
      error: /release smoke secret is invalid/,
    },
    {
      name: "invalid private path",
      override: { secretsFilePath: " /tmp/worker-secrets.json" },
      error: /secrets file path is invalid/,
    },
  ]) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const writes = [];
      await assert.rejects(
        prepareCloudflareWorkerSecrets(prepareOptions(async (...args) => {
          calls.push(args);
          throw new Error("fetch must not run");
        }, writes, scenario.override)),
        scenario.error,
      );
      assert.equal(calls.length, 0);
      assert.equal(writes.length, 0);
    });
  }
});

test("an invalid generated Better Auth secret is never written", async () => {
  const calls = [];
  const writes = [];
  const secretsWithoutBetter = baseSecrets.filter((item) => item.name !== "BETTER_AUTH_SECRET");
  const settingsWithoutBetter = baseSettings.filter((item) => item.name !== "BETTER_AUTH_SECRET");
  await assert.rejects(
    prepareCloudflareWorkerSecrets(prepareOptions(queueFetch([
      json(secretList(secretsWithoutBetter)),
      json(settings(settingsWithoutBetter)),
    ], calls), writes, {
      generateBetterAuthSecretImpl: () => "short",
    })),
    /generated Better Auth secret is invalid/,
  );
  assert.equal(writes.length, 0);
});

test("confirmation proves all exact secret_text bindings in both Cloudflare views", async () => {
  const calls = [];
  const evidence = await confirmCloudflareWorkerSecrets(confirmOptions(queueFetch([
    json(deployedSecrets()),
    json(deployedSettings()),
  ], calls)));

  assert.deepEqual(evidence.requiredSecretsPresent, [
    "BETTER_AUTH_SECRET",
    "AZYLGO_RELEASE_SMOKE_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ]);
  assert.deepEqual(evidence.socialProvidersConfigured, { google: true });
  assert.deepEqual(evidence.unsupportedSocialSecretsAbsent, [
    "APPLE_CLIENT_ID",
    "APPLE_CLIENT_SECRET",
  ]);
  assert.deepEqual(evidence.legacyRollbackSecretsPreserved, ["BREVO_API_KEY"]);
  assert.equal(evidence.workerSecretCredentialSource, "primary");
  assert.equal(evidence.sensitiveValuesRecorded, false);
  assert.deepEqual(calls.map((call) => call.init.method), ["GET", "GET"]);
});

test("confirmation polls bounded stale cross-views after the atomic deploy", async (t) => {
  for (const scenario of [
    {
      name: "secret list is stale",
      staleSecrets: secretList(),
      staleSettings: deployedSettings(),
    },
    {
      name: "settings are stale",
      staleSecrets: deployedSecrets(),
      staleSettings: settings(),
    },
  ]) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const delays = [];
      await confirmCloudflareWorkerSecrets(confirmOptions(queueFetch([
        json(scenario.staleSecrets),
        json(scenario.staleSettings),
        json(deployedSecrets()),
        json(deployedSettings()),
      ], calls), {
        sleepImpl: async (delayMs) => delays.push(delayMs),
      }));
      assert.deepEqual(delays, [500]);
      assert.ok(calls.every((call) => call.init.method === "GET"));
    });
  }
});

test("persistent stale confirmation fails after four read-only attempts", async () => {
  const calls = [];
  const delays = [];
  const responses = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    responses.push(json(secretList()), json(settings()));
  }
  await assert.rejects(
    confirmCloudflareWorkerSecrets(confirmOptions(queueFetch(responses, calls), {
      sleepImpl: async (delayMs) => delays.push(delayMs),
    })),
    /did not converge after the atomic deploy/,
  );
  assert.deepEqual(delays, [500, 1_000, 2_000]);
  assert.equal(calls.length, 8);
  assert.ok(calls.every((call) => call.init.method === "GET"));
});

test("confirmation rejects non-stale hazards immediately without polling", async (t) => {
  for (const scenario of [
    {
      name: "wrong release type",
      responses: [
        secretList([
          ...baseSecrets,
          { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_key" },
        ]),
        deployedSettings(),
      ],
      error: /invalid AZYLGO_RELEASE_SMOKE_SECRET binding/,
    },
    {
      name: "Apple collision",
      responses: [
        deployedSecrets(),
        settings([
          ...baseSettings,
          { name: "AZYLGO_RELEASE_SMOKE_SECRET", type: "secret_text" },
          { name: "APPLE_CLIENT_SECRET", type: "plain_text" },
        ]),
      ],
      error: /unsupported Apple OAuth Worker secret APPLE_CLIENT_SECRET/,
    },
  ]) {
    await t.test(scenario.name, async () => {
      const calls = [];
      const delays = [];
      await assert.rejects(
        confirmCloudflareWorkerSecrets(confirmOptions(queueFetch(
          scenario.responses.map((payload) => json(payload)),
          calls,
        ), {
          sleepImpl: async (delayMs) => delays.push(delayMs),
        })),
        scenario.error,
      );
      assert.deepEqual(delays, []);
      assert.ok(calls.every((call) => call.init.method === "GET"));
    });
  }
});

test("confirmation GET failures retry safely and never expose response messages", async () => {
  const calls = [];
  const delays = [];
  const privateMessage = "private-" + token + "-" + releaseSmokeSecret;
  await assert.rejects(
    confirmCloudflareWorkerSecrets(confirmOptions(queueFetch([
      json({ success: false, errors: [{ code: 10000, message: privateMessage }] }, 403),
    ], calls), {
      sleepImpl: async (delayMs) => delays.push(delayMs),
    })),
    (error) => {
      assert.equal(
        error.message,
        "worker-secret-confirmation-secrets failed using primary (HTTP 403; Cloudflare codes 10000).",
      );
      assert.doesNotMatch(error.message, /private-|release-smoke|scoped-deploy/);
      return true;
    },
  );
  assert.deepEqual(delays, []);
  assert.equal(calls.length, 1);
});

test("workflow uses one additive secrets file, confirms it and scrubs it on every path", async () => {
  const [workflow, helper] = await Promise.all([
    readFile(new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url), "utf8"),
    readFile(new URL("../scripts/ensure-cloudflare-worker-secrets.mjs", import.meta.url), "utf8"),
  ]);

  assert.equal(
    workflow.match(/ensure-cloudflare-worker-secrets\.mjs audit/g)?.length,
    1,
  );
  assert.equal(
    workflow.match(/ensure-cloudflare-worker-secrets\.mjs prepare/g)?.length,
    1,
  );
  assert.equal(
    workflow.match(/ensure-cloudflare-worker-secrets\.mjs confirm/g)?.length,
    1,
  );
  assert.match(workflow, /--secrets-file "\$\{secrets_file\}"/);
  assert.match(workflow, /trap 'rm -f -- "\$\{secrets_file\}"' EXIT/);
  assert.match(
    workflow,
    /rm -f -- "\$\{RUNNER_TEMP\}\/azylgo-release-private\/worker-secrets\.json"/,
  );
  assert.doesNotMatch(workflow, /wrangler secrets?\s+(?:put|bulk|delete)/i);
  assert.doesNotMatch(helper, /method:\s*"PUT"|worker-secret-put/);
  assert.match(helper, /flag: "wx"/);
  assert.match(helper, /mode: 0o600/);
  assert.match(helper, /sensitiveValuesRecorded: false/);

  const earlyAudit = workflow.indexOf("ensure-cloudflare-worker-secrets.mjs audit");
  const migration = workflow.indexOf("wrangler d1 migrations apply");
  const deployStep = workflow.indexOf("Deploy Worker with complete v1 bindings");
  const trap = workflow.indexOf("trap 'rm -f", deployStep);
  const latePrepare = workflow.indexOf("ensure-cloudflare-worker-secrets.mjs prepare", deployStep);
  const attemptedMarker = workflow.indexOf("'attempted=true'", deployStep);
  const deploy = workflow.indexOf("npx --no-install wrangler deploy \\", deployStep);
  const confirm = workflow.indexOf("ensure-cloudflare-worker-secrets.mjs confirm", deploy);
  const postGates = workflow.indexOf("Verify required send_email binding", confirm);
  const rollback = workflow.indexOf("Roll back Worker code", postGates);
  const scrub = workflow.indexOf("Scrub the scoped Cloudflare credential bundle", rollback);
  const upload = workflow.indexOf("Upload v1 release evidence", scrub);
  assert.ok(
    earlyAudit >= 0
      && earlyAudit < migration
      && migration < deployStep
      && deployStep < trap
      && trap < latePrepare
      && latePrepare < attemptedMarker
      && attemptedMarker < deploy
      && deploy < confirm
      && confirm < postGates
      && postGates < rollback
      && rollback < scrub
      && scrub < upload,
  );
  const releaseClock = workflow.indexOf("Start the bounded production release clock");
  const checkout = workflow.indexOf("Check out main");
  const mutationGuard = workflow.indexOf("Open the bounded production mutation window");
  const firstProductionMutation = workflow.indexOf(
    "Preflight Cloudflare Email Sending without changing Proton root mail",
  );
  const deadlineGuard = workflow.indexOf(
    "The production deploy window expired before Worker mutation.",
    deployStep,
  );
  assert.ok(releaseClock >= 0 && releaseClock < checkout);
  assert.ok(checkout < mutationGuard && mutationGuard < firstProductionMutation);
  assert.ok(
    workflow.indexOf("The production mutation window expired before external changes.")
      < firstProductionMutation,
  );
  assert.ok(deployStep < deadlineGuard && deadlineGuard < trap);
  const scrubStep = workflow.slice(scrub, upload);
  assert.match(scrubStep, /if: always\(\)/);
  assert.ok(scrubStep.indexOf("rm -f --") < scrubStep.indexOf("printf '%s\\n'"));
  assert.match(
    workflow,
    /deploy:\n\s+name: Build, gate and deploy AzylGo v1\n\s+if: \$\{\{ always\(\) \}\}/,
  );
  assert.match(workflow, /\(failure\(\) \|\| cancelled\(\)\)/);
  assert.match(workflow, /steps\.deploy\.outputs\.attempted == 'true'/);
  assert.match(workflow, /timeout-minutes: 120/);
  assert.match(workflow, /AZYLGO_DEPLOY_START_DEADLINE_SECONDS: "3600"/);

  const boundedPreWorkerSteps = [
    "Preflight Cloudflare Email Sending without changing Proton root mail",
    "Prepare exact production bindings",
    "Prepare the route-free Worker upload config",
    "Capture exact canonical apex ownership before mutation",
    "Generate the runner-private release smoke signing secret",
    "Prepare an isolated Email Routing authority identity",
    "Prove Email Routing mutation authority before schema or Worker mutation",
    "Remove the Email Routing authority probe with bounded retries",
    "Retire the Email Routing authority identity",
    "Audit Worker secrets and require the Google OAuth pair",
    "Capture active Worker version for automatic code rollback",
    "Capture current apex build identity for exact rollback",
    "Verify strict Wrangler production dry run",
    "Capture D1 Time Travel bookmark and pending migrations",
    "Apply reviewed additive D1 migrations",
  ];
  for (const stepName of boundedPreWorkerSteps) {
    const start = workflow.indexOf("      - name: " + stepName);
    const end = workflow.indexOf("\n      - name:", start + 1);
    assert.ok(start >= 0, "missing bounded step " + stepName);
    assert.match(
      workflow.slice(start, end < 0 ? undefined : end),
      /timeout-minutes: 5/,
      "missing five-minute timeout for " + stepName,
    );
  }

  const boundedPostMutationSteps = [
    "Deploy Worker with complete v1 bindings",
    "Confirm atomically deployed Worker secrets",
    "Verify exact canonical apex ownership after deploy",
    "Verify required send_email binding and apex production release",
    "Verify the live public auth surface without mutation",
    "Prepare an isolated live auth release identity",
    "Create the isolated Cloudflare release-smoke mail route",
    "Verify live signup, Cloudflare mail, OAuth credentials and mandatory onboarding",
    "Remove the temporary Cloudflare release-smoke mail route",
    "Remove the synthetic document-analysis fixture",
    "Expire the signed identity and close the late-write window",
    "Remove all synthetic live auth state after quiescence",
    "Gate promotion on the exact-artifact auth and onboarding smoke",
    "Roll back Worker code after failed deployment verification",
    "Verify rollback restored healthy apex Worker",
    "Retry scoped document-analysis cleanup after rollback",
    "Retry temporary mail-route removal after failed primary cleanup",
    "Re-establish the late-write barrier after failed primary cleanup",
    "Prove scoped live-auth cleanup after rollback",
    "Upload v1 release evidence",
    "Publish apex deployment result",
  ];
  for (const stepName of boundedPostMutationSteps) {
    const start = workflow.indexOf("      - name: " + stepName);
    const end = workflow.indexOf("\n      - name:", start + 1);
    assert.ok(start >= 0, "missing bounded step " + stepName);
    assert.match(
      workflow.slice(start, end < 0 ? undefined : end),
      /timeout-minutes: 10/,
      "missing ten-minute timeout for " + stepName,
    );
  }
  assert.match(scrubStep, /timeout-minutes: 5/);
  const deployStepLineStart = workflow.lastIndexOf("\n", deployStep) + 1;
  const deployJobTail = workflow.slice(
    deployStepLineStart,
    workflow.indexOf("\n  cutover_aliases:", deployStep),
  );
  const actualPostMutationStepNames = [...deployJobTail.matchAll(/^      - name: (.+)$/gm)]
    .map((match) => match[1]);
  const postMutationStepsWithActivation = [
    ...boundedPostMutationSteps.slice(0, 7),
    "Require the Cloudflare mail route to remain stable through activation",
    ...boundedPostMutationSteps.slice(7),
  ];
  const documentAnalysisStepName = "Verify the live portal document-analysis path end to end";
  const documentAnalysisStepStart = workflow.indexOf("      - name: " + documentAnalysisStepName);
  const documentAnalysisStepEnd = workflow.indexOf("\n      - name:", documentAnalysisStepStart + 1);
  assert.ok(documentAnalysisStepStart >= 0, "missing bounded step " + documentAnalysisStepName);
  assert.match(
    workflow.slice(documentAnalysisStepStart, documentAnalysisStepEnd < 0 ? undefined : documentAnalysisStepEnd),
    /timeout-minutes: 25/,
    "missing twenty-five-minute timeout for " + documentAnalysisStepName,
  );
  const mailCleanupIndex = postMutationStepsWithActivation.indexOf(
    "Remove the temporary Cloudflare release-smoke mail route",
  );
  const postMutationStepsWithDocumentAnalysis = [
    ...postMutationStepsWithActivation.slice(0, mailCleanupIndex + 1),
    documentAnalysisStepName,
    ...postMutationStepsWithActivation.slice(mailCleanupIndex + 1),
  ];
  const activationStepName = "Require the Cloudflare mail route to remain stable through activation";
  const activationStepStart = workflow.indexOf("      - name: " + activationStepName);
  const activationStepEnd = workflow.indexOf("\n      - name:", activationStepStart + 1);
  assert.ok(activationStepStart >= 0, "missing bounded step " + activationStepName);
  assert.match(
    workflow.slice(activationStepStart, activationStepEnd < 0 ? undefined : activationStepEnd),
    /timeout-minutes: 3/,
    "missing three-minute timeout for " + activationStepName,
  );
  const expectedPostMutationStepNames = [
    ...postMutationStepsWithDocumentAnalysis.slice(0, -2),
    "Scrub the scoped Cloudflare credential bundle",
    ...postMutationStepsWithDocumentAnalysis.slice(-2),
  ];
  assert.deepEqual(actualPostMutationStepNames, expectedPostMutationStepNames);
  const firstMutationLineStart = workflow.lastIndexOf("\n", firstProductionMutation) + 1;
  const mutationJobTail = workflow.slice(
    firstMutationLineStart,
    workflow.indexOf("\n  cutover_aliases:", firstProductionMutation),
  );
  const actualBoundedMutationStepNames = [...mutationJobTail.matchAll(/^      - name: (.+)$/gm)]
    .map((match) => match[1]);
  assert.deepEqual(actualBoundedMutationStepNames, [
    ...boundedPreWorkerSteps,
    ...expectedPostMutationStepNames,
  ]);
  const jobTimeoutMinutes = 120;
  const deployStartDeadlineMinutes = 3_600 / 60;
  assert.ok(jobTimeoutMinutes - deployStartDeadlineMinutes >= 60);
});

test("safe failure formatter rejects untrusted labels and caps numeric codes", () => {
  assert.throws(
    () => safeCloudflareFailure({ operation: "bad operation", candidateName: "primary" }),
    /operation label is invalid/,
  );
  const message = safeCloudflareFailure({
    operation: "worker-secret-preflight",
    candidateName: "primary",
    status: 400,
    payload: {
      errors: [1, 2, 3, 4, 5, 6].map((code) => ({ code, message: "private" })),
    },
  });
  assert.equal(
    message,
    "worker-secret-preflight failed using primary (HTTP 400; Cloudflare codes 1,2,3,4,5).",
  );
});

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DEPLOY_PROBE_NAMES,
  EMAIL_SENDING_PROBE_NAMES,
  ZONE_IDENTITY_PROBE_NAMES,
  ZONE_PROBE_NAMES,
  runWithCloudflareCredential,
  selectCloudflareCredentialBundle,
  selectCloudflareDeployCredential,
  selectCloudflareEmailSendingCredential,
  selectCloudflareZoneIdentity,
  selectCloudflareZoneCredential,
} from "../scripts/select-cloudflare-deploy-credential.mjs";

const accountId = "1".repeat(32);
const foreignAccountId = "9".repeat(32);
const zoneId = "2".repeat(32);
const databaseId = "8461e55b-993f-4800-b973-d34a3bf7979e";
const emailSendingApiEmail = "cloudflare-owner@example.com";
const emailSendingGlobalApiKey = "email-sending-global-key";

function response(result, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, result }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successfulProbeResult(url, { zoneAccountId = accountId } = {}) {
  if (url.pathname.endsWith("/zones")) {
    return [{
      id: zoneId,
      name: "azylgo.pl",
      status: "active",
      account: { id: zoneAccountId },
    }];
  }
  if (url.pathname.endsWith("/dns_records")) return [];
  if (url.pathname.endsWith("/email/sending/subdomains")) return [];
  if (url.pathname.endsWith("/email/routing")) return { enabled: true };
  if (url.pathname.endsWith("/email/routing/dns")) return { errors: [], record: [] };
  if (url.pathname.endsWith("/email/routing/rules")) return [];
  if (url.pathname.endsWith("/settings")) return { bindings: [] };
  if (url.pathname.endsWith("/secrets")) return [];
  if (url.pathname.endsWith("/workers/domains")) return [];
  if (url.pathname.endsWith(`/d1/database/${databaseId}`)) {
    return { uuid: databaseId, name: "azylgo-portal" };
  }
  if (url.pathname.endsWith("/r2/buckets/azylgo-documents")) {
    return { name: "azylgo-documents", jurisdiction: "eu" };
  }
  throw new Error(`Unexpected capability probe: ${url}`);
}

function commonOptions(fetchImpl) {
  return {
    accountId,
    databaseId,
    databaseName: "azylgo-portal",
    workerName: "azylgo",
    zoneName: "azylgo.pl",
    fetchImpl,
  };
}

test("credential bundle composes independent deploy, Email Sending and zone roles", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const authorization = init.headers.authorization;
    const token = authorization?.replace(/^Bearer /, "");
    requests.push({
      token,
      authorization,
      email: init.headers["x-auth-email"],
      globalApiKey: init.headers["x-auth-key"],
      pathname: url.pathname,
      search: url.search,
      method: init.method,
      body: init.body,
      r2Jurisdiction: init.headers["cf-r2-jurisdiction"],
    });
    if (token === "zone-security-token" && url.pathname.endsWith("/zones")) {
      return response(null, 403);
    }
    if (token === "legacy-deploy-token" && url.pathname.includes("/dns_records")) {
      return response(null, 403);
    }
    return response(successfulProbeResult(url));
  };
  const selected = await selectCloudflareCredentialBundle({
    deployCandidates: [{ name: "legacy", token: "legacy-deploy-token" }],
    emailSendingCandidates: [{
      name: "email-sending",
      email: emailSendingApiEmail,
      globalApiKey: emailSendingGlobalApiKey,
    }],
    zoneIdentityCandidates: [{ name: "legacy", token: "legacy-deploy-token" }],
    zoneCandidates: [{ name: "zone-security", token: "zone-security-token" }],
    ...commonOptions(fetchImpl),
  });

  assert.equal(selected.deploy.candidateName, "legacy");
  assert.equal(selected.emailSending.candidateName, "email-sending");
  assert.equal(selected.zoneIdentity.candidateName, "legacy");
  assert.equal(selected.zone.candidateName, "zone-security");
  assert.deepEqual(selected.deploy.probes, DEPLOY_PROBE_NAMES);
  assert.deepEqual(selected.emailSending.probes, EMAIL_SENDING_PROBE_NAMES);
  assert.deepEqual(selected.zoneIdentity.probes, ZONE_IDENTITY_PROBE_NAMES);
  assert.deepEqual(selected.zone.probes, ZONE_PROBE_NAMES);
  assert.equal(selected.zone.zoneId, zoneId);
  assert.ok(requests.every((request) => request.method === "GET" && request.body === undefined));
  assert.equal(requests.some((request) => (
    request.token === "legacy-deploy-token" && request.pathname.includes("/dns_records")
  )), false);
  assert.equal(requests.filter((request) => (
    request.authorization === undefined
    && request.email === emailSendingApiEmail
    && request.globalApiKey === emailSendingGlobalApiKey
    && request.pathname.includes("/email/sending/subdomains")
  )).length, 1);
  assert.equal(requests.some((request) => (
    request.pathname.includes("/email/sending/subdomains")
    && request.authorization !== undefined
  )), false);
  assert.ok(requests.some((request) => (
    request.token === "zone-security-token" && request.pathname.includes("/dns_records")
  )));
  assert.equal(requests.some((request) => (
    request.token === "zone-security-token" && request.pathname.endsWith("/zones")
  )), false);
  const discovery = requests.find((request) => (
    request.token === "legacy-deploy-token" && request.pathname.endsWith("/zones")
  ));
  assert.equal(new URLSearchParams(discovery?.search).get("account.id"), accountId);
  assert.equal(new URLSearchParams(discovery?.search).get("match"), "all");
  assert.equal(new URLSearchParams(discovery?.search).get("per_page"), "50");
  const workerDomains = requests.find((request) => request.pathname.endsWith("/workers/domains"));
  assert.equal(new URLSearchParams(workerDomains?.search).get("zone_id"), zoneId);
  assert.equal(new URLSearchParams(workerDomains?.search).get("zone_name"), "azylgo.pl");
  const r2Request = requests.find((request) => request.pathname.includes("/r2/buckets/"));
  assert.equal(r2Request?.r2Jurisdiction, "eu");
});

test("deploy selection falls back without requiring zone or Email Sending access", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const authorization = init.headers.authorization;
    requests.push({ authorization, pathname: url.pathname, method: init.method });
    if (authorization === "Bearer primary-read-only" && url.pathname.endsWith("/secrets")) {
      return response(null, 403);
    }
    return response(successfulProbeResult(url));
  };
  const selected = await selectCloudflareDeployCredential({
    candidates: [
      { name: "primary", token: "primary-read-only" },
      { name: "legacy", token: "legacy-complete-token" },
    ],
    ...commonOptions(fetchImpl),
  });

  assert.equal(selected.candidateName, "legacy");
  assert.equal(
    requests.filter((request) => request.authorization === "Bearer legacy-complete-token").length,
    DEPLOY_PROBE_NAMES.length,
  );
  assert.equal(requests.some((request) => /zones|dns_records|email\//.test(request.pathname)), false);
});

test("Email Sending selection requires one complete dedicated credential pair", async () => {
  let fetchCalled = false;
  await assert.rejects(
    selectCloudflareEmailSendingCredential({
      candidates: [{ name: "email-sending", email: emailSendingApiEmail }],
      zoneId,
      ...commonOptions(async () => {
        fetchCalled = true;
        throw new Error("fetch must not run");
      }),
    }),
    (error) => {
      assert.match(error.message, /configured-credential-pair/);
      assert.doesNotMatch(error.message, new RegExp(emailSendingApiEmail.replace(".", "\\.")));
      return true;
    },
  );
  assert.equal(fetchCalled, false);
});

test("deploy selection rejects an R2 bucket outside the exact EU jurisdiction", async () => {
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/r2/buckets/azylgo-documents")) {
      return response({ name: "azylgo-documents", jurisdiction: "default" });
    }
    return response(successfulProbeResult(url));
  };
  await assert.rejects(
    selectCloudflareDeployCredential({
      candidates: [{ name: "legacy", token: "legacy-deploy-token" }],
      ...commonOptions(fetchImpl),
    }),
    /legacy:r2-bucket/,
  );
});

test("zone identity discovery rejects an exact-name zone owned by another account", async () => {
  const fetchImpl = async (input) => response(successfulProbeResult(new URL(input), {
    zoneAccountId: foreignAccountId,
  }));
  await assert.rejects(
    selectCloudflareZoneIdentity({
      candidates: [{ name: "legacy", token: "legacy-deploy-token" }],
      ...commonOptions(fetchImpl),
    }),
    /legacy:active-zone/,
  );
});

test("zone capability uses only the discovered id and rejects foreign domain metadata", async () => {
  const requests = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    requests.push(url.pathname);
    if (url.pathname.endsWith("/workers/domains")) {
      return response([{ zone_id: foreignAccountId, zone_name: "azylgo.pl" }]);
    }
    return response(successfulProbeResult(url));
  };
  await assert.rejects(
    selectCloudflareZoneCredential({
      candidates: [{ name: "zone-security", token: "zone-security-token" }],
      zoneId,
      ...commonOptions(fetchImpl),
    }),
    /zone-security:worker-domains/,
  );
  assert.equal(requests.some((pathname) => pathname.endsWith("/zones")), false);
});

test("bundle fails closed when exact zone identity cannot be discovered", async () => {
  const fetchImpl = async (input) => response(successfulProbeResult(new URL(input)));
  await assert.rejects(
    selectCloudflareCredentialBundle({
      deployCandidates: [{ name: "legacy", token: "legacy-deploy-token" }],
      emailSendingCandidates: [{
        name: "email-sending",
        email: emailSendingApiEmail,
        globalApiKey: emailSendingGlobalApiKey,
      }],
      zoneIdentityCandidates: [],
      zoneCandidates: [{ name: "zone-security", token: "zone-security-token" }],
      ...commonOptions(fetchImpl),
    }),
    /No Cloudflare zone-identity credential/,
  );
});

test("bundle fails closed for a missing role and never exposes rejected credentials", async () => {
  const rejected = [
    "deploy-sensitive-token",
    "email-sensitive-global-key",
    "sensitive-owner@example.com",
    "zone-sensitive-token",
  ];
  const fetchImpl = async (input, init) => {
    const token = init.headers.authorization?.replace(/^Bearer /, "");
    if (token === rejected[3] && new URL(input).pathname.includes("/dns_records")) {
      return response(null, 403);
    }
    return response(successfulProbeResult(new URL(input)));
  };
  await assert.rejects(
    selectCloudflareCredentialBundle({
      deployCandidates: [{ name: "legacy", token: rejected[0] }],
      emailSendingCandidates: [{
        name: "email-sending",
        email: rejected[2],
        globalApiKey: rejected[1],
      }],
      zoneIdentityCandidates: [{ name: "legacy", token: rejected[0] }],
      zoneCandidates: [{ name: "zone-security", token: rejected[3] }],
      ...commonOptions(fetchImpl),
    }),
    (error) => {
      assert.match(error.message, /No Cloudflare zone credential/);
      for (const token of rejected) assert.doesNotMatch(error.message, new RegExp(token));
      return true;
    },
  );
});

function recordingSpawn(records) {
  return (command, args, options) => {
    records.push({ command, args, options });
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("close", 0, null));
    return child;
  };
}

test("scoped runner passes only the selected management credential to each child", async () => {
  const records = [];
  const environment = {
    CLOUDFLARE_API_TOKEN: "stale-generic-token",
    CLOUDFLARE_API_KEY: "stale-global-api-key",
    CLOUDFLARE_EMAIL: "stale-owner@example.com",
    CLOUDFLARE_DEPLOY_API_TOKEN: "deploy-role-token",
    CLOUDFLARE_EMAIL_SENDING_API_EMAIL: emailSendingApiEmail,
    CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY: emailSendingGlobalApiKey,
    CLOUDFLARE_EMAIL_SENDING_API_TOKEN: "deprecated-email-role-token",
    CLOUDFLARE_ZONE_API_TOKEN: "zone-role-token",
    ADMIN_TOKEN: "admin-candidate-token",
    PRIMARY_TOKEN: "primary-candidate-token",
    LEGACY_TOKEN: "legacy-candidate-token",
    ZONE_SECURITY_TOKEN: "zone-candidate-token",
    EMAIL_SENDING_TOKEN: "email-candidate-token",
    EMAIL_SENDING_API_EMAIL: "candidate-owner@example.com",
    EMAIL_SENDING_GLOBAL_API_KEY: "candidate-global-api-key",
    AZYLGO_RELEASE_SMOKE_SECRET: "release-smoke-secret-value",
    SAFE_VALUE: "preserved",
  };
  for (const role of [
    "deploy",
    "deploy-release-smoke",
    "email-sending",
    "zone",
    "none",
    "release-smoke",
  ]) {
    assert.equal(await runWithCloudflareCredential({
      role,
      command: "node",
      args: ["--version"],
      environment,
      spawnImpl: recordingSpawn(records),
    }), 0);
  }

  const [deploy, deploySmoke, email, zone, none, smoke] = records.map(
    (record) => record.options.env,
  );
  assert.equal(deploy.CLOUDFLARE_API_TOKEN, "deploy-role-token");
  assert.equal(deploy.AZYLGO_RELEASE_SMOKE_SECRET, undefined);
  assert.equal(deploySmoke.CLOUDFLARE_API_TOKEN, "deploy-role-token");
  assert.equal(deploySmoke.AZYLGO_RELEASE_SMOKE_SECRET, "release-smoke-secret-value");
  assert.equal(email.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(email.CLOUDFLARE_EMAIL, emailSendingApiEmail);
  assert.equal(email.CLOUDFLARE_API_KEY, emailSendingGlobalApiKey);
  assert.equal(email.CLOUDFLARE_ZONE_API_TOKEN, "zone-role-token");
  assert.equal(email.AZYLGO_RELEASE_SMOKE_SECRET, undefined);
  assert.equal(zone.CLOUDFLARE_API_TOKEN, "zone-role-token");
  assert.equal(zone.AZYLGO_RELEASE_SMOKE_SECRET, undefined);
  assert.equal(none.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(none.AZYLGO_RELEASE_SMOKE_SECRET, undefined);
  assert.equal(smoke.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(smoke.AZYLGO_RELEASE_SMOKE_SECRET, "release-smoke-secret-value");
  for (const child of [deploy, deploySmoke, email, zone, none, smoke]) {
    assert.equal(child.CLOUDFLARE_DEPLOY_API_TOKEN, undefined);
    assert.equal(child.CLOUDFLARE_EMAIL_SENDING_API_EMAIL, undefined);
    assert.equal(child.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY, undefined);
    assert.equal(child.CLOUDFLARE_EMAIL_SENDING_API_TOKEN, undefined);
    assert.equal(child.ADMIN_TOKEN, undefined);
    assert.equal(child.PRIMARY_TOKEN, undefined);
    assert.equal(child.LEGACY_TOKEN, undefined);
    assert.equal(child.ZONE_SECURITY_TOKEN, undefined);
    assert.equal(child.EMAIL_SENDING_TOKEN, undefined);
    assert.equal(child.EMAIL_SENDING_API_EMAIL, undefined);
    assert.equal(child.EMAIL_SENDING_GLOBAL_API_KEY, undefined);
    assert.equal(child.SAFE_VALUE, "preserved");
  }
  for (const child of [deploy, deploySmoke, zone, none, smoke]) {
    assert.equal(child.CLOUDFLARE_API_KEY, undefined);
    assert.equal(child.CLOUDFLARE_EMAIL, undefined);
  }
  assert.equal(deploy.CLOUDFLARE_ZONE_API_TOKEN, undefined);
  assert.equal(zone.CLOUDFLARE_ZONE_API_TOKEN, undefined);
});

test("scoped runner rejects a multiline token before spawning", async () => {
  let spawned = false;
  await assert.rejects(
    runWithCloudflareCredential({
      role: "deploy",
      command: "node",
      environment: {
        CLOUDFLARE_DEPLOY_API_TOKEN: "valid-token\nINJECTED=value",
      },
      spawnImpl: () => {
        spawned = true;
        return new EventEmitter();
      },
    }),
    /selected Cloudflare deploy credential is unavailable/,
  );
  assert.equal(spawned, false);
});

test("scoped Email Sending runner rejects an incomplete credential pair before spawning", async () => {
  let spawned = false;
  await assert.rejects(
    runWithCloudflareCredential({
      role: "email-sending",
      command: "node",
      environment: {
        CLOUDFLARE_EMAIL_SENDING_API_EMAIL: emailSendingApiEmail,
        CLOUDFLARE_ZONE_API_TOKEN: "zone-role-token",
      },
      spawnImpl: () => {
        spawned = true;
        return new EventEmitter();
      },
    }),
    /credential pair is unavailable/,
  );
  assert.equal(spawned, false);
});

test("credential selection rejects leading or trailing whitespace without normalization", async () => {
  const fetchImpl = async () => {
    throw new Error("fetch must not run");
  };
  for (const token of [" valid-token", "valid-token ", "\nvalid-token", "valid-token\r\n"]) {
    await assert.rejects(
      selectCloudflareDeployCredential({
        candidates: [{ name: "legacy", token }],
        ...commonOptions(fetchImpl),
      }),
      /configured-token-format/,
    );
  }
});

test("production workflow probes credentials before expensive validation and scopes every privileged child", async () => {
  const [workflow, workerSecretHelper] = await Promise.all([
    readFile(
      new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../scripts/ensure-cloudflare-worker-secrets.mjs", import.meta.url),
      "utf8",
    ),
  ]);
  const firstSelector = workflow.search(/node scripts\/select-cloudflare-deploy-credential\.mjs\r?\n/);
  const translations = workflow.indexOf("npm run check:i18n");
  const build = workflow.indexOf("npm run build", firstSelector);
  const tests = workflow.indexOf("npm run test:unit");
  const privateAiReadiness = workflow.indexOf(
    "Wait for the exact private AI Worker and capability before any production mutation",
  );
  const mutationWindow = workflow.indexOf("Open the bounded production mutation window");
  const emailMutation = workflow.indexOf("node scripts/ensure-cloudflare-email-sending.mjs");
  const smokeSecretGeneration = workflow.indexOf(
    "Generate the runner-private release smoke signing secret",
  );
  const zoneMutation = workflow.indexOf(
    "Prove Email Routing mutation authority before schema or Worker mutation",
  );
  const zoneCleanup = workflow.indexOf(
    "Remove the Email Routing authority probe with bounded retries",
  );
  const zoneMutationStep = workflow.slice(zoneMutation, zoneCleanup);
  const routePrepareStatusCapture = zoneMutationStep.indexOf("route_prepare_status=$?");
  const nonRetryableRouteExit = zoneMutationStep.indexOf(
    "if (( route_prepare_status != 75 )); then",
  );
  const routePrepareDelay = zoneMutationStep.indexOf("if (( attempt < 12 )); then");
  const workerSecretAudit = workflow.indexOf(
    "Audit Worker secrets and require the Google OAuth pair",
  );
  const d1Mutation = workflow.indexOf("wrangler d1 migrations apply");
  const workerMutation = workflow.indexOf("Deploy Worker with complete v1 bindings");
  const workerSecretPreparation = workflow.indexOf(
    "node scripts/ensure-cloudflare-worker-secrets.mjs prepare",
    workerMutation,
  );
  const deployAttemptMarker = workflow.indexOf("'attempted=true'", workerMutation);
  const workerDeployCommand = workflow.indexOf(
    "npx --no-install wrangler deploy \\",
    workerMutation,
  );
  const workerSecretConfirmation = workflow.indexOf(
    "Confirm atomically deployed Worker secrets",
  );
  const aliasEvidence = workflow.indexOf("Require explicit public auth and onboarding smoke evidence");
  const aliasSelector = workflow.indexOf("select-cloudflare-deploy-credential.mjs select zone");
  const aliasMutation = workflow.indexOf("node scripts/cutover-cloudflare-aliases.mjs", aliasSelector);
  const workerSecretStep = workflow.slice(
    workerSecretAudit,
    workflow.indexOf("Capture active Worker version for automatic code rollback", workerSecretAudit),
  );
  assert.ok(
    translations >= 0
      && translations < firstSelector
      && firstSelector < build
      && build < tests
      && tests < privateAiReadiness
      && privateAiReadiness < mutationWindow
      && mutationWindow < emailMutation
      && emailMutation < d1Mutation,
  );
  assert.equal(
    workflow.match(/^        run: node scripts\/select-cloudflare-deploy-credential\.mjs$/gm)?.length,
    1,
  );
  assert.match(
    workflow,
    /Probe capabilities and select the scoped Cloudflare credential bundle[\s\S]{0,500}timeout-minutes: 10/,
  );
  for (const command of ["build", "typegen:cloudflare:artifact", "typecheck", "lint", "test:unit"]) {
    assert.match(
      workflow,
      new RegExp(`run none --[\\s\\\\]+npm run ${command}`),
    );
  }
  assert.ok(emailMutation < smokeSecretGeneration && smokeSecretGeneration < zoneMutation);
  assert.ok(
    zoneMutation < zoneCleanup
      && zoneCleanup < workerSecretAudit
      && workerSecretAudit < d1Mutation
      && d1Mutation < workerMutation
      && workerMutation < workerSecretPreparation
      && workerSecretPreparation < deployAttemptMarker
      && deployAttemptMarker < workerDeployCommand
      && workerDeployCommand < workerSecretConfirmation,
  );
  assert.ok(aliasEvidence < aliasSelector && aliasSelector < aliasMutation);
  assert.equal(
    workflow.match(/node scripts\/ensure-cloudflare-worker-secrets\.mjs/g)?.length,
    3,
  );
  assert.doesNotMatch(
    workflow,
    /wrangler secrets?\s+(?:put|bulk|delete)|\+\s*["']\/secrets["']/i,
  );
  assert.equal(
    workerSecretStep.match(/node scripts\/ensure-cloudflare-worker-secrets\.mjs/g)?.length,
    1,
  );
  assert.doesNotMatch(
    workerSecretStep,
    /\bfetch\s*\(|\/workers\/scripts\/.*\/secrets|method:\s*["']PUT["']/,
  );
  assert.match(workerSecretHelper, /UNSUPPORTED_SOCIAL_SECRETS = Object\.freeze\(\[\s*"APPLE_CLIENT_ID",\s*"APPLE_CLIENT_SECRET",/);
  assert.match(workerSecretHelper, /Production contains unsupported Apple OAuth Worker secret/);
  assert.match(workerSecretHelper, /isRetryableStatus/);
  assert.match(workerSecretHelper, /worker-secret-confirmation/);
  assert.doesNotMatch(workerSecretHelper, /method:\s*"PUT"|worker-secret-put/);
  assert.match(workerSecretHelper, /writePrivateSecretsFile/);
  assert.match(workerSecretHelper, /flag: "wx"/);
  assert.match(workerSecretHelper, /mode: 0o600/);
  assert.match(workerSecretHelper, /if \(value !== "primary"\)/);
  assert.match(workerSecretHelper, /requires the primary credential/);
  assert.match(
    workerSecretHelper,
    /name: process\.env\.CLOUDFLARE_DEPLOY_CREDENTIAL_SOURCE,/,
  );
  assert.doesNotMatch(
    workerSecretHelper,
    /CLOUDFLARE_DEPLOY_CREDENTIAL_SOURCE\s*\|\||CLOUDFLARE_DEPLOY_CREDENTIAL_SOURCE\s*\?\?/,
  );
  assert.doesNotMatch(workerSecretHelper, /CLOUDFLARE_WORKER_SECRET_FALLBACK_API_TOKEN/);
  assert.match(workflow, /ZONE_SECURITY_TOKEN: \$\{\{ secrets\.CLOUDFLARE_ZONE_SECURITY_API_TOKEN \}\}/);
  assert.match(workflow, /EMAIL_SENDING_API_EMAIL: \$\{\{ secrets\.CLOUDFLARE_EMAIL_SENDING_API_EMAIL \}\}/);
  assert.match(workflow, /EMAIL_SENDING_GLOBAL_API_KEY: \$\{\{ secrets\.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY \}\}/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_EMAIL_SENDING_API_TOKEN/);
  assert.doesNotMatch(
    workflow,
    /secrets\.CLOUDFLARE_AUDIT_TOKEN|AUDIT_TOKEN:|CLOUDFLARE_ADMIN_API_TOKEN|ADMIN_TOKEN:/,
  );
  assert.match(workflow, /run email-sending --[\s\\]+node scripts\/ensure-cloudflare-email-sending\.mjs/);
  assert.match(workflow, /run zone --[\s\\]+node scripts\/manage-cloudflare-release-smoke-route\.mjs prepare/);
  assert.match(zoneMutationStep, /for \(\( attempt=1; attempt<=12; attempt\+\+ \)\); do/);
  assert.match(zoneMutationStep, /if \(\( attempt < 12 \)\); then/);
  assert.match(zoneMutationStep, /"5000"/);
  assert.ok(
    routePrepareStatusCapture >= 0
      && routePrepareStatusCapture < nonRetryableRouteExit
      && nonRetryableRouteExit < routePrepareDelay,
  );
  assert.equal(
    zoneMutationStep.slice(nonRetryableRouteExit, routePrepareDelay)
      .replace(/\s+/g, " ")
      .trim(),
    'if (( route_prepare_status != 75 )); then exit "${route_prepare_status}" fi fi',
  );
  assert.match(workflow, /for attempt in 1 2 3; do/);
  assert.match(workflow, /run deploy --[\s\\]+node scripts\/ensure-cloudflare-worker-secrets\.mjs audit/);
  assert.match(workflow, /run deploy-release-smoke --[\s\\]+node scripts\/ensure-cloudflare-worker-secrets\.mjs prepare/);
  assert.match(workflow, /run deploy --[\s\\]+npx --no-install wrangler d1 migrations apply/);
  assert.match(workflow, /run deploy --[\s\\]+npx --no-install wrangler deploy/);
  assert.match(workflow, /--secrets-file "\$\{secrets_file\}"/);
  assert.match(workflow, /run deploy --[\s\\]+node scripts\/ensure-cloudflare-worker-secrets\.mjs confirm/);
  assert.match(workflow, /\(failure\(\) \|\| cancelled\(\)\)/);
  assert.match(workflow, /steps\.deploy\.outputs\.attempted == 'true'/);
  assert.match(workflow, /run none --[\s\\]+node scripts\/verify-production-public-auth-surface\.mjs/);
  assert.match(workflow, /Scrub the scoped Cloudflare credential bundle/);
  assert.match(workflow, /'CLOUDFLARE_DEPLOY_API_TOKEN='/);
  assert.match(workflow, /'CLOUDFLARE_EMAIL_SENDING_API_EMAIL='/);
  assert.match(workflow, /'CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY='/);
  assert.match(workflow, /'CLOUDFLARE_EMAIL_SENDING_API_TOKEN='/);
  assert.match(workflow, /'CLOUDFLARE_ZONE_API_TOKEN='/);
  assert.match(workflow, /'AZYLGO_RELEASE_SMOKE_SECRET='/);
  assert.match(workflow, /'AZYLGO_RELEASE_SMOKE_RECIPIENT='/);
});

test("selector composes identity with three scoped roles and persists no discovery token", async () => {
  const source = await readFile(
    new URL("../scripts/select-cloudflare-deploy-credential.mjs", import.meta.url),
    "utf8",
  );
  for (const fragment of [
    "/zones?",
    "/dns_records?",
    "/email/sending/subdomains",
    "/email/routing",
    "/email/routing/dns?",
    "/email/routing/rules",
    "/settings",
    "/secrets",
    "/workers/domains?",
    "/d1/database/",
    "/r2/buckets/",
  ]) {
    assert.match(source, new RegExp(fragment.replace(/[/?]/g, "\\$&")));
  }
  assert.match(source, /zone\?\.account\?\.id/);
  assert.match(source, /zoneIdentityCandidates/);
  assert.match(source, /return \{ candidateName, zoneId, probes: \[\.\.\.ZONE_IDENTITY_PROBE_NAMES\] \}/);
  assert.doesNotMatch(source, /CLOUDFLARE_ZONE_IDENTITY_API_TOKEN/);
  assert.match(source, /appendFile\(githubEnv/);
  assert.match(source, /Persist values only through GITHUB_ENV, never stdout\/artifacts/);
  assert.match(source, /emailSendingCandidates:\s*\[\s*\{[\s\S]*?name: "email-sending",[\s\S]*?email: process\.env\.EMAIL_SENDING_API_EMAIL,[\s\S]*?globalApiKey: process\.env\.EMAIL_SENDING_GLOBAL_API_KEY,[\s\S]*?\},\s*\]/);
  const emailCandidates = source.slice(
    source.indexOf("emailSendingCandidates:"),
    source.indexOf("zoneIdentityCandidates:"),
  );
  assert.doesNotMatch(emailCandidates, /LEGACY_TOKEN|PRIMARY_TOKEN|EMAIL_SENDING_TOKEN/);
  assert.match(source, /CLOUDFLARE_EMAIL_SENDING_API_EMAIL/);
  assert.match(source, /CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY/);
  assert.doesNotMatch(source, /process\.env\.AUDIT_TOKEN/);
  assert.doesNotMatch(source, /console\.(?:log|error)\([^\n]*selected\.(?:deploy|emailSending|zone)\.(?:token|email|globalApiKey)/);
});

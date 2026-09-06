import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  PRIVATE_AI_COLD_START_SMOKE_TIMEOUT_MS,
  PRIVATE_AI_SMOKE_REQUEST_TIMEOUT_MS,
  buildPrivateAiServiceSmokeRunner,
  buildPrivateAiWorkerPlan,
  capturePrivateAiLiveState,
  capturePrivateAiPostdeploy,
  enforcePrivateAiRouteFree,
  renderPrivateAiWrangler,
  rollbackPrivateAiRelease,
  verifyLivePrivateAiVpcService,
} from "../scripts/render-private-ai-wrangler.mjs";

const SERVICE_ID = "11111111-1111-7111-8111-111111111111";
const TUNNEL_ID = "22222222-2222-7222-8222-222222222222";
const STORE_ID = "3".repeat(32);
const SOURCE_SHA = "4".repeat(40);
const ACCOUNT_ID = "a".repeat(32);
const OLD_DEPLOYMENT_ID = "10000000-0000-7000-8000-000000000001";
const NEW_DEPLOYMENT_ID = "10000000-0000-7000-8000-000000000002";
const ROLLBACK_DEPLOYMENT_ID = "10000000-0000-7000-8000-000000000003";
const OLD_VERSION_ID = "20000000-0000-7000-8000-000000000001";
const NEW_VERSION_ID = "20000000-0000-7000-8000-000000000002";
const EVIDENCE_KEYS = [
  "licenseReviewDigest", "sbomDigest", "containerSignatureDigest", "syntheticEvalDigest",
  "noEgressTestDigest", "recoveryExerciseDigest", "dpiaApprovalDigest", "independentReviewDigest",
];

async function readJson(path) {
  return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
}

async function activeRelease() {
  const [template, manifest, boundary, profile] = await Promise.all([
    readJson("../infra/cloudflare/private-ai.wrangler.jsonc"),
    readJson("../private-ai/model-manifest.candidate.json"),
    readJson("../infra/cloudflare/private-ai-model-manifest.json"),
    readJson("../private-ai/infra/gcp-cloud-run/profile.release.json"),
  ]);
  manifest.status = "production-active";
  manifest.activation = {
    allowed: true,
    blockers: [],
    evidence: Object.fromEntries(EVIDENCE_KEYS.map((key, index) => [key, String(index + 1).repeat(64)])),
  };
  manifest.deploymentProfile.evidenceDigest = "a".repeat(64);
  for (const model of manifest.models) {
    const gpu = model.role === "structured-reasoning" || model.role === "grounded-drafting";
    model.runtime.version = gpu ? "vllm-0.12.0" : "production-1";
    model.runtime.quantization ??= "none";
    model.runtime.executionDevice = gpu ? "serial-gpu" : "cpu";
    model.runtime.gpuResidentMiB = gpu ? 15_000 : 0;
  }
  boundary.runtime.state = "provisioned";
  boundary.dataPolicy = {
    externalAiAllowed: false,
    realDossierEvaluationAllowed: true,
    privateAiApplicationProfile: "S1-sealed-document-analysis",
    governanceApprovalSha256: "b".repeat(64),
    privacyPolicySha256: "c".repeat(64),
    syntheticEvaluationRequired: true,
  };
  boundary.deploymentReady = true;
  boundary.blockingGates = [];
  profile.status = "release-approved";
  profile.activation = { allowed: true, blockers: [] };
  return { template, manifest, boundary, profile };
}

test("current checked-in disabled candidate produces a content-free blocked plan", async () => {
  const [template, manifest, boundary, profile] = await Promise.all([
    readJson("../infra/cloudflare/private-ai.wrangler.jsonc"),
    readJson("../private-ai/model-manifest.candidate.json"),
    readJson("../infra/cloudflare/private-ai-model-manifest.json"),
    readJson("../private-ai/infra/gcp-cloud-run/profile.release.json"),
  ]);
  const plan = buildPrivateAiWorkerPlan({
    template, manifest, boundary, profile,
    sourceSha: SOURCE_SHA,
    vpcServiceId: SERVICE_ID,
    secretsStoreId: STORE_ID,
  });
  assert.equal(plan.activationEligible, false);
  assert.ok(plan.blockers.includes("MANIFEST_NOT_PRODUCTION_ACTIVE"));
  assert.ok(plan.blockers.includes("CLOUDFLARE_BOUNDARY_NOT_READY"));
  assert.ok(plan.blockers.includes("DEPLOYMENT_PROFILE_NOT_RELEASE_APPROVED"));
  assert.equal(JSON.stringify(plan).includes("hmac"), false);
});

test("exact active manifests render only the isolated Worker bindings", async () => {
  const release = await activeRelease();
  const plan = buildPrivateAiWorkerPlan({
    ...release,
    sourceSha: SOURCE_SHA,
    vpcServiceId: SERVICE_ID,
    secretsStoreId: STORE_ID,
  });
  assert.equal(plan.activationEligible, true);
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.vpcServiceId, SERVICE_ID);
  const missingGovernanceBinding = structuredClone(release);
  delete missingGovernanceBinding.boundary.dataPolicy.governanceApprovalSha256;
  const ungovernedPlan = buildPrivateAiWorkerPlan({
    ...missingGovernanceBinding,
    sourceSha: SOURCE_SHA,
    vpcServiceId: SERVICE_ID,
    secretsStoreId: STORE_ID,
  });
  assert.equal(ungovernedPlan.activationEligible, false);
  assert.ok(ungovernedPlan.blockers.includes("CLOUDFLARE_BOUNDARY_NOT_READY"));
  for (const rejectedServiceId of [
    "11111111-1111-8111-8111-111111111111",
    "not-a-cloudflare-uuid",
  ]) {
    assert.throws(() => buildPrivateAiWorkerPlan({
      ...release,
      sourceSha: SOURCE_SHA,
      vpcServiceId: rejectedServiceId,
      secretsStoreId: STORE_ID,
    }), /PRIVATE_AI_VPC_SERVICE_ID_INVALID/);
  }
  const config = renderPrivateAiWrangler({
    template: release.template,
    plan,
    confirmPlanDigest: plan.planDigest,
    confirmSourceSha: SOURCE_SHA,
    confirmManifestSha256: plan.manifestSha256,
    confirmBoundarySha256: plan.boundarySha256,
    confirmProfileSha256: plan.profileSha256,
    confirmPhrase: "DEPLOY_PRIVATE_AI_CLOUDFLARE_WORKER",
  });
  assert.equal(config.vars.PRIVATE_AI_RELEASE_STATE, "production-active");
  assert.equal(config.vars.PRIVATE_AI_PROFILE_STATE, "release-approved");
  assert.equal(config.vars.PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256, plan.activationEvidenceSha256);
  assert.equal(config.vars.PRIVATE_AI_RELEASE_TAG, `private-ai-${SOURCE_SHA}`);
  assert.deepEqual(config.version_metadata, { binding: "CF_VERSION_METADATA" });
  assert.deepEqual(config.vpc_services, [{ binding: "PRIVATE_AI_RUNTIME", service_id: SERVICE_ID }]);
  assert.deepEqual(config.secrets_store_secrets, [{
    binding: "PRIVATE_AI_TUNNEL_HMAC_SECRET",
    store_id: STORE_ID,
    secret_name: "azylgo-private-ai-tunnel-hmac",
  }]);
  assert.doesNotMatch(JSON.stringify(config), /__[A-Z0-9_]+__/);
  assert.throws(() => renderPrivateAiWrangler({
    template: release.template,
    plan,
    confirmPlanDigest: "f".repeat(64),
    confirmSourceSha: SOURCE_SHA,
    confirmManifestSha256: plan.manifestSha256,
    confirmBoundarySha256: plan.boundarySha256,
    confirmProfileSha256: plan.profileSha256,
    confirmPhrase: "DEPLOY_PRIVATE_AI_CLOUDFLARE_WORKER",
  }), /PRIVATE_AI_PLAN_DIGEST_MISMATCH/);
});

function cloudflareEnvelope(result, resultInfo) {
  return Response.json({
    success: true,
    errors: [],
    messages: [],
    result,
    ...(resultInfo ? { result_info: resultInfo } : {}),
  });
}

function privateAiCloudflareMock({ scriptExists = true } = {}) {
  const state = {
    scriptExists,
    deployment: scriptExists ? {
      id: OLD_DEPLOYMENT_ID,
      strategy: "percentage",
      versions: [{ version_id: OLD_VERSION_ID, percentage: 100 }],
    } : null,
    zones: [
      { id: "b".repeat(32), account: { id: ACCOUNT_ID } },
      { id: "c".repeat(32), account: { id: ACCOUNT_ID } },
    ],
    routes: new Map([
      ["b".repeat(32), [
        { id: "d".repeat(32), pattern: "private.example/*", script: "azylgo-private-ai-eu" },
        { id: "e".repeat(32), pattern: "other.example/*", script: "other-worker" },
      ]],
      ["c".repeat(32), []],
    ]),
    domains: [
      { id: "f".repeat(32), hostname: "private.example", service: "azylgo-private-ai-eu" },
      { id: "3".repeat(32), hostname: "private-production.example", service: "azylgo-private-ai-eu", environment: "production" },
      { id: "4".repeat(32), hostname: "private-null.example", service: "azylgo-private-ai-eu", environment: null },
      { id: "5".repeat(32), hostname: "private-staging.example", service: "azylgo-private-ai-eu", environment: "staging" },
      { id: "1".repeat(32), hostname: "other.example", service: "other-worker" },
    ],
    subdomain: scriptExists ? { enabled: true, previews_enabled: true } : null,
    versionTags: new Map([
      [OLD_VERSION_ID, "private-ai-old"],
      [NEW_VERSION_ID, `private-ai-${SOURCE_SHA}`],
    ]),
    requests: [],
  };

  function page(items, url) {
    const number = Number(url.searchParams.get("page"));
    const size = Number(url.searchParams.get("per_page"));
    const start = (number - 1) * size;
    return cloudflareEnvelope(items.slice(start, start + size), {
      page: number,
      per_page: size,
      count: Math.min(size, Math.max(0, items.length - start)),
      total_count: items.length,
      total_pages: Math.max(1, Math.ceil(items.length / size)),
    });
  }

  const fetcher = async (rawUrl, init) => {
    const url = new URL(rawUrl);
    const method = init.method ?? "GET";
    assert.equal(init.headers.authorization, "Bearer runner-private-token-value");
    state.requests.push({ method, path: url.pathname, search: url.search, body: init.body ?? null });
    if (method === "GET" && url.pathname === "/client/v4/zones") {
      assert.equal(url.searchParams.get("account.id"), ACCOUNT_ID);
      assert.equal(url.searchParams.get("type"), "full,partial,secondary,internal");
      return page(state.zones, url);
    }
    const routeList = /^\/client\/v4\/zones\/([a-f0-9]{32})\/workers\/routes$/.exec(url.pathname);
    if (method === "GET" && routeList) return page(state.routes.get(routeList[1]) ?? [], url);
    const routeDelete = /^\/client\/v4\/zones\/([a-f0-9]{32})\/workers\/routes\/([a-f0-9]{32})$/.exec(url.pathname);
    if (method === "DELETE" && routeDelete) {
      const routes = state.routes.get(routeDelete[1]) ?? [];
      state.routes.set(routeDelete[1], routes.filter((route) => route.id !== routeDelete[2]));
      return cloudflareEnvelope({ id: routeDelete[2] });
    }
    if (method === "GET" && url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/workers/domains`) {
      return page(state.domains, url);
    }
    const domainDelete = new RegExp(`^/client/v4/accounts/${ACCOUNT_ID}/workers/domains/([a-f0-9]{32})$`).exec(url.pathname);
    if (method === "DELETE" && domainDelete) {
      state.domains = state.domains.filter((domain) => domain.id !== domainDelete[1]);
      return cloudflareEnvelope({ id: domainDelete[1] });
    }
    if (url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/workers/scripts/azylgo-private-ai-eu/deployments`) {
      if (method === "GET") {
        return state.scriptExists
          ? cloudflareEnvelope({ deployments: [state.deployment] })
          : new Response(null, { status: 404 });
      }
      if (method === "POST") {
        const body = JSON.parse(init.body);
        state.deployment = {
          id: ROLLBACK_DEPLOYMENT_ID,
          strategy: body.strategy,
          versions: body.versions,
        };
        return cloudflareEnvelope(state.deployment);
      }
    }
    if (url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/workers/scripts/azylgo-private-ai-eu/subdomain`) {
      if (method === "GET") return cloudflareEnvelope(state.subdomain);
      if (method === "DELETE") {
        state.subdomain = { enabled: false, previews_enabled: false };
        return cloudflareEnvelope(state.subdomain);
      }
    }
    const version = new RegExp(`^/client/v4/accounts/${ACCOUNT_ID}/workers/scripts/azylgo-private-ai-eu/versions/([a-f0-9-]+)$`).exec(url.pathname);
    if (method === "GET" && version) {
      return cloudflareEnvelope({
        id: version[1],
        metadata: { annotations: { "workers/tag": state.versionTags.get(version[1]) } },
      });
    }
    if (method === "DELETE"
      && url.pathname === `/client/v4/accounts/${ACCOUNT_ID}/workers/scripts/azylgo-private-ai-eu`) {
      state.scriptExists = false;
      state.deployment = null;
      state.subdomain = null;
      return cloudflareEnvelope(null);
    }
    throw new Error(`unexpected mock request ${method} ${url.pathname}${url.search}`);
  };
  return { state, fetcher };
}

test("live route-free enforcement enumerates every account zone and removes only the exact Worker's surfaces", async () => {
  const mock = privateAiCloudflareMock();
  const result = await enforcePrivateAiRouteFree({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    phase: "predeploy",
    fetcher: mock.fetcher,
  });
  assert.equal(result.before.routeRefs.length, 1);
  assert.equal(result.before.customDomainRefs.length, 3);
  assert.deepEqual(result.before.subdomain, { enabled: true, previewsEnabled: true });
  assert.deepEqual(result.after.routeRefs, []);
  assert.deepEqual(result.after.customDomainRefs, []);
  assert.deepEqual(result.after.subdomain, { enabled: false, previewsEnabled: false });
  assert.deepEqual(mock.state.routes.get("b".repeat(32)).map((route) => route.script), ["other-worker"]);
  assert.deepEqual(mock.state.domains.map((domain) => [domain.service, domain.environment]), [
    ["azylgo-private-ai-eu", "staging"],
    ["other-worker", undefined],
  ]);
  assert.equal(result.mutation.deletedDomainRefs.length, 3);
  assert.ok(!mock.state.requests.some((request) => request.method === "DELETE"
    && request.path.endsWith(`/domains/${"5".repeat(32)}`)));
  assert.equal(JSON.stringify(result.mutation).includes("private.example"), false);
  assert.equal(JSON.stringify(result.mutation).includes("runner-private-token-value"), false);
});

test("custom-domain cleanup fails closed on an ambiguous environment before deletion", async () => {
  const mock = privateAiCloudflareMock();
  mock.state.domains[0].environment = "";
  await assert.rejects(enforcePrivateAiRouteFree({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    phase: "predeploy",
    fetcher: mock.fetcher,
  }), /PRIVATE_AI_DOMAIN_ENVIRONMENT_AMBIGUOUS/);
  assert.ok(!mock.state.requests.some((request) => request.method === "DELETE"));
});

test("postdeploy capture requires one exact tagged version and deletes public-surface drift again", async () => {
  const mock = privateAiCloudflareMock();
  await enforcePrivateAiRouteFree({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    phase: "predeploy",
    fetcher: mock.fetcher,
  });
  const prestate = await capturePrivateAiLiveState({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    fetcher: mock.fetcher,
  });
  mock.state.deployment = {
    id: NEW_DEPLOYMENT_ID,
    strategy: "percentage",
    versions: [{ version_id: NEW_VERSION_ID, percentage: 100 }],
  };
  mock.state.routes.get("c".repeat(32)).push({
    id: "2".repeat(32), pattern: "drift.example/*", script: "azylgo-private-ai-eu",
  });
  mock.state.subdomain = { enabled: true, previews_enabled: true };
  const result = await capturePrivateAiPostdeploy({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    sourceSha: SOURCE_SHA,
    prestate,
    fetcher: mock.fetcher,
  });
  assert.equal(result.poststate.deploymentId, NEW_DEPLOYMENT_ID);
  assert.deepEqual(result.poststate.version, {
    id: NEW_VERSION_ID,
    tag: `private-ai-${SOURCE_SHA}`,
  });
  assert.equal(result.state.routeRefs.length, 0);
  assert.equal(result.mutation.deletedRouteRefs.length, 1);
});

test("rollback recreates the exact prior deployment distribution and verifies route-free state", async () => {
  const mock = privateAiCloudflareMock();
  await enforcePrivateAiRouteFree({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    phase: "predeploy",
    fetcher: mock.fetcher,
  });
  const prestate = await capturePrivateAiLiveState({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    fetcher: mock.fetcher,
  });
  mock.state.deployment = {
    id: NEW_DEPLOYMENT_ID,
    strategy: "percentage",
    versions: [{ version_id: NEW_VERSION_ID, percentage: 100 }],
  };
  const evidence = await rollbackPrivateAiRelease({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    sourceSha: SOURCE_SHA,
    prestate,
    fetcher: mock.fetcher,
  });
  assert.equal(evidence.status, "restored-exact-predeployment-versions");
  assert.equal(evidence.predeploymentId, OLD_DEPLOYMENT_ID);
  assert.equal(evidence.restoredDeploymentId, ROLLBACK_DEPLOYMENT_ID);
  assert.deepEqual(evidence.restoredVersions, [{ versionId: OLD_VERSION_ID, percentage: 100 }]);
  const rollbackRequest = mock.state.requests.find((request) => request.method === "POST"
    && request.path.endsWith("/deployments"));
  assert.deepEqual(JSON.parse(rollbackRequest.body).versions, [
    { version_id: OLD_VERSION_ID, percentage: 100 },
  ]);
});

test("failed exact first deploy is bounded to deleting only its tagged Worker", async () => {
  const mock = privateAiCloudflareMock({ scriptExists: false });
  mock.state.routes = new Map(mock.state.zones.map((zone) => [zone.id, []]));
  mock.state.domains = [];
  const prestate = await capturePrivateAiLiveState({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    fetcher: mock.fetcher,
  });
  mock.state.scriptExists = true;
  mock.state.deployment = {
    id: NEW_DEPLOYMENT_ID,
    strategy: "percentage",
    versions: [{ version_id: NEW_VERSION_ID, percentage: 100 }],
  };
  mock.state.subdomain = { enabled: false, previews_enabled: false };
  const evidence = await rollbackPrivateAiRelease({
    accountId: ACCOUNT_ID,
    token: "runner-private-token-value",
    sourceSha: SOURCE_SHA,
    prestate,
    fetcher: mock.fetcher,
  });
  assert.equal(evidence.status, "deleted-exact-first-deploy-worker");
  assert.equal(mock.state.scriptExists, false);
  assert.ok(mock.state.requests.some((request) => request.method === "DELETE"
    && request.path.endsWith("/scripts/azylgo-private-ai-eu")));
});

test("service smoke runner is local-only and targets the exact production version through a remote binding", () => {
  assert.equal(PRIVATE_AI_COLD_START_SMOKE_TIMEOUT_MS, 480_000);
  assert.equal(PRIVATE_AI_SMOKE_REQUEST_TIMEOUT_MS, 95_000);
  assert.ok(PRIVATE_AI_COLD_START_SMOKE_TIMEOUT_MS > 318_142);
  const runner = buildPrivateAiServiceSmokeRunner({
    versionId: NEW_VERSION_ID,
    manifestSha256: "9".repeat(64),
  });
  assert.equal(runner.config.workers_dev, false);
  assert.equal(runner.config.preview_urls, false);
  assert.equal("routes" in runner.config, false);
  assert.deepEqual(runner.config.services, [{
    binding: "PRIVATE_AI_SERVICE",
    service: "azylgo-private-ai-eu",
    remote: true,
  }]);
  assert.match(runner.source, /Cloudflare-Workers-Version-Overrides/);
  assert.match(runner.source, new RegExp(NEW_VERSION_ID));
  assert.match(runner.source, /x-azylgo-worker-version/);
  assert.doesNotMatch(runner.source, /console\.|workers\.dev|request\.body|x-azylgo-signature/i);
  for (const rejectedVersionId of [
    "20000000-0000-8000-8000-000000000002",
    "invalid-version-id",
  ]) {
    assert.throws(() => buildPrivateAiServiceSmokeRunner({
      versionId: rejectedVersionId,
      manifestSha256: "9".repeat(64),
    }), /PRIVATE_AI_VERSION_ID_INVALID/);
  }
});

test("live VPC verifier requires one private IPv4, HTTPS 8443, and verify_full", async () => {
  const service = {
    service_id: SERVICE_ID,
    name: "azylgo-private-ai-runtime",
    type: "http",
    http_port: null,
    https_port: 8443,
    tls_settings: { cert_verification_mode: "verify_full" },
    host: {
      hostname: null,
      ipv4: "10.82.0.7",
      ipv6: null,
      network: { tunnel_id: TUNNEL_ID },
      resolver_network: null,
    },
  };
  const fetcher = async (url, init) => {
    assert.match(url, new RegExp(SERVICE_ID + "$"));
    assert.equal(init.headers.authorization, "Bearer runner-private-token-value");
    return Response.json({ success: true, errors: [], result: service });
  };
  assert.deepEqual(await verifyLivePrivateAiVpcService({
    accountId: "a".repeat(32),
    serviceId: SERVICE_ID,
    token: "runner-private-token-value",
    fetcher,
  }), { serviceId: SERVICE_ID, tls: "verify_full", httpsPort: 8443 });
  service.host.hostname = "dynamic.internal";
  await assert.rejects(verifyLivePrivateAiVpcService({
    accountId: "a".repeat(32),
    serviceId: SERVICE_ID,
    token: "runner-private-token-value",
    fetcher,
  }), /PRIVATE_AI_LIVE_VPC_SERVICE_INVALID/);
  service.host.hostname = null;
  service.tls_settings.cert_verification_mode = "verify_ca";
  await assert.rejects(verifyLivePrivateAiVpcService({
    accountId: "a".repeat(32),
    serviceId: SERVICE_ID,
    token: "runner-private-token-value",
    fetcher,
  }), /PRIVATE_AI_LIVE_VPC_SERVICE_INVALID/);
  service.tls_settings.cert_verification_mode = "verify_full";
  service.host.network.tunnel_id = "22222222-2222-8222-8222-222222222222";
  await assert.rejects(verifyLivePrivateAiVpcService({
    accountId: "a".repeat(32),
    serviceId: SERVICE_ID,
    token: "runner-private-token-value",
    fetcher,
  }), /PRIVATE_AI_LIVE_VPC_SERVICE_INVALID/);
  await assert.rejects(verifyLivePrivateAiVpcService({
    accountId: "a".repeat(32),
    serviceId: "11111111-1111-8111-8111-111111111111",
    token: "runner-private-token-value",
    fetcher: async () => { throw new Error("must not fetch"); },
  }), /PRIVATE_AI_VPC_SERVICE_ID_INVALID/);
});

test("manual main-only workflow pins actions and deploys no full-cabinet resources", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-private-ai-cloudflare-worker.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^ {6}[A-Z][A-Z0-9_]*:\s*\$\{\{\s*runner\./m);
  assert.match(workflow,
    /printf 'WRANGLER_LOG_PATH=%s\\n' "\$\{RUNNER_TEMP\}\/private-ai-wrangler\.log" >> "\$\{GITHUB_ENV\}"/);
  assert.match(workflow, /GITHUB_REF.*refs\/heads\/main/);
  assert.match(workflow, /GITHUB_EVENT_NAME.*workflow_dispatch/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/);
  assert.match(workflow, /actions\/setup-node@[a-f0-9]{40}/);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}/);
  assert.doesNotMatch(workflow, /uses:\s+\S+@v\d/);
  assert.match(workflow, /render-private-ai-wrangler\.mjs plan/);
  assert.match(workflow, /render-private-ai-wrangler\.mjs render/);
  const dryRun = workflow.indexOf("--dry-run");
  const liveVerify = workflow.indexOf("verify-live-vpc");
  const prepare = workflow.indexOf("prepare-live");
  const deployStep = workflow.lastIndexOf("wrangler.js deploy");
  const postdeploy = workflow.indexOf("verify-postdeploy");
  const smoke = workflow.lastIndexOf("service-smoke");
  const rollback = workflow.indexOf("rollback-live");
  assert.ok(dryRun > 0 && liveVerify > dryRun && prepare > liveVerify
    && deployStep > prepare && postdeploy > deployStep && smoke > postdeploy && rollback > smoke);
  assert.equal((workflow.match(/wrangler\.js deploy/g) ?? []).length, 2);
  assert.match(workflow, /--tag "private-ai-\$\{GITHUB_SHA\}"/);
  assert.match(workflow, /steps\.smoke\.outcome != 'success'/);
  assert.match(workflow, /if: \$\{\{ always\(\).*steps\.prepare\.outcome == 'success'/);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}[\s\S]*rollback\.json|private-ai-cloudflare-worker-evidence\/\*\.json/);
  assert.match(workflow, /remote Service Binding|Service Binding/);
  assert.doesNotMatch(workflow, /wrangler\.js dev\s+--remote|\.workers\.dev|routes:\s*\[\]/);
  assert.doesNotMatch(workflow, /wrangler\s+d1|migrations apply|deploy-cloudflare-production/);
  assert.doesNotMatch(workflow, /echo.*(?:CLOUDFLARE_API_TOKEN|HMAC|request\.body)/i);
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildPrivateAiControlPlanePlan,
  checkPrivateAiControlPlane,
  loadPrivateAiControlPlaneSpecs,
  main as managePrivateAiControlPlane,
  privateAiControlPlanePreflightEvidence,
  provisionPrivateAiControlPlane,
  readPrivateAiControlPlaneState,
  rollbackPrivateAiControlPlaneJournal,
  runPrivateAiCrossProviderTransaction,
} from "../scripts/manage-private-ai-cloudflare-control-plane.mjs";

const ACCOUNT_ID = "a".repeat(32);
const STORE_ID = "azylgo-production-store";
const TUNNEL_ID = "0191dce4-9ab4-7fce-b660-8e5dec5172da";
const SERVICE_ID = "0191dce4-9ab4-7ace-8ddd-eeeeeeeeeeee";
const TOKEN = "cloudflare-token-for-offline-contract-tests";
const HMAC_VALUE = Buffer.alloc(32, 51).toString("base64url");
const HMAC_SHA256 = createHash("sha256").update(HMAC_VALUE).digest("hex");
const HMAC_COMMENT = `azylgo.private-ai.tunnel-hmac.v1 sha256=${HMAC_SHA256}`;
const HMAC_ENVIRONMENT = { AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE: HMAC_VALUE };

function json(result, resultInfo) {
  return new Response(JSON.stringify({
    success: true,
    errors: [],
    messages: [],
    result,
    ...(resultInfo ? { result_info: resultInfo } : {}),
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function failedJson(status, code, message) {
  return new Response(JSON.stringify({
    success: false,
    errors: [{ code, message }],
    messages: [],
    result: null,
  }), { status, headers: { "content-type": "application/json" } });
}

function notFoundJson() {
  return failedJson(404, 1001, "offline resource not found");
}

async function fixture() {
  const { controlSpec, vpcSpec } = await loadPrivateAiControlPlaneSpecs();
  const plan = buildPrivateAiControlPlanePlan({
    controlSpec,
    vpcSpec,
    accountId: ACCOUNT_ID,
    secretsStoreId: STORE_ID,
    originIpv4: "10.82.0.7",
  });
  const tunnel = {
    id: TUNNEL_ID,
    account_tag: ACCOUNT_ID,
    name: plan.tunnel.name,
    config_src: "cloudflare",
    tun_type: "cfd_tunnel",
    deleted_at: null,
    status: "healthy",
  };
  const service = {
    service_id: SERVICE_ID,
    name: plan.vpcService.name,
    type: "http",
    https_port: 8443,
    tls_settings: { cert_verification_mode: "verify_full" },
    host: {
      hostname: null,
      ipv4: plan.origin.ipv4,
      ipv6: null,
      network: { tunnel_id: TUNNEL_ID },
      resolver_network: null,
    },
  };
  const definitions = [...plan.secrets.managed, ...plan.secrets.prerequisites];
  const secrets = definitions.map((definition, index) => ({
    id: index.toString(16).padStart(32, "0"),
    name: definition.name,
    store_id: STORE_ID,
    scopes: ["workers"],
    status: "active",
    ...(definition.valueEnvironment ? { comment: HMAC_COMMENT } : {}),
  }));
  return { plan, tunnel, service, secrets };
}

function exactFetch(state, calls = []) {
  return async (rawUrl, init = {}) => {
    const url = new URL(rawUrl);
    const method = init.method ?? "GET";
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ method, path: url.pathname, body });
    assert.equal(init.redirect, "error");
    assert.match(init.headers.authorization, /^Bearer /);
    if (method === "DELETE"
      && url.pathname.endsWith(`/connectivity/directory/services/${SERVICE_ID}`)) {
      if (!state.vpcDeleteDoesNotConverge) state.service = null;
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE" && url.pathname.endsWith(`/cfd_tunnel/${TUNNEL_ID}`)) {
      state.tunnel = null;
      return json(null);
    }
    if (method === "DELETE") return json(null);
    if (method === "POST" && url.pathname.endsWith("/cfd_tunnel")) {
      assert.equal(state.tunnel, null);
      assert.deepEqual(body, {
        name: state.plan.tunnel.name,
        config_src: "cloudflare",
      });
      state.tunnel = {
        id: TUNNEL_ID,
        account_tag: ACCOUNT_ID,
        name: state.plan.tunnel.name,
        config_src: "cloudflare",
        tun_type: "cfd_tunnel",
        deleted_at: null,
        status: "inactive",
      };
      return json(state.tunnel);
    }
    if (method === "PUT" && url.pathname.endsWith(`/cfd_tunnel/${TUNNEL_ID}/configurations`)) {
      assert.deepEqual(body, {
        config: { ingress: [{ service: "http_status:404" }] },
      });
      return json({
        config: {
          ...body.config,
          ...(state.returnedTunnelIngress ? { ingress: state.returnedTunnelIngress } : {}),
          "warp-routing": { enabled: state.enableWarpRouting === true },
          ...(state.tunnelConfigurationExtra ?? {}),
        },
      });
    }
    if (method === "POST" && url.pathname.endsWith(`/secrets_store/stores/${STORE_ID}/secrets`)) {
      const definitions = body;
      assert.deepEqual(definitions, [{
        name: "azylgo-private-ai-tunnel-hmac",
        scopes: ["workers"],
        value: HMAC_VALUE,
        comment: HMAC_COMMENT,
      }]);
      assert.equal(JSON.stringify(definitions).includes("wake"), false);
      const created = definitions.map((definition, index) => ({
        id: `f${index.toString(16).padStart(31, "0")}`,
        name: definition.name,
        store_id: STORE_ID,
        scopes: definition.scopes,
        status: "active",
        comment: definition.comment,
      }));
      state.secrets.push(...created);
      return json(created);
    }
    if (method === "POST" && url.pathname.endsWith("/connectivity/directory/services")) {
      assert.equal(state.service, null);
      assert.deepEqual(body, {
        host: {
          ipv4: state.plan.origin.ipv4,
          network: { tunnel_id: TUNNEL_ID },
        },
        name: state.plan.vpcService.name,
        type: "http",
        https_port: 8443,
        tls_settings: { cert_verification_mode: "verify_full" },
      });
      if (state.failVpcServiceCreate) {
        return failedJson(500, 1000, "offline injected VPC service failure");
      }
      state.service = {
        service_id: SERVICE_ID,
        ...body,
        host: {
          hostname: null,
          ...body.host,
          ipv6: null,
          resolver_network: null,
        },
      };
      return json(state.invalidVpcCreateResponseOnly ? {
        ...state.service,
        host: { ...state.service.host, hostname: "unexpected.internal" },
      } : state.service);
    }
    const page = { page: 1, total_pages: 1 };
    if (url.pathname.endsWith("/cfd_tunnel")) return json(state.tunnel ? [state.tunnel] : [], page);
    if (url.pathname.endsWith(`/cfd_tunnel/${TUNNEL_ID}`)) {
      return state.tunnel ? json(state.tunnel) : notFoundJson();
    }
    if (url.pathname.endsWith(`/cfd_tunnel/${TUNNEL_ID}/configurations`)) {
      return json({
        account_id: ACCOUNT_ID,
        tunnel_id: TUNNEL_ID,
        source: "cloudflare",
        config: {
          ingress: state.returnedTunnelIngress ?? [{ service: "http_status:404" }],
          "warp-routing": { enabled: state.enableWarpRouting === true },
          ...(state.tunnelConfigurationExtra ?? {}),
        },
      });
    }
    if (url.pathname.endsWith(`/cfd_tunnel/${TUNNEL_ID}/token`)) return json("t".repeat(80));
    if (url.pathname.endsWith("/connectivity/directory/services")) {
      return json(state.service ? [state.service] : [], page);
    }
    if (url.pathname.endsWith(`/connectivity/directory/services/${SERVICE_ID}`)) {
      return state.service ? json(state.service) : notFoundJson();
    }
    if (url.pathname.endsWith(`/secrets_store/stores/${STORE_ID}`)) {
      return json({ id: STORE_ID, account_id: ACCOUNT_ID });
    }
    if (url.pathname.endsWith(`/secrets_store/stores/${STORE_ID}/secrets`)) return json(state.secrets, page);
    const secret = state.secrets.find(({ id }) => url.pathname.endsWith(`/secrets/${id}`));
    if (secret) return json(secret);
    if (url.pathname.endsWith("/r2/buckets/azylgo-derivatives-eu/lifecycle")) {
      return json({
        rules: state.failAfterVpcServiceCreate && state.service
          ? []
          : [state.plan.r2LifecyclePrerequisite.rule],
      });
    }
    if (url.pathname.endsWith("/r2/buckets/azylgo-derivatives-eu")) {
      return json({ name: "azylgo-derivatives-eu", jurisdiction: "eu" });
    }
    throw new Error(`Unexpected offline Cloudflare request: ${method} ${url.pathname}`);
  };
}

test("control-plane plan is deterministic, runtime-neutral and fail-closed on its exact TLS origin contract", async () => {
  const { controlSpec, vpcSpec } = await loadPrivateAiControlPlaneSpecs();
  const args = {
    controlSpec,
    vpcSpec,
    accountId: ACCOUNT_ID,
    secretsStoreId: STORE_ID,
    originIpv4: "10.82.0.7",
  };
  const left = buildPrivateAiControlPlanePlan(args);
  const right = buildPrivateAiControlPlanePlan(args);
  assert.equal(left.planDigest, right.planDigest);
  assert.deepEqual(left.origin, {
    ipv4: "10.82.0.7",
    requestHostname: "private-ai-origin.azylgo.pl",
    requiredCertificateSan: "private-ai-origin.azylgo.pl",
    httpsPort: 8443,
    tlsVerification: "verify_full",
  });
  assert.equal(JSON.stringify(left).toLowerCase().includes("gcp"), false);
  assert.deepEqual(left.secrets.managed.map(({ name }) => name), ["azylgo-private-ai-tunnel-hmac"]);
  assert.deepEqual(left.productionOutputs, {
    vpcServiceId: "AZYLGO_PRIVATE_AI_VPC_SERVICE_ID",
    secretsStoreId: "AZYLGO_SECRETS_STORE_ID",
  });
  assert.equal(JSON.stringify(left).toLowerCase().includes("wake"), false);
  assert.throws(() => buildPrivateAiControlPlanePlan({ ...args, originIpv4: "8.8.8.8" }), /RFC1918/);
});

test("preflight and check are GET-only and do not claim live certificate proof", async () => {
  const state = await fixture();
  const calls = [];
  const current = await readPrivateAiControlPlaneState({
    plan: state.plan,
    token: TOKEN,
    fetchImpl: exactFetch(state, calls),
    requireHealthyTunnel: true,
    environment: HMAC_ENVIRONMENT,
  });
  const preflight = privateAiControlPlanePreflightEvidence(current);
  const check = await checkPrivateAiControlPlane({
    plan: state.plan,
    token: TOKEN,
    environment: HMAC_ENVIRONMENT,
    fetchImpl: exactFetch(state, calls),
  });
  assert.equal(preflight.result, "pass");
  assert.equal(check.tls.liveCertificateProven, false);
  assert.equal(check.tls.liveProofRequired, "synthetic-worker-vpc-capability-probe");
  assert.deepEqual(new Set(calls.map(({ method }) => method)), new Set(["GET"]));
  assert.equal(JSON.stringify({ preflight, check }).includes(TOKEN), false);
});

test("provision reuses exact resources idempotently and exports the tunnel token only through the private writer", async () => {
  const state = await fixture();
  const calls = [];
  let exportedToken = null;
  const evidence = await provisionPrivateAiControlPlane({
    plan: state.plan,
    token: TOKEN,
    confirmationDigest: state.plan.planDigest,
    tokenOutputPath: `.offline-private-ai-token-${process.pid}`,
    environment: HMAC_ENVIRONMENT,
    fetchImpl: exactFetch(state, calls),
    tokenWriter: async (_path, value) => { exportedToken = value; },
  });
  assert.equal(exportedToken, "t".repeat(80));
  assert.equal(evidence.result, "pass");
  assert.equal(evidence.mutationJournal.tunnel.created, false);
  assert.equal(evidence.mutationJournal.vpcService.created, false);
  assert.deepEqual(evidence.mutationJournal.secrets, []);
  assert.deepEqual(evidence.productionOutputs, {
    AZYLGO_PRIVATE_AI_VPC_SERVICE_ID: SERVICE_ID,
    AZYLGO_SECRETS_STORE_ID: STORE_ID,
  });
  assert.deepEqual(new Set(calls.map(({ method }) => method)), new Set(["GET"]));
  assert.equal(JSON.stringify(evidence).includes(exportedToken), false);
});

test("provision fails closed before mutation for an unbound or mismatched existing HMAC", async () => {
  for (const [label, comment, expected] of [
    ["legacy-unbound", undefined, /SECRET_BINDING_UNBOUND/],
    ["different-value", `azylgo.private-ai.tunnel-hmac.v1 sha256=${"0".repeat(64)}`, /SECRET_BINDING_MISMATCH/],
  ]) {
    const state = await fixture();
    const hmac = state.secrets.find(({ name }) => name === "azylgo-private-ai-tunnel-hmac");
    if (comment === undefined) delete hmac.comment;
    else hmac.comment = comment;
    const calls = [];
    let tokenWriterCalled = false;
    await assert.rejects(provisionPrivateAiControlPlane({
      plan: state.plan,
      token: TOKEN,
      confirmationDigest: state.plan.planDigest,
      tokenOutputPath: `.offline-private-ai-token-${label}-${process.pid}`,
      environment: HMAC_ENVIRONMENT,
      fetchImpl: exactFetch(state, calls),
      tokenWriter: async () => { tokenWriterCalled = true; },
    }), expected);
    assert.equal(tokenWriterCalled, false);
    assert.ok(calls.length > 0);
    assert.deepEqual(new Set(calls.map(({ method }) => method)), new Set(["GET"]));
    assert.equal(JSON.stringify(calls).includes(HMAC_VALUE), false);
  }
});

test("cross-provider failures after either GCP add destroy only journaled attempt versions and roll back exact Cloudflare evidence", async () => {
  const { plan } = await fixture();
  const provisionEvidence = {
    kind: "azylgo-private-ai-cloudflare-provision",
    result: "pass",
    planDigest: plan.planDigest,
    mutationJournal: { planDigest: plan.planDigest },
  };
  const requests = [
    { kind: "tunnelToken", secretId: "azylgo-cloudflare-tunnel-token" },
    { kind: "tunnelHmac", secretId: "azylgo-private-ai-tunnel-hmac" },
  ];
  for (const failAfterAddIndex of [0, 1]) {
    const journaled = [];
    const disabled = [];
    const destroyed = [];
    const rollbackSources = [];
    let addIndex = 0;
    let failure;
    try {
      await runPrivateAiCrossProviderTransaction({
        provisionEvidence,
        versionRequests: requests,
        addVersion: async ({ secretId }) => ({ secretId, version: String(++addIndex) }),
        journalVersion: async (record) => {
          journaled.push({ ...record });
          if (journaled.length - 1 === failAfterAddIndex) throw new Error("INJECT_AFTER_ADD_BEFORE_EVIDENCE");
        },
        verifyEnabledVersion: async () => true,
        materializeEvidence: async () => { throw new Error("MUST_NOT_REACH_EVIDENCE"); },
        disableVersion: async (record) => { disabled.push({ ...record }); },
        destroyVersion: async (record) => { destroyed.push({ ...record }); },
        rollbackCloudflare: async (source) => {
          rollbackSources.push(source);
          return { result: "pass" };
        },
      });
    } catch (error) {
      failure = error;
    }
    assert.ok(failure instanceof Error);
    const expectedCreated = requests.slice(0, failAfterAddIndex + 1).map(({ secretId }, index) => ({
      secretId,
      version: String(index + 1),
    }));
    assert.deepEqual(journaled, expectedCreated);
    assert.deepEqual(disabled, [...expectedCreated].reverse());
    assert.deepEqual(destroyed, [...expectedCreated].reverse());
    assert.deepEqual(rollbackSources, [provisionEvidence]);
    assert.deepEqual(failure.failureEvidence.gcpCreatedVersions, expectedCreated);
    assert.ok(failure.failureEvidence.gcpCompensation.every(({ disable, destroy }) =>
      disable === "pass" && destroy === "pass"));
    assert.equal(failure.failureEvidence.cloudflareRollback.result, "pass");
    assert.equal(failure.failureEvidence.sensitiveValuesRecorded, false);
    assert.equal(JSON.stringify(failure.failureEvidence).includes(HMAC_VALUE), false);
  }
});

test("provision creates only the tunnel HMAC secret when it is absent", async () => {
  const state = await fixture();
  state.secrets = state.secrets.filter(({ name }) => name !== "azylgo-private-ai-tunnel-hmac");
  const calls = [];
  const evidence = await provisionPrivateAiControlPlane({
    plan: state.plan,
    token: TOKEN,
    confirmationDigest: state.plan.planDigest,
    tokenOutputPath: `.offline-private-ai-token-${process.pid}`,
    environment: {
      AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE: HMAC_VALUE,
    },
    fetchImpl: exactFetch(state, calls),
    tokenWriter: async () => {},
  });
  assert.deepEqual(evidence.mutationJournal.secrets.map(({ name }) => name), [
    "azylgo-private-ai-tunnel-hmac",
  ]);
  const secretCreates = calls.filter(({ method, path }) => method === "POST"
    && path.endsWith(`/secrets_store/stores/${STORE_ID}/secrets`));
  assert.equal(secretCreates.length, 1);
  assert.equal(JSON.stringify({ evidence, secretCreates }).toLowerCase().includes("wake"), false);
});

test("first provision creates the exact Tunnel and HTTPS-only VPC Service and exports the token privately", async () => {
  const state = await fixture();
  state.tunnel = null;
  state.service = null;
  const calls = [];
  const privateDirectory = await mkdtemp(path.join(tmpdir(), "azylgo-private-ai-token-"));
  const tokenOutputPath = path.join(privateDirectory, "cloudflared-token");
  try {
    const evidence = await provisionPrivateAiControlPlane({
      plan: state.plan,
      token: TOKEN,
      confirmationDigest: state.plan.planDigest,
      tokenOutputPath,
      environment: HMAC_ENVIRONMENT,
      fetchImpl: exactFetch(state, calls),
    });
    const exportedToken = await readFile(tokenOutputPath, "utf8");
    assert.equal(exportedToken, "t".repeat(80));
    if (process.platform !== "win32") assert.equal((await stat(tokenOutputPath)).mode & 0o077, 0);
    assert.equal(evidence.result, "pass");
    assert.deepEqual(evidence.mutationJournal.tunnel, { created: true, id: TUNNEL_ID });
    assert.deepEqual(evidence.mutationJournal.vpcService, { created: true, id: SERVICE_ID });
    assert.deepEqual(evidence.mutationJournal.secrets, []);
    assert.equal(JSON.stringify(evidence).includes(exportedToken), false);
    assert.deepEqual(
      calls.filter(({ method }) => method !== "GET").map(({ method, path: requestPath }) => ({
        method,
        path: requestPath,
      })),
      [
        { method: "POST", path: `/client/v4/accounts/${ACCOUNT_ID}/cfd_tunnel` },
        { method: "PUT", path: `/client/v4/accounts/${ACCOUNT_ID}/cfd_tunnel/${TUNNEL_ID}/configurations` },
        { method: "POST", path: `/client/v4/accounts/${ACCOUNT_ID}/connectivity/directory/services` },
      ],
    );
  } finally {
    await rm(privateDirectory, { recursive: true, force: true });
  }
});

test("provision rejects enabled WARP routing, unknown capabilities and public hostnames, then rolls back", async () => {
  for (const [statePatch, expected] of [
    [{ enableWarpRouting: true }, /must not enable WARP routing/],
    [{ tunnelConfigurationExtra: { unexpected: true } }, /unexpected capability/],
    [{ returnedTunnelIngress: [
      { hostname: "public.azylgo.pl", service: "http://10.94.2.2:8443" },
      { service: "http_status:404" },
    ] }, /no public hostname/],
  ]) {
    const state = await fixture();
    state.tunnel = null;
    state.service = null;
    Object.assign(state, statePatch);
    const calls = [];
    await assert.rejects(provisionPrivateAiControlPlane({
      plan: state.plan,
      token: TOKEN,
      confirmationDigest: state.plan.planDigest,
      tokenOutputPath: `.offline-private-ai-token-${process.pid}`,
      environment: HMAC_ENVIRONMENT,
      fetchImpl: exactFetch(state, calls),
      tokenWriter: async () => {},
    }), expected);
    assert.equal(state.tunnel, null);
    assert.deepEqual(calls.filter(({ method }) => method === "DELETE").map(({ path: requestPath }) => requestPath), [
      `/client/v4/accounts/${ACCOUNT_ID}/cfd_tunnel/${TUNNEL_ID}`,
    ]);
  }
});

test("VPC Service creation failure removes the private token and rolls back the newly created Tunnel", async () => {
  const state = await fixture();
  state.tunnel = null;
  state.service = null;
  state.failVpcServiceCreate = true;
  const calls = [];
  const privateDirectory = await mkdtemp(path.join(tmpdir(), "azylgo-private-ai-token-"));
  const tokenOutputPath = path.join(privateDirectory, "cloudflared-token");
  let failure;
  try {
    await provisionPrivateAiControlPlane({
      plan: state.plan,
      token: TOKEN,
      confirmationDigest: state.plan.planDigest,
      tokenOutputPath,
      environment: HMAC_ENVIRONMENT,
      fetchImpl: exactFetch(state, calls),
    });
  } catch (error) {
    failure = error;
  }
  try {
    assert.ok(failure instanceof Error);
    assert.match(failure.message, /create-private-ai-vpc-service failed/);
    await assert.rejects(access(tokenOutputPath), { code: "ENOENT" });
    assert.equal(failure.tokenCleanupFailure, undefined);
    assert.equal(failure.rollbackFailure, undefined);
  assert.equal(failure.rollbackEvidence?.result, "pass");
  assert.equal(failure.failureEvidence?.kind, "azylgo-private-ai-cloudflare-provision-failure");
  assert.equal(failure.failureEvidence?.planDigest, state.plan.planDigest);
  assert.deepEqual(failure.failureEvidence?.createdResourceIds, {
    tunnelId: TUNNEL_ID,
    vpcServiceId: null,
    secretIds: [],
  });
    assert.deepEqual(failure.rollbackEvidence?.deleted, {
      vpcService: false,
      secrets: [],
      tunnel: true,
    });
    const deletes = calls.filter(({ method }) => method === "DELETE");
    assert.deepEqual(deletes.map(({ path: requestPath }) => requestPath), [
      `/client/v4/accounts/${ACCOUNT_ID}/cfd_tunnel/${TUNNEL_ID}`,
    ]);
    assert.equal(JSON.stringify({ calls, rollback: failure.rollbackEvidence }).includes("t".repeat(80)), false);
  } finally {
    await rm(privateDirectory, { recursive: true, force: true });
  }
});

test("a rejected VPC create response is journaled before validation and rolls back the created service", async () => {
  const state = await fixture();
  state.tunnel = null;
  state.service = null;
  state.invalidVpcCreateResponseOnly = true;
  const calls = [];
  let failure;
  try {
    await provisionPrivateAiControlPlane({
      plan: state.plan,
      token: TOKEN,
      confirmationDigest: state.plan.planDigest,
      tokenOutputPath: `.offline-private-ai-token-${process.pid}`,
      environment: HMAC_ENVIRONMENT,
      fetchImpl: exactFetch(state, calls),
      tokenWriter: async () => {},
    });
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /one fixed IPv4 address/);
  assert.deepEqual(failure.failureEvidence?.createdResourceIds, {
    tunnelId: TUNNEL_ID,
    vpcServiceId: SERVICE_ID,
    secretIds: [],
  });
  assert.deepEqual(failure.rollbackEvidence?.deleted, {
    vpcService: true,
    secrets: [],
    tunnel: true,
  });
  assert.equal(state.service, null);
  assert.equal(state.tunnel, null);
});

test("a post-create convergence failure rolls back the new VPC Service before the new Tunnel", async () => {
  const state = await fixture();
  state.tunnel = null;
  state.service = null;
  state.failAfterVpcServiceCreate = true;
  const calls = [];
  const privateDirectory = await mkdtemp(path.join(tmpdir(), "azylgo-private-ai-token-"));
  const tokenOutputPath = path.join(privateDirectory, "cloudflared-token");
  let failure;
  try {
    await provisionPrivateAiControlPlane({
      plan: state.plan,
      token: TOKEN,
      confirmationDigest: state.plan.planDigest,
      tokenOutputPath,
      environment: HMAC_ENVIRONMENT,
      fetchImpl: exactFetch(state, calls),
    });
  } catch (error) {
    failure = error;
  }
  try {
    assert.ok(failure instanceof Error);
    assert.match(failure.message, /did not converge/);
    await assert.rejects(access(tokenOutputPath), { code: "ENOENT" });
    assert.deepEqual(failure.rollbackEvidence?.deleted, {
      vpcService: true,
      secrets: [],
      tunnel: true,
    });
    assert.equal(failure.failureEvidence?.kind, "azylgo-private-ai-cloudflare-provision-failure");
    assert.deepEqual(failure.failureEvidence?.createdResourceIds, {
      tunnelId: TUNNEL_ID,
      vpcServiceId: SERVICE_ID,
      secretIds: [],
    });
    assert.equal(failure.failureEvidence?.rollback?.evidence?.result, "pass");
    assert.deepEqual(calls.filter(({ method }) => method === "DELETE").map(({ path: requestPath }) => requestPath), [
      `/client/v4/accounts/${ACCOUNT_ID}/connectivity/directory/services/${SERVICE_ID}`,
      `/client/v4/accounts/${ACCOUNT_ID}/cfd_tunnel/${TUNNEL_ID}`,
    ]);
    const vpcDeleteIndex = calls.findIndex(({ method, path: requestPath }) => method === "DELETE"
      && requestPath.endsWith(`/connectivity/directory/services/${SERVICE_ID}`));
    assert.ok(vpcDeleteIndex >= 0);
    assert.deepEqual(calls.slice(vpcDeleteIndex, vpcDeleteIndex + 2).map(({ method, path: requestPath }) => ({
      method,
      path: requestPath,
    })), [
      { method: "DELETE", path: `/client/v4/accounts/${ACCOUNT_ID}/connectivity/directory/services/${SERVICE_ID}` },
      { method: "GET", path: `/client/v4/accounts/${ACCOUNT_ID}/connectivity/directory/services/${SERVICE_ID}` },
    ]);
  } finally {
    await rm(privateDirectory, { recursive: true, force: true });
  }
});

test("CLI writes one source-bound sanitized failure journal and never overwrites it", async () => {
  const privateDirectory = await mkdtemp(path.join(tmpdir(), "azylgo-private-ai-failure-"));
  const failurePath = path.join(privateDirectory, "cloudflare-provision.json");
  const environment = {
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
    CLOUDFLARE_API_TOKEN: TOKEN,
    AZYLGO_SECRETS_STORE_ID: STORE_ID,
    AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE: HMAC_VALUE,
    GITHUB_REPOSITORY: "azylgo/azylgo",
    GITHUB_REF: "refs/heads/main",
    GITHUB_SHA: "b".repeat(40),
    GITHUB_RUN_ID: "123456",
    GITHUB_RUN_ATTEMPT: "2",
    GITHUB_EVENT_NAME: "workflow_dispatch",
  };
  const runFailure = async (suffix) => {
    const state = await fixture();
    state.tunnel = null;
    state.service = null;
    state.failAfterVpcServiceCreate = true;
    const tokenPath = path.join(privateDirectory, `cloudflared-token-${suffix}`);
    let failure;
    try {
      await managePrivateAiControlPlane([
        "provision",
        "--origin-ipv4", state.plan.origin.ipv4,
        "--confirm", state.plan.planDigest,
        "--tunnel-token-out", tokenPath,
        "--evidence-out", failurePath,
      ], { environment, fetchImpl: exactFetch(state) });
    } catch (error) {
      failure = error;
    }
    await assert.rejects(access(tokenPath), { code: "ENOENT" });
    return { failure, state };
  };
  try {
    const first = await runFailure("first");
    assert.ok(first.failure instanceof Error);
    assert.equal(first.failure.failureEvidenceWritten, true);
    const firstBytes = await readFile(failurePath);
    const evidence = JSON.parse(firstBytes);
    assert.equal(evidence.kind, "azylgo-private-ai-cloudflare-provision-failure");
    assert.equal(evidence.failureClass, "POST_MUTATION_FAILURE");
    assert.equal(evidence.planDigest, first.state.plan.planDigest);
    assert.deepEqual(evidence.createdResourceIds, {
      tunnelId: TUNNEL_ID,
      vpcServiceId: SERVICE_ID,
      secretIds: [],
    });
    assert.equal(evidence.rollback.result, "pass");
    assert.equal(evidence.rollback.evidence.deleted.vpcService, true);
    assert.deepEqual(evidence.source, {
      repository: "azylgo/azylgo",
      ref: "refs/heads/main",
      sha: "b".repeat(40),
      workflow: ".github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml",
      runId: "123456",
      runAttempt: "2",
    });
    assert.equal(evidence.sensitiveValuesRecorded, false);
    assert.equal(evidence.rawCloudflarePayloadRecorded, false);
    assert.equal(JSON.stringify(evidence).includes(TOKEN), false);

    const second = await runFailure("second");
    assert.ok(second.failure instanceof Error);
    assert.equal(second.failure.code, "EEXIST");
    assert.deepEqual(await readFile(failurePath), firstBytes);
  } finally {
    await rm(privateDirectory, { recursive: true, force: true });
  }
});

test("rollback deletes only identities recorded as created, in dependency order", async () => {
  const state = await fixture();
  const calls = [];
  const journal = {
    schemaVersion: 1,
    planDigest: state.plan.planDigest,
    accountId: ACCOUNT_ID,
    tunnel: { created: true, id: TUNNEL_ID },
    vpcService: { created: true, id: SERVICE_ID },
    secrets: state.secrets.slice(0, 1).map(({ id, name }) => ({ id, name })),
  };
  const result = await rollbackPrivateAiControlPlaneJournal({
    plan: state.plan,
    token: TOKEN,
    journal,
    fetchImpl: exactFetch(state, calls),
  });
  assert.equal(result.result, "pass");
  assert.deepEqual(result.deleted.secrets, [...journal.secrets].reverse().map(({ name }) => name));
  const deletes = calls.filter(({ method }) => method === "DELETE").map(({ path }) => path);
  assert.match(deletes[0], /connectivity\/directory\/services/);
  assert.match(deletes.at(-1), /cfd_tunnel/);
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
});

test("rollback fails closed when an empty VPC 204 is not followed by an exact GET 404", async () => {
  const state = await fixture();
  state.vpcDeleteDoesNotConverge = true;
  const calls = [];
  const journal = {
    schemaVersion: 1,
    planDigest: state.plan.planDigest,
    accountId: ACCOUNT_ID,
    tunnel: { created: true, id: TUNNEL_ID },
    vpcService: { created: true, id: SERVICE_ID },
    secrets: [],
  };
  let failure;
  try {
    await rollbackPrivateAiControlPlaneJournal({
      plan: state.plan,
      token: TOKEN,
      journal,
      fetchImpl: exactFetch(state, calls),
    });
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /still exists after its DELETE/);
  assert.equal(failure.rollbackFailureEvidence?.kind, "azylgo-private-ai-cloudflare-rollback-failure");
  assert.deepEqual(failure.rollbackFailureEvidence?.deletedBeforeFailure, {
    vpcService: false,
    secrets: [],
    tunnel: false,
  });
  assert.deepEqual(calls.filter(({ method }) => method === "DELETE").map(({ path: requestPath }) => requestPath), [
    `/client/v4/accounts/${ACCOUNT_ID}/connectivity/directory/services/${SERVICE_ID}`,
  ]);
  assert.equal(JSON.stringify(failure.rollbackFailureEvidence).includes(TOKEN), false);
});

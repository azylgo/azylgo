import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  buildPrivateAiPrerequisitePlan,
  checkPrivateAiPrerequisites,
  privateAiPrerequisitePlanEvidence,
  privateAiPrerequisitePreflightEvidence,
  provisionPrivateAiPrerequisites,
  readPrivateAiPublicOriginAbsence,
  readPrivateAiPrerequisiteState,
  rollbackPrivateAiPrerequisites,
  verifyGcpDnsAuthorization,
  verifyPrivateAiPrerequisiteSpec,
  verifyPrivateAiPrerequisiteRollbackArtifact,
  verifyPrivateAiPrerequisiteRollbackSourceMetadata,
} from "../scripts/manage-private-ai-cloudflare-prerequisites.mjs";

const spec = JSON.parse(await readFile(
  new URL("../infra/cloudflare/private-ai-prerequisites.release.json", import.meta.url),
  "utf8",
));
const gcpDnsAuthorization = JSON.parse(await readFile(
  new URL("../private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json", import.meta.url),
  "utf8",
));
const storeId = "4b1bb174621c4a499979d1f2faddcdb7";
const token = "test-token-value-that-is-long-enough";
const sourceSha = "1".repeat(40);
const sourceRunId = "1234567890";
const sourceRunAttempt = "2";
const sourceArtifactId = "9876543210";

function buildPlan() {
  return buildPrivateAiPrerequisitePlan({
    spec,
    secretsStoreId: storeId,
    gcpDnsAuthorization,
  });
}

function rollbackSourceFixture() {
  return {
    expected: {
      sourceRunId,
      sourceRunAttempt,
      sourceSha,
      artifactId: sourceArtifactId,
    },
    run: {
      id: Number(sourceRunId),
      run_attempt: Number(sourceRunAttempt),
      event: "workflow_dispatch",
      head_branch: "main",
      head_sha: sourceSha,
      path: ".github/workflows/bootstrap-private-ai-cloudflare-prerequisites.yml@refs/heads/main",
      status: "completed",
      conclusion: "success",
    },
    artifact: {
      id: Number(sourceArtifactId),
      name: `private-ai-cloudflare-prerequisites-${sourceRunId}-${sourceRunAttempt}`,
      expired: false,
      workflow_run: {
        id: Number(sourceRunId),
        head_branch: "main",
        head_sha: sourceSha,
      },
    },
  };
}

function response(result, { status = 200, success = true, errors = [] } = {}) {
  return new Response(JSON.stringify({ success, errors, messages: [], result }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function notFound() {
  return response(null, {
    status: 404,
    success: false,
    errors: [{ code: 1000, message: "not found" }],
  });
}

function exactSecretObject(definition, index) {
  return {
    id: `${String(index).padStart(2, "0")}${"a".repeat(30)}`,
    name: definition.name,
    store_id: storeId,
    status: "active",
    scopes: [...definition.scopes],
    comment: definition.comment,
  };
}

function makeCloudflareMock({
  bucketExists = false,
  lifecycleRules = [],
  secrets = [],
  dnsRecords = [],
  publicOriginRecords = [],
  failDnsCreate = false,
} = {}) {
  const plan = buildPlan();
  const state = {
    bucketExists,
    lifecycleRules: structuredClone(lifecycleRules),
    secrets: structuredClone(secrets),
    dnsRecords: structuredClone(dnsRecords),
    publicOriginRecords: structuredClone(publicOriginRecords),
    capturedSecretValues: [],
    requests: [],
    failDnsCreate,
  };
  const zoneId = "z".repeat(32);

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    const requestPath = url.pathname.replace("/client/v4", "");
    const method = init.method ?? "GET";
    const requestBody = init.body ? JSON.parse(init.body) : undefined;
    state.requests.push({
      method,
      path: requestPath,
      query: url.search,
      body: requestBody,
      authorizationPresent: Boolean(init.headers?.authorization),
      authorization: init.headers?.authorization,
    });

    const storeBase = `/accounts/${plan.accountId}/secrets_store/stores/${storeId}`;
    const bucketBase = `/accounts/${plan.accountId}/r2/buckets/${plan.r2.bucket}`;
    if (method === "GET" && requestPath === storeBase) {
      return response({ id: storeId, account_id: plan.accountId, name: "AzylGo production" });
    }
    if (method === "GET" && requestPath === `${storeBase}/secrets`) {
      return response(state.secrets.filter(({ status }) => status !== "deleted"));
    }
    if (method === "POST" && requestPath === `${storeBase}/secrets`) {
      assert.equal(Array.isArray(requestBody), true);
      const created = requestBody.map((item, index) => {
        state.capturedSecretValues.push(item.value);
        const definition = plan.secrets.find(({ name }) => name === item.name);
        assert.ok(definition);
        assert.deepEqual(item.scopes, definition.scopes);
        assert.equal(item.comment, definition.comment);
        const value = exactSecretObject(definition, index + 1);
        state.secrets.push(value);
        return value;
      });
      return response(created);
    }
    if (requestPath.startsWith(`${storeBase}/secrets/`)) {
      const id = decodeURIComponent(requestPath.slice(`${storeBase}/secrets/`.length));
      const secret = state.secrets.find((item) => item.id === id);
      if (!secret || secret.status === "deleted") return notFound();
      if (method === "GET") return response(secret);
      if (method === "DELETE") {
        secret.status = "deleted";
        return response(null);
      }
    }

    if (method === "GET" && requestPath === "/zones") {
      assert.equal(url.searchParams.get("name"), plan.zoneName);
      assert.equal(url.searchParams.get("status"), "active");
      assert.equal(url.searchParams.get("account.id"), plan.accountId);
      return response([{
        id: zoneId,
        name: plan.zoneName,
        status: "active",
        account: { id: plan.accountId },
      }]);
    }
    if (method === "GET" && requestPath === `/zones/${zoneId}/dns_records`) {
      const exactName = url.searchParams.get("name.exact");
      if (exactName === plan.certificateDnsAuthorization.record.name) {
        return response(state.dnsRecords);
      }
      if (exactName === plan.certificateDnsAuthorization.certificateHostname) {
        return response(state.publicOriginRecords);
      }
      throw new Error(`Unexpected exact DNS name: ${exactName}`);
    }
    if (method === "POST" && requestPath === `/zones/${zoneId}/dns_records`) {
      if (state.failDnsCreate) {
        return response(null, {
          status: 500,
          success: false,
          errors: [{ code: 9100, message: "synthetic failure" }],
        });
      }
      const target = plan.certificateDnsAuthorization.record;
      assert.deepEqual(requestBody, {
        type: "CNAME",
        name: target.name,
        content: target.data,
        ttl: 1,
        proxied: false,
        comment: target.comment,
      });
      const record = {
        id: "d".repeat(32),
        type: "CNAME",
        name: target.name,
        content: target.data,
        ttl: 1,
        proxied: false,
      };
      state.dnsRecords.push(record);
      return response(record);
    }
    if (requestPath.startsWith(`/zones/${zoneId}/dns_records/`)) {
      const id = requestPath.slice(`/zones/${zoneId}/dns_records/`.length);
      const index = state.dnsRecords.findIndex((item) => item.id === id);
      if (index < 0) return notFound();
      if (method === "GET") return response(state.dnsRecords[index]);
      if (method === "DELETE") {
        state.dnsRecords.splice(index, 1);
        return response(null);
      }
    }

    if (method === "GET" && requestPath === bucketBase) {
      if (!state.bucketExists) return notFound();
      return response({
        name: plan.r2.bucket,
        jurisdiction: plan.r2.jurisdiction,
        location: "weur",
        storage_class: "Standard",
      });
    }
    if (method === "POST" && requestPath === `/accounts/${plan.accountId}/r2/buckets`) {
      assert.equal(init.headers["cf-r2-jurisdiction"], "eu");
      assert.deepEqual(requestBody, { name: plan.r2.bucket });
      assert.equal(state.bucketExists, false);
      state.bucketExists = true;
      state.lifecycleRules = [];
      return response({ name: plan.r2.bucket, jurisdiction: "eu" });
    }
    if (method === "DELETE" && requestPath === bucketBase) {
      assert.equal(state.bucketExists, true);
      state.bucketExists = false;
      state.lifecycleRules = [];
      return response(null);
    }
    if (requestPath === `${bucketBase}/lifecycle`) {
      if (!state.bucketExists) return notFound();
      if (method === "GET") return response({ rules: state.lifecycleRules });
      if (method === "PUT") {
        assert.equal(init.headers["cf-r2-jurisdiction"], "eu");
        state.lifecycleRules = structuredClone(requestBody.rules);
        return response({});
      }
    }

    throw new Error(`Unexpected mock request: ${method} ${requestPath}${url.search}`);
  };
  return { state, fetchImpl, plan, zoneId };
}

test("private-AI prerequisite spec and tracked GCP contract bind the exact narrow scope", async () => {
  verifyPrivateAiPrerequisiteSpec(spec);
  const gcp = verifyGcpDnsAuthorization(gcpDnsAuthorization, spec);
  const mock = makeCloudflareMock();
  const plan = mock.plan;
  const publicOriginState = await readPrivateAiPublicOriginAbsence({
    plan,
    token,
    fetchImpl: mock.fetchImpl,
  });
  const evidence = privateAiPrerequisitePlanEvidence(plan, publicOriginState);

  assert.equal(gcp.validationOnly, true);
  assert.equal(gcp.publicOriginRouteCreated, false);
  assert.equal(plan.secrets.length, 3);
  assert.equal(plan.r2.bucket, "azylgo-derivatives-eu");
  assert.equal(plan.r2.jurisdiction, "eu");
  assert.equal(plan.certificateDnsAuthorization.record.proxied, false);
  assert.match(plan.planDigest, /^[a-f0-9]{64}$/);
  assert.equal(evidence.mutationsPerformed, false);
  assert.equal(evidence.sensitiveValuesRecorded, false);
  assert.equal(evidence.resources.publicOrigin.status, "absent");
  assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));
  assert.equal(
    JSON.stringify(evidence).includes(plan.certificateDnsAuthorization.record.data),
    false,
  );
});

test("normalized GCP DNS authorization remains valid when the plan verifies it again", () => {
  const normalized = verifyGcpDnsAuthorization(gcpDnsAuthorization, spec);
  const reverified = verifyGcpDnsAuthorization(normalized, spec);
  const plan = buildPrivateAiPrerequisitePlan({
    spec,
    secretsStoreId: storeId,
    gcpDnsAuthorization: normalized,
  });

  assert.deepEqual(reverified, normalized);
  assert.equal(plan.certificateDnsAuthorization.record.name, normalized.record.name);
  assert.equal(plan.certificateDnsAuthorization.record.name.endsWith("."), false);
});

test("GCP contract rejects public routing and targets outside Certificate Manager", () => {
  assert.throws(() => verifyGcpDnsAuthorization({
    ...gcpDnsAuthorization,
    publicOriginRouteCreated: true,
  }, spec), /validation-only/);
  assert.throws(() => verifyGcpDnsAuthorization({
    ...gcpDnsAuthorization,
    record: {
      ...gcpDnsAuthorization.record,
      data: "attacker.example.",
    },
  }, spec), /Certificate Manager target/);
});

test("GCP contract rejects validation labels for unrelated azylgo.pl hostnames", () => {
  for (const name of [
    "_acme-challenge_deadbeef.azylgo.pl.",
    "_acme-challenge_deadbeef.login.azylgo.pl.",
    "_acme-challenge_deadbeef.private-ai.azylgo.pl.",
    "_acme-challenge.private-ai-origin.azylgo.pl.",
    "_acme-challenge_dead-beef.private-ai-origin.azylgo.pl.",
  ]) {
    assert.throws(() => verifyGcpDnsAuthorization({
      ...gcpDnsAuthorization,
      record: { ...gcpDnsAuthorization.record, name },
    }, spec), /exact certificate-hostname validation namespace/);
  }
});

test("plan performs a live GET-only all-type public-origin absence check", async () => {
  const mock = makeCloudflareMock();
  const liveState = await readPrivateAiPublicOriginAbsence({
    plan: mock.plan,
    token,
    fetchImpl: mock.fetchImpl,
  });
  const evidence = privateAiPrerequisitePlanEvidence(mock.plan, liveState);

  assert.equal(evidence.result, "pass");
  assert.equal(evidence.resources.publicOrigin.status, "absent");
  assert.equal(evidence.resources.publicOrigin.allRecordTypesChecked, true);
  assert.equal(evidence.api.readOnly, true);
  assert.deepEqual(mock.state.requests.map(({ method }) => method), ["GET", "GET"]);
  const dnsRequest = mock.state.requests.find(({ path }) => path.endsWith("/dns_records"));
  assert.equal(
    new URLSearchParams(dnsRequest.query).get("name.exact"),
    mock.plan.certificateDnsAuthorization.certificateHostname,
  );
  assert.equal(new URLSearchParams(dnsRequest.query).has("type"), false);
});

test("account resources and production DNS use separate scoped credentials", async () => {
  const mock = makeCloudflareMock();
  const accountToken = "account-scope-test-token-0001";
  const zoneToken = "zone-scope-test-token-0000001";
  await readPrivateAiPrerequisiteState({
    plan: mock.plan,
    accountToken,
    zoneToken,
    fetchImpl: mock.fetchImpl,
  });
  for (const request of mock.state.requests) {
    assert.equal(
      request.authorization,
      request.path.startsWith("/accounts/")
        ? `Bearer ${accountToken}`
        : `Bearer ${zoneToken}`,
    );
  }
});

test("preflight is GET-only and reports all exact missing resources as ready", async () => {
  const mock = makeCloudflareMock();
  const state = await readPrivateAiPrerequisiteState({
    plan: mock.plan,
    token,
    fetchImpl: mock.fetchImpl,
  });
  const evidence = privateAiPrerequisitePreflightEvidence(state);

  assert.equal(evidence.result, "ready-to-provision");
  assert.equal(evidence.mutationsPerformed, false);
  assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));
  assert.deepEqual(evidence.resources.secrets.map(({ status }) => status),
    ["missing", "missing", "missing"]);
  assert.equal(evidence.resources.r2.status, "missing");
  assert.equal(evidence.resources.certificateDnsAuthorization.status, "missing");
  assert.equal(evidence.resources.publicOrigin.status, "absent");
});

test("provision rejects a mismatched digest before the first Cloudflare request", async () => {
  const mock = makeCloudflareMock();
  await assert.rejects(
    provisionPrivateAiPrerequisites({
      plan: mock.plan,
      token,
      confirmationDigest: "0".repeat(64),
      sourceSha,
      fetchImpl: mock.fetchImpl,
    }),
    /does not match the exact plan digest/,
  );
  assert.equal(mock.state.requests.length, 0);
});

test("provision creates only the three missing secrets, EU bucket, lifecycle and validation CNAME", async () => {
  const mock = makeCloudflareMock();
  let randomCall = 0;
  const randomBytesImpl = (length) => {
    randomCall += 1;
    assert.equal(length, 32);
    return Buffer.alloc(32, randomCall);
  };
  const result = await provisionPrivateAiPrerequisites({
    plan: mock.plan,
    token,
    confirmationDigest: mock.plan.planDigest,
    sourceSha,
    fetchImpl: mock.fetchImpl,
    randomBytesImpl,
    confirmationDelaysMs: [],
  });

  assert.equal(result.evidence.result, "pass");
  assert.equal(randomCall, 3);
  assert.equal(mock.state.capturedSecretValues.length, 3);
  assert.equal(new Set(mock.state.capturedSecretValues).size, 3);
  assert.equal(
    Buffer.from(mock.state.capturedSecretValues[0].slice("base64:".length), "base64").length,
    32,
  );
  assert.equal(Buffer.from(mock.state.capturedSecretValues[1], "base64url").length, 32);
  assert.equal(Buffer.from(mock.state.capturedSecretValues[2], "base64url").length, 32);
  assert.equal(mock.state.bucketExists, true);
  assert.deepEqual(mock.state.lifecycleRules, [mock.plan.r2.lifecycleRule]);
  assert.equal(mock.state.dnsRecords.length, 1);
  assert.equal(mock.state.dnsRecords[0].proxied, false);
  assert.deepEqual(
    mock.state.requests.filter(({ method }) => method !== "GET").map(({ method }) => method),
    ["POST", "PUT", "POST", "POST"],
  );

  const serialized = JSON.stringify({ evidence: result.evidence, journal: result.journal });
  for (const value of mock.state.capturedSecretValues) assert.equal(serialized.includes(value), false);
  assert.equal(result.evidence.sensitiveValuesRecorded, false);
  assert.equal(result.evidence.rawCloudflarePayloadRecorded, false);
  assert.equal(result.evidence.sourceSha, sourceSha);
  assert.equal(result.journal.sourceSha, sourceSha);
  assert.match(result.journal.journalDigest, /^[a-f0-9]{64}$/);

  mock.state.requests.length = 0;
  const check = await checkPrivateAiPrerequisites({
    plan: mock.plan,
    token,
    fetchImpl: mock.fetchImpl,
  });
  assert.equal(check.result, "pass");
  assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));

  mock.state.requests.length = 0;
  const rollback = await rollbackPrivateAiPrerequisites({
    plan: mock.plan,
    token,
    journal: result.journal,
    sourceSha,
    fetchImpl: mock.fetchImpl,
    confirmationDelaysMs: [],
  });
  assert.equal(rollback.result, "pass");
  assert.equal(mock.state.bucketExists, false);
  assert.equal(mock.state.dnsRecords.length, 0);
  assert.equal(mock.state.secrets.every(({ status }) => status === "deleted"), true);
});

test("exact existing state is idempotent and generates no secret material", async () => {
  const plan = buildPlan();
  const exactSecrets = plan.secrets.map((definition, index) => exactSecretObject(definition, index + 1));
  const exactDns = [{
    id: "d".repeat(32),
    type: "CNAME",
    name: plan.certificateDnsAuthorization.record.name,
    content: plan.certificateDnsAuthorization.record.data,
    ttl: 1,
    proxied: false,
  }];
  const mock = makeCloudflareMock({
    bucketExists: true,
    lifecycleRules: [plan.r2.lifecycleRule],
    secrets: exactSecrets,
    dnsRecords: exactDns,
  });
  const result = await provisionPrivateAiPrerequisites({
    plan: mock.plan,
    token,
    confirmationDigest: mock.plan.planDigest,
    sourceSha,
    fetchImpl: mock.fetchImpl,
    randomBytesImpl: () => {
      throw new Error("randomness must not be requested for exact existing secrets");
    },
    confirmationDelaysMs: [],
  });

  assert.equal(result.evidence.result, "pass");
  assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));
  assert.equal(result.journal.createdSecrets.length, 0);
  assert.equal(result.journal.r2.bucketCreated, false);
  assert.equal(result.journal.r2.lifecycleMutationAttempted, false);
  assert.equal(result.journal.dns.created, false);
});

test("conflicting DNS and existing secret definitions fail closed without mutation", async () => {
  const plan = buildPlan();
  const badSecret = {
    ...exactSecretObject(plan.secrets[0], 1),
    comment: "unexpected pre-existing meaning",
  };
  const badDns = [{
    id: "d".repeat(32),
    type: "CNAME",
    name: plan.certificateDnsAuthorization.record.name,
    content: plan.certificateDnsAuthorization.record.data,
    ttl: 1,
    proxied: true,
  }];
  const mock = makeCloudflareMock({ secrets: [badSecret], dnsRecords: badDns });
  const state = await readPrivateAiPrerequisiteState({
    plan: mock.plan,
    token,
    fetchImpl: mock.fetchImpl,
  });
  const evidence = privateAiPrerequisitePreflightEvidence(state);

  assert.equal(evidence.result, "blocked");
  assert.equal(evidence.blockers.includes(
    `SECRET_DEFINITION_DRIFT:${plan.secrets[0].name}`,
  ), true);
  assert.equal(evidence.blockers.includes("CERTIFICATE_DNS_AUTHORIZATION_CONFLICT"), true);
  assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));
});

for (const type of ["A", "AAAA", "CNAME", "HTTPS", "TXT"]) {
  test(`existing ${type} on the exact public origin blocks plan, preflight and provision`, async () => {
    const publicContent = type === "A"
      ? "192.0.2.44"
      : (type === "AAAA" ? "2001:db8::44" : "sensitive-public-target.example");
    const mock = makeCloudflareMock({
      publicOriginRecords: [{
        id: `${type.toLowerCase().padEnd(2, "x")}${"f".repeat(30)}`,
        type,
        name: "private-ai-origin.azylgo.pl",
        content: publicContent,
        ttl: 300,
        proxied: type === "A",
      }],
    });

    const liveState = await readPrivateAiPublicOriginAbsence({
      plan: mock.plan,
      token,
      fetchImpl: mock.fetchImpl,
    });
    const planEvidence = privateAiPrerequisitePlanEvidence(mock.plan, liveState);
    assert.equal(planEvidence.result, "blocked");
    assert.deepEqual(planEvidence.blockers, ["PUBLIC_ORIGIN_DNS_RECORD_PRESENT"]);
    assert.equal(planEvidence.resources.publicOrigin.recordCount, 1);
    assert.equal(JSON.stringify(planEvidence).includes(publicContent), false);

    mock.state.requests.length = 0;
    const state = await readPrivateAiPrerequisiteState({
      plan: mock.plan,
      token,
      fetchImpl: mock.fetchImpl,
    });
    const preflight = privateAiPrerequisitePreflightEvidence(state);
    assert.equal(preflight.result, "blocked");
    assert.equal(preflight.blockers.includes("PUBLIC_ORIGIN_DNS_RECORD_PRESENT"), true);
    assert.equal(JSON.stringify(preflight).includes(publicContent), false);
    assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));

    mock.state.requests.length = 0;
    await assert.rejects(
      provisionPrivateAiPrerequisites({
        plan: mock.plan,
        token,
        confirmationDigest: mock.plan.planDigest,
        sourceSha,
        fetchImpl: mock.fetchImpl,
        randomBytesImpl: () => {
          throw new Error("randomness must not be requested while public origin is blocked");
        },
        confirmationDelaysMs: [],
      }),
      /PUBLIC_ORIGIN_DNS_RECORD_PRESENT/,
    );
    assert.deepEqual(new Set(mock.state.requests.map(({ method }) => method)), new Set(["GET"]));
    assert.equal(mock.state.publicOriginRecords.length, 1);
    assert.equal(mock.state.bucketExists, false);
    assert.equal(mock.state.secrets.length, 0);
  });
}

test("post-mutation DNS failure triggers one bounded rollback", async () => {
  const mock = makeCloudflareMock({ failDnsCreate: true });
  let failure;
  try {
    await provisionPrivateAiPrerequisites({
      plan: mock.plan,
      token,
      confirmationDigest: mock.plan.planDigest,
      sourceSha,
      fetchImpl: mock.fetchImpl,
      randomBytesImpl: (() => {
        let seed = 0;
        return () => Buffer.alloc(32, ++seed);
      })(),
      confirmationDelaysMs: [],
    });
  } catch (error) {
    failure = error;
  }

  assert.ok(failure);
  assert.match(failure.message, /certificate-dns-authorization failed/);
  assert.equal(failure.rollbackEvidence?.result, "pass");
  assert.equal(mock.state.bucketExists, false);
  assert.equal(mock.state.secrets.every(({ status }) => status === "deleted"), true);
  assert.equal(mock.state.dnsRecords.length, 0);
  assert.equal(
    mock.state.requests.some(({ method, path }) => method === "DELETE"
      && path.endsWith(`/r2/buckets/${mock.plan.r2.bucket}`)),
    true,
  );
});

test("rollback source metadata rejects every mismatched GitHub authority", async (t) => {
  const cases = [
    ["wrong workflow", (value) => { value.run.path = ".github/workflows/untrusted.yml"; }],
    ["wrong ref", (value) => { value.run.head_branch = "release"; }],
    ["wrong SHA", (value) => { value.run.head_sha = "2".repeat(40); }],
    ["wrong event", (value) => { value.run.event = "push"; }],
    ["nonterminal status", (value) => { value.run.status = "in_progress"; }],
    ["wrong conclusion", (value) => { value.run.conclusion = "skipped"; }],
    ["wrong artifact ID", (value) => { value.artifact.id += 1; }],
    ["wrong artifact name", (value) => { value.artifact.name = "lookalike"; }],
  ];
  for (const [name, mutate] of cases) {
    await t.test(name, () => {
      const fixture = rollbackSourceFixture();
      mutate(fixture);
      assert.throws(() => verifyPrivateAiPrerequisiteRollbackSourceMetadata({
        run: fixture.run,
        artifact: fixture.artifact,
        ...fixture.expected,
      }), /rollback source (?:run|artifact) identity is invalid/);
    });
  }
});

test("rollback source metadata accepts completed success, failure and cancellation", () => {
  for (const conclusion of ["success", "failure", "cancelled"]) {
    const fixture = rollbackSourceFixture();
    fixture.run.conclusion = conclusion;
    const result = verifyPrivateAiPrerequisiteRollbackSourceMetadata({
      run: fixture.run,
      artifact: fixture.artifact,
      ...fixture.expected,
    });
    assert.equal(result.sourceConclusion, conclusion);
  }
});

test("rollback artifact binds the exact two files, source SHA, plan and journal digest", async () => {
  const fixture = rollbackSourceFixture();
  const sourceMetadata = verifyPrivateAiPrerequisiteRollbackSourceMetadata({
    run: fixture.run,
    artifact: fixture.artifact,
    ...fixture.expected,
  });
  const mock = makeCloudflareMock();
  let seed = 0;
  const result = await provisionPrivateAiPrerequisites({
    plan: mock.plan,
    token,
    confirmationDigest: mock.plan.planDigest,
    sourceSha,
    fetchImpl: mock.fetchImpl,
    randomBytesImpl: () => Buffer.alloc(32, ++seed),
    confirmationDelaysMs: [],
  });
  const input = {
    artifactNames: ["provision.json", "rollback-journal.json"],
    provisionEvidence: result.evidence,
    journal: result.journal,
    sourceMetadata,
    planDigest: mock.plan.planDigest,
    confirmationDigest: result.journal.journalDigest,
    accountId: mock.plan.accountId,
    secretsStoreId: mock.plan.secretsStoreId,
  };
  const verified = verifyPrivateAiPrerequisiteRollbackArtifact(input);
  assert.equal(verified.sourceSha, sourceSha);
  assert.equal(verified.planDigest, mock.plan.planDigest);
  assert.equal(verified.journalDigest, result.journal.journalDigest);
  assert.throws(() => verifyPrivateAiPrerequisiteRollbackArtifact({
    ...input,
    artifactNames: [...input.artifactNames, "extra.json"],
  }), /source artifact contents are invalid/);

  mock.state.requests.length = 0;
  await assert.rejects(rollbackPrivateAiPrerequisites({
    plan: mock.plan,
    token,
    journal: result.journal,
    sourceSha: "2".repeat(40),
    fetchImpl: mock.fetchImpl,
    confirmationDelaysMs: [],
  }), /rollback journal does not match the exact plan/);
  assert.equal(mock.state.requests.length, 0);
});

test("manual workflow is main-only, pinned, digest-confirmed and scope-bounded", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/bootstrap-private-ai-cloudflare-prerequisites.yml", import.meta.url),
    "utf8",
  );

  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /\bpush:\s*$/m);
  assert.doesNotMatch(workflow, /pull_request:/);
  assert.doesNotMatch(workflow, /^ {6}[A-Z][A-Z0-9_]*:\s*\$\{\{\s*runner\./m);
  assert.match(workflow,
    /printf 'EVIDENCE_DIR=%s\\n' "\$\{RUNNER_TEMP\}\/private-ai-cloudflare-prerequisites" >> "\$\{GITHUB_ENV\}"/);
  assert.match(workflow,
    /printf 'SOURCE_DIR=%s\\n' "\$\{RUNNER_TEMP\}\/private-ai-cloudflare-prerequisites-prior" >> "\$\{GITHUB_ENV\}"/);
  assert.match(workflow, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/);
  assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/);
  assert.match(workflow, /actions\/setup-node@[a-f0-9]{40}/);
  assert.match(workflow, /node-version: 22\.13\.0/);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}/);
  assert.match(workflow, /actions\/download-artifact@[a-f0-9]{40}/);
  assert.match(workflow, /rollback_source_sha:/);
  assert.match(workflow, /rollback_artifact_id:/);
  assert.match(workflow, /\/actions\/runs\/.*\/attempts\//s);
  assert.match(workflow, /\/actions\/artifacts\//);
  assert.match(workflow, /verifyPrivateAiPrerequisiteRollbackSourceMetadata/);
  assert.match(workflow, /verifyPrivateAiPrerequisiteRollbackArtifact/);
  assert.match(workflow, /"provision\.json"/);
  assert.match(workflow, /"rollback-journal\.json"/);
  assert.match(workflow, /ref: \$\{\{ inputs\.rollback_source_sha \}\}/);
  assert.match(workflow, /rollback --source-sha "\$\{ROLLBACK_SOURCE_SHA\}"/);
  assert.match(workflow, /test "\$\{CONFIRMATION_DIGEST\}" = "\$\{PLAN_DIGEST\}"/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(workflow, /CLOUDFLARE_ACCOUNT_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(workflow, /ZONE_SECURITY_TOKEN: \$\{\{ secrets\.CLOUDFLARE_ZONE_SECURITY_API_TOKEN \}\}/);
  assert.match(workflow, /select-cloudflare-deploy-credential\.mjs select zone/);
  assert.match(workflow, /name: Live GET-checked private-AI prerequisite plan/);
  assert.doesNotMatch(workflow, /wrangler\s+deploy|cloudflared|\/tunnels|\/vpc\/services|\/d1\//);
});

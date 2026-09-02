import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  buildPrivateAiOcrInput,
  canonicalPrivateAiJson,
  extractPrivateAiOcrText,
  privateAiJobIdentity,
  privateAiFailureAllowsRetry,
  privateAiSha256Digest,
  sanitizePrivateAiFailure,
  sealPrivateAiInput,
  validatePrivateAiCapability,
  validatePrivateAiGroundedResult,
} from "../lib/private-ai-document-analysis.ts";
import {
  proxyPrivateAiRequest,
  signPrivateAiAuthenticatedRequest,
} from "../lib/infra/private-ai-gateway.ts";
import {
  exactActivePrivateAiRelease,
  privateAiReadinessSmokeSource,
  validatePrivateAiApplicationGovernance,
  validPrivateAiCapability,
} from "../scripts/verify-private-ai-main-readiness.mjs";
import {
  acknowledgeDurableReceipt,
  acknowledgeResult,
  activeDocument,
  drainPrivateAiR2CleanupOutbox,
  persistOcr,
  reconcilePrivateAiResultAcknowledgements,
  stageAndSubmit,
} from "../worker/private-ai-document-analysis-workflow.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

function fromBase64Url(value) {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function joinBytes(left, right) {
  const joined = new Uint8Array(left.length + right.length);
  joined.set(left);
  joined.set(right, left.length);
  return joined;
}

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function capabilityBody(publicKeyJwk) {
  const keyId = "azylgo-private-ai-key-2026-09";
  return {
    schemaVersion: "azylgo.private-ai.capability.v1",
    protocolVersion: "private-ai-runtime-v1",
    available: true,
    mode: "inference-only",
    trainingAllowed: false,
    acceptsDossierContent: true,
    manifestId: "manifest-production-2026-09",
    manifestDigest: "a".repeat(64),
    deploymentDigest: "b".repeat(64),
    transportProfile: "private-tunnel-hmac",
    inputEncryption: {
      keyId,
      keyAlgorithm: "RSA-OAEP-256",
      contentAlgorithm: "A256GCM",
      publicKeyJwk: {
        kty: "RSA",
        n: publicKeyJwk.n,
        e: publicKeyJwk.e,
        alg: "RSA-OAEP-256",
        use: "enc",
        kid: keyId,
      },
      maximumCiphertextBytes: 16 * 1024 * 1024,
    },
  };
}

test("private AI capability is exact and sealed input decrypts only with RSA-OAEP-256 plus AES-GCM AAD", async () => {
  const pair = await crypto.subtle.generateKey({
    name: "RSA-OAEP",
    modulusLength: 3072,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  }, true, ["encrypt", "decrypt"]);
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const rawCapability = capabilityBody(exported);
  assert.equal(validPrivateAiCapability(rawCapability), true);
  const capability = validatePrivateAiCapability(rawCapability);

  const token = `pai_${"1".repeat(32)}`;
  const identity = await privateAiJobIdentity(token, "ocr-layout");
  const input = await buildPrivateAiOcrInput(
    new TextEncoder().encode("not-real-image-bytes"),
    "image/png; charset=binary",
    identity.jobId,
  );
  const sealed = await sealPrivateAiInput(input.bundle, identity.jobId, capability);
  assert.equal(sealed.headers["x-azylgo-key-algorithm"], "RSA-OAEP-256");
  assert.equal(sealed.headers["x-azylgo-content-algorithm"], "A256GCM");
  assert.equal(sealed.headers["x-azylgo-input-digest"], sealed.inputDigest);

  const rawKey = await crypto.subtle.decrypt(
    { name: "RSA-OAEP" },
    pair.privateKey,
    fromBase64Url(sealed.headers["x-azylgo-wrapped-key"]),
  );
  const aesKey = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const aad = new TextEncoder().encode(canonicalPrivateAiJson({
    schemaVersion: "azylgo.private-ai.sealed-input.v1",
    jobId: identity.jobId,
    inputDigest: sealed.inputDigest,
    keyId: capability.inputEncryption.keyId,
  }));
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: fromBase64Url(sealed.headers["x-azylgo-iv"]),
    additionalData: aad,
    tagLength: 128,
  }, aesKey, joinBytes(sealed.ciphertext, fromBase64Url(sealed.headers["x-azylgo-auth-tag"])));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plaintext)), input.bundle);

  const capabilityWithExtraKey = structuredClone(rawCapability);
  capabilityWithExtraKey.inputEncryption.publicKeyJwk.key_ops = ["encrypt"];
  assert.equal(validPrivateAiCapability(capabilityWithExtraKey), false);
  assert.throws(() => validatePrivateAiCapability(capabilityWithExtraKey), /PRIVATE_AI_CAPABILITY_JWK_INVALID/);
});

test("real Workflow staging crosses the exact gateway host with a ciphertext-bound signed PUT", async () => {
  const pair = await crypto.subtle.generateKey({
    name: "RSA-OAEP",
    modulusLength: 3072,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  }, true, ["encrypt", "decrypt"]);
  const capability = capabilityBody(await crypto.subtle.exportKey("jwk", pair.publicKey));
  const sourceBytes = new TextEncoder().encode("source-bytes-never-forwarded-in-plaintext");
  const storedSourceDigest = await privateAiSha256Digest(sourceBytes);
  const storedSourceVersion = "r2-version-source-2026-09-02";
  const tunnelSecret = new Uint8Array(32).fill(37);
  const encodedSecret = Buffer.from(tunnelSecret).toString("base64url");
  const sourceSha = "1".repeat(40);
  const releaseTag = `private-ai-${sourceSha}`;
  const serviceCalls = [];
  const runtimeCalls = [];
  let runtimePut = null;
  let submittedJob = null;

  const gatewayEnv = {
    PRIVATE_AI_MODE: "inference-only",
    PRIVATE_AI_PROVIDER: "self-hosted-eu",
    PRIVATE_AI_RUNTIME_HOST: "private-ai-origin.azylgo.pl",
    PRIVATE_AI_RUNTIME_HTTPS_PORT: "8443",
    PRIVATE_AI_VPC_TLS_MODE: "verify_full",
    PRIVATE_AI_MAX_CIPHERTEXT_BYTES: String(16 * 1024 * 1024),
    PRIVATE_AI_RELEASE_STATE: "production-active",
    PRIVATE_AI_PROFILE_STATE: "release-approved",
    PRIVATE_AI_SOURCE_SHA: sourceSha,
    PRIVATE_AI_MANIFEST_SHA256: "2".repeat(64),
    PRIVATE_AI_BOUNDARY_SHA256: "3".repeat(64),
    PRIVATE_AI_PROFILE_SHA256: "4".repeat(64),
    PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256: "5".repeat(64),
    PRIVATE_AI_RELEASE_TAG: releaseTag,
    CF_VERSION_METADATA: {
      id: "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa",
      tag: releaseTag,
      timestamp: "2026-09-02T00:00:00.000Z",
    },
    PRIVATE_AI_TUNNEL_HMAC_SECRET: { async get() { return encodedSecret; } },
    PRIVATE_AI_RUNTIME: {
      async fetch(request) {
        runtimeCalls.push(request);
        const path = new URL(request.url).pathname;
        if (request.method === "GET" && path === "/v1/capabilities") {
          return new Response(JSON.stringify(capability), {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        if (request.method === "PUT" && path.startsWith("/v1/job-inputs/")) {
          runtimePut = {
            request,
            body: new Uint8Array(await request.arrayBuffer()),
          };
          return new Response(null, { status: 201 });
        }
        if (request.method === "POST" && path === "/v1/jobs") {
          submittedJob = await request.json();
          return new Response(JSON.stringify({
            schemaVersion: "azylgo.private-ai.job-status.v1",
            jobId: submittedJob.jobId,
            attemptId: submittedJob.attemptId,
            manifestId: submittedJob.manifestId,
            operation: submittedJob.operation,
            status: "accepted",
            resultDigest: null,
            errorCode: null,
            updatedAt: "2026-09-02T00:00:00.000Z",
          }), {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        return new Response(null, { status: 404 });
      },
    },
  };

  const workflowEnv = {
    DB: {
      prepare() {
        return {
          bind() {
            return {
              async first() {
                return {
                  object_key: "documents/source.png",
                  content_type: "image/png",
                  size_bytes: sourceBytes.byteLength,
                  profile_id: "profile-12345678",
                  case_id: "case-12345678",
                  requested_by_account_id: "account-12345678",
                  extracted_object_key: null,
                  extracted_object_version: null,
                  extracted_digest: null,
                  digest: storedSourceDigest,
                  object_version: storedSourceVersion,
                };
              },
            };
          },
        };
      },
    },
    BUCKET: {
      async get(key) {
        assert.equal(key, "documents/source.png");
        return {
          size: sourceBytes.byteLength,
          version: storedSourceVersion,
          async arrayBuffer() { return sourceBytes.slice().buffer; },
        };
      },
    },
    PRIVATE_AI_SERVICE: {
      async fetch(request) {
        serviceCalls.push({ url: request.url, method: request.method, headers: new Headers(request.headers) });
        return proxyPrivateAiRequest(request, gatewayEnv, async () => {});
      },
    },
  };

  const job = await stageAndSubmit(workflowEnv, {
    kind: "case",
    documentId: "document-12345678",
    token: `pai_${"7".repeat(32)}`,
  }, "ocr-layout");
  assert.equal(serviceCalls.length, 3);
  assert.ok(serviceCalls.every(({ url }) => new URL(url).origin === "https://private-ai.internal"));
  assert.deepEqual(serviceCalls.map(({ method }) => method), ["GET", "PUT", "POST"]);
  assert.ok(runtimePut);
  const ciphertextDigest = await sha256Hex(runtimePut.body);
  assert.equal(serviceCalls[1].headers.get("x-azylgo-ciphertext-sha256"), ciphertextDigest);
  assert.match(ciphertextDigest, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(ciphertextDigest, /^sha256:/);
  assert.equal(runtimePut.request.headers.get("x-azylgo-body-sha256"), ciphertextDigest);
  assert.equal(runtimePut.request.headers.get("x-azylgo-ciphertext-sha256"), null);
  assert.equal(new URL(runtimePut.request.url).origin, "https://private-ai-origin.azylgo.pl:8443");
  assert.equal(new URL(runtimePut.request.url).pathname, `/v1/job-inputs/${job.jobId}`);
  assert.notDeepEqual(runtimePut.body, sourceBytes);
  assert.equal(submittedJob.inputDigest, job.inputDigest);

  const expectedSignature = await signPrivateAiAuthenticatedRequest({
    encodedSecret,
    method: "PUT",
    path: `/v1/job-inputs/${job.jobId}`,
    timestamp: runtimePut.request.headers.get("x-azylgo-auth-timestamp"),
    nonce: runtimePut.request.headers.get("x-azylgo-auth-nonce"),
    bodyDigest: ciphertextDigest,
  });
  assert.equal(runtimePut.request.headers.get("x-azylgo-signature"), expectedSignature);
  assert.ok(runtimeCalls.length >= 5);
});

test("grounded results require canonical digest, exact attempt identity and source anchors", async () => {
  const expected = {
    ...(await privateAiJobIdentity(`pai_${"2".repeat(32)}`, "ocr-layout")),
    operation: "ocr-layout",
    manifestId: "manifest-production-2026-09",
    inputDigest: `sha256:${"3".repeat(64)}`,
    sourceDigest: `sha256:${"4".repeat(64)}`,
    sourceVersionId: `paj_${"5".repeat(64)}`,
  };
  const body = {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: expected.jobId,
    attemptId: expected.attemptId,
    manifestId: expected.manifestId,
    inputDigest: expected.inputDigest,
    claims: [{
      claimId: "ocr.page-1.block-1",
      value: { kind: "ocr-block", label: "body", text: "Treść decyzji", order: 1 },
      certainty: "observed",
      sourceAnchors: [{
        documentVersionId: expected.sourceVersionId,
        page: 1,
        sourceDigest: expected.sourceDigest,
        region: { x: 0.1, y: 0.1, width: 0.8, height: 0.2 },
      }],
    }],
    unknowns: [],
  };
  const result = { ...body, resultDigest: await privateAiSha256Digest(body) };
  const validated = await validatePrivateAiGroundedResult(result, expected);
  assert.equal(extractPrivateAiOcrText(validated), "Treść decyzji");

  await assert.rejects(
    validatePrivateAiGroundedResult({ ...result, attemptId: `paa_${"6".repeat(64)}` }, expected),
    /PRIVATE_AI_RESULT_INVALID/,
  );
  const extra = structuredClone(result);
  extra.claims[0].sourceAnchors[0].quote = "unbound";
  await assert.rejects(validatePrivateAiGroundedResult(extra, expected), /PRIVATE_AI_RESULT_ANCHOR_INVALID/);
});

function privateAiStatus(job, status, resultDigest, errorCode = null) {
  return {
    schemaVersion: "azylgo.private-ai.job-status.v1",
    jobId: job.jobId,
    attemptId: job.attemptId,
    manifestId: job.manifestId,
    operation: job.operation,
    status,
    resultDigest,
    errorCode,
    updatedAt: "2026-09-02T00:00:00.000Z",
  };
}

test("result ACK reconciles every bounded response-loss path and the exact runtime-restart attempt", async () => {
  const token = `pai_${"9".repeat(32)}`;
  const job = {
    ...(await privateAiJobIdentity(token, "extract-facts")),
    operation: "extract-facts",
    manifestId: "manifest-production-2026-09",
    inputDigest: `sha256:${"1".repeat(64)}`,
    sourceDigest: `sha256:${"2".repeat(64)}`,
    sourceVersionId: `src_${"3".repeat(64)}`,
  };
  const resultDigest = `sha256:${"4".repeat(64)}`;
  const scenarios = [
    { name: "first POST applied and response lost", mode: "first-applied", initial: ["succeeded", null], posts: 1, gets: 1 },
    { name: "first POST not applied", mode: "first-not-applied", initial: ["succeeded", null], posts: 2, gets: 1 },
    { name: "second POST applied and response lost", mode: "second-applied", initial: ["succeeded", null], posts: 2, gets: 2 },
    { name: "runtime restarted after durable publication", mode: "runtime-restarted", initial: ["failed", "RUNTIME_RESTARTED"], posts: 2, gets: 1 },
  ];

  for (const scenario of scenarios) {
    let remoteStatus = scenario.initial[0];
    let remoteError = scenario.initial[1];
    let posts = 0;
    let gets = 0;
    const env = {
      PRIVATE_AI_SERVICE: {
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (request.method === "GET") {
            gets += 1;
            assert.equal(path, `/v1/jobs/${job.jobId}`);
            return Response.json(privateAiStatus(job, remoteStatus, resultDigest, remoteError));
          }
          posts += 1;
          assert.equal(path, `/v1/jobs/${job.jobId}/result-ack`);
          const acknowledgement = await request.json();
          assert.deepEqual(acknowledgement, {
            schemaVersion: "azylgo.private-ai.result-ack.v1",
            jobId: job.jobId,
            attemptId: job.attemptId,
            resultDigest,
          });
          if (scenario.mode === "first-applied" && posts === 1) {
            remoteStatus = "delivered";
            remoteError = null;
            throw new Error("response lost after apply");
          }
          if ((scenario.mode === "first-not-applied" || scenario.mode === "second-applied" || scenario.mode === "runtime-restarted") && posts === 1) {
            throw new Error("response lost before apply");
          }
          remoteStatus = "delivered";
          remoteError = null;
          if (scenario.mode === "second-applied" && posts === 2) {
            throw new Error("second response lost after apply");
          }
          return Response.json(privateAiStatus(job, remoteStatus, resultDigest, remoteError));
        },
      },
    };
    await acknowledgeResult(env, job, resultDigest);
    assert.equal(posts, scenario.posts, `${scenario.name}: POST count`);
    assert.equal(gets, scenario.gets, `${scenario.name}: GET count`);
  }

  let ttlPosts = 0;
  await assert.rejects(acknowledgeResult({
    PRIVATE_AI_SERVICE: {
      async fetch(request) {
        if (request.method === "POST") {
          ttlPosts += 1;
          return new Response(null, { status: 410 });
        }
        return Response.json(privateAiStatus(job, "failed", resultDigest, "RESULT_TTL_EXPIRED"));
      },
    },
  }, job, resultDigest), /PRIVATE_AI_RESULT_ACK_RESULT_EXPIRED/);
  assert.equal(ttlPosts, 1, "an expired result must become terminal without a retry loop");
});

test("scheduled ACK recovery converges after both network and D1 response loss without re-reading facts", async () => {
  const payload = { kind: "case", documentId: "document-12345678", token: `pai_${"6".repeat(32)}` };
  const job = {
    ...(await privateAiJobIdentity(payload.token, "extract-facts")),
    operation: "extract-facts",
    manifestId: "manifest-production-2026-09",
    inputDigest: `sha256:${"7".repeat(64)}`,
    sourceDigest: `sha256:${"8".repeat(64)}`,
    sourceVersionId: `src_${"9".repeat(64)}`,
  };
  const resultDigest = `sha256:${"a".repeat(64)}`;
  const row = {
    id: `${payload.kind}:${payload.documentId}:${payload.token}:${job.operation}`,
    kind: payload.kind,
    document_id: payload.documentId,
    workflow_token: payload.token,
    operation: job.operation,
    job_id: job.jobId,
    attempt_id: job.attemptId,
    manifest_id: job.manifestId,
    input_digest: job.inputDigest,
    result_digest: resultDigest,
    source_digest: job.sourceDigest,
    source_version_id: job.sourceVersionId,
  };
  let started = false;
  let acked = false;
  let markAttempts = 0;
  let lastError = "";
  const networkPaths = [];
  let remoteDelivered = false;
  const db = {
    prepare(sql) {
      return {
        bind(...bindings) {
          if (sql.includes("SELECT id, kind, document_id")) {
            return { async all() { return { results: acked ? [] : [row] }; } };
          }
          if (sql.includes("SET ack_started_at")) {
            return { async run() {
              started = true;
              return { meta: { changes: acked ? 0 : 1 } };
            } };
          }
          if (sql.includes("SET acked_at")) {
            return { async run() {
              markAttempts += 1;
              if (markAttempts === 1) throw new Error("D1 response lost before acked_at commit");
              acked = true;
              return { meta: { changes: 1 } };
            } };
          }
          if (sql.includes("SELECT ack_started_at")) {
            return { async first() {
              return {
                ack_started_at: started ? "2026-09-02T00:00:00.000Z" : null,
                ack_terminal_at: null,
                ack_terminal_code: "",
                acked_at: acked ? "2026-09-02T00:01:00.000Z" : null,
              };
            } };
          }
          if (sql.includes("SET ack_last_error")) {
            return { async run() {
              lastError = String(bindings[0]);
              return { meta: { changes: 1 } };
            } };
          }
          throw new Error(`unexpected SQL: ${sql}`);
        },
      };
    },
  };
  const env = {
    DB: db,
    PRIVATE_AI_SERVICE: {
      async fetch(request) {
        assert.equal(started, true, "durable ACK intent must precede every network request");
        const path = new URL(request.url).pathname;
        networkPaths.push(`${request.method} ${path}`);
        assert.doesNotMatch(path, /\/result$/);
        if (request.method === "POST" && !remoteDelivered) {
          remoteDelivered = true;
          throw new Error("ACK applied but response lost");
        }
        return Response.json(privateAiStatus(job, "delivered", resultDigest));
      },
    },
  };

  assert.deepEqual(await reconcilePrivateAiResultAcknowledgements(env, { limit: 5, minimumAgeMinutes: 1 }), {
    attempted: 1,
    completed: 0,
  });
  assert.equal(acked, false);
  assert.equal(lastError, "PRIVATE_AI_WORKFLOW_FAILED");
  assert.deepEqual(await reconcilePrivateAiResultAcknowledgements(env, { limit: 5, minimumAgeMinutes: 1 }), {
    attempted: 1,
    completed: 1,
  });
  assert.equal(acked, true);
  assert.deepEqual(await reconcilePrivateAiResultAcknowledgements(env, { limit: 5, minimumAgeMinutes: 1 }), {
    attempted: 0,
    completed: 0,
  });
  assert.deepEqual(networkPaths, [
    `POST /v1/jobs/${job.jobId}/result-ack`,
    `GET /v1/jobs/${job.jobId}`,
    `POST /v1/jobs/${job.jobId}/result-ack`,
  ]);
});

test("ACK finalization accepts an exact authoritative readback after the acked_at commit response is lost", async () => {
  const payload = { kind: "v118", documentId: "document-87654321", token: `pai_${"5".repeat(32)}` };
  const job = {
    ...(await privateAiJobIdentity(payload.token, "ocr-layout")),
    operation: "ocr-layout",
    manifestId: "manifest-production-2026-09",
    inputDigest: `sha256:${"b".repeat(64)}`,
    sourceDigest: `sha256:${"c".repeat(64)}`,
    sourceVersionId: `src_${"d".repeat(64)}`,
  };
  const resultDigest = `sha256:${"e".repeat(64)}`;
  let started = false;
  let acked = false;
  let postCount = 0;
  const db = {
    prepare(sql) {
      return {
        bind() {
          if (sql.includes("SET ack_started_at")) {
            return { async run() {
              started = true;
              return { meta: { changes: 1 } };
            } };
          }
          if (sql.includes("SET acked_at")) {
            return { async run() {
              acked = true;
              throw new Error("D1 response lost after acked_at commit");
            } };
          }
          if (sql.includes("SELECT ack_started_at")) {
            return { async first() {
              return {
                ack_started_at: started ? "2026-09-02T00:00:00.000Z" : null,
                ack_terminal_at: null,
                ack_terminal_code: "",
                acked_at: acked ? "2026-09-02T00:01:00.000Z" : null,
              };
            } };
          }
          throw new Error(`unexpected SQL: ${sql}`);
        },
      };
    },
  };
  await acknowledgeDurableReceipt({
    DB: db,
    PRIVATE_AI_SERVICE: {
      async fetch(request) {
        assert.equal(started, true);
        assert.equal(`${request.method} ${new URL(request.url).pathname}`, `POST /v1/jobs/${job.jobId}/result-ack`);
        postCount += 1;
        return Response.json(privateAiStatus(job, "delivered", resultDigest));
      },
    },
  }, payload, job, resultDigest);
  assert.equal(postCount, 1);
  assert.equal(acked, true);
});

test("V118 uses the exact analysis requester and a mid-run authorization revocation invalidates the token", async () => {
  const payload = { kind: "v118", documentId: "document-12345678", token: `pai_${"8".repeat(32)}` };
  let authorized = true;
  let capturedSql = "";
  const env = {
    DB: {
      prepare(sql) {
        capturedSql = sql;
        return { bind() { return { async first() {
          if (!authorized) return null;
          return {
            object_key: "profile-inbox/profile/session/document",
            content_type: "image/png",
            size_bytes: 42,
            profile_id: "profile-12345678",
            analysis_requested_by_account_id: "helper-b-12345678",
            extracted_object_key: null,
            extracted_object_version: null,
            extracted_digest: null,
            digest: "a".repeat(64),
            object_version: "r2-source-version",
          };
        } }; } };
      },
    },
  };
  const document = await activeDocument(env, payload, "pending");
  assert.equal(document.accountId, "helper-b-12345678");
  assert.match(capturedSql, /analysis_requested_by_account_id/);
  assert.doesNotMatch(capturedSql, /uploaded_by_account_id/);
  assert.match(capturedSql, /organization_memberships[\s\S]*m\.status = 'active'/);
  authorized = false;
  await assert.rejects(activeDocument(env, payload, "pending"), /PRIVATE_AI_STALE_TOKEN/);
});

test("an immediate cleanup for Workflow B cannot delete Workflow A's fresh staging object", async () => {
  const tokenA = `pai_${"a".repeat(32)}`;
  const tokenB = `pai_${"b".repeat(32)}`;
  const deleted = [];
  const completed = [];
  const db = {
    prepare(sql) {
      return {
        bind(...bindings) {
          if (sql.includes("SELECT id, object_key")) {
            assert.match(sql, /workflow_token = \?/);
            assert.match(sql, /reason != 'staging-ocr'/);
            assert.deepEqual(bindings, ["-0 minutes", tokenB, 10]);
            return { async all() {
              return { results: [{ id: "cleanup-b", object_key: "private-ai-analysis/b.md" }] };
            } };
          }
          return { async run() {
            completed.push(bindings);
            return { meta: { changes: 1 } };
          } };
        },
      };
    },
  };
  const result = await drainPrivateAiR2CleanupOutbox({
    DB: db,
    BUCKET: { async delete(key) { deleted.push(key); } },
  }, {
    limit: 10,
    minimumAgeMinutes: 0,
    workflowToken: tokenB,
    includeStaging: false,
  });
  assert.deepEqual(result, { attempted: 1, completed: 1 });
  assert.deepEqual(deleted, ["private-ai-analysis/b.md"]);
  assert.equal(deleted.includes("private-ai-analysis/a.md"), false);
  assert.equal(completed.length, 1);
  assert.notEqual(tokenA, tokenB);
});

test("an ambiguous D1 response after OCR commit rereads the receipt and never deletes its R2 object", async () => {
  const payload = { kind: "case", documentId: "document-12345678", token: `pai_${"e".repeat(32)}` };
  const identity = await privateAiJobIdentity(payload.token, "ocr-layout");
  const job = {
    ...identity,
    operation: "ocr-layout",
    manifestId: "manifest-production-2026-09",
    inputDigest: `sha256:${"1".repeat(64)}`,
    sourceDigest: `sha256:${"2".repeat(64)}`,
    sourceVersionId: `paj_${"3".repeat(64)}`,
  };
  const resultBody = {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: job.jobId,
    attemptId: job.attemptId,
    manifestId: job.manifestId,
    inputDigest: job.inputDigest,
    claims: [{
      claimId: "ocr.page-1.block-1",
      value: { kind: "ocr-block", label: "body", text: "Durable OCR", order: 1 },
      certainty: "observed",
      sourceAnchors: [{
        documentVersionId: job.sourceVersionId,
        page: 1,
        sourceDigest: job.sourceDigest,
        region: { x: 0, y: 0, width: 1, height: 1 },
      }],
    }],
    unknowns: [],
  };
  const result = { ...resultBody, resultDigest: await privateAiSha256Digest(resultBody) };
  let committed = false;
  let storedText = "";
  let storedDigest = "";
  const deleted = [];
  const storedVersion = "r2-ocr-version";
  const objectKey = `private-ai-analysis/case/${payload.documentId}/${payload.token}/ocr.md`;
  const db = {
    prepare(sql) {
      return {
        bind() {
          if (sql.includes("SELECT r.result_digest")) {
            return { async first() {
              return committed ? {
                result_digest: result.resultDigest,
                extracted_object_key: objectKey,
                extracted_object_version: storedVersion,
                extracted_digest: storedDigest,
              } : null;
            } };
          }
          if (sql.includes("FROM case_document_analyses a")) {
            return { async first() {
              return {
                object_key: "source.png",
                content_type: "image/png",
                size_bytes: 100,
                profile_id: "profile-12345678",
                case_id: "case-12345678",
                requested_by_account_id: "account-12345678",
                extracted_object_key: null,
                extracted_object_version: null,
                extracted_digest: null,
                digest: "2".repeat(64),
                object_version: "source-version",
              };
            } };
          }
          if (sql.includes("INSERT INTO private_ai_r2_cleanup_outbox")) {
            return { async run() { return { meta: { changes: 1 } }; } };
          }
          return {};
        },
      };
    },
    async batch() {
      committed = true;
      throw new Error("ambiguous D1 transport response after commit");
    },
  };
  const persisted = await persistOcr({
    DB: db,
    BUCKET: {
      async put(key, value) {
        assert.equal(key, objectKey);
        storedText = String(value);
        storedDigest = await privateAiSha256Digest(storedText.trim().slice(0, 300_000));
        return { version: storedVersion };
      },
      async get(key) {
        assert.equal(key, objectKey);
        return { version: storedVersion, async text() { return storedText; } };
      },
      async delete(key) { deleted.push(key); },
    },
    PRIVATE_AI_SERVICE: {
      async fetch(request) {
        assert.equal(new URL(request.url).pathname, `/v1/jobs/${job.jobId}/result`);
        return Response.json(result);
      },
    },
  }, payload, job);
  assert.deepEqual(persisted, { resultDigest: result.resultDigest, objectKey });
  assert.deepEqual(deleted, []);
});

test("an unreadable OCR commit keeps the staged object under its cleanup intent and fails retryably", async () => {
  const payload = { kind: "case", documentId: "document-23456789", token: `pai_${"f".repeat(32)}` };
  const job = {
    ...(await privateAiJobIdentity(payload.token, "ocr-layout")),
    operation: "ocr-layout",
    manifestId: "manifest-production-2026-09",
    inputDigest: `sha256:${"1".repeat(64)}`,
    sourceDigest: `sha256:${"2".repeat(64)}`,
    sourceVersionId: `src_${"3".repeat(64)}`,
  };
  const resultBody = {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: job.jobId,
    attemptId: job.attemptId,
    manifestId: job.manifestId,
    inputDigest: job.inputDigest,
    claims: [{
      claimId: "ocr.page-1.block-1",
      value: { kind: "ocr-block", label: "body", text: "Ambiguous OCR", order: 1 },
      certainty: "observed",
      sourceAnchors: [{
        documentVersionId: job.sourceVersionId,
        page: 1,
        sourceDigest: job.sourceDigest,
        region: { x: 0, y: 0, width: 1, height: 1 },
      }],
    }],
    unknowns: [],
  };
  const result = { ...resultBody, resultDigest: await privateAiSha256Digest(resultBody) };
  let receiptReads = 0;
  let cleanupIntentPending = false;
  let objectStored = false;
  const deleted = [];
  const db = {
    prepare(sql) {
      return {
        bind() {
          if (sql.includes("SELECT r.result_digest")) {
            return { async first() {
              receiptReads += 1;
              if (receiptReads === 1) return null;
              throw new Error("authoritative D1 read unavailable");
            } };
          }
          if (sql.includes("FROM case_document_analyses a")) {
            return { async first() {
              return {
                object_key: "source.png",
                content_type: "image/png",
                size_bytes: 100,
                profile_id: "profile-12345678",
                case_id: "case-12345678",
                requested_by_account_id: "account-12345678",
                extracted_object_key: null,
                extracted_object_version: null,
                extracted_digest: null,
                digest: "2".repeat(64),
                object_version: "source-version",
              };
            } };
          }
          if (sql.includes("INSERT INTO private_ai_r2_cleanup_outbox")) {
            return { async run() {
              cleanupIntentPending = true;
              return { meta: { changes: 1 } };
            } };
          }
          return {};
        },
      };
    },
    async batch() {
      throw new Error("ambiguous D1 transport response");
    },
  };
  await assert.rejects(persistOcr({
    DB: db,
    BUCKET: {
      async put() {
        objectStored = true;
        return { version: "r2-ocr-version" };
      },
      async delete(key) { deleted.push(key); },
    },
    PRIVATE_AI_SERVICE: {
      async fetch() { return Response.json(result); },
    },
  }, payload, job), /ambiguous D1 transport response/);
  assert.equal(objectStored, true);
  assert.equal(cleanupIntentPending, true);
  assert.deepEqual(deleted, [], "unknown commit state must never delete a potentially published object");
  assert.equal(privateAiFailureAllowsRetry("PRIVATE_AI_WORKFLOW_FAILED"), true);
});

test("application bridge is content-free, asynchronous, fail-closed and has no hosted fallback", async () => {
  const [library, worker, workflow, dispatch, caseRoute, v118Route, workerConfig, vite, caseUi, v118Ui, caseCopy, v118Copy] = await Promise.all([
    read("../lib/document-analysis.ts"),
    read("../worker/index.ts"),
    read("../worker/private-ai-document-analysis-workflow.ts"),
    read("../lib/private-ai-workflow-dispatch.ts"),
    read("../app/api/portal/case/document/analysis/route.ts"),
    read("../app/api/portal/v118/documents/analysis/route.ts"),
    read("../wrangler.jsonc"),
    read("../vite.config.ts"),
    read("../app/konto/sprawa/[caseId]/CaseWorkspace.tsx"),
    read("../app/konto/V118Workspace.tsx"),
    read("../app/content/pl.ts"),
    read("../app/content/v118-pl.ts"),
  ]);
  const runtimeSurface = [library, worker, workflow, dispatch, caseRoute, v118Route, workerConfig, vite].join("\n");
  assert.doesNotMatch(runtimeSurface, /analyzeDocumentWithAi|env\.AI|binding["']?\s*:\s*["']AI["']|api\/internal\/document-analysis/);
  assert.match(workflow, /PRIVATE_AI_SERVICE\.fetch/);
  assert.doesNotMatch(workflow, /(?<!\.)\bfetch\s*\(/);
  assert.match(workflow, /type PrivateAiDocumentAnalysisPayload/);
  assert.match(workflow, /stage-and-submit-ocr[\s\S]*persist-ocr[\s\S]*ack-ocr-result/);
  assert.match(workflow, /stage-and-submit-facts[\s\S]*publish-facts[\s\S]*ack-facts-result/);
  assert.match(workflow, /retries: \{ limit: 0/);
  assert.match(workflow, /const STATUS_STEP[\s\S]*retries: \{ limit: 2/);
  assert.match(workflow, /poll-\$\{job\.operation\}-\$\{attempt \+ 1\}/);
  assert.match(workflow, /status = 'processing' AND provider = \?/);
  assert.match(workflow, /status = 'processing' AND analysis_provider = \?/);
  assert.match(vite, /config: \(config\) => \{[\s\S]*Object\.assign\([\s\S]*productionBindingConfig[\s\S]*localBindingConfig/);
  assert.doesNotMatch(vite, /config: isCloudflareWorkersBuild/);

  for (const route of [caseRoute, v118Route]) {
    const postSurface = route.split("export async function GET", 1)[0];
    assert.match(route, /PRIVATE_AI_DOCUMENT_ANALYSIS/);
    assert.match(route, /ensurePrivateAiDocumentAnalysisWorkflow/);
    assert.match(route, /PRIVATE_AI_PDF_UNSUPPORTED/);
    assert.match(route, /, 202\)/);
    assert.doesNotMatch(postSurface, /arrayBuffer\(\)|portalBucket\(\)\.get|analyzeDocumentWithAi/);
  }
  assert.match(caseUi, /response\.status === 202/);
  assert.match(caseUi, /analysisPollingStopped/);
  assert.match(v118Ui, /response\.status === 202/);
  assert.match(v118Ui, /analysisPollingStopped/);
  assert.match(caseCopy, /zaszyfrowany plik trafia prywatną siecią/);
  assert.match(v118Copy, /Możesz bezpiecznie opuścić stronę i wrócić później/);
});

test("production reconstructs exact bindings and capability gate precedes every mutation", async () => {
  const [configText, release, readiness, artifactValidator] = await Promise.all([
    read("../wrangler.jsonc"),
    read("../.github/workflows/deploy-cloudflare-production.yml"),
    read("../scripts/verify-private-ai-main-readiness.mjs"),
    read("../scripts/validate-artifact.sh"),
  ]);
  const config = JSON.parse(configText);
  assert.equal(config.ai, undefined);
  assert.deepEqual(config.services, [{ binding: "PRIVATE_AI_SERVICE", service: "azylgo-private-ai-eu" }]);
  assert.deepEqual(config.workflows, [{
    name: "azylgo-private-ai-document-analysis",
    binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
    class_name: "PrivateAiDocumentAnalysisWorkflow",
  }]);
  const gate = release.indexOf("Wait for the exact private AI Worker and capability before any production mutation");
  for (const mutation of [
    "Open the bounded production mutation window",
    "Apply reviewed additive D1 migrations",
    "Deploy Worker with complete v1 bindings",
  ]) {
    assert.ok(gate >= 0 && release.indexOf(mutation) > gate, `${mutation} must follow readiness`);
  }
  assert.match(release, /config\.services = \[\{[\s\S]*service: "azylgo-private-ai-eu"/);
  assert.match(release, /config\.workflows = \[\{[\s\S]*class_name: "PrivateAiDocumentAnalysisWorkflow"/);
  assert.match(readiness, /service: PRIVATE_AI_WORKER_NAME, remote: true/);
  assert.match(readiness, /PRIVATE_AI_SERVICE\.fetch/);
  assert.match(readiness, /\/v1\/capabilities/);
  assert.match(readiness, /status: 204/);
  assert.match(release, /--expected-source-sha "\$\{GITHUB_SHA\}"/);
  assert.doesNotMatch(readiness, /\/v1\/jobs|job-inputs|result-ack/);
  assert.match(artifactValidator, /Object\.hasOwn\(config, "ai"\)/);
  assert.match(artifactValidator, /binding: "PRIVATE_AI_SERVICE"[\s\S]*service: "azylgo-private-ai-eu"/);
  assert.match(artifactValidator, /binding: "PRIVATE_AI_DOCUMENT_ANALYSIS"[\s\S]*class_name: "PrivateAiDocumentAnalysisWorkflow"/);
  assert.doesNotMatch(artifactValidator, /config\.ai\?\.binding !== "AI"|must contain the AI binding used by document analysis/);
});

test("readiness resolves one exact 100 percent deployment version tagged for the expected source", async () => {
  const accountId = "a".repeat(32);
  const sourceSha = "c".repeat(40);
  const deploymentId = "22222222-2222-7222-8222-222222222222";
  const versionId = "11111111-1111-7111-8111-111111111111";
  const calls = [];
  const fetcher = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/deployments")) {
      return Response.json({ success: true, result: { deployments: [{
        id: deploymentId,
        strategy: "percentage",
        versions: [{ version_id: versionId, percentage: 100 }],
      }] } });
    }
    if (String(url).endsWith(`/versions/${versionId}`)) {
      return Response.json({ success: true, result: {
        id: versionId,
        metadata: { annotations: { "workers/tag": `private-ai-${sourceSha}` } },
      } });
    }
    throw new Error(`unexpected URL: ${url}`);
  };
  assert.deepEqual(await exactActivePrivateAiRelease({
    accountId,
    token: "token-for-read-only-test",
    expectedSourceSha: sourceSha,
    fetcher,
  }), {
    sourceSha,
    deploymentId,
    versionId,
    versionTag: `private-ai-${sourceSha}`,
  });
  assert.deepEqual(calls.map((url) => new URL(url).pathname), [
    `/client/v4/accounts/${accountId}/workers/scripts/azylgo-private-ai-eu/deployments`,
    `/client/v4/accounts/${accountId}/workers/scripts/azylgo-private-ai-eu/versions/${versionId}`,
  ]);

  const wrongTag = async (url) => {
    const response = await fetcher(url);
    if (!String(url).endsWith(`/versions/${versionId}`)) return response;
    const body = await response.json();
    body.result.metadata.annotations["workers/tag"] = `private-ai-${"d".repeat(40)}`;
    return Response.json(body);
  };
  assert.equal(await exactActivePrivateAiRelease({
    accountId,
    token: "token-for-read-only-test",
    expectedSourceSha: sourceSha,
    fetcher: wrongTag,
  }), null);
});

test("readiness smoke executes the exact private host and binds capability evidence to the active version", async () => {
  const versionId = "11111111-1111-7111-8111-111111111111";
  const source = privateAiReadinessSmokeSource(versionId);
  const smokeModule = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  const capability = capabilityBody({ n: "A".repeat(512), e: "AQAB" });
  const seen = [];
  const response = await smokeModule.default.fetch(new Request("http://127.0.0.1/ready"), {
    PRIVATE_AI_SERVICE: {
      async fetch(request) {
        seen.push(request);
        return Response.json(capability, {
          headers: { "x-azylgo-worker-version": versionId },
        });
      },
    },
  });
  assert.equal(response.status, 204);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://private-ai.internal/v1/capabilities");
  assert.equal(seen[0].method, "GET");
  assert.equal(response.headers.get("x-azylgo-worker-version"), versionId);
  assert.equal(response.headers.get("x-azylgo-manifest-digest"), capability.manifestDigest);
  assert.equal(response.headers.get("x-azylgo-deployment-digest"), capability.deploymentDigest);

  const wrongVersionResponse = await smokeModule.default.fetch(new Request("http://127.0.0.1/ready"), {
    PRIVATE_AI_SERVICE: {
      async fetch() {
        return Response.json(capability, {
          headers: { "x-azylgo-worker-version": "33333333-3333-7333-8333-333333333333" },
        });
      },
    },
  });
  assert.equal(wrongVersionResponse.status, 503);
});

test("main release stays fail-closed until an exact S1 real-dossier reapproval binds the current privacy policy", async () => {
  const [approvalSource, policySource] = await Promise.all([
    read("../private-ai/governance/dpia-and-operational-approval.2026-09-01.json"),
    read("../app/content/privacy-policy-pl.ts"),
  ]);
  const approval = JSON.parse(approvalSource);
  assert.equal(approval.processing.realDossierEvaluationAllowed, false);
  assert.ok(approval.processing.transparencyReferences.includes("app/content/privacy-policy-fixed.ts"));
  assert.throws(
    () => validatePrivateAiApplicationGovernance(approval, policySource),
    /PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED/,
  );
  const privacy = await read("../app/content/privacy-policy-pl.ts");
  assert.match(privacy, /Google Cloud zapewnia w UE wydzielone zasoby obliczeniowe, prywatną sieć/);
  assert.match(privacy, /odrębne od opcjonalnego logowania Google/);
});

test("a persisted PDF failure survives reload as terminal manual-review state", async () => {
  const persisted = `PRIVATE_AI_PDF_UNSUPPORTED: analiza PDF nie jest obsługiwana; dokument pozostał zapisany i wymaga sprawdzenia przez człowieka.`;
  const reloaded = sanitizePrivateAiFailure(`${persisted}\u0000ignored-control`);
  assert.deepEqual(reloaded, {
    code: "PRIVATE_AI_PDF_UNSUPPORTED",
    reason: `${persisted} ignored-control`,
  });
  assert.equal(privateAiFailureAllowsRetry(reloaded.code), false);
  const [database, workspace] = await Promise.all([
    read("../db/v118.ts"),
    read("../app/konto/V118Workspace.tsx"),
  ]);
  assert.match(database, /failure_reason[\s\S]*sanitizePrivateAiFailure\(row\.failure_reason\)/);
  assert.match(workspace, /privateAiFailureAllowsRetry\(document\.failureCode\)/);
  assert.match(workspace, /document\.failureCode === "PRIVATE_AI_PDF_UNSUPPORTED"/);
});

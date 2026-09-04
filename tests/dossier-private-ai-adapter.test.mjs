import assert from "node:assert/strict";
import test from "node:test";
import { canonicalJson, sha256Hex } from "../lib/server/crypto/canonical.ts";
import { sealPrivateAiInput } from "../lib/server/crypto/private-ai-sealed-input.ts";
import {
  PrivateAiServiceError,
  acknowledgePrivateAiResult,
  privateAiPreflight,
  submitPrivateAiJob,
} from "../lib/server/http/private-ai-service.ts";

function decodeBase64Url(value) {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/")
    + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

async function keys() {
  const pair = await crypto.subtle.generateKey({
    name: "RSA-OAEP",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  }, true, ["encrypt", "decrypt", "wrapKey", "unwrapKey"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  publicKeyJwk.alg = "RSA-OAEP-256";
  publicKeyJwk.use = "enc";
  publicKeyJwk.kid = "private-ai-key-1234567890";
  return { pair, publicKeyJwk };
}

test("sealed dossier input authenticates opaque job, runtime key, digest, and hides content", async () => {
  const { pair, publicKeyJwk } = await keys();
  const jobId = "job_12345678901234567890";
  const bundle = {
    schemaVersion: "azylgo.private-ai.input.v1",
    sources: [{
      documentVersionId: "docv_12345678901234567890",
      page: 1,
      sourceDigest: `sha256:${"a".repeat(64)}`,
      mediaType: "text/plain",
      text: "sensitive dossier text",
    }],
  };
  const sealed = await sealPrivateAiInput({
    jobId,
    bundle,
    encryption: {
      keyId: publicKeyJwk.kid,
      keyAlgorithm: "RSA-OAEP-256",
      contentAlgorithm: "A256GCM",
      publicKeyJwk,
      maximumCiphertextBytes: 1_048_576,
    },
  });
  assert.equal(sealed.headers["x-azylgo-job-id"], jobId);
  assert.equal(sealed.headers["x-azylgo-key-id"], publicKeyJwk.kid);
  assert.equal(new TextDecoder().decode(sealed.ciphertext).includes("sensitive dossier text"), false);
  const rawKey = await crypto.subtle.decrypt(
    { name: "RSA-OAEP" },
    pair.privateKey,
    decodeBase64Url(sealed.headers["x-azylgo-wrapped-key"]),
  );
  const contentKey = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const encrypted = new Uint8Array(sealed.ciphertext.length + 16);
  encrypted.set(sealed.ciphertext);
  encrypted.set(decodeBase64Url(sealed.headers["x-azylgo-auth-tag"]), sealed.ciphertext.length);
  const aad = new TextEncoder().encode(canonicalJson({
    inputDigest: sealed.inputDigest,
    jobId,
    keyId: publicKeyJwk.kid,
    schemaVersion: "azylgo.private-ai.sealed-input.v1",
  }));
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: decodeBase64Url(sealed.headers["x-azylgo-iv"]),
    additionalData: aad,
    tagLength: 128,
  }, contentKey, encrypted);
  assert.equal(new TextDecoder().decode(plaintext), canonicalJson(bundle));
});

test("private AI preflight accepts only an available inference-only private tunnel", async () => {
  const { publicKeyJwk } = await keys();
  const capability = {
    schemaVersion: "azylgo.private-ai.capability.v1",
    protocolVersion: "private-ai-runtime-v1",
    available: true,
    mode: "inference-only",
    trainingAllowed: false,
    acceptsDossierContent: true,
    manifestId: "manifest-active-1",
    manifestDigest: "a".repeat(64),
    deploymentDigest: "b".repeat(64),
    transportProfile: "private-tunnel-hmac",
    inputEncryption: {
      keyId: publicKeyJwk.kid,
      keyAlgorithm: "RSA-OAEP-256",
      contentAlgorithm: "A256GCM",
      publicKeyJwk,
      maximumCiphertextBytes: 1_048_576,
    },
  };
  const service = {
    async fetch() {
      return Response.json(capability, {
        headers: { "cache-control": "private, no-store" },
      });
    },
  };
  assert.equal((await privateAiPreflight(service)).manifestId, capability.manifestId);
  await assert.rejects(
    privateAiPreflight({
      async fetch() {
        return Response.json({ ...capability, trainingAllowed: true });
      },
    }),
    (error) => error instanceof PrivateAiServiceError
      && error.code === "PRIVATE_AI_PREFLIGHT_FAILED"
      && error.retryable,
  );
});

function jobStatus({
  jobId,
  attemptId,
  manifestId,
  operation = "extract-facts",
  status,
  resultDigest = null,
  errorCode = null,
}) {
  return {
    schemaVersion: "azylgo.private-ai.job-status.v1",
    jobId,
    attemptId,
    manifestId,
    operation,
    status,
    resultDigest,
    errorCode,
    updatedAt: "2026-09-01T00:00:00.000Z",
  };
}

async function capabilityFixture() {
  const { publicKeyJwk } = await keys();
  return {
    schemaVersion: "azylgo.private-ai.capability.v1",
    protocolVersion: "private-ai-runtime-v1",
    available: true,
    mode: "inference-only",
    trainingAllowed: false,
    acceptsDossierContent: true,
    manifestId: "manifest-active-1",
    manifestDigest: "a".repeat(64),
    deploymentDigest: "b".repeat(64),
    transportProfile: "private-tunnel-hmac",
    inputEncryption: {
      keyId: publicKeyJwk.kid,
      keyAlgorithm: "RSA-OAEP-256",
      contentAlgorithm: "A256GCM",
      publicKeyJwk,
      maximumCiphertextBytes: 1_048_576,
    },
  };
}

test("caller binds submit, result digest, replay, and ACK to one runtime attempt", async () => {
  const capability = await capabilityFixture();
  const jobId = "job_12345678901234567890";
  const attemptId = "runtime_attempt_12345678901234567890";
  const sourceDigest = `sha256:${"c".repeat(64)}`;
  const bundle = {
    schemaVersion: "azylgo.private-ai.input.v1",
    sources: [{
      documentVersionId: "docv_12345678901234567890",
      page: 1,
      sourceDigest,
      mediaType: "text/plain",
      text: "source text",
    }],
  };
  let status = null;
  let result = null;
  let putCount = 0;
  let postCount = 0;
  let submittedBody = null;
  let acknowledgementBody = null;
  const service = {
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === `/v1/jobs/${jobId}`) {
        return status ? Response.json(status) : Response.json({ code: "JOB_NOT_FOUND" }, { status: 404 });
      }
      if (request.method === "PUT" && url.pathname === `/v1/job-inputs/${jobId}`) {
        putCount += 1;
        return Response.json({
          schemaVersion: "azylgo.private-ai.input-status.v1",
          jobId,
          inputDigest: request.headers.get("x-azylgo-input-digest"),
          staged: true,
        }, { status: 201 });
      }
      if (request.method === "POST" && url.pathname === "/v1/jobs") {
        postCount += 1;
        submittedBody = await request.json();
        const digestBody = {
          schemaVersion: "azylgo.private-ai.result.v1",
          jobId,
          attemptId,
          manifestId: capability.manifestId,
          inputDigest: submittedBody.inputDigest,
          claims: [{
            claimId: "document.fact",
            value: "source",
            certainty: "observed",
            sourceAnchors: [{
              documentVersionId: bundle.sources[0].documentVersionId,
              page: 1,
              sourceDigest,
              textStart: 0,
              textEnd: 6,
            }],
          }],
          unknowns: [],
        };
        result = {
          ...digestBody,
          resultDigest: `sha256:${await sha256Hex(canonicalJson(digestBody))}`,
        };
        status = jobStatus({
          jobId,
          attemptId,
          manifestId: capability.manifestId,
          status: "succeeded",
          resultDigest: result.resultDigest,
        });
        return Response.json(status, { status: 202 });
      }
      if (request.method === "GET" && url.pathname === `/v1/jobs/${jobId}/result`) {
        return Response.json(result);
      }
      if (request.method === "POST" && url.pathname === `/v1/jobs/${jobId}/result-ack`) {
        acknowledgementBody = await request.json();
        status = jobStatus({
          jobId,
          attemptId,
          manifestId: capability.manifestId,
          status: "delivered",
          resultDigest: result.resultDigest,
        });
        return Response.json(status);
      }
      throw new Error(`unexpected request ${request.method} ${url.pathname}`);
    },
  };
  const request = {
    service,
    jobId,
    attemptId,
    operation: "extract-facts",
    bundle,
    idempotencyKey: `private-ai-attempt-${attemptId}`,
    capability,
  };
  const first = await submitPrivateAiJob(request);
  assert.equal(first.state, "succeeded");
  assert.equal(first.result.attemptId, attemptId);
  assert.equal(submittedBody.attemptId, attemptId);
  const replay = await submitPrivateAiJob(request);
  assert.equal(replay.state, "succeeded");
  assert.equal(putCount, 1, "a succeeded replay must not restage plaintext input");
  assert.equal(postCount, 1, "a succeeded replay must not create another model run");
  const validResult = result;
  result = { ...result, attemptId: "runtime_attempt_99999999999999999999" };
  await assert.rejects(submitPrivateAiJob(request), (error) => error instanceof PrivateAiServiceError
    && error.code === "PRIVATE_AI_INVALID_RESPONSE");
  result = validResult;
  await acknowledgePrivateAiResult({
    service,
    jobId,
    attemptId,
    resultDigest: first.result.resultDigest,
  });
  assert.deepEqual(acknowledgementBody, {
    schemaVersion: "azylgo.private-ai.result-ack.v1",
    jobId,
    attemptId,
    resultDigest: first.result.resultDigest,
  });
});

test("grounded draft caller submits the exact draft operation and ACKs the same attempt and digest", async () => {
  const capability = await capabilityFixture();
  const jobId = "draftjob_12345678901234567890";
  const attemptId = "runtime_attempt_draft_12345678901234567890";
  const bundle = {
    schemaVersion: "azylgo.private-ai.input.v1",
    sources: [
      {
        documentVersionId: "obs_1234567890123456789012345678901234567890",
        page: 1,
        sourceDigest: `sha256:${"e".repeat(64)}`,
        mediaType: "application/json; charset=utf-8",
        text: "confirmed observation source",
      },
      {
        documentVersionId: "law_1234567890123456789012345678901234567890",
        page: 1,
        sourceDigest: `sha256:${"f".repeat(64)}`,
        mediaType: "application/json; charset=utf-8",
        text: "approved public legal source",
      },
    ],
    task: { field: "draft.body", instructionsKey: "grounded-draft-output", jurisdiction: "PL" },
  };
  let status = null;
  let result = null;
  let submittedBody = null;
  let acknowledgementBody = null;
  const service = {
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === `/v1/jobs/${jobId}`) {
        return status ? Response.json(status) : Response.json({ code: "JOB_NOT_FOUND" }, { status: 404 });
      }
      if (request.method === "PUT" && url.pathname === `/v1/job-inputs/${jobId}`) {
        return Response.json({
          schemaVersion: "azylgo.private-ai.input-status.v1",
          jobId,
          inputDigest: request.headers.get("x-azylgo-input-digest"),
          staged: true,
        }, { status: 201 });
      }
      if (request.method === "POST" && url.pathname === "/v1/jobs") {
        submittedBody = await request.json();
        const anchors = bundle.sources.map((source) => ({
          documentVersionId: source.documentVersionId,
          page: source.page,
          sourceDigest: source.sourceDigest,
          textStart: 0,
          textEnd: source.text.length,
        }));
        const digestBody = {
          schemaVersion: "azylgo.private-ai.result.v1",
          jobId,
          attemptId,
          manifestId: capability.manifestId,
          inputDigest: submittedBody.inputDigest,
          claims: [{
            claimId: "draft.body",
            value: {
              schemaVersion: "azylgo.grounded-draft.v1",
              title: "Grounded draft",
              body: "Confirmed fact. [1]\n\nApplicable public law. [2]",
              citations: [
                { key: 1, sourceAnchorIndex: 0 },
                { key: 2, sourceAnchorIndex: 1 },
              ],
            },
            certainty: "inferred",
            sourceAnchors: anchors,
          }],
          unknowns: [],
        };
        result = {
          ...digestBody,
          resultDigest: `sha256:${await sha256Hex(canonicalJson(digestBody))}`,
        };
        status = jobStatus({
          jobId,
          attemptId,
          manifestId: capability.manifestId,
          operation: "draft",
          status: "succeeded",
          resultDigest: result.resultDigest,
        });
        return Response.json(status, { status: 202 });
      }
      if (request.method === "GET" && url.pathname === `/v1/jobs/${jobId}/result`) {
        return Response.json(result);
      }
      if (request.method === "POST" && url.pathname === `/v1/jobs/${jobId}/result-ack`) {
        acknowledgementBody = await request.json();
        status = jobStatus({
          jobId,
          attemptId,
          manifestId: capability.manifestId,
          operation: "draft",
          status: "delivered",
          resultDigest: result.resultDigest,
        });
        return Response.json(status);
      }
      throw new Error(`unexpected request ${request.method} ${url.pathname}`);
    },
  };
  const completed = await submitPrivateAiJob({
    service,
    jobId,
    attemptId,
    operation: "draft",
    bundle,
    idempotencyKey: `private-ai-attempt-${attemptId}`,
    capability,
  });
  assert.equal(completed.state, "succeeded");
  assert.equal(submittedBody.operation, "draft");
  assert.equal(submittedBody.attemptId, attemptId);
  await acknowledgePrivateAiResult({
    service,
    jobId,
    attemptId,
    resultDigest: completed.result.resultDigest,
  });
  assert.equal(acknowledgementBody.attemptId, attemptId);
  assert.equal(acknowledgementBody.resultDigest, completed.result.resultDigest);
});

test("caller exposes terminal runtime errorCode and submits a fresh attempt over retryable failure", async () => {
  const capability = await capabilityFixture();
  const jobId = "job_22345678901234567890";
  const failedAttemptId = "runtime_attempt_22345678901234567890";
  const nextAttemptId = "runtime_attempt_32345678901234567890";
  const bundle = {
    schemaVersion: "azylgo.private-ai.input.v1",
    sources: [{
      documentVersionId: "docv_22345678901234567890",
      page: 1,
      sourceDigest: `sha256:${"d".repeat(64)}`,
      mediaType: "text/plain",
      text: "retry source",
    }],
  };
  let current = jobStatus({
    jobId,
    attemptId: failedAttemptId,
    manifestId: capability.manifestId,
    status: "failed",
    errorCode: "RUNTIME_RESTARTED",
  });
  let puts = 0;
  let posts = 0;
  const service = {
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === `/v1/jobs/${jobId}`) {
        return Response.json(current);
      }
      if (request.method === "PUT") {
        puts += 1;
        return Response.json({
          schemaVersion: "azylgo.private-ai.input-status.v1",
          jobId,
          inputDigest: request.headers.get("x-azylgo-input-digest"),
          staged: true,
        }, { status: 201 });
      }
      if (request.method === "POST" && url.pathname === "/v1/jobs") {
        posts += 1;
        const submitted = await request.json();
        assert.equal(submitted.attemptId, nextAttemptId);
        current = jobStatus({
          jobId,
          attemptId: nextAttemptId,
          manifestId: capability.manifestId,
          status: "processing",
        });
        return Response.json(current, { status: 202 });
      }
      throw new Error(`unexpected request ${request.method} ${url.pathname}`);
    },
  };
  await assert.rejects(submitPrivateAiJob({
    service,
    jobId,
    attemptId: failedAttemptId,
    operation: "extract-facts",
    bundle,
    idempotencyKey: `private-ai-attempt-${failedAttemptId}`,
    capability,
  }), (error) => error instanceof PrivateAiServiceError
    && error.code === "PRIVATE_AI_RUNTIME_ATTEMPT_FAILED"
    && error.runtimeErrorCode === "RUNTIME_RESTARTED"
    && error.runtimeAttemptTerminal && error.retryable);
  assert.equal(puts, 0);
  assert.equal(posts, 0);

  const pending = await submitPrivateAiJob({
    service,
    jobId,
    attemptId: nextAttemptId,
    operation: "extract-facts",
    bundle,
    idempotencyKey: `private-ai-attempt-${nextAttemptId}`,
    capability,
  });
  assert.equal(pending.state, "pending");
  assert.equal(pending.attemptId, nextAttemptId);
  assert.equal(puts, 1);
  assert.equal(posts, 1);
});

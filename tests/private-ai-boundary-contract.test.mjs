import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  PRIVATE_AI_SIGNED_REQUEST_TIMEOUT_MS,
  proxyPrivateAiRequest,
  signPrivateAiAuthenticatedRequest,
} from "../lib/infra/private-ai-gateway.ts";
import { signAuthenticatedRequest } from "../private-ai/runtime/src/request-auth.mjs";

const secretBytes = Buffer.alloc(32, 37);
const encodedSecret = secretBytes.toString("base64url");
const emptyDigest = createHash("sha256").update("").digest("hex");
const workerVersionId = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function gatewayEnv(capture, handler = async () => json({ available: true })) {
  return {
    PRIVATE_AI_MODE: "inference-only",
    PRIVATE_AI_PROVIDER: "self-hosted-eu",
    PRIVATE_AI_RUNTIME_HOST: "private-ai-origin.azylgo.pl",
    PRIVATE_AI_RUNTIME_HTTPS_PORT: "8443",
    PRIVATE_AI_VPC_TLS_MODE: "verify_full",
    PRIVATE_AI_MAX_CIPHERTEXT_BYTES: String(192_000_000),
    PRIVATE_AI_RELEASE_STATE: "production-active",
    PRIVATE_AI_PROFILE_STATE: "release-approved",
    PRIVATE_AI_SOURCE_SHA: "1".repeat(40),
    PRIVATE_AI_MANIFEST_SHA256: "2".repeat(64),
    PRIVATE_AI_BOUNDARY_SHA256: "3".repeat(64),
    PRIVATE_AI_PROFILE_SHA256: "4".repeat(64),
    PRIVATE_AI_ACTIVATION_EVIDENCE_SHA256: "5".repeat(64),
    PRIVATE_AI_RELEASE_TAG: `private-ai-${"1".repeat(40)}`,
    CF_VERSION_METADATA: {
      id: workerVersionId,
      tag: `private-ai-${"1".repeat(40)}`,
      timestamp: "2026-09-01T00:00:00.000Z",
    },
    PRIVATE_AI_TUNNEL_HMAC_SECRET: { async get() { return encodedSecret; } },
    PRIVATE_AI_RUNTIME: {
      async fetch(request, options) {
        capture.push(request);
        return await handler(request, options);
      },
    },
  };
}

function assertSigned(request, method, path, bodyDigest) {
  const fields = {
    method,
    path,
    timestamp: request.headers.get("x-azylgo-auth-timestamp"),
    nonce: request.headers.get("x-azylgo-auth-nonce"),
    bodyDigest,
  };
  assert.equal(request.headers.get("x-azylgo-auth-version"), "hmac-sha256-v1");
  assert.equal(request.headers.get("x-azylgo-body-sha256"), bodyDigest);
  assert.equal(request.headers.get("x-azylgo-signature"), signAuthenticatedRequest(secretBytes, fields));
}

test("first capability request is signed and reaches only the exact VPC binding over HTTPS 8443", async () => {
  const captured = [];
  const response = await proxyPrivateAiRequest(
    new Request("https://private-ai.internal/v1/capabilities"),
    gatewayEnv(captured),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { available: true });
  assert.equal(response.headers.get("x-azylgo-worker-version"), workerVersionId);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, "https://private-ai-origin.azylgo.pl:8443/v1/capabilities");
  assertSigned(captured[0], "GET", "/v1/capabilities", emptyDigest);
});

test("HEAD capability scales from zero with one signed GET and returns no body", async () => {
  const captured = [];
  const response = await proxyPrivateAiRequest(
    new Request("https://private-ai.internal/v1/capabilities", { method: "HEAD" }),
    gatewayEnv(captured),
  );
  assert.equal(response.status, 200);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("x-azylgo-worker-version"), workerVersionId);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, "GET");
  assertSigned(captured[0], "GET", "/v1/capabilities", emptyDigest);
});

test("capability readiness retries only binding failures and 503 with a fixed budget", async () => {
  const captured = [];
  const delays = [];
  let attempt = 0;
  const env = gatewayEnv(captured, async () => {
    attempt += 1;
    if (attempt === 1) throw new Error("offline");
    if (attempt === 2) return json({ code: "MODEL_RUNTIME_NOT_READY" }, 503);
    return json({ available: true });
  });
  const response = await proxyPrivateAiRequest(
    new Request("https://private-ai.internal/v1/capabilities"),
    env,
    async (milliseconds) => { delays.push(milliseconds); },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(delays, [250, 1_000]);
  assert.equal(captured.length, 3);
  for (const request of captured) {
    assert.equal(request.url, "https://private-ai-origin.azylgo.pl:8443/v1/capabilities");
    assertSigned(request, "GET", "/v1/capabilities", emptyDigest);
  }
});

test("a held VPC request is cancelled before the HMAC freshness window and every retry is re-signed", async () => {
  assert.equal(PRIVATE_AI_SIGNED_REQUEST_TIMEOUT_MS, 20_000);
  assert.ok(PRIVATE_AI_SIGNED_REQUEST_TIMEOUT_MS + 1_000 < 30_000);
  assert.ok((4 * PRIVATE_AI_SIGNED_REQUEST_TIMEOUT_MS) + 250 + 1_000 + 4_000 < 300_000);
  const captured = [];
  const signals = [];
  const env = gatewayEnv(captured, async (_request, options) => {
    const signal = options?.signal;
    assert.ok(signal instanceof AbortSignal);
    signals.push(signal);
    await new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    return json({ available: true });
  });
  await assert.rejects(
    proxyPrivateAiRequest(
      new Request("https://private-ai.internal/v1/capabilities"),
      env,
      async () => {},
      5,
    ),
    (error) => error?.code === "PRIVATE_AI_RUNTIME_UNAVAILABLE" && error?.status === 503,
  );
  assert.equal(captured.length, 4);
  assert.equal(signals.length, 4);
  assert.ok(signals.every((signal) => signal.aborted));
  assert.equal(new Set(captured.map((request) => request.headers.get("x-azylgo-auth-nonce"))).size, 4);
  for (const request of captured) assertSigned(request, "GET", "/v1/capabilities", emptyDigest);
});

test("exhausted capability 503 never consumes or submits dossier bytes", async () => {
  const captured = [];
  const delays = [];
  const request = new Request("https://private-ai.internal/v1/jobs", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ schemaVersion: "azylgo.private-ai.job.v1" }),
  });
  const response = await proxyPrivateAiRequest(
    request,
    gatewayEnv(captured, async () => json({ code: "MODEL_RUNTIME_NOT_READY" }, 503)),
    async (milliseconds) => { delays.push(milliseconds); },
  );
  assert.equal(response.status, 503);
  assert.deepEqual(delays, [250, 1_000, 4_000]);
  assert.equal(captured.length, 4);
  assert.ok(captured.every((outbound) => outbound.method === "GET"
    && new URL(outbound.url).pathname === "/v1/capabilities"));
  assert.equal(request.bodyUsed, false);
});

test("release identity fails closed before secret access or VPC access", async () => {
  const captured = [];
  let secretReads = 0;
  const env = gatewayEnv(captured);
  env.PRIVATE_AI_RELEASE_STATE = "candidate-disabled";
  env.PRIVATE_AI_TUNNEL_HMAC_SECRET = {
    async get() {
      secretReads += 1;
      return encodedSecret;
    },
  };
  await assert.rejects(
    proxyPrivateAiRequest(new Request("https://private-ai.internal/v1/capabilities"), env),
    (error) => error?.code === "PRIVATE_AI_GATEWAY_MISCONFIGURED" && error?.status === 503,
  );
  assert.equal(secretReads, 0);
  assert.equal(captured.length, 0);
});

test("release identity fails closed when runtime version metadata does not match the source tag", async () => {
  const captured = [];
  let secretReads = 0;
  const env = gatewayEnv(captured);
  env.CF_VERSION_METADATA = { ...env.CF_VERSION_METADATA, tag: "private-ai-foreign" };
  env.PRIVATE_AI_TUNNEL_HMAC_SECRET = {
    async get() {
      secretReads += 1;
      return encodedSecret;
    },
  };
  await assert.rejects(
    proxyPrivateAiRequest(new Request("https://private-ai.internal/v1/capabilities"), env),
    (error) => error?.code === "PRIVATE_AI_GATEWAY_MISCONFIGURED" && error?.status === 503,
  );
  assert.equal(secretReads, 0);
  assert.equal(captured.length, 0);
});

test("release identity accepts Cloudflare UUIDv7 and rejects UUIDv8 or malformed version IDs", async () => {
  const accepted = [];
  const response = await proxyPrivateAiRequest(
    new Request("https://private-ai.internal/v1/capabilities"),
    gatewayEnv(accepted),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-azylgo-worker-version"), workerVersionId);
  for (const rejectedId of [
    "aaaaaaaa-aaaa-8aaa-8aaa-aaaaaaaaaaaa",
    "invalid-version-id",
  ]) {
    const captured = [];
    let secretReads = 0;
    const env = gatewayEnv(captured);
    env.CF_VERSION_METADATA = { ...env.CF_VERSION_METADATA, id: rejectedId };
    env.PRIVATE_AI_TUNNEL_HMAC_SECRET = {
      async get() {
        secretReads += 1;
        return encodedSecret;
      },
    };
    await assert.rejects(
      proxyPrivateAiRequest(new Request("https://private-ai.internal/v1/capabilities"), env),
      (error) => error?.code === "PRIVATE_AI_GATEWAY_MISCONFIGURED" && error?.status === 503,
    );
    assert.equal(secretReads, 0);
    assert.equal(captured.length, 0);
  }
});

test("dossier submission starts only after the signed capability response is ready", async () => {
  const captured = [];
  const events = [];
  const payload = JSON.stringify({ schemaVersion: "azylgo.private-ai.job.v1" });
  const request = new Request("https://private-ai.internal/v1/jobs", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: payload,
  });
  const env = gatewayEnv(captured, async (outbound) => {
    const path = new URL(outbound.url).pathname;
    events.push(path);
    if (path === "/v1/capabilities") {
      assert.equal(request.bodyUsed, false);
      return json({ available: true });
    }
    assert.equal(await outbound.text(), payload);
    return json({ accepted: true });
  });
  const response = await proxyPrivateAiRequest(request, env);
  assert.equal(response.status, 200);
  assert.deepEqual(events, ["/v1/capabilities", "/v1/jobs"]);
  assertSigned(captured[0], "GET", "/v1/capabilities", emptyDigest);
});

test("sealed ciphertext is streamed only after capability readiness", async () => {
  const captured = [];
  const ciphertext = new TextEncoder().encode("sealed-ciphertext-only");
  const ciphertextDigest = createHash("sha256").update(ciphertext).digest("hex");
  const jobId = "job_12345678901234567890";
  await proxyPrivateAiRequest(new Request(
    "https://private-ai.internal/v1/job-inputs/" + jobId,
    {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        "x-azylgo-ciphertext-sha256": ciphertextDigest,
        "x-azylgo-schema": "azylgo.private-ai.sealed-input.v1",
        "x-azylgo-job-id": jobId,
      },
      body: ciphertext,
    },
  ), gatewayEnv(captured));
  assert.equal(captured.length, 2);
  assert.equal(new URL(captured[0].url).pathname, "/v1/capabilities");
  const outbound = captured[1];
  assert.equal(new URL(outbound.url).pathname, "/v1/job-inputs/" + jobId);
  assert.deepEqual(new Uint8Array(await outbound.arrayBuffer()), ciphertext);
  assert.equal(outbound.headers.get("x-azylgo-body-sha256"), ciphertextDigest);
  assert.equal(outbound.headers.get("x-azylgo-ciphertext-sha256"), null);
});

test("existing job routes stay reachable while model capability readiness is unavailable", async () => {
  const jobId = "job_12345678901234567890";
  const cases = [
    {
      request: new Request(`https://private-ai.internal/v1/jobs/${jobId}`),
      path: `/v1/jobs/${jobId}`,
    },
    {
      request: new Request(`https://private-ai.internal/v1/jobs/${jobId}/result`),
      path: `/v1/jobs/${jobId}/result`,
    },
    {
      request: new Request(`https://private-ai.internal/v1/jobs/${jobId}/result-ack`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ resultDigest: "sha256:" + "a".repeat(64) }),
      }),
      path: `/v1/jobs/${jobId}/result-ack`,
    },
  ];

  for (const current of cases) {
    const captured = [];
    const response = await proxyPrivateAiRequest(
      current.request,
      gatewayEnv(captured, async (outbound) => {
        const path = new URL(outbound.url).pathname;
        if (path === "/v1/capabilities") return json({ code: "MODEL_RUNTIME_NOT_READY" }, 503);
        return json({ reachable: true });
      }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { reachable: true });
    assert.equal(captured.length, 1);
    assert.equal(new URL(captured[0].url).pathname, current.path);
  }
});

test("malformed requests are rejected before any VPC access", async () => {
  const captured = [];
  const env = gatewayEnv(captured);
  await assert.rejects(
    proxyPrivateAiRequest(new Request("https://private-ai.internal/v1/capabilities?probe=1"), env),
    /NOT_FOUND/,
  );
  await assert.rejects(
    proxyPrivateAiRequest(new Request("https://private-ai.internal/v1/other"), env),
    /NOT_FOUND/,
  );
  assert.equal(captured.length, 0);
});

test("Workers HMAC signing exactly matches the private runtime verifier", async () => {
  const fields = {
    method: "POST",
    path: "/v1/jobs",
    timestamp: "1788170400",
    nonce: "0123456789abcdef0123456789abcdef",
    bodyDigest: "a".repeat(64),
  };
  assert.equal(
    await signPrivateAiAuthenticatedRequest({ encodedSecret, ...fields }),
    signAuthenticatedRequest(secretBytes, fields),
  );
});

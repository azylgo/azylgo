import assert from "node:assert/strict";
import test from "node:test";

import {
  PRODUCTION_HEALTH_URL,
  captureProductionRollbackBaseline,
  probeProductionBuildIdentity,
  verifyProductionRollbackIdentity,
} from "../scripts/verify-production-rollback-identity.mjs";

const previousBuildSha = "a".repeat(40);
const newBuildSha = "b".repeat(40);

function exactHealthResponse(buildSha = previousBuildSha, bodyPatch = {}, headerBuildSha = buildSha) {
  return new Response(JSON.stringify({
    status: "ok",
    service: "azylgo",
    release: "v1.27",
    buildSha,
    ...bodyPatch,
  }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-azylgo-build-sha": headerBuildSha,
    },
  });
}

test("captures the exact active apex build before deployment without cookies or response content", async () => {
  let request;
  const evidence = await captureProductionRollbackBaseline({
    previousWorkerVersionPresent: true,
    newBuildSha,
    attempts: 1,
    delayMs: 0,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return exactHealthResponse();
    },
  });

  assert.equal(request.url, PRODUCTION_HEALTH_URL);
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.redirect, "error");
  assert.equal(request.init.headers.cookie, undefined);
  assert.deepEqual(evidence, {
    schemaVersion: 1,
    kind: "azylgo-production-rollback-baseline",
    hostname: "azylgo.pl",
    path: "/healthz",
    state: "captured",
    previousWorkerVersionPresent: true,
    buildSha: previousBuildSha,
    previousRelease: "v1.27",
    newBuildSha,
    safetyBoundary: {
      method: "GET",
      redirectsFollowed: false,
      cookiesSent: false,
      responseBodyRecorded: false,
      secretsOrPiiRecorded: false,
    },
  });
});

test("allows initial apex absence only when deployment history is also empty", async () => {
  const initial = await captureProductionRollbackBaseline({
    previousWorkerVersionPresent: false,
    newBuildSha,
    attempts: 1,
    delayMs: 0,
    fetchImpl: async () => new Response(null, { status: 404 }),
  });
  assert.equal(initial.state, "initial-absence");
  assert.equal(initial.buildSha, null);
  assert.equal(initial.previousWorkerVersionPresent, false);

  await assert.rejects(
    captureProductionRollbackBaseline({
      previousWorkerVersionPresent: true,
      newBuildSha,
      attempts: 1,
      delayMs: 0,
      fetchImpl: async () => new Response(null, { status: 404 }),
    }),
    /returned HTTP 404/,
  );
  await assert.rejects(
    captureProductionRollbackBaseline({
      previousWorkerVersionPresent: false,
      newBuildSha,
      attempts: 1,
      delayMs: 0,
      fetchImpl: async () => exactHealthResponse(),
    }),
    /active build while Worker deployment history is empty/,
  );
});

test("rollback passes only when the apex restores the exact previous build and not the new build", async () => {
  const evidence = await verifyProductionRollbackIdentity({
    previousBuildSha,
    newBuildSha,
    attempts: 1,
    delayMs: 0,
    fetchImpl: async () => exactHealthResponse(previousBuildSha),
  });
  assert.equal(evidence.result, "pass");
  assert.equal(evidence.restoredBuildSha, previousBuildSha);
  assert.equal(evidence.restoredRelease, "v1.27");
  assert.equal(evidence.previousBuildSha, previousBuildSha);
  assert.equal(evidence.rejectedBuildSha, newBuildSha);
  assert.equal(evidence.safetyBoundary.responseBodyRecorded, false);
  assert.equal(evidence.safetyBoundary.secretsOrPiiRecorded, false);

  await assert.rejects(
    verifyProductionRollbackIdentity({
      previousBuildSha,
      newBuildSha,
      attempts: 1,
      delayMs: 0,
      fetchImpl: async () => exactHealthResponse(newBuildSha),
    }),
    /did not restore the exact previous build SHA/,
  );
});

test("rollback rejects a baseline equal to the new build before making a request", async () => {
  let requested = false;
  await assert.rejects(
    verifyProductionRollbackIdentity({
      previousBuildSha: newBuildSha,
      newBuildSha,
      attempts: 1,
      delayMs: 0,
      fetchImpl: async () => {
        requested = true;
        return exactHealthResponse(newBuildSha);
      },
    }),
    /must differ from the new build SHA/,
  );
  assert.equal(requested, false);
});

test("health identity probe rejects redirects, non-exact payloads, header mismatch and oversized bodies", async () => {
  const cases = [
    {
      response: new Response(null, { status: 302, headers: { location: "https://example.org" } }),
      error: /HTTP 302/,
    },
    {
      response: exactHealthResponse(previousBuildSha, { extra: true }),
      error: /payload shape is invalid/,
    },
    {
      response: exactHealthResponse(previousBuildSha, {}, newBuildSha),
      error: /build SHA header is invalid/,
    },
    {
      response: new Response("x".repeat(65 * 1024), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-azylgo-build-sha": previousBuildSha,
        },
      }),
      error: /safe size limit/,
    },
  ];

  for (const item of cases) {
    await assert.rejects(
      probeProductionBuildIdentity({
        attempts: 1,
        delayMs: 0,
        fetchImpl: async () => item.response,
      }),
      item.error,
    );
  }
});

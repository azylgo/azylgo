import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("legal-core route derives identity from the server session and has no client profile selector", async () => {
  const route = await readFile(new URL("../app/api/portal/v122/legal-core/route.ts", import.meta.url), "utf8");
  assert.match(route, /getPortalUser\(\)/);
  assert.match(route, /sameOrigin\(request\)/);
  assert.match(route, /MAX_REQUEST_BYTES = 16_000/);
  assert.doesNotMatch(route, /payload\.profileId|body\.profileId|x-user-id/i);
});

test("unauthenticated and cross-origin legal-map requests never touch D1", async () => {
  globalThis.__AZYLGO_TEST_ENV__ = { AZYLGO_V118_ENABLED: "true" };
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("v122-legal-core-auth", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  let touchedDatabase = false;
  const database = {
    prepare() {
      touchedDatabase = true;
      throw new Error("D1 must not be touched before authentication");
    },
  };
  const assets = { fetch: async () => new Response("Not found", { status: 404 }) };

  const unauthenticated = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/v122/legal-core"),
    { ASSETS: assets, DB: database, AZYLGO_V118_ENABLED: "true" },
    ctx,
  );
  assert.equal(unauthenticated.status, 401);
  assert.equal(touchedDatabase, false);

  const crossOrigin = await worker.fetch(new Request("https://app.azylgo.pl/api/portal/v122/legal-core", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify({
      action: "save",
      answers: {
        returnDecisionStatus: "unknown",
        returnDecisionFinality: "not_applicable",
        detentionLastOrderDate: "",
        detentionOrderFinality: "not_applicable",
      },
    }),
  }), { ASSETS: assets, DB: database, AZYLGO_V118_ENABLED: "true" }, ctx);
  assert.equal(crossOrigin.status, 403);
  assert.equal(touchedDatabase, false);
  delete globalThis.__AZYLGO_TEST_ENV__;
});

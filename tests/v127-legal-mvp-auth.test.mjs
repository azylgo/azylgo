import assert from "node:assert/strict";
import test from "node:test";

test("unauthenticated and cross-origin v1.27 requests stop before D1", async () => {
  globalThis.__AZYLGO_TEST_ENV__ = { AZYLGO_V118_ENABLED: "true" };
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("v127-auth", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  let touchedDatabase = false;
  const database = {
    prepare() {
      touchedDatabase = true;
      throw new Error("D1 must not be touched before authentication");
    },
  };
  const runtime = {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
    DB: database,
    AZYLGO_V118_ENABLED: "true",
  };

  const unauthenticated = await worker.fetch(
    new Request("https://app.azylgo.pl/api/portal/v127"),
    runtime,
    ctx,
  );
  assert.equal(unauthenticated.status, 401);
  assert.equal(touchedDatabase, false);

  const crossOrigin = await worker.fetch(new Request("https://app.azylgo.pl/api/portal/v127", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify({ action: "save_address_draft", fields: {} }),
  }), runtime, ctx);
  assert.equal(crossOrigin.status, 403);
  assert.equal(touchedDatabase, false);
  delete globalThis.__AZYLGO_TEST_ENV__;
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  createCloudflareR2ObjectRestClient,
  encodeCloudflareR2ObjectKey,
} from "../scripts/cloudflare-r2-object-rest.mjs";

const environment = {
  CLOUDFLARE_ACCOUNT_ID: "1".repeat(32),
  CLOUDFLARE_API_TOKEN: "selected-production-token-value",
  CLOUDFLARE_R2_BUCKET_NAME: "azylgo-documents",
  CLOUDFLARE_R2_JURISDICTION: "eu",
};

test("R2 REST object paths preserve slashes and encode other reserved characters", () => {
  assert.equal(
    encodeCloudflareR2ObjectKey("internal/release smoke/#probe.json"),
    "internal/release%20smoke/%23probe.json",
  );
  assert.throws(() => encodeCloudflareR2ObjectKey("/outside"), /object key is invalid/);
  assert.throws(() => encodeCloudflareR2ObjectKey("bad\nkey"), /object key is invalid/);
});

test("R2 REST client performs bounded put, get, delete and prefix list without exposing its token", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, init });
    assert.equal(init.headers.authorization, `Bearer ${environment.CLOUDFLARE_API_TOKEN}`);
    assert.equal(init.headers["cf-r2-jurisdiction"], "eu");
    if (url.searchParams.has("prefix")) {
      return new Response(JSON.stringify({
        success: true,
        result: [{ key: "internal/release-smoke-preflight/v1/probe.json" }],
        result_info: { is_truncated: false },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (init.method === "GET") return new Response("probe", { status: 200, headers: { "content-length": "5" } });
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };
  const client = createCloudflareR2ObjectRestClient(environment, fetchImpl);
  const key = "internal/release-smoke-preflight/v1/probe.json";
  await client.put(key, Buffer.from("probe"));
  assert.equal((await client.get(key, { maxBytes: 16 })).toString("utf8"), "probe");
  await client.delete(key);
  assert.deepEqual(await client.list("internal/release-smoke-preflight/v1/"), [key]);
  assert.equal(requests.length, 4);
  assert.ok(requests.every(({ url }) => !url.pathname.includes("%2F")));
});

test("R2 REST client treats 404 as absence and keeps provider response bodies private", async () => {
  const missing = createCloudflareR2ObjectRestClient(environment, async () => new Response(null, { status: 404 }));
  assert.equal(await missing.get("safe/missing.json", { maxBytes: 16 }), null);
  await missing.delete("safe/missing.json");

  const denied = createCloudflareR2ObjectRestClient(environment, async () => new Response("provider-secret-detail", { status: 403 }));
  await assert.rejects(
    denied.get("safe/denied.json", { maxBytes: 16 }),
    (error) => /status 403/.test(error.message)
      && !error.message.includes("provider-secret-detail")
      && !error.message.includes(environment.CLOUDFLARE_API_TOKEN),
  );
});

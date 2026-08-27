import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  REQUIRED_PROBE_NAMES,
  selectCloudflareDeployCredential,
} from "../scripts/select-cloudflare-deploy-credential.mjs";

const accountId = "1".repeat(32);
const zoneId = "2".repeat(32);
const databaseId = "8461e55b-993f-4800-b973-d34a3bf7979e";

function response(result, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, result }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successfulProbeResult(url) {
  if (url.pathname.endsWith("/zones")) {
    return [{ id: zoneId, name: "azylgo.pl", status: "active" }];
  }
  if (url.pathname.endsWith("/dns_records")) return [];
  if (url.pathname.endsWith("/email/sending/subdomains")) return [];
  if (url.pathname.endsWith("/settings")) return { bindings: [] };
  if (url.pathname.endsWith("/secrets")) return [];
  if (url.pathname.endsWith("/workers/domains")) return [];
  if (url.pathname.endsWith(`/d1/database/${databaseId}`)) {
    return { uuid: databaseId, name: "azylgo-portal" };
  }
  throw new Error(`Unexpected capability probe: ${url}`);
}

function selectionOptions(candidates, fetchImpl) {
  return {
    candidates,
    accountId,
    databaseId,
    databaseName: "azylgo-portal",
    workerName: "azylgo",
    zoneName: "azylgo.pl",
    fetchImpl,
  };
}

test("credential selection prefers admin only after every read-only capability probe passes", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    requests.push({
      authorization: init.headers.authorization,
      method: init.method,
      body: init.body,
      pathname: url.pathname,
    });
    return response(successfulProbeResult(url));
  };
  const selected = await selectCloudflareDeployCredential(selectionOptions([
    { name: "admin", token: "admin-secret-value" },
    { name: "primary", token: "primary-secret-value" },
  ], fetchImpl));

  assert.equal(selected.candidateName, "admin");
  assert.equal(selected.token, "admin-secret-value");
  assert.equal(selected.zoneId, zoneId);
  assert.deepEqual(selected.probes, REQUIRED_PROBE_NAMES);
  assert.equal(requests.length, REQUIRED_PROBE_NAMES.length);
  assert.ok(requests.every((request) => request.authorization === "Bearer admin-secret-value"));
  assert.ok(requests.every((request) => request.method === "GET" && request.body === undefined));
});

test("credential selection falls back after an incomplete candidate without probing later candidates unnecessarily", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const authorization = init.headers.authorization;
    requests.push({ authorization, pathname: url.pathname, method: init.method });
    if (authorization === "Bearer admin-lacks-worker-secret-read" && url.pathname.endsWith("/secrets")) {
      return response(null, 403);
    }
    return response(successfulProbeResult(url));
  };
  const selected = await selectCloudflareDeployCredential(selectionOptions([
    { name: "admin", token: "admin-lacks-worker-secret-read" },
    { name: "primary", token: "primary-complete-token" },
    { name: "legacy", token: "legacy-unused-token" },
  ], fetchImpl));

  assert.equal(selected.candidateName, "primary");
  assert.equal(selected.token, "primary-complete-token");
  assert.ok(requests.some((request) => (
    request.authorization === "Bearer admin-lacks-worker-secret-read"
    && request.pathname.endsWith("/secrets")
  )));
  assert.equal(
    requests.filter((request) => request.authorization === "Bearer primary-complete-token").length,
    REQUIRED_PROBE_NAMES.length,
  );
  assert.equal(requests.some((request) => request.authorization === "Bearer legacy-unused-token"), false);
  assert.ok(requests.every((request) => request.method === "GET"));
});

test("credential selection fails closed and never exposes rejected token values", async () => {
  const rejected = ["admin-sensitive-token", "primary-sensitive-token"];
  const fetchImpl = async () => response(null, 403);
  await assert.rejects(
    selectCloudflareDeployCredential(selectionOptions([
      { name: "admin", token: rejected[0] },
      { name: "primary", token: rejected[1] },
    ], fetchImpl)),
    (error) => {
      assert.match(error.message, /No Cloudflare credential passed every required read-only capability probe/);
      for (const token of rejected) assert.doesNotMatch(error.message, new RegExp(token));
      return true;
    },
  );
});

test("production workflow probes one complete credential before any Email Sending or D1 mutation", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const selector = workflow.indexOf("node scripts/select-cloudflare-deploy-credential.mjs");
  const emailMutation = workflow.indexOf("node scripts/ensure-cloudflare-email-sending.mjs");
  const d1Mutation = workflow.indexOf("wrangler d1 migrations apply");
  assert.ok(selector >= 0 && selector < emailMutation && emailMutation < d1Mutation);
  assert.ok(workflow.indexOf("node scripts/select-cloudflare-deploy-credential.mjs", selector + 1) > d1Mutation);
  assert.doesNotMatch(workflow, /token="\$\{PRIMARY_TOKEN:-\}"|first present/i);
  assert.match(workflow, /ADMIN_TOKEN: \$\{\{ secrets\.CLOUDFLARE_ADMIN_API_TOKEN \}\}/);
});

test("selector source contains all minimum probes and writes the token only to GitHub environment", async () => {
  const source = await readFile(
    new URL("../scripts/select-cloudflare-deploy-credential.mjs", import.meta.url),
    "utf8",
  );
  for (const fragment of [
    "/zones?",
    "/dns_records?",
    "/email/sending/subdomains",
    "/settings",
    "/secrets",
    "/workers/domains?",
    "/d1/database/",
  ]) {
    assert.match(source, new RegExp(fragment.replace(/[/?]/g, "\\$&")));
  }
  assert.match(source, /appendFile\(githubEnv/);
  assert.match(source, /GitHub masks every secrets\.\* value/);
  assert.doesNotMatch(source, /console\.(?:log|error)\([^\n]*selected\.token/);
});

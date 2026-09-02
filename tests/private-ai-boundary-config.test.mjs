import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const configUrl = new URL("../infra/cloudflare/private-ai.wrangler.jsonc", import.meta.url);

test("private AI Worker template is route-free, inference-only, and binds one exact VPC service", async () => {
  const config = JSON.parse(await readFile(configUrl, "utf8"));
  assert.equal(config.name, "azylgo-private-ai-eu");
  assert.equal(config.main, "../../worker/model-eval-entry.ts");
  assert.equal(config.compatibility_date, "2026-09-01");
  assert.deepEqual(config.compatibility_flags, ["nodejs_compat"]);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.vpc_services, [
    { binding: "PRIVATE_AI_RUNTIME", service_id: "__PRIVATE_AI_VPC_SERVICE_ID__" },
  ]);
  assert.deepEqual(config.secrets_store_secrets, [{
    binding: "PRIVATE_AI_TUNNEL_HMAC_SECRET",
    store_id: "__SECRETS_STORE_ID__",
    secret_name: "azylgo-private-ai-tunnel-hmac",
  }]);
  assert.equal(config.vars.PRIVATE_AI_RUNTIME_HOST, "private-ai-origin.azylgo.pl");
  assert.equal(config.vars.PRIVATE_AI_RUNTIME_HTTPS_PORT, "8443");
  assert.equal(config.vars.PRIVATE_AI_VPC_TLS_MODE, "verify_full");
  assert.equal(config.vars.PRIVATE_AI_RELEASE_STATE, "__PRIVATE_AI_RELEASE_STATE__");
  assert.equal(config.vars.PRIVATE_AI_RELEASE_TAG, "__PRIVATE_AI_RELEASE_TAG__");
  assert.deepEqual(config.version_metadata, { binding: "CF_VERSION_METADATA" });
  assert.equal(config.observability.enabled, true);
  for (const key of [
    "ai", "assets", "containers", "d1_databases", "durable_objects", "hyperdrive", "images",
    "queues", "r2_buckets", "routes", "services", "triggers", "workflows",
  ]) {
    assert.equal(key in config, false, key);
  }
});

test("gateway has no public fallback and never logs request bodies or HMAC values", async () => {
  const [gateway, entry] = await Promise.all([
    readFile(new URL("../lib/infra/private-ai-gateway.ts", import.meta.url), "utf8"),
    readFile(new URL("../worker/model-eval-entry.ts", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(gateway, /globalThis\.fetch|api\.cloudflare\.com|run\.app|workers\.dev/i);
  assert.match(gateway, /input\.env\.PRIVATE_AI_RUNTIME\.fetch/);
  assert.match(gateway, /https:\/\/\$\{input\.host\}:\$\{input\.port\}/);
  assert.match(gateway, /PRIVATE_AI_VPC_TLS_MODE !== "verify_full"/);
  assert.doesNotMatch(gateway + entry, /console\.(?:log|info|warn|error)|JSON\.stringify\(request|JSON\.stringify\(input\.body/);
});

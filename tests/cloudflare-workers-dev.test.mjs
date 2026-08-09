import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("real-data production cannot publish workers.dev or preview URLs", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes, [
    { pattern: "azylgo.pl", custom_domain: true },
    { pattern: "app.azylgo.pl", custom_domain: true },
    { pattern: "admin.azylgo.pl", custom_domain: true },
  ]);

  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(workflow, /ensure-cloudflare-workers-dev|\.workers\.dev/i);
  assert.match(workflow, /workers_dev = false/);
  assert.match(workflow, /preview_urls = false/);
});

test("post-deploy audit requires both Worker subdomain switches to be disabled", async () => {
  const verifier = await readFile(
    new URL("../scripts/verify-intake-production-gates.mjs", import.meta.url),
    "utf8",
  );
  assert.match(verifier, /settings\?\.enabled !== false/);
  assert.match(verifier, /settings\?\.previews_enabled !== false/);
  assert.match(verifier, /workers\.dev and Worker preview URLs must both be disabled/);
});

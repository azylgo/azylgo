import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { verifyLifeToLawBaseline } from "../scripts/verify-life-to-law-production-baseline.mjs";

test("real-data production cannot publish workers.dev or preview URLs", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes, [
    { pattern: "azylgo.pl", custom_domain: true },
  ]);

  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(workflow, /ensure-cloudflare-workers-dev|\.workers\.dev/i);
  assert.match(workflow, /workers_dev = false/);
  assert.match(workflow, /preview_urls = false/);
});

test("canonical release gate rejects either public Worker subdomain switch", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.throws(
    () => verifyLifeToLawBaseline({ ...config, workers_dev: true }, { sourceConfig: true }),
    /workers\.dev and preview URLs must be disabled/,
  );
  assert.throws(
    () => verifyLifeToLawBaseline({ ...config, preview_urls: true }, { sourceConfig: true }),
    /workers\.dev and preview URLs must be disabled/,
  );
});

test("runtime CSP allows only an exact R2 endpoint and never a wildcard", async () => {
  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(worker, /R2_ACCOUNT_ID_PATTERN = \/\^\[a-f0-9\]\{32\}\$\/i/);
  assert.match(worker, /intakeR2Jurisdiction: unknown = "eu"/);
  assert.match(worker, /jurisdiction === "eu" \|\| jurisdiction === "default"/);
  assert.match(worker, /const regionalLabel = jurisdiction === "eu" \? "\.eu" : ""/);
  assert.match(worker, /https:\/\/\$\{accountId\}\$\{regionalLabel\}\.r2\.cloudflarestorage\.com/);
  assert.match(worker, /contentSecurityPolicy\(env\.INTAKE_R2_ACCOUNT_ID, env\.INTAKE_R2_JURISDICTION\)/);
  assert.doesNotMatch(worker, /connect-src[^\n]*\*/);
});

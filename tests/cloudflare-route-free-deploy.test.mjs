import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  createRouteFreeWorkerConfig,
  prepareRouteFreeWorkerConfig,
} from "../scripts/prepare-cloudflare-route-free-config.mjs";

const workflowUrl = new URL(
  "../.github/workflows/deploy-cloudflare-production.yml",
  import.meta.url,
);

function canonicalConfig() {
  return {
    $schema: "../../node_modules/wrangler/config-schema.json",
    name: "azylgo",
    main: "index.js",
    compatibility_date: "2026-08-29",
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: "azylgo.pl", custom_domain: true }],
    vars: {
      AZYLGO_BUILD_SHA: "a".repeat(40),
      AZYLGO_V118_ENABLED: "true",
    },
    d1_databases: [{
      binding: "DB",
      database_name: "azylgo-prod-eu",
      database_id: "1".repeat(32),
    }],
    r2_buckets: [{
      binding: "BUCKET",
      bucket_name: "azylgo-prod-eu",
      jurisdiction: "eu",
    }],
  };
}

function without(object, key) {
  const copy = structuredClone(object);
  delete copy[key];
  return copy;
}

function extractNamedWorkflowStep(workflow, name) {
  const normalized = workflow.replace(/\r\n?/g, "\n");
  const marker = `      - name: ${name}\n`;
  assert.equal(normalized.split(marker).length - 1, 1, `expected one step named ${name}`);
  const start = normalized.indexOf(marker);
  const nextStep = normalized.indexOf("\n      - name: ", start + marker.length);
  const nextJob = normalized.indexOf("\n  cutover_aliases:", start + marker.length);
  const boundaries = [nextStep, nextJob].filter((value) => value >= 0);
  return normalized.slice(start, boundaries.length ? Math.min(...boundaries) : undefined);
}

test("route-free Worker config removes only the exact canonical apex route", () => {
  const canonical = canonicalConfig();
  const original = structuredClone(canonical);
  const routeFree = createRouteFreeWorkerConfig(canonical);
  const expected = without(canonical, "routes");

  assert.deepEqual(canonical, original, "the canonical D1 and release config must stay untouched");
  assert.deepEqual(routeFree, expected);
  assert.notEqual(routeFree, canonical);
  assert.equal(Object.hasOwn(routeFree, "route"), false);
  assert.equal(Object.hasOwn(routeFree, "routes"), false);
  assert.equal(routeFree.workers_dev, false);
  assert.equal(routeFree.preview_urls, false);
});

test("route-free transform rejects every non-canonical routing shape", () => {
  const exact = canonicalConfig();
  const cases = [
    ["null config", null],
    ["array config", []],
    ["missing workers_dev", without(exact, "workers_dev")],
    ["enabled workers_dev", { ...exact, workers_dev: true }],
    ["missing preview_urls", without(exact, "preview_urls")],
    ["enabled preview URLs", { ...exact, preview_urls: true }],
    ["singular route collision", {
      ...exact,
      route: { pattern: "azylgo.pl", custom_domain: true },
    }],
    ["missing routes", without(exact, "routes")],
    ["non-array routes", { ...exact, routes: {} }],
    ["empty routes", { ...exact, routes: [] }],
    ["multiple routes", {
      ...exact,
      routes: [
        { pattern: "azylgo.pl", custom_domain: true },
        { pattern: "app.azylgo.pl", custom_domain: true },
      ],
    }],
    ["wrong apex", {
      ...exact,
      routes: [{ pattern: "app.azylgo.pl", custom_domain: true }],
    }],
    ["non-custom-domain route", {
      ...exact,
      routes: [{ pattern: "azylgo.pl", custom_domain: false }],
    }],
    ["string custom-domain flag", {
      ...exact,
      routes: [{ pattern: "azylgo.pl", custom_domain: "true" }],
    }],
    ["extra route field", {
      ...exact,
      routes: [{ pattern: "azylgo.pl", custom_domain: true, zone_name: "azylgo.pl" }],
    }],
  ];

  for (const [label, config] of cases) {
    assert.throws(() => createRouteFreeWorkerConfig(config), undefined, label);
  }
});

test("route-free config publication is same-directory, atomic and exclusive", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-route-free-config-"));
  const otherDirectory = join(directory, "other");
  const inputPath = join(directory, "wrangler.json");
  const outputPath = join(directory, "wrangler-deploy.json");
  try {
    await mkdir(otherDirectory);
    await writeFile(inputPath, JSON.stringify(canonicalConfig()), "utf8");

    await assert.rejects(
      prepareRouteFreeWorkerConfig(inputPath, inputPath),
      /must be distinct/,
    );
    await assert.rejects(
      prepareRouteFreeWorkerConfig(inputPath, join(otherDirectory, "wrangler-deploy.json")),
      /must be in the canonical Wrangler config directory/,
    );

    const attempts = await Promise.allSettled([
      prepareRouteFreeWorkerConfig(inputPath, outputPath),
      prepareRouteFreeWorkerConfig(inputPath, outputPath),
    ]);
    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
    const rejected = attempts.find(({ status }) => status === "rejected");
    assert.equal(rejected?.reason?.code, "EEXIST");

    const deployed = JSON.parse(await readFile(outputPath, "utf8"));
    assert.deepEqual(deployed, without(canonicalConfig(), "routes"));
    assert.equal(Object.hasOwn(deployed, "route"), false);
    assert.equal(Object.hasOwn(deployed, "routes"), false);
    assert.deepEqual(
      (await readdir(directory)).filter((name) => name.endsWith(".tmp")),
      [],
    );
    if (process.platform !== "win32") {
      assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
    }

    const original = await readFile(outputPath, "utf8");
    await assert.rejects(
      prepareRouteFreeWorkerConfig(inputPath, outputPath),
      (error) => error?.code === "EEXIST",
    );
    assert.equal(await readFile(outputPath, "utf8"), original);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("production workflow isolates route-free Worker upload from canonical D1 config", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const bindings = workflow.indexOf("Prepare exact production bindings");
  const routeFree = workflow.indexOf("Prepare the route-free Worker upload config");
  const dryRun = workflow.indexOf("Verify strict Wrangler production dry run");
  const d1Preflight = workflow.indexOf("Capture D1 Time Travel bookmark and pending migrations");
  const migrations = workflow.indexOf("Apply reviewed additive D1 migrations");
  const deploy = workflow.indexOf("Deploy Worker with complete v1 bindings");

  assert.ok(
    bindings >= 0
      && routeFree > bindings
      && dryRun > routeFree
      && d1Preflight > dryRun
      && migrations > d1Preflight
      && deploy > migrations,
  );

  const routeFreeStep = extractNamedWorkflowStep(
    workflow,
    "Prepare the route-free Worker upload config",
  );
  assert.match(
    routeFreeStep,
    /run none --[\s\\]+node scripts\/prepare-cloudflare-route-free-config\.mjs[\s\\]+dist\/server\/wrangler\.json[\s\\]+dist\/server\/wrangler-deploy\.json/,
  );
  assert.doesNotMatch(routeFreeStep, /run zone --|run deploy --/);
  assert.doesNotMatch(workflow, /--preserve-config-routes/);

  const dryRunStep = extractNamedWorkflowStep(
    workflow,
    "Verify strict Wrangler production dry run",
  );
  assert.match(
    dryRunStep,
    /wrangler deploy --config dist\/server\/wrangler-deploy\.json --dry-run --strict/,
  );
  assert.doesNotMatch(dryRunStep, /--config dist\/server\/wrangler\.json/);

  const deployStep = extractNamedWorkflowStep(
    workflow,
    "Deploy Worker with complete v1 bindings",
  );
  assert.match(
    deployStep,
    /npx --no-install wrangler deploy \\\n+\s+--config dist\/server\/wrangler-deploy\.json \\/,
  );
  assert.doesNotMatch(
    deployStep,
    /npx --no-install wrangler deploy \\\n+\s+--config dist\/server\/wrangler\.json \\/,
  );

  const d1PreflightStep = extractNamedWorkflowStep(
    workflow,
    "Capture D1 Time Travel bookmark and pending migrations",
  );
  assert.equal(
    d1PreflightStep.match(/--config dist\/server\/wrangler\.json/g)?.length,
    2,
  );
  assert.doesNotMatch(d1PreflightStep, /wrangler-deploy\.json/);

  const migrationStep = extractNamedWorkflowStep(
    workflow,
    "Apply reviewed additive D1 migrations",
  );
  assert.match(migrationStep, /--config dist\/server\/wrangler\.json/);
  assert.doesNotMatch(migrationStep, /wrangler-deploy\.json/);
});

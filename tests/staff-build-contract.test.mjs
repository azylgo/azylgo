import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("staff Vinext config targets the isolated app and deterministic server/client artifacts", async () => {
  const config = await read("../vite.staff.config.ts");
  assert.match(config, /appDir: "staff"/);
  assert.doesNotMatch(config, /appDir: "staff\/app"/);
  assert.match(config, /rscOutDir: "dist\/staff\/server"/);
  assert.match(config, /ssrOutDir: "dist\/staff\/server\/ssr"/);
  assert.match(config, /clientOutDir: "dist\/staff\/client"/);
  assert.match(config, /configPath: "\.\/infra\/cloudflare\/staff\.wrangler\.jsonc"/);
  assert.match(config, /main: "\.\.\/\.\.\/worker\/staff-index\.ts"/);
  assert.match(config, /directory: "\.\.\/\.\.\/dist\/staff\/client"/);
  assert.match(config, /azylgo:staff-client-output/);
  assert.match(config, /outDir: "dist\/staff\/client"/);
});

test("the focused staff build emits a deployable isolated artifact", async () => {
  await access(new URL("../dist/staff/server/index.js", import.meta.url));
  await access(new URL("../dist/staff/client/.vite/manifest.json", import.meta.url));
  const generated = JSON.parse(await read("../dist/staff/server/wrangler.json"));
  assert.equal(generated.name, "azylgo-staff");
  assert.equal(generated.main, "index.js");
  assert.equal(generated.assets.directory, "../client");
  assert.deepEqual(
    generated.r2_buckets.filter((item) => item.binding === "ORIGINALS"),
    [{
      binding: "ORIGINALS",
      bucket_name: "azylgo-documents",
      jurisdiction: "eu",
      remote: true,
    }],
  );
  assert.deepEqual(generated.queues.producers.map((item) => item.binding), [
    "NOTIFICATION_QUEUE",
    "DOSSIER_DELETION_QUEUE",
  ]);
  assert.deepEqual(generated.services.map((item) => item.binding), [
    "PROCESSING_SERVICE",
    "MAINTENANCE_SERVICE",
    "AUDIT_SERVICE",
    "PRIVATE_AI_SERVICE",
  ]);
});

test("staff Worker types are generated from the reviewed staff binding config", async () => {
  const [worker, packageJson, tsconfig] = await Promise.all([
    read("../worker/staff-index.ts"),
    read("../package.json").then(JSON.parse),
    read("../tsconfig.json").then(JSON.parse),
  ]);

  assert.match(worker, /type StaffEnv = StaffCloudflareEnv & StaffAccessEnv/);
  assert.ok(tsconfig.include.includes(".wrangler/staff-cloudflare-env.d.ts"));
  assert.match(
    packageJson.scripts["typegen:cloudflare:artifact"],
    /wrangler types --config infra\/cloudflare\/staff\.wrangler\.jsonc --env-interface StaffCloudflareEnv --no-include-runtime \.wrangler\/staff-cloudflare-env\.d\.ts/,
  );
});

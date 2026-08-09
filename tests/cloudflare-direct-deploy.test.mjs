import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  CLOUDFLARE_API_ROOT,
  PRESERVED_BINDING_TYPES,
  assetHash,
  buildWorkerMetadata,
  collectWorkerModules,
  createAssetManifest,
} from "../scripts/deploy-cloudflare-direct.mjs";

test("builds the Cloudflare asset manifest using the documented hash", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-assets-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "assets"));
  const html = Buffer.from("<!doctype html><title>AzylGo</title>");
  await writeFile(join(root, "index.html"), html);
  await writeFile(join(root, "assets", "app.js"), "console.log('ok');\n");

  const expectedHash = createHash("sha256")
    .update(html.toString("base64") + "html")
    .digest("hex")
    .slice(0, 32);
  assert.equal(assetHash(html, "index.html"), expectedHash);

  const result = await createAssetManifest(root);
  assert.equal(result.fileCount, 2);
  assert.deepEqual(result.manifest["/index.html"], {
    hash: expectedHash,
    size: html.byteLength,
  });
  assert.ok(result.manifest["/assets/app.js"]);
  assert.equal(result.filesByHash.get(expectedHash).contentType, "text/html; charset=utf-8");
});

test("collects only supported Worker modules and keeps nested part names", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-worker-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.js"), "export default { fetch() { return new Response('ok'); } };\n");
  await writeFile(join(root, "assets", "chunk.js"), "export const value = 1;\n");
  await writeFile(join(root, "wrangler.json"), "{}");

  const modules = await collectWorkerModules(root, "index.js");
  assert.deepEqual(modules.map((module) => module.name), ["assets/chunk.js", "index.js"]);
  assert.ok(modules.every((module) => module.contentType === "application/javascript+module"));
});

test("preserves existing resource bindings without needing D1 resource access", () => {
  const metadata = buildWorkerMetadata({
    config: {
      compatibility_date: "2026-08-01",
      compatibility_flags: ["nodejs_compat"],
      vars: { AZYLGO_V118_ENABLED: "true" },
      assets: { binding: "ASSETS" },
      observability: {
        enabled: true,
        logs: { enabled: true, head_sampling_rate: 1 },
        traces: { enabled: true, head_sampling_rate: 0.01 },
      },
    },
    completionJwt: "completion-token",
    mainModule: "index.js",
    githubSha: "abc123",
  });

  assert.deepEqual(metadata.keep_bindings, [...PRESERVED_BINDING_TYPES]);
  assert.ok(metadata.keep_bindings.includes("plain_text"));
  assert.ok(metadata.keep_bindings.includes("images"));
  assert.ok(metadata.keep_bindings.includes("secrets_store_secret"));
  assert.equal(metadata.keep_bindings.includes("ai"), false);
  assert.deepEqual(metadata.bindings, [
    { type: "assets", name: "ASSETS" },
    { type: "plain_text", name: "AZYLGO_V118_ENABLED", text: "true" },
  ]);
  assert.equal(metadata.assets.jwt, "completion-token");
  assert.equal(metadata.main_module, "index.js");
  assert.equal(metadata.observability.logs.invocation_logs, true);
  assert.equal(metadata.annotations["workers/tag"], "azylgo-v1.27");
  assert.doesNotMatch(JSON.stringify(metadata), /database_id|bucket_name|secret_value|secret_text\"\s*:\s*\{/i);
});

test("uses Worker and asset upload endpoints, never the D1 resource endpoint", async () => {
  const source = await readFile(new URL("../scripts/deploy-cloudflare-direct.mjs", import.meta.url), "utf8");
  assert.match(source, /assets-upload-session/);
  assert.match(source, /workers\/assets\/upload\?base64=true/);
  assert.match(source, /workers\/scripts/);
  assert.doesNotMatch(source, /\/d1\/database\//);
  assert.equal(CLOUDFLARE_API_ROOT, "https://api.cloudflare.com/client/v4");
});

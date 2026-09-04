import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { sha256Hex } from "../private-ai/runtime/src/canonical.mjs";
import { InternalModelClient } from "../private-ai/runtime/src/internal-model-client.mjs";
import { buildArtifactLock } from "../private-ai/runtime/tools/lock-model-artifact.mjs";

const runtime = new URL("../private-ai/runtime/", import.meta.url);
const execFileAsync = promisify(execFile);

test("specialist images and Compose are offline, immutable, authenticated, and manifest-bound", async () => {
  const [dockerfile, compose, client, readme] = await Promise.all([
    readFile(new URL("specialist-adapter.Dockerfile", runtime), "utf8"),
    readFile(new URL("deploy/compose.yaml", runtime), "utf8"),
    readFile(new URL("src/internal-model-client.mjs", runtime), "utf8"),
    readFile(new URL("README.md", runtime), "utf8"),
  ]);
  assert.match(dockerfile, /^ARG SPECIALIST_BASE_IMAGE$/m);
  assert.match(dockerfile, /^FROM \$\{SPECIALIST_BASE_IMAGE\}$/m);
  assert.doesNotMatch(dockerfile, /(?:pip|uv)\s+install|FROM\s+python:/i);
  assert.match(dockerfile, /HF_HUB_OFFLINE=1/);
  assert.match(dockerfile, /PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=1/);
  for (const role of ["ocr-layout", "document-translation", "multilingual-retrieval"]) {
    assert.match(compose, new RegExp("command: \\[--role, " + role.replaceAll("-", "\\-") + "\\]"));
  }
  assert.equal((compose.match(/azylgo_specialists\.healthcheck/g) || []).length, 3);
  assert.equal((compose.match(/AZYLGO_MANIFEST_PATH: \/config\/model-manifest\.json/g) || []).length >= 4, true);
  assert.equal((compose.match(/AZYLGO_TRAINING_ALLOWED: "false"/g) || []).length >= 4, true);
  assert.match(client, /"authorization": "Bearer " \+ this\.config\.internalToken/);
  assert.match(client, /path: "\/health\/ready"/);
  assert.match(client, /import \{ request as httpRequest \} from "node:http"/);
  assert.doesNotMatch(client, /fetchImplementation\s*=\s*(?:globalThis\.)?fetch[,)]/);
  assert.match(readme, /Supplying only the VLM checkpoint is deliberately rejected/);
});

test("specialist source has no hosted endpoint, payload logging, training route, or floating model resolution", async () => {
  const names = ["artifact.py", "contracts.py", "engines.py", "service.py", "main.py", "healthcheck.py"];
  const source = (await Promise.all(names.map((name) => readFile(new URL("adapters/azylgo_specialists/" + name, runtime), "utf8")))).join("\n").toLowerCase();
  for (const forbidden of [
    "api.openai.com", "api.anthropic.com", "workers.ai", "huggingface_hub",
    "snapshot_download", "hf_hub_download",
    "/v1/train", "/v1/fine-tune", "/v1/lora", "trust_remote_code=true",
  ]) assert.equal(source.includes(forbidden), false);
  assert.doesNotMatch(source, /content_free_log\([^)]*(?:body|text|prompt|query)/);
  assert.match(source, /local_files_only=true/);
  assert.match(source, /model_artifact_digest_mismatch/);
  assert.match(source, /x-azylgo-runtime-protocol/);
  assert.match(source, /x-azylgo-deadline-unix-ms|terminate_at_deadline/);
});

test("artifact lock tool hashes a pre-staged immutable tree without resolving or downloading a revision", async () => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-artifact-lock-"));
  await mkdir(join(root, "nested"));
  await writeFile(join(root, "README.md"), "r");
  await writeFile(join(root, "config.json"), "c");
  await writeFile(join(root, "z.safetensors"), "z");
  await writeFile(join(root, "nested", "a.safetensors"), "a");
  const revision = "1".repeat(40);
  const source = {
    sourceId: "model",
    modelId: "BAAI/bge-m3",
    revision,
    license: "mit",
    root: "",
    repositoryUrl: `https://huggingface.co/BAAI/bge-m3/tree/${revision}`,
    repositoryFileCount: 4,
    repositoryBytes: 4,
    requiresSafetensors: true,
    selectedFileCount: 4,
    selectedBytes: 4,
    reviewedUnsafeFiles: [],
  };
  const result = await buildArtifactLock({
    modelDirectory: root,
    artifactMetadata: {
      artifactId: "bge-test-artifact",
      primary: { sourceId: "model", modelId: source.modelId, revision },
      sourceSpecSha256: "2".repeat(64),
      sources: [source],
      fileProvenance: {
        "README.md": { sourceId: "model", upstream: { gitOid: "5".repeat(40), lfsSha256: null } },
        "config.json": { sourceId: "model", upstream: { gitOid: "6".repeat(40), lfsSha256: null } },
        "nested/a.safetensors": { sourceId: "model", upstream: { gitOid: "3".repeat(40), lfsSha256: sha256Hex("a") } },
        "z.safetensors": { sourceId: "model", upstream: { gitOid: "4".repeat(40), lfsSha256: sha256Hex("z") } },
      },
    },
  });
  assert.deepEqual(result.lock.files.map((entry) => entry.path), [
    "README.md", "config.json", "nested/a.safetensors", "z.safetensors",
  ]);
  assert.equal(result.lock.files[2].sha256, sha256Hex("a"));
  assert.equal(result.lock.schemaVersion, "azylgo.private-ai.artifact-lock.v2");
  assert.match(result.rootDigest, /^[a-f0-9]{64}$/);
});

test("gateway client authenticates readiness and rejects an unversioned specialist response", async () => {
  const calls = [];
  const revision = "2".repeat(40);
  const config = {
    internalToken: "t".repeat(43),
    jobDeadlineMs: 5000,
    maxModelResponseBytes: 1_000_000,
  };
  const goodFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/health/ready")) {
      return Response.json({ ready: true }, { headers: { "x-azylgo-runtime-protocol": "private-ai-runtime-v1" } });
    }
    return Response.json({
      schemaVersion: "azylgo.private-ai.internal-result.v1",
      modelId: "BAAI/bge-m3",
      modelRevision: revision,
      output: { claims: [], unknowns: [] },
    }, { headers: { "x-azylgo-runtime-protocol": "private-ai-runtime-v1" } });
  };
  const client = new InternalModelClient(config, goodFetch);
  assert.equal(await client.ready("http://retrieval:8080", "/health/ready"), true);
  assert.equal(calls[0].init.headers.authorization, "Bearer " + config.internalToken);
  const output = await client.specialist(
    "retrieve-law",
    "http://retrieval:8080",
    { modelId: "BAAI/bge-m3", artifact: { revision } },
    {},
    { schemaVersion: "azylgo.private-ai.input.v1", sources: [], task: { query: "law" } },
  );
  assert.deepEqual(output, { claims: [], unknowns: [] });
  assert.match(calls.at(-1).init.headers["x-azylgo-deadline-unix-ms"], /^[0-9]{13}$/);

  const unversioned = new InternalModelClient(config, async () => Response.json({
    schemaVersion: "azylgo.private-ai.internal-result.v1",
    modelId: "BAAI/bge-m3",
    modelRevision: revision,
    output: { claims: [], unknowns: [] },
  }));
  await assert.rejects(
    unversioned.specialist(
      "retrieve-law", "http://retrieval:8080",
      { modelId: "BAAI/bge-m3", artifact: { revision } }, {},
      { schemaVersion: "azylgo.private-ai.input.v1", sources: [] },
    ),
    { code: "MODEL_PROTOCOL_MISMATCH" },
  );
});

test("default internal transport uses native HTTP for explicit deadlines and remains bounded", async (context) => {
  const observations = [];
  let stalledSocket;
  let stalledSocketClosed;
  let markStallReceived;
  const stallReceived = new Promise((resolvePromise) => { markStallReceived = resolvePromise; });
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      observations.push({
        path: request.url,
        deadline: request.headers["x-azylgo-deadline-unix-ms"],
        contentLength: request.headers["content-length"],
        bytes: Buffer.concat(chunks).length,
      });
      if (request.url === "/stall") {
        stalledSocket = request.socket;
        stalledSocketClosed = new Promise((resolvePromise) => stalledSocket.once("close", resolvePromise));
        markStallReceived();
        return;
      }
      response.setHeader("content-type", "application/json");
      if (request.url !== "/v1/infer") {
        response.setHeader("x-azylgo-runtime-protocol", "private-ai-runtime-v1");
      }
      if (request.url === "/too-large") {
        response.setHeader("content-length", "128");
        response.end("x".repeat(128));
        return;
      }
      if (request.url === "/stream-too-large") {
        response.write("x".repeat(40));
        setTimeout(() => response.end("x".repeat(40)), 5);
        return;
      }
      if (request.url === "/unavailable") {
        response.statusCode = 503;
        response.end("{}");
        return;
      }
      if (request.url === "/deadline") {
        response.statusCode = 504;
        response.end("{}");
        return;
      }
      setTimeout(() => response.end('{"status":"ok"}'), 25);
    });
  });
  await new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  context.after(() => new Promise((resolvePromise) => server.close(resolvePromise)));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("GLOBAL_FETCH_MUST_NOT_BE_USED"); };
  context.after(() => { globalThis.fetch = originalFetch; });
  const address = server.address();
  assert.equal(typeof address, "object");
  const origin = `http://127.0.0.1:${address.port}`;
  const client = new InternalModelClient({
    internalToken: "t".repeat(43),
    jobDeadlineMs: 400_000,
    maxModelResponseBytes: 64,
  });
  const longDeadlineAt = Date.now() + 310_000;
  assert.deepEqual(
    await client.post(origin, "/ok", { synthetic: true }, { deadlineAt: longDeadlineAt }),
    { status: "ok" },
  );
  assert.equal(observations[0].deadline, String(longDeadlineAt));
  assert.equal(observations[0].contentLength, String(observations[0].bytes));
  await assert.rejects(
    client.post(origin, "/too-large", {}, { deadlineAt: Date.now() + 1000 }),
    { code: "MODEL_RESPONSE_TOO_LARGE" },
  );
  await assert.rejects(
    client.post(origin, "/stream-too-large", {}, { deadlineAt: Date.now() + 1000 }),
    { code: "MODEL_RESPONSE_TOO_LARGE" },
  );
  await assert.rejects(
    client.post(origin, "/v1/infer", {}, { deadlineAt: Date.now() + 1000 }),
    { code: "MODEL_PROTOCOL_MISMATCH" },
  );
  await assert.rejects(
    client.post(origin, "/unavailable", {}, { deadlineAt: Date.now() + 1000 }),
    { code: "MODEL_ENDPOINT_UNAVAILABLE" },
  );
  await assert.rejects(
    client.post(origin, "/deadline", {}, { deadlineAt: Date.now() + 1000 }),
    { code: "JOB_DEADLINE_EXCEEDED" },
  );
  await assert.rejects(
    client.post("https://127.0.0.1:443", "/v1/infer", {}, { deadlineAt: Date.now() + 1000 }),
    { code: "MODEL_ENDPOINT_UNAVAILABLE" },
  );
  const externalAbort = new AbortController();
  const stalledRequest = assert.rejects(
    client.post(origin, "/stall", {}, {
      deadlineAt: Date.now() + 310_000,
      signal: externalAbort.signal,
    }),
    { code: "JOB_DEADLINE_EXCEEDED" },
  );
  await stallReceived;
  externalAbort.abort(new Error("synthetic-explicit-abort"));
  await stalledRequest;
  assert.ok(stalledSocket);
  await stalledSocketClosed;
  assert.equal(stalledSocket.destroyed, true);
});

test("readiness is identity-bound and the absolute deadline aborts the internal fetch", async () => {
  const revision = "3".repeat(40);
  const digest = "4".repeat(64);
  const model = {
    role: "multilingual-retrieval",
    modelId: "BAAI/bge-m3",
    artifact: { revision, sha256: digest },
  };
  const config = {
    internalToken: "t".repeat(43),
    jobDeadlineMs: 5000,
    maxModelResponseBytes: 1_000_000,
  };
  const identityClient = new InternalModelClient(config, async () => Response.json({
    schemaVersion: "azylgo.private-ai.internal-ready.v1",
    ready: true,
    role: model.role,
    modelId: model.modelId,
    modelRevision: "wrong-revision",
    artifactDigest: digest,
  }, { headers: { "x-azylgo-runtime-protocol": "private-ai-runtime-v1" } }));
  assert.equal(await identityClient.ready(
    "http://retrieval:8080",
    "/health/ready",
    { kind: "specialist", model },
  ), false);

  const stalledClient = new InternalModelClient(config, async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
  }));
  await assert.rejects(
    stalledClient.post("http://retrieval:8080", "/v1/infer", {}, { deadlineAt: Date.now() + 20 }),
    { code: "JOB_DEADLINE_EXCEEDED" },
  );
});

test("the internal deadline keeps an otherwise idle process alive until abort", async () => {
  const clientModule = new URL("src/internal-model-client.mjs", runtime).href;
  const script = `
    import { InternalModelClient } from ${JSON.stringify(clientModule)};
    const client = new InternalModelClient({
      internalToken: "${"t".repeat(43)}",
      jobDeadlineMs: 5000,
      maxModelResponseBytes: 1000000,
    }, async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    }));
    try {
      await client.post("http://retrieval:8080", "/v1/infer", {}, { deadlineAt: Date.now() + 20 });
    } catch (error) {
      process.stdout.write(error.code || "unknown-error");
    }
  `;
  const result = await execFileAsync(process.execPath, ["--input-type=module", "--eval", script], { timeout: 2000 });
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, "JOB_DEADLINE_EXCEEDED");
});

test("aggregate readiness requires every pinned specialist and the shared load-validated GPU model", async () => {
  const revision = "5".repeat(40);
  const digest = "6".repeat(64);
  const models = Object.fromEntries([
    ["ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6"],
    ["document-translation", "google/madlad400-3b-mt"],
    ["multilingual-retrieval", "BAAI/bge-m3"],
    ["structured-reasoning", "openai/gpt-oss-20b"],
    ["grounded-drafting", "openai/gpt-oss-20b"],
  ].map(([role, modelId]) => [role, { role, modelId, artifact: { revision, sha256: digest } }]));
  const endpoints = {
    ocr: "http://ocr:8080",
    translation: "http://translation:8080",
    retrieval: "http://retrieval:8080",
    reasoning: "http://gpu-supervisor:8000",
    drafting: "http://gpu-supervisor:8000",
  };
  let omitSharedGpuModel = false;
  const client = new InternalModelClient({
    internalToken: "t".repeat(43),
    models,
    endpoints,
    modelStartupTimeoutMs: 1000,
  }, async (url) => {
    const role = url.includes("ocr:") ? "ocr-layout"
      : url.includes("translation:") ? "document-translation"
        : url.includes("retrieval:") ? "multilingual-retrieval" : null;
    const body = role ? {
      schemaVersion: "azylgo.private-ai.internal-ready.v1",
      ready: true,
      role,
      modelId: models[role].modelId,
      modelRevision: revision,
      artifactDigest: digest,
    } : {
      schemaVersion: "azylgo.private-ai.gpu-ready.v1",
      ready: true,
      validatedModels: omitSharedGpuModel ? [] : [
        { modelId: models["structured-reasoning"].modelId, modelRevision: revision },
      ],
    };
    return Response.json(body, { headers: { "x-azylgo-runtime-protocol": "private-ai-runtime-v1" } });
  });
  assert.equal(await client.checkReady(), true);
  omitSharedGpuModel = true;
  assert.equal(await client.checkReady(), false);
});

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const runtime = new URL("../private-ai/runtime/", import.meta.url);

test("Compose has one authenticated private ingress and an egress-less model network", async () => {
  const compose = await readFile(new URL("deploy/compose.yaml", runtime), "utf8");
  assert.match(compose, /network_mode: none/);
  assert.match(compose, /model-internal:\s*\n\s+internal: true/);
  assert.match(compose, /host_ip: \$\{AZYLGO_GATEWAY_BIND_IP:\?/);
  assert.equal((compose.match(/^\s+ports:/gm) || []).length, 1);
  assert.match(compose, /requestCert|gateway_tls_key/);
  assert.match(compose, /AZYLGO_TRAINING_ALLOWED: "false"/);
  assert.match(compose, /HF_HUB_OFFLINE: "1"/);
  assert.equal((compose.match(/^\s+AZYLGO_JOB_DEADLINE_MS:/gm) || []).length, 5);
  assert.doesNotMatch(compose, /AZYLGO_MODEL_TIMEOUT_MS|AZYLGO_GPU_LEASE_TIMEOUT_SECONDS|AZYLGO_VLLM_REQUEST_TIMEOUT_SECONDS/);
  assert.match(compose, /AZYLGO_EXECUTION_DEVICE: cpu/);
  assert.equal((compose.match(/device_ids:/g) || []).length, 1);
  assert.doesNotMatch(compose, /AZYLGO_(?:OCR|TRANSLATION|RETRIEVAL|REASONING|DRAFTING)_GPU_ID/);
  assert.match(compose, /activation-preflight:[\s\S]*network_mode: none/);
  for (const name of ["AZYLGO_RUNTIME_IMAGE", "AZYLGO_OCR_IMAGE", "AZYLGO_TRANSLATION_IMAGE", "AZYLGO_RETRIEVAL_IMAGE", "AZYLGO_GPU_SUPERVISOR_IMAGE"]) {
    assert.match(compose, new RegExp("\\$\\{" + name + ":\\?"));
  }
  for (const forbidden of ["api.openai.com", "api.anthropic.com", "workers.ai", "huggingface.co"]) {
    assert.equal(compose.includes(forbidden), false);
  }
});

test("runtime image has no floating base and source contains no hosted provider endpoint or training route", async () => {
  const dockerfile = await readFile(new URL("Dockerfile", runtime), "utf8");
  assert.match(dockerfile, /^ARG NODE_IMAGE$/m);
  assert.match(dockerfile, /^FROM \$\{NODE_IMAGE\}$/m);
  assert.doesNotMatch(dockerfile, /FROM\s+node:/);
  const supervisorDockerfile = await readFile(new URL("gpu-supervisor.Dockerfile", runtime), "utf8");
  assert.match(supervisorDockerfile, /^ARG VLLM_IMAGE$/m);
  assert.match(supervisorDockerfile, /^FROM \$\{VLLM_IMAGE\}$/m);
  assert.doesNotMatch(supervisorDockerfile, /FROM\s+vllm\//i);
  const sourceDirectory = new URL("src/", runtime);
  const names = (await readdir(sourceDirectory)).filter((name) => name.endsWith(".mjs"));
  const servingNames = names.filter((name) => name !== "runtime-evidence-probe.mjs");
  const source = (await Promise.all(servingNames.map((name) => readFile(new URL(name, sourceDirectory), "utf8")))).join("\n");
  for (const forbidden of ["api.openai.com", "api.anthropic.com", "generativelanguage.googleapis.com", "/v1/train", "/v1/fine-tune", "/v1/lora"]) {
    assert.equal(source.toLowerCase().includes(forbidden), false);
  }
  const evidenceProbe = await readFile(new URL("runtime-evidence-probe.mjs", sourceDirectory), "utf8");
  assert.match(evidenceProbe, /id: "hosted-ai-openai", url: "https:\/\/api\.openai\.com\/v1\/models"/);
  assert.match(evidenceProbe, /id: "hosted-ai-anthropic", url: "https:\/\/api\.anthropic\.com\/v1\/models"/);
  assert.match(evidenceProbe, /results\.some\(\(item\) => item\.connectionEstablished\)\) fail\("OUTBOUND_CONNECTION_OBSERVED"\)/);
  assert.match(evidenceProbe, /connectionEstablished: false/);
  assert.match(source, /runtimeTrainingAllowed/);
  assert.match(source, /rejectUnauthorized: config\.transport\.profile === "mtls"/);
  assert.match(source, /private-tunnel-hmac/);
  assert.match(source, /\/v1\/capabilities[\s\S]*modelClient\.checkReady\(\)/);
});

test("single L4 supervisor serves one shared pinned model and never logs payloads", async () => {
  const supervisor = await readFile(new URL("gpu-supervisor/supervisor.py", runtime), "utf8");
  assert.equal((supervisor.match(/"openai\/gpt-oss-20b"/g) || []).length, 1);
  assert.match(supervisor, /"roles": \["structured-reasoning", "grounded-drafting"\]/);
  assert.match(supervisor, /self\.stop_model\(deadline=deadline\)[\s\S]*subprocess\.Popen/);
  assert.match(supervisor, /self\.execution_lock\.acquire/);
  assert.match(supervisor, /def bootstrap_validate_models/);
  assert.match(supervisor, /verify_artifact_lock\(model_path, primary_model\)/);
  assert.match(supervisor, /artifactDigest/);
  assert.match(supervisor, /manifest\.get\("status"\) != "production-active"/);
  assert.match(supervisor, /connection\.request\("GET", "\/v1\/models"\)/);
  assert.match(supervisor, /JOB_DEADLINE_MILLISECONDS/);
  assert.match(supervisor, /--disable-log-requests/);
  assert.match(supervisor, /HF_HUB_OFFLINE/);
  assert.doesNotMatch(supervisor, /log_message\([^)]*request|content_free_log\([^)]*body/);
  const supervisorDockerfile = await readFile(new URL("gpu-supervisor.Dockerfile", runtime), "utf8");
  assert.match(supervisorDockerfile, /COPY --chown=10001:10001 adapters\/azylgo_specialists/);
  assert.match(supervisorDockerfile, /ENV PYTHONPATH=\/opt\/azylgo/);
});

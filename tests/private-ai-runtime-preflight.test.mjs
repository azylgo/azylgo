import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  activationBlockers,
  gpuProfileBlockers,
  imagePinBlockers,
  verifyActivation,
} from "../private-ai/runtime/src/activation-preflight.mjs";
import { canonicalJson, sha256Hex } from "../private-ai/runtime/src/canonical.mjs";

const candidateUrl = new URL("../private-ai/model-manifest.candidate.json", import.meta.url);

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("runtime refuses the candidate manifest and every floating deployment image", async () => {
  const candidate = JSON.parse(await readFile(candidateUrl, "utf8"));
  const blockers = activationBlockers(candidate);
  assert.ok(blockers.includes("MANIFEST_NOT_ACTIVE"));
  assert.ok(blockers.includes("MANIFEST_ACTIVATION_DISABLED"));
  assert.equal(blockers.some((blocker) => blocker.startsWith("MODEL_ARTIFACT_NOT_PINNED:")), false);
  assert.equal(blockers.some((blocker) => blocker.startsWith("MODEL_RUNTIME_VERSION_NOT_PINNED:")), false);
  assert.equal(blockers.some((blocker) => blocker.startsWith("MODEL_EXECUTION_DEVICE_INVALID:")), false);
  assert.equal(blockers.some((blocker) => blocker.startsWith("MODEL_GPU_RESIDENCY_NOT_MEASURED:")), false);
  assert.deepEqual(imagePinBlockers({}), [
    "IMAGE_NOT_PINNED:AZYLGO_RUNTIME_IMAGE",
    "IMAGE_NOT_PINNED:AZYLGO_OCR_IMAGE",
    "IMAGE_NOT_PINNED:AZYLGO_TRANSLATION_IMAGE",
    "IMAGE_NOT_PINNED:AZYLGO_RETRIEVAL_IMAGE",
    "IMAGE_NOT_PINNED:AZYLGO_GPU_SUPERVISOR_IMAGE",
  ]);
});

test("activation verifies immutable image references and every local model file", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "azylgo-private-ai-preflight-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = JSON.parse(await readFile(candidateUrl, "utf8"));
  manifest.status = "production-active";
  manifest.activation.allowed = true;
  manifest.activation.blockers = [];
  manifest.activation.evidence = Object.fromEntries([
    "licenseReviewDigest", "sbomDigest", "containerSignatureDigest", "syntheticEvalDigest",
    "noEgressTestDigest", "recoveryExerciseDigest", "dpiaApprovalDigest", "independentReviewDigest",
  ].map((name, index) => [name, String(index + 1).repeat(64)]));
  const malformedEvidence = structuredClone(manifest);
  malformedEvidence.activation.evidence = ["legacy", "array"];
  assert.ok(activationBlockers(malformedEvidence).includes("ACTIVATION_EVIDENCE_SCHEMA_INVALID"));
  const environment = {
    AZYLGO_RUNTIME_MODE: "inference-only",
    AZYLGO_TRAINING_ALLOWED: "false",
    AZYLGO_GATEWAY_BIND_IP: "127.0.0.1",
    AZYLGO_DEPLOYMENT_PROFILE: "gcp-g2-single-l4-24gb",
    AZYLGO_TRANSPORT_PROFILE: "private-tunnel-hmac",
    AZYLGO_HMAC_SECRET_PATH: "/run/secrets/transport-auth/tunnel-hmac-secret",
    AZYLGO_RUNTIME_IMAGE: "registry.test/azylgo/runtime@sha256:" + "1".repeat(64),
    AZYLGO_OCR_IMAGE: "registry.test/azylgo/ocr@sha256:" + "2".repeat(64),
    AZYLGO_TRANSLATION_IMAGE: "registry.test/azylgo/translation@sha256:" + "3".repeat(64),
    AZYLGO_RETRIEVAL_IMAGE: "registry.test/azylgo/retrieval@sha256:" + "4".repeat(64),
    AZYLGO_GPU_SUPERVISOR_IMAGE: "registry.test/azylgo/gpu-supervisor@sha256:" + "5".repeat(64),
  };
  manifest.deploymentProfile = {
    profileId: "gcp-g2-single-l4-24gb",
    machineType: "g2-standard-32",
    gpuModel: "NVIDIA L4",
    gpuCount: 1,
    minimumVramMiB: 23000,
    reservedVramMiB: 4096,
    scheduler: "single-resident-shared-roles",
    maxConcurrentGpuModels: 1,
    supervisorRequired: true,
    evidenceDigest: "9".repeat(64),
    residentSets: [["structured-reasoning", "grounded-drafting"]],
  };
  const variableByRole = {
    "ocr-layout": "AZYLGO_OCR_MODEL_DIR",
    "document-translation": "AZYLGO_TRANSLATION_MODEL_DIR",
    "multilingual-retrieval": "AZYLGO_RETRIEVAL_MODEL_DIR",
    "structured-reasoning": "AZYLGO_GPU_MODEL_DIR",
    "grounded-drafting": "AZYLGO_GPU_MODEL_DIR",
  };
  const sharedGpu = join(root, "shared-gpu");
  for (const model of manifest.models) {
    const usesGpu = model.role === "structured-reasoning" || model.role === "grounded-drafting";
    const directory = usesGpu ? sharedGpu : join(root, model.role);
    const bytes = Buffer.from("synthetic-test-artifact:" + (usesGpu ? model.modelId : model.role));
    const revision = sha256Hex("revision:" + (usesGpu ? model.modelId : model.role)).slice(0, 40);
    const files = [{
      path: "weights.safetensors",
      bytes: bytes.length,
      sha256: digest(bytes),
      sourceId: "model",
      upstream: { gitOid: "a".repeat(40), lfsSha256: digest(bytes) },
    }];
    const sources = [{
      sourceId: "model",
      modelId: model.modelId,
      revision,
      license: model.license === "MIT" ? "mit" : "apache-2.0",
      root: "",
      repositoryUrl: `https://huggingface.co/${model.modelId}/tree/${revision}`,
      repositoryFileCount: 1,
      repositoryBytes: bytes.length,
      requiresSafetensors: true,
      selectedFileCount: 1,
      selectedBytes: bytes.length,
      reviewedUnsafeFiles: [],
    }];
    const lock = {
      schemaVersion: "azylgo.private-ai.artifact-lock.v2",
      artifactId: "synthetic-" + (usesGpu ? "gpt-oss-20b" : model.role),
      primary: { sourceId: "model", modelId: model.modelId, revision },
      sourceSpecSha256: "b".repeat(64),
      sources,
      files,
    };
    if (!usesGpu || environment.AZYLGO_GPU_MODEL_DIR === undefined) {
      await mkdir(directory);
      await writeFile(join(directory, "weights.safetensors"), bytes);
      await writeFile(join(directory, "artifact-lock.json"), JSON.stringify(lock));
    }
    model.artifact = { revision, sha256: sha256Hex(canonicalJson(lock)) };
    model.runtime.version = "synthetic-test-runtime-v1";
    model.runtime.quantization = model.runtime.quantization || "none";
    model.runtime.executionDevice = usesGpu ? "serial-gpu" : "cpu";
    model.runtime.gpuResidentMiB = usesGpu ? 16000 : 0;
    environment[variableByRole[model.role]] = directory;
  }
  const gpuInventory = [{ index: 0, name: "NVIDIA L4", memoryTotalMiB: 23034 }];
  const result = await verifyActivation({ manifest, environment, verifyArtifacts: true, gpuInventory });
  assert.equal(result.status, undefined);
  assert.equal(result.manifestId, manifest.manifestId);
  assert.equal(result.modelCount, 5);
  assert.match(result.manifestDigest, /^[a-f0-9]{64}$/);
  assert.match(result.deploymentDigest, /^[a-f0-9]{64}$/);

  environment.AZYLGO_GATEWAY_BIND_IP = "8.8.8.8";
  await assert.rejects(
    verifyActivation({ manifest, environment, verifyArtifacts: false, gpuInventory }),
    (error) => error.code === "PRIVATE_AI_ACTIVATION_BLOCKED" && error.blockers.includes("GATEWAY_BIND_ADDRESS_NOT_PRIVATE"),
  );

  const unsafe = structuredClone(manifest);
  for (const model of unsafe.models.filter((item) => item.runtime.executionDevice === "serial-gpu")) {
    model.runtime.gpuResidentMiB = 20000;
  }
  const gpuBlockers = gpuProfileBlockers(unsafe, environment, gpuInventory);
  assert.ok(gpuBlockers.includes("GPU_RESIDENT_SET_EXCEEDS_VRAM"));
});

test("single-L4 preflight rejects a shared resident model over the 24 GB profile", () => {
  const manifest = {
    deploymentProfile: {
      profileId: "gcp-g2-single-l4-24gb",
      reservedVramMiB: 4096,
      maxConcurrentGpuModels: 1,
      residentSets: [["structured-reasoning", "grounded-drafting"]],
    },
    models: [
      { role: "structured-reasoning", modelId: "openai/gpt-oss-20b", runtime: { executionDevice: "serial-gpu", gpuResidentMiB: 20000 } },
      { role: "grounded-drafting", modelId: "openai/gpt-oss-20b", runtime: { executionDevice: "serial-gpu", gpuResidentMiB: 20000 } },
    ],
  };
  const blockers = gpuProfileBlockers(
    manifest,
    { AZYLGO_DEPLOYMENT_PROFILE: "gcp-g2-single-l4-24gb" },
    [{ index: 0, name: "NVIDIA L4", memoryTotalMiB: 23034 }],
  );
  assert.ok(blockers.includes("GPU_RESIDENT_SET_EXCEEDS_VRAM"));
});

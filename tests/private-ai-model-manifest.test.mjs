import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
// Model labels expose the public release; immutable image evidence keeps the local +cpu build identity.
const publicVersion = (version) => version.split("+", 1)[0];

test("private AI model candidate is fixed, fine-tune-ready and fail-closed", async () => {
  const [manifest, staging, imageSpec, compatibilityProof] = await Promise.all([
    readFile(new URL("private-ai/model-manifest.candidate.json", root), "utf8").then(JSON.parse),
    readFile(new URL("private-ai/artifacts/attempts/staging-20260901-2.success.json", root), "utf8").then(JSON.parse),
    readFile(new URL("private-ai/release/cloud-run-images/image-release-spec.json", root), "utf8").then(JSON.parse),
    readFile(new URL("private-ai/infra/gcp/cloud-run-proof/evidence.2026-09-01.json", root), "utf8").then(JSON.parse),
  ]);
  const expectedRevisions = new Map([
    ["ocr-layout", "c5630abae1d940eafe0697512a0325494b02ab42"],
    ["document-translation", "fa184c675da0b5c9e1c8694fccd4e12e2d422094"],
    ["multilingual-retrieval", "5617a9f61b028005a4858fdac845db406aefb181"],
    ["structured-reasoning", "6cee5e81ee83917806bbde320786a8fb61efebee"],
    ["grounded-drafting", "6cee5e81ee83917806bbde320786a8fb61efebee"],
  ]);
  const specialist = imageSpec.buildDependencies.specialist_runtime_base.runtimeVersions;
  assert.equal(specialist.torch, "2.13.0+cpu");
  const expectedRuntimeVersions = new Map([
    ["ocr-layout", `paddleocr-${specialist.paddleocr}+paddlepaddle-${specialist.paddlepaddle}`],
    ["document-translation", `transformers-${specialist.transformers}+torch-${publicVersion(specialist.torch)}`],
    ["multilingual-retrieval", `sentence-transformers-${specialist["sentence-transformers"]}+transformers-${specialist.transformers}+torch-${publicVersion(specialist.torch)}`],
    ["structured-reasoning", `vllm-${imageSpec.baseImages.vllm.runtime.vllm}+cuda-${imageSpec.baseImages.vllm.runtime.cuda}`],
    ["grounded-drafting", `vllm-${imageSpec.baseImages.vllm.runtime.vllm}+cuda-${imageSpec.baseImages.vllm.runtime.cuda}`],
  ]);

  assert.equal(manifest.status, "candidate-disabled");
  assert.equal(manifest.activation.allowed, false);
  assert.equal(manifest.dataBoundary.publicInbound, false);
  assert.equal(manifest.dataBoundary.runtimeEgress, "deny-all");
  assert.deepEqual(manifest.dataBoundary.hostedAiProvidersAllowedForDossierContent, []);
  assert.equal(manifest.trainingPolicy.currentMode, "inference-only");
  assert.equal(manifest.trainingPolicy.runtimeTrainingAllowed, false);
  assert.equal(manifest.trainingPolicy.dossierContentMayBecomeTrainingData, false);

  assert.deepEqual(
    manifest.models.map(({ role }) => role),
    ["ocr-layout", "document-translation", "multilingual-retrieval", "structured-reasoning", "grounded-drafting"],
  );
  for (const model of manifest.models) {
    assert.ok(["Apache-2.0", "MIT"].includes(model.license));
    assert.equal(model.futureFineTunable, true);
    assert.equal(model.artifact.revision, expectedRevisions.get(model.role));
    const artifact = staging.artifacts.find(({ modelId }) => modelId === model.modelId);
    assert.equal(model.artifact.sha256, artifact.rootDigest);
    assert.equal(model.runtime.version, expectedRuntimeVersions.get(model.role));
    const usesGpu = ["structured-reasoning", "grounded-drafting"].includes(model.role);
    assert.equal(model.runtime.quantization, usesGpu ? "MXFP4" : "none");
    assert.equal(model.runtime.executionDevice, usesGpu ? "serial-gpu" : "cpu");
    assert.equal(model.runtime.gpuResidentMiB, usesGpu ? compatibilityProof.measurements.peakVramMiB : 0);
    assert.ok(model.evalGate);
  }
  assert.equal(manifest.activation.evidence, undefined);
  assert.equal(
    manifest.deploymentProfile.evidenceDigest,
    manifest.deploymentProfile.compatibilityProof.evidenceSha256,
  );
  assert.equal(manifest.artifactStaging.status, "verified");
  assert.equal(manifest.artifactStaging.remoteEvidenceSha256, staging.gcs.evidenceSha256);
  assert.equal(manifest.artifactStaging.localEvidenceSha256, staging.localOrchestratorEvidenceSha256);
  assert.equal(manifest.artifactStaging.cleanupVerified, true);

  const serialized = JSON.stringify(manifest).toLowerCase();
  for (const forbidden of ["api.openai.com", "api.anthropic.com", "workers.ai", "generativelanguage.googleapis.com"]) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test("private AI contracts require opaque input references and grounded claims", async () => {
  const [request, result] = await Promise.all([
    readFile(new URL("private-ai/contracts/job-request.schema.json", root), "utf8").then(JSON.parse),
    readFile(new URL("private-ai/contracts/grounded-result.schema.json", root), "utf8").then(JSON.parse),
  ]);

  assert.equal(request.additionalProperties, false);
  assert.ok(request.required.includes("inputRef"));
  assert.match(request.properties.inputRef.pattern, /private/);
  assert.equal("content" in request.properties, false);
  assert.equal("prompt" in request.properties, false);

  const claim = result.properties.claims.items;
  assert.ok(claim.required.includes("sourceAnchors"));
  assert.equal(claim.properties.sourceAnchors.minItems, 1);
  assert.ok(result.required.includes("inputDigest"));
  assert.ok(result.required.includes("resultDigest"));
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  PHASE_B_EXECUTOR,
  PHASE_B_PRODUCER_RECEIPT_SCHEMA,
  PHASE_B_WORKFLOW,
  materializePhaseBProducerReceipt,
  validatePhaseBProducerReceipt,
} from "../private-ai/release/cloud-run-images/materialize-phase-b-producer-receipt.mjs";
import { canonicalJson, sha256Hex } from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";

const repository = resolve(import.meta.dirname, "..");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const qualified = (name, generation = "1") => `gs://azylgo-private-ai-release/${name}.json#${generation}`;

function fixture({ imageSourceSha = "a".repeat(40), producerWorkflowSha = "b".repeat(40) } = {}) {
  const spec = {
    bootstrap: {
      releaseEvidenceBucket: "azylgo-private-ai-release",
      phaseBOrchestratorServiceAccount: "azylgo-ai-release-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com",
    },
    twoPhaseRelease: { phaseB: { evidencePrefix: "private-ai-release/phase-b" } },
  };
  const specSha256 = sha256Hex(canonicalJson(spec));
  const phaseAIndexSha256 = sha("phase-a-index");
  const buildSetSha256 = sha("build-set");
  const phaseA = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-a-verification.v1",
    status: "verified",
    activationAllowedByThisRecordAlone: false,
    sourceSha: imageSourceSha,
    specSha256,
    buildId: "12345678-1234-1234-1234-123456789012",
    phaseAIndexObject: qualified("private-ai-release/phase-a/index", "11"),
    phaseAIndexSha256,
    buildSetObject: qualified("private-ai-release/phase-a/build-set", "12"),
    buildSetSha256,
    candidateManifestSha256: sha("candidate"),
    candidateProfileSha256: sha("profile"),
    objects: [],
    gpuSupervisorImage: `europe-west4-docker.pkg.dev/project/repo/gpu@sha256:${sha("gpu")}`,
    gpuSupervisorSignatureBundleSha256: sha("gpu-signature"),
    gpuSupervisorSignerPublicKeySha256: sha("gpu-key"),
    distributedPreflightImage: `europe-west4-docker.pkg.dev/project/repo/preflight@sha256:${sha("preflight")}`,
    indexedEvidenceVerified: true,
  };
  const plan = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-plan.v1",
    status: "confirmed",
    phase: "B",
    mutationAllowed: true,
    activationAllowedByThisRecordAlone: false,
    sourceSha: imageSourceSha,
    specSha256,
    executionId: "33691020391-1",
    evidencePrefix: `private-ai-release/phase-b/${imageSourceSha}/${specSha256}/${phaseAIndexSha256}`,
    phaseA: {
      evidenceIndexObject: phaseA.phaseAIndexObject,
      evidenceIndexSha256: phaseA.phaseAIndexSha256,
      buildSetObject: phaseA.buildSetObject,
      buildSetSha256: phaseA.buildSetSha256,
    },
    candidate: {},
    gpuProof: {},
    distributedPreflight: {},
    externalEvidence: {},
  };
  const phaseBEvidence = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-evidence.v1",
    status: "verified",
    phase: "B",
    activationAllowedByThisRecordAlone: false,
    candidate: {},
    sourceSha: imageSourceSha,
    specSha256,
    executionId: plan.executionId,
    phaseA: plan.phaseA,
    gpuProof: {
      evidenceObject: qualified("private-ai-release/phase-b/gpu", "21"),
      evidenceSha256: sha("gpu-evidence"),
      execution: "gpu-execution-1",
      job: "azylgo-private-ai-production-gpu-proof",
      image: phaseA.gpuSupervisorImage,
      terminalStateVerified: true,
      dynamicConfigurationScrubbed: true,
      startupDiagnosticsLauncher: {
        object: `gs://${spec.bootstrap.releaseEvidenceBucket}/${plan.evidencePrefix}/runtime-tools/${sha("launcher")}/vllm-startup-diagnostics.py.json#31`,
        sha256: sha("launcher"),
        repositoryPath: "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py",
      },
      offlineHarmonyVocab: {
        name: "o200k_base.tiktoken",
        sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
        sizeBytes: 3_613_922,
        sha256: "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
        transportObject: `gs://${spec.bootstrap.releaseEvidenceBucket}/${plan.evidencePrefix}/runtime-tools/harmony/446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d/o200k_base.tiktoken.json#32`,
        transportSha256: "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f",
      },
    },
    distributedPreflight: {},
  };
  const phaseBEvidenceBytes = Buffer.from(canonicalJson(phaseBEvidence) + "\n");
  const phaseBObject = `gs://${spec.bootstrap.releaseEvidenceBucket}/${plan.evidencePrefix}/phase-b-evidence.json#91`;
  return {
    spec,
    plan,
    phaseAVerification: phaseA,
    phaseBEvidence,
    phaseBEvidenceBytes,
    phaseBUploadReceipt: {
      schemaVersion: "azylgo.private-ai.cloud-run-phase-b-upload-receipt.v1",
      status: "verified",
      activationAllowedByThisRecordAlone: false,
      contentFree: true,
      object: phaseBObject,
      sha256: sha256Hex(phaseBEvidenceBytes),
      resumed: true,
    },
    workflowBytes: Buffer.from("workflow bytes\n"),
    executorBytes: Buffer.from("executor bytes\n"),
    environment: {
      GITHUB_REPOSITORY: "azylgo/azylgo",
      GITHUB_REF: "refs/heads/main",
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_SHA: producerWorkflowSha,
      GITHUB_RUN_ID: "40000000001",
      GITHUB_RUN_ATTEMPT: "2",
    },
  };
}

test("old S0 Phase B is deterministically resumed while its producer is bound to exact R blobs", () => {
  const values = fixture();
  const first = materializePhaseBProducerReceipt(values);
  const second = materializePhaseBProducerReceipt(values);
  assert.equal(first.value.schemaVersion, PHASE_B_PRODUCER_RECEIPT_SCHEMA);
  assert.equal(first.value.imageSourceSha, values.plan.sourceSha);
  assert.equal(first.value.producerWorkflowSha, values.environment.GITHUB_SHA);
  assert.equal(first.value.producer.workflow, PHASE_B_WORKFLOW);
  assert.equal(first.value.producer.executor, PHASE_B_EXECUTOR);
  assert.equal(first.value.producerImplementationSha256, sha256Hex(values.workflowBytes));
  assert.equal(first.value.producer.workflowImplementationSha256, sha256Hex(values.workflowBytes));
  assert.equal(first.value.producer.executorImplementationSha256, sha256Hex(values.executorBytes));
  assert.equal(first.value.phaseB.executionId, "33691020391-1");
  assert.equal(first.value.phaseB.evidence.object, values.phaseBUploadReceipt.object);
  assert.equal(first.value.phaseB.evidence.sha256, values.phaseBUploadReceipt.sha256);
  assert.deepEqual(first.bytes, second.bytes);
  assert.equal(first.object, second.object);
  assert.match(first.object, new RegExp(`/producers/${values.environment.GITHUB_SHA}/40000000001-2/${first.sha256}/phase-b-producer-receipt\\.json$`));
  const reference = { object: `${first.object}#92`, sha256: first.sha256 };
  assert.equal(validatePhaseBProducerReceipt(first.value, {
    reference,
    imageSourceSha: values.plan.sourceSha,
    phaseBReference: first.value.phaseB.evidence,
    phaseAIndexReference: first.value.phaseA.evidenceIndex,
    buildSetReference: first.value.phaseA.buildSet,
    workflowBytes: values.workflowBytes,
    executorBytes: values.executorBytes,
  }), first.value);
  assert.throws(() => validatePhaseBProducerReceipt(first.value, {
    reference,
    imageSourceSha: values.plan.sourceSha,
    phaseBReference: first.value.phaseB.evidence,
    phaseAIndexReference: first.value.phaseA.evidenceIndex,
    buildSetReference: first.value.phaseA.buildSet,
    workflowBytes: Buffer.from("different workflow bytes"),
    executorBytes: values.executorBytes,
  }), /PHASE_B_PRODUCER_IMPLEMENTATION_INVALID/);
});

test("producer receipt also supports the normal same-SHA path and fails on non-identical resumed bytes", () => {
  const sameSha = "c".repeat(40);
  assert.doesNotThrow(() => materializePhaseBProducerReceipt(fixture({
    imageSourceSha: sameSha,
    producerWorkflowSha: sameSha,
  })));
  const mismatched = fixture();
  mismatched.phaseBEvidenceBytes = Buffer.from(`${canonicalJson(mismatched.phaseBEvidence)} \n`);
  assert.throws(() => materializePhaseBProducerReceipt(mismatched), /PHASE_B_EVIDENCE_BYTES_INVALID/);

  const inventedTransport = fixture();
  inventedTransport.phaseBEvidence.gpuProof.offlineHarmonyVocab.transportSha256 = sha("invented-transport");
  inventedTransport.phaseBEvidenceBytes = Buffer.from(canonicalJson(inventedTransport.phaseBEvidence) + "\n");
  inventedTransport.phaseBUploadReceipt.sha256 = sha256Hex(inventedTransport.phaseBEvidenceBytes);
  assert.throws(() => materializePhaseBProducerReceipt(inventedTransport),
    /PHASE_B_PRODUCER_GPU_PROVENANCE_BINDING_INVALID/);
});

test("workflow binds an optional exact prior execution only to Phase B and publishes the R producer receipt", async () => {
  const [workflow, validator, materializer, runner] = await Promise.all([
    readFile(resolve(repository, ".github/workflows/private-ai-cloud-run-images.yml"), "utf8"),
    readFile(resolve(repository, "private-ai/release/cloud-run-images/validate-image-release-spec.mjs"), "utf8"),
    readFile(resolve(repository, "private-ai/release/cloud-run-images/materialize-phase-b-release.mjs"), "utf8"),
    readFile(resolve(repository, "private-ai/release/cloud-run-images/run-phase-b-release.mjs"), "utf8"),
  ]);
  assert.match(workflow, /resume_execution_id:/);
  assert.match(workflow, /REQUESTED_OPERATION: \$\{\{ inputs\.operation \}\}/);
  assert.match(workflow, /RESUME_EXECUTION_ID: \$\{\{ inputs\.resume_execution_id \}\}/);
  assert.match(workflow, /test "\$\{REQUESTED_OPERATION\}" != "phase-b"[\s\S]{0,100}test -z "\$\{RESUME_EXECUTION_ID\}"/);
  assert.match(workflow, /EXECUTION_ID="\$\{RESUME_EXECUTION_ID:-\$\{GITHUB_RUN_ID\}-\$\{GITHUB_RUN_ATTEMPT\}\}"/);
  assert.match(workflow, /--execution-id "\$\{EXECUTION_ID\}"/);
  assert.match(workflow, /x\.executionId\|\|""/);
  assert.match(workflow, /materialize-phase-b-producer-receipt\.mjs/);
  assert.match(validator, /PHASE_B_EXECUTION_ID_INVALID/);
  assert.match(validator, /PHASE_B_EXECUTION_ID_NOT_ALLOWED/);
  assert.match(materializer, /confirmedPlan\.executionId !== executionId/);
  assert.match(runner, /phase-b-upload-receipt\.json/);
  assert.match(runner, /uploadGcsBytesCreateOnlyOrVerify/);
});

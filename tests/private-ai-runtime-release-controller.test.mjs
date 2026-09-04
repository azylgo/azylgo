import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { canonicalJson, sha256Hex } from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";
import {
  EXECUTION_INTENT_SCHEMA,
  OWNER_BREAK_GLASS_RECORD_PATH,
  PRIVATE_AI_APPLICATION_PROFILE,
  PRIVATE_AI_GOVERNANCE_RECORD_PATH,
  PRIVATE_AI_PRIVACY_POLICY_PATH,
  PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA,
  PRODUCTION_PREFLIGHT_SCHEMA,
  PROMOTION_REQUEST_SCHEMA,
  REVIEWED_EVIDENCE_CLAIMS,
  REVIEWED_EVIDENCE_CONTRACTS,
  RUN_EVIDENCE_RECEIPT_SCHEMA,
  STAGE_CANDIDATE_RECEIPT_SCHEMA,
  STAGE_PRODUCTION_BUNDLE_SCHEMA,
  STAGE_PRODUCTION_RECEIPT_SCHEMA,
  TERRAFORM_EVIDENCE_KEYS,
  VERIFY_EVIDENCE_RECEIPT_SCHEMA,
  WORKER_EVIDENCE_INPUTS,
  canonicalSha256,
  materializePromotionArtifacts,
  materializePromotionBundle,
  materializeProductionPreflightInputs,
  materializeS0Preflight,
  materializeStageCandidate,
  materializeStageProductionBundle,
  ownerBreakGlassAuthorizationSha256,
  ownerBreakGlassConfirmation,
  productionPreflightObjectName,
  validateActivationMeasurement,
  validateCanonicalPhaseBChain,
  validateExecutionIntent,
  validateGpuEvidenceExact,
  validateJobContractReceipt,
  validateOwnerBreakGlassReleaseAuthorization,
  validateProductionPreflightArtifact,
  validateProductionPreflightExecution,
  validateRuntimePromotionSpec,
  validateRunEvidenceReceipt,
  validateS0BaseCandidate,
  validatePhaseBGovernanceApproval,
  validateS1GovernanceRecord,
  validateStageCandidateReceipt,
  validateStageProductionReceipt,
  validateVerificationReceipt,
} from "../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs";
import {
  GcsRecords,
  assertCommitChain,
  assertProductionPreflightJob,
  assertRuntimeEvidenceJob,
  assertSourceProducerChain,
  assertTerminalExecution,
  expectedRuntimeEvidenceEnvironment,
} from "../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs";
import { GcsCreateOnlyAlreadyExistsError } from "../private-ai/release/gcs-create-only.mjs";

const sourceSha = "a".repeat(40);
const reviewSha = "b".repeat(40);
const promotionSha = "c".repeat(40);
const producerSha = "d".repeat(40);
const manifestBucket = "azylgo-private-ai-20260831-runtime-manifest-eu";
const releaseBucket = "azylgo-private-ai-20260831-release-evidence-eu";
const modelBucket = "azylgo-private-ai-models-eu-20260831";

function digest(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

// Phase B consumes the immutable external bootstrap record, not the mutable
// repository governance record that becomes v2 at S1 promotion.
function phaseBExternalGovernanceFixture() {
  return {
    schemaVersion: "azylgo.private-ai.dpia-operations-approval.v1",
    recordId: "private-ai-production-approval-2026-09-01",
    decision: "approved-with-mandatory-controls",
    approvedAt: "2026-09-01T14:26:50Z",
    approval: {
      controller: "AzylGo",
      signerRole: "data-controller-and-production-owner",
      authoritySource: "explicit-production-release-authorization-in-owner-controlled-codex-session-2026-09-01",
      signatureType: "repository-record-bound-to-file-sha256-and-release-commit",
      legalCounselOpinionClaimed: false,
      scope: "inference-only-private-ai-production-v1",
    },
    processing: {
      automatedLegalDecisionMaking: false,
      modelTrainingFromDossierContent: false,
      externalHostedAiReceivesDossierContent: false,
      realDossierEvaluationAllowed: false,
      humanConfirmationRequiredForConsequentialOutput: true,
    },
    mandatoryControls: {
      retentionAndPurge: [
        "audit-archive-accepts-only-pseudonymous-metadata-never-dossier-content",
      ],
    },
    riskAssessment: [
      ["R1-data-exfiltration", "low"],
      ["R2-inaccurate-or-invented-output", "medium"],
      ["R3-cross-dossier-access", "low"],
      ["R4-sensitive-data-retained-too-long", "medium"],
      ["R5-model-or-image-supply-chain-substitution", "low"],
      ["R6-service-unavailability-or-cost-runaway", "low"],
    ].map(([id, residualRisk]) => ({
      id,
      controls: ["control-1", "control-2", "control-3"],
      residualRisk,
      accepted: true,
    })),
    operations: {
      onCallOwner: "AzylGo production owner",
      privacyIncidentOwner: "AzylGo data controller",
      costOwner: "AzylGo production owner",
      incidentResponse: ["disable", "stop", "rotate", "assess", "restore"],
      keyRotation: ["tunnel", "model", "wrap", "tls", "kms"],
      rollback: ["disable", "rollback", "preserve", "verify"],
      activationConditions: [
        "all-container-signatures-and-sboms-verified",
        "synthetic-multilingual-evaluation-passed",
        "live-no-egress-and-scale-from-zero-recovery-passed",
        "certificate-and-private-routing-evidence-passed",
        "one-independent-release-review-passed",
      ],
    },
    residualRiskDecision: {
      accepted: true,
      reassessmentTriggers: ["training", "model", "region", "incident", "human-review", "retention"],
    },
  };
}

function ref(name, value = name) {
  return { object: `gs://${manifestBucket}/${name}#${Math.max(1, name.length)}`, sha256: digest(value) };
}

function canonicalRecord(value, object, generation = "1") {
  const bytes = Buffer.from(`${canonicalJson(value)}\n`);
  return {
    value,
    bytes,
    ref: { object: `${object}#${generation}`, sha256: sha256Hex(bytes) },
  };
}

function fakeGcsRunner(store) {
  let nextGeneration = 100;
  return (command, args) => {
    assert.equal(command, "gcloud");
    if (args[0] === "storage" && args[1] === "cp") {
      const [source, destination] = args.slice(2, 4);
      if (destination.startsWith("gs://")) {
        const object = destination.replace(/#[1-9][0-9]*$/u, "");
        if (args.includes("--if-generation-match=0") && store.has(object)) {
          throw new Error("412 precondition failed");
        }
        store.set(object, { bytes: readFileSync(source), generation: String(nextGeneration += 1) });
        return "";
      }
      if (source.startsWith("gs://")) {
        const object = source.replace(/#[1-9][0-9]*$/u, "");
        const existing = store.get(object);
        if (!existing) throw new Error("404 object not found");
        writeFileSync(destination, existing.bytes);
        return "";
      }
    }
    if (args[0] === "storage" && args[1] === "objects" && args[2] === "describe") {
      const object = args[3].replace(/#[1-9][0-9]*$/u, "");
      const existing = store.get(object);
      if (!existing) throw new Error("404 object not found");
      const match = /^gs:\/\/([^/]+)\/(.+)$/u.exec(object);
      return JSON.stringify({ bucket: match[1], name: match[2], generation: existing.generation });
    }
    throw new Error(`unexpected fake gcloud invocation: ${args.join(" ")}`);
  };
}

function fakeGcsCreateOnly(store) {
  let nextGeneration = 100;
  return async ({ bytes, object }) => {
    if (store.has(object)) throw new GcsCreateOnlyAlreadyExistsError();
    const generation = String(nextGeneration += 1);
    store.set(object, { bytes: Buffer.from(bytes), generation });
    const match = /^gs:\/\/([^/]+)\/(.+)$/u.exec(object);
    return Object.freeze({ object: `${object}#${generation}`, bucket: match[1], name: match[2], generation });
  };
}

function workflow(sha) {
  return {
    repository: "azylgo/azylgo",
    ref: "refs/heads/main",
    eventName: "workflow_dispatch",
    workflow: ".github/workflows/private-ai-runtime-release.yml",
    workflowSha: sha,
    runId: "123456789",
    runAttempt: "1",
  };
}

async function baseFixture() {
  const [candidate, profile] = await Promise.all([
    readFile(new URL("./fixtures/private-ai-runtime-release/s0/model-manifest.candidate.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("./fixtures/private-ai-runtime-release/s0/profile.release.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const manifestCanonicalSha256 = canonicalSha256(candidate);
  const profileCanonicalSha256 = canonicalSha256(profile);
  const phaseB = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-evidence.v1",
    status: "verified",
    phase: "B",
    activationAllowedByThisRecordAlone: false,
    sourceSha,
    specSha256: digest("spec"),
    candidate: {
      manifestSha256: manifestCanonicalSha256,
      profileSha256: profileCanonicalSha256,
      status: "candidate-disabled",
      activationAllowed: false,
    },
    gpuProof: {
      terminalStateVerified: true,
      dynamicConfigurationScrubbed: true,
      image: `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/azylgo-private-ai/gpu@sha256:${digest("gpu")}`,
      evidenceObject: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/gpu.json#10`,
    },
    distributedPreflight: {
      image: `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/azylgo-private-ai/preflight@sha256:${digest("preflight")}`,
      evidenceObject: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/preflight.json#11`,
    },
  };
  const phaseBBytes = Buffer.from(canonicalJson(phaseB) + "\n");
  const phaseBReference = {
    object: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/evidence.json#12`,
    sha256: sha256Hex(phaseBBytes),
  };
  const staged = materializeStageCandidate({
    candidate,
    profile,
    phaseB,
    phaseBBytes,
    phaseBObject: phaseBReference.object,
    phaseBSha256: phaseBReference.sha256,
    sourceSha,
  });
  const prefix = `runtime-candidates/${sourceSha}`;
  const stageReceipt = {
    schemaVersion: STAGE_CANDIDATE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    phaseB: phaseBReference,
    candidate: {
      baseManifestCanonicalSha256: staged.baseManifestCanonicalSha256,
      isolatedManifestCanonicalSha256: staged.isolatedManifestCanonicalSha256,
      profileCanonicalSha256: staged.profileCanonicalSha256,
      manifest: {
        object: `gs://${manifestBucket}/${prefix}/${staged.isolatedManifestCanonicalSha256}/model-manifest.json#20`,
        rawSha256: sha256Hex(canonicalJson(staged.manifest) + "\n"),
        canonicalSha256: staged.isolatedManifestCanonicalSha256,
      },
      profile: {
        object: `gs://${manifestBucket}/${prefix}/${staged.profileCanonicalSha256}/profile.release.json#21`,
        rawSha256: sha256Hex(canonicalJson(staged.profile) + "\n"),
        canonicalSha256: staged.profileCanonicalSha256,
      },
    },
    workflow: workflow(sourceSha),
    mutations: { createOrVerifyExactExisting: true, objectsCreatedOrVerified: 2, readbackVerified: true },
    contentFree: true,
  };
  return { candidate, profile, phaseB, phaseBBytes, phaseBReference, staged, stageReceipt };
}

test("S0 preflight rejects enrichment gaps and records reviewed immutable sources", async () => {
  const { candidate, profile } = await baseFixture();
  const preflight = materializeS0Preflight({ candidate, profile, sourceSha });
  assert.equal(preflight.status, "verified");
  assert.equal(preflight.candidate.fullyPopulatedBeforePhaseB, true);
  assert.match(preflight.candidate.fieldSources["models.structured-reasoning.runtime"].version, /image-release-spec/);
  const incomplete = structuredClone(candidate);
  incomplete.models[0].runtime.version = null;
  assert.throws(
    () => validateS0BaseCandidate({ candidate: incomplete, profile, sourceSha }),
    /S0_BASE_CANDIDATE_INCOMPLETE/,
  );
  const enrichedAfterPhaseB = structuredClone(candidate);
  enrichedAfterPhaseB.models[0].runtime.version = "invented-after-phase-b";
  assert.throws(
    () => validateS0BaseCandidate({ candidate: enrichedAfterPhaseB, profile, sourceSha }),
    /S0_RUNTIME_LOCK_MISMATCH:ocr-layout/,
  );
});

test("S0 unit inputs are immutable fixtures while stage-production retains exact checked-in P gates", async () => {
  const [testText, controllerText, fixtureCandidate] = await Promise.all([
    readFile(new URL(import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url), "utf8"),
    readFile(new URL("./fixtures/private-ai-runtime-release/s0/model-manifest.candidate.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  assert.match(testText, /fixtures\/private-ai-runtime-release\/s0\/model-manifest\.candidate\.json/u);
  assert.match(testText, /fixtures\/private-ai-runtime-release\/s0\/profile\.release\.json/u);
  assert.doesNotMatch(testText, /readFile\(new URL\("\.\.\/private-ai\/model-manifest\.candidate\.json"/u);
  assert.equal(fixtureCandidate.status, "candidate-disabled");
  assert.equal(fixtureCandidate.activation.allowed, false);
  assert.match(controllerText, /P_MANIFEST_NOT_EXACT_PROMOTION/u);
  assert.match(controllerText, /P_PROFILE_NOT_EXACT_PROMOTION/u);
  assert.match(controllerText, /P_BOUNDARY_NOT_EXACT_PROMOTION/u);
});

test("stage-candidate adds only exact isolatedEvidence and preserves the S0 base digest", async () => {
  const { candidate, staged, stageReceipt } = await baseFixture();
  const stripped = structuredClone(staged.manifest);
  delete stripped.isolatedEvidence;
  assert.deepEqual(stripped, candidate);
  assert.equal(canonicalSha256(stripped), staged.baseManifestCanonicalSha256);
  assert.equal(staged.manifest.status, "candidate-disabled");
  assert.equal(staged.manifest.activation.allowed, false);
  assert.equal(staged.manifest.isolatedEvidence.servingAllowed, false);
  assert.equal(staged.manifest.isolatedEvidence.realDossierDataAllowed, false);

  const producedLater = structuredClone(stageReceipt);
  producedLater.workflow = workflow(producerSha);
  assert.equal(validateStageCandidateReceipt(producedLater, { sourceSha, producerSha }), producedLater);
  assert.throws(
    () => validateStageCandidateReceipt(producedLater, { sourceSha }),
    /WORKFLOW_SHA_INVALID/u,
  );
  assert.throws(
    () => validateStageCandidateReceipt(producedLater, { sourceSha, producerSha: reviewSha }),
    /WORKFLOW_BINDING_INVALID/u,
  );
});

test("Phase-B bootstrap accepts the immutable DPIA operations approval v1 and rejects altered governance", () => {
  const governance = phaseBExternalGovernanceFixture();
  assert.equal(validatePhaseBGovernanceApproval(governance), governance);

  const rejected = structuredClone(governance);
  rejected.decision = "rejected";
  assert.throws(
    () => validatePhaseBGovernanceApproval(rejected),
    /PHASE_B_GOVERNANCE_BINDING_INVALID/u,
  );

  const s1Governance = structuredClone(governance);
  s1Governance.schemaVersion = "azylgo.private-ai.dpia-operations-approval.v2";
  assert.throws(
    () => validatePhaseBGovernanceApproval(s1Governance),
    /PHASE_B_GOVERNANCE_BINDING_INVALID/u,
  );
});

test("runtime release accepts the canonical Phase-B v1 GPU measurement schema", () => {
  const imageReference = `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/azylgo-private-ai/gpu@sha256:${digest("gpu")}`;
  const evidence = {
    schemaVersion: "azylgo.private-ai.cloud-run-production-gpu-evidence.v1",
    status: "passed",
    activation: { allowed: false },
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    profileId: "gcp-cloud-run-europe-west4-split-l4-v1",
    region: "europe-west4",
    sourceSha,
    specSha256: digest("spec"),
    phaseA: {
      evidenceIndexObject: `gs://${releaseBucket}/phase-a.json#1`,
      evidenceIndexSha256: digest("phase-a"),
      buildSetSha256: digest("build-set"),
    },
    candidate: { manifestSha256: digest("manifest"), status: "candidate-disabled", activationAllowed: false },
    image: {
      reference: imageReference,
      manifestDigest: `sha256:${digest("gpu")}`,
      signatureBundleSha256: digest("signature"),
      signerPublicKeySha256: digest("signer"),
    },
    imageReference,
    artifactId: "openai-gpt-oss-20b-mxfp4",
    artifactRootDigest: digest("artifact"),
    modelId: "openai/gpt-oss-20b",
    modelRevision: "1".repeat(40),
    gpu: {
      model: "NVIDIA L4",
      count: 1,
      totalVramMiB: 23034,
      driverVersion: "580.126.20",
      cudaRuntime: "12.9",
      peakVramMiB: 19276,
      readinessDurationMs: 228044,
      inferenceDurationMs: 4007,
    },
    syntheticOutputDigest: `sha256:${digest("synthetic")}`,
    execution: {
      resourceType: "job",
      jobName: "azylgo-private-ai-production-gpu-proof",
      executionName: "azylgo-private-ai-production-gpu-proof-wnnzd",
      taskIndex: 0,
      taskCount: 1,
      parallelism: 1,
      maxRetries: 0,
    },
    startedAt: "2026-09-03T01:25:34Z",
    finishedAt: "2026-09-03T01:29:40Z",
    durationMs: 246329,
  };
  assert.doesNotThrow(() => validateGpuEvidenceExact(evidence));

  const drifted = structuredClone(evidence);
  drifted.gpu.memoryTotalMiB = drifted.gpu.totalVramMiB;
  drifted.gpu.cudaRuntimeVersion = drifted.gpu.cudaRuntime;
  delete drifted.gpu.totalVramMiB;
  delete drifted.gpu.cudaRuntime;
  assert.throws(() => validateGpuEvidenceExact(drifted), /PHASE_B_GPU_MEASUREMENT_SCHEMA_INVALID/u);
});

test("stage-candidate Phase-B chain rejects unknown fields and wrong checked-in spec bindings before staging", async () => {
  const [{ candidate, profile }, spec] = await Promise.all([
    baseFixture(),
    readFile(new URL("../private-ai/release/cloud-run-images/image-release-spec.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const specSha256 = canonicalSha256(spec);
  const phaseARef = ref(`phase-a/${sourceSha}/index.json`, "phase-a");
  const buildSetRef = ref(`phase-a/${sourceSha}/build-set.json`, "build-set");
  const gpuRef = ref(`phase-b/${sourceSha}/gpu.json`, "gpu-evidence");
  const distributedRef = ref(`phase-b/${sourceSha}/distributed.json`, "distributed-evidence");
  const exactEnvelope = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-evidence.v1",
    status: "verified",
    phase: "B",
    activationAllowedByThisRecordAlone: false,
    candidate: {
      manifestPath: "/evidence/not-yet-validated/model-manifest.candidate.json",
      manifestSha256: canonicalSha256(candidate),
      profilePath: "/evidence/not-yet-validated/profile.release.json",
      profileSha256: canonicalSha256(profile),
      status: "candidate-disabled",
      activationAllowed: false,
    },
    sourceSha,
    specSha256,
    executionId: "phase-b-execution-123",
    phaseA: {
      evidenceIndexObject: phaseARef.object,
      evidenceIndexSha256: phaseARef.sha256,
      buildSetObject: buildSetRef.object,
      buildSetSha256: buildSetRef.sha256,
    },
    gpuProof: {
      evidenceObject: gpuRef.object,
      evidenceSha256: gpuRef.sha256,
      execution: "gpu-execution-123",
      job: spec.bootstrap.productionGpuProofJob,
      image: `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/azylgo-private-ai/gpu@sha256:${digest("gpu")}`,
      terminalStateVerified: true,
      dynamicConfigurationScrubbed: true,
      startupDiagnosticsLauncher: {
        object: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/${specSha256}/${phaseARef.sha256}/runtime-tools/${digest("launcher")}/vllm-startup-diagnostics.py.json#17`,
        sha256: digest("launcher"),
        repositoryPath: "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py",
      },
      offlineHarmonyVocab: {
        name: "o200k_base.tiktoken",
        sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
        sizeBytes: 3_613_922,
        sha256: "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
        transportObject: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/${specSha256}/${phaseARef.sha256}/runtime-tools/harmony/446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d/o200k_base.tiktoken.json#18`,
        transportSha256: "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f",
      },
    },
    distributedPreflight: {
      evidenceObject: distributedRef.object,
      evidenceSha256: distributedRef.sha256,
      execution: `${spec.bootstrap.distributedPreflightJob}-123`,
      image: `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/azylgo-private-ai/preflight@sha256:${digest("preflight")}`,
    },
  };
  const inert = canonicalRecord({}, `gs://${releaseBucket}/inert.json`);
  const invoke = (phaseB) => validateCanonicalPhaseBChain({
    spec,
    candidate,
    profile,
    sourceSha,
    phaseBRecord: canonicalRecord(
      phaseB,
      `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/${specSha256}/${phaseARef.sha256}/phase-b-evidence.json`,
    ),
    phaseARecord: inert,
    buildSetRecord: inert,
    gpuRecord: inert,
    distributedRecord: inert,
    networkRecord: inert,
    governanceRecord: inert,
  });
  assert.throws(() => invoke({ ...exactEnvelope, unexpected: true }), /PHASE_B_SCHEMA_INVALID/u);
  assert.throws(() => invoke({ ...exactEnvelope, specSha256: digest("wrong-spec") }), /PHASE_B_RELEASE_BINDING_INVALID/u);
});

function jobContractFixture(stageReceipt) {
  const image = `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/azylgo-private-ai/gateway-runtime@sha256:${digest("gateway")}`;
  return {
    schemaVersion: "azylgo.private-ai.runtime-evidence-job-contract-receipt.v1",
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    stageCandidateReceipt: ref(`runtime-candidates/${sourceSha}/stage/receipt.json`, "stage"),
    terraform: {
      savedPlanSha256: digest("plan"),
      savedPlanApplied: true,
      provisionResources: true,
      provisionRuntimeCandidate: true,
      activateRuntime: false,
    },
    launchDescriptor: {
      object: `gs://azylgo-private-ai-20260831-runtime-evidence-launch-eu/runtime-evidence-launch/${sourceSha}/launch.json#99`,
      rawSha256: digest("launch"),
    },
    job: {
      projectId: "azylgo-private-ai-20260831",
      region: "europe-west4",
      sourceSha,
      jobName: "azylgo-private-ai-runtime-evidence",
      serviceAccount: "azylgo-ai-runtime-evidence@azylgo-private-ai-20260831.iam.gserviceaccount.com",
      policySha256: digest("policy"),
      gatewayService: "azylgo-private-ai-gateway",
      launchDescriptorObject: `gs://azylgo-private-ai-20260831-runtime-evidence-launch-eu/runtime-evidence-launch/${sourceSha}/launch.json`,
      launchDescriptorPublisher: "foundation-bootstrap-same-plan-principal-v1",
      stageCandidateReceipt: ref(`runtime-candidates/${sourceSha}/stage/receipt.json`, "stage"),
      taskCount: 1,
      parallelism: 1,
      maxRetries: 0,
      externalTimeoutSeconds: 2700,
      internalDeadlineSeconds: 2400,
      candidatePhaseOnly: true,
      executionAuthorityActive: true,
      executionOverridesAllowed: false,
      inertAfterActivation: false,
      candidateManifest: {
        object: stageReceipt.candidate.manifest.object.replace(/#[1-9][0-9]*$/, ""),
        baseCanonicalSha256: stageReceipt.candidate.baseManifestCanonicalSha256,
        generatedCanonicalSha256: stageReceipt.candidate.isolatedManifestCanonicalSha256,
      },
      candidateProfile: {
        object: stageReceipt.candidate.profile.object.replace(/#[1-9][0-9]*$/, ""),
        canonicalSha256: stageReceipt.candidate.profileCanonicalSha256,
      },
      phaseB: stageReceipt.phaseB,
      outputObject: `gs://${releaseBucket}/runtime-evidence/${sourceSha}/evidence.json`,
      casBucket: "azylgo-private-ai-20260831-runtime-state-eu",
      privateOrigin: "https://private-ai-origin.azylgo.pl:8443",
      container: { name: "runtime-evidence", image, command: ["node"], args: ["src/runtime-evidence-probe.mjs"], cpu: "1", memory: "1Gi" },
      hmacSecret: { secretId: "azylgo-private-ai-tunnel-hmac", version: "7", mountPath: "/runtime-secrets", filePath: "/runtime-secrets/tunnel_hmac_secret", fileMode: 256 },
      network: { egress: "ALL_TRAFFIC", network: "azylgo-private-ai-runtime", subnetwork: "azylgo-private-ai-runtime-europe-west4", tags: ["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"] },
    },
    contentFree: true,
  };
}

function liveJobFixture(contract) {
  const job = contract.job;
  return {
    name: `projects/${job.projectId}/locations/${job.region}/jobs/${job.jobName}`,
    effectiveAnnotations: { "azylgo.pl/private-ai-policy-sha256": job.policySha256 },
    conditions: [{ type: "Ready", state: "CONDITION_SUCCEEDED" }],
    template: {
      taskCount: 1,
      parallelism: 1,
      template: {
        serviceAccount: job.serviceAccount,
        executionEnvironment: "EXECUTION_ENVIRONMENT_GEN2",
        timeout: "2700s",
        maxRetries: 0,
        containers: [{
          name: "runtime-evidence",
          image: job.container.image,
          command: ["node"],
          args: ["src/runtime-evidence-probe.mjs"],
          env: Object.entries(expectedRuntimeEvidenceEnvironment(contract)).map(([name, value]) => ({ name, value })),
          resources: { limits: { cpu: "1", memory: "1Gi" } },
          volumeMounts: [{ name: "tunnel-hmac", mountPath: "/runtime-secrets" }],
        }],
        volumes: [{
          name: "tunnel-hmac",
          secret: { secret: job.hmacSecret.secretId, items: [{ version: "7", path: "tunnel_hmac_secret", mode: 256 }] },
        }],
        vpcAccess: {
          egress: "ALL_TRAFFIC",
          networkInterfaces: [{
            network: job.network.network,
            subnetwork: job.network.subnetwork,
            tags: job.network.tags,
          }],
        },
      },
    },
  };
}

test("live Job verification is exact and terminal execution cannot hide retry or failure", async () => {
  const { stageReceipt } = await baseFixture();
  const contract = jobContractFixture(stageReceipt);
  assert.equal(validateJobContractReceipt(contract, {
    sourceSha,
    stageReceipt,
    stageReceiptReference: contract.stageCandidateReceipt,
  }), contract);
  const live = liveJobFixture(contract);
  assert.deepEqual(assertRuntimeEvidenceJob(live, contract), {
    name: contract.job.jobName,
    taskCount: 1,
    parallelism: 1,
    maxRetries: 0,
  });
  const drift = structuredClone(live);
  drift.template.template.containers[0].env.push({ name: "UNREVIEWED_OVERRIDE", value: "true" });
  assert.throws(() => assertRuntimeEvidenceJob(drift, contract), /LIVE_JOB_ENVIRONMENT_NOT_EXACT/);
  const v1 = {
    apiVersion: "run.googleapis.com/v1",
    kind: "Job",
    metadata: {
      name: contract.job.jobName,
      namespace: "291639796625",
      labels: { "cloud.googleapis.com/location": contract.job.region },
      annotations: { "azylgo.pl/private-ai-policy-sha256": contract.job.policySha256 },
    },
    spec: {
      template: {
        metadata: { annotations: {
          "run.googleapis.com/execution-environment": "gen2",
          "run.googleapis.com/network-interfaces": JSON.stringify([{
            network: contract.job.network.network,
            subnetwork: contract.job.network.subnetwork,
            tags: contract.job.network.tags,
          }]),
          "run.googleapis.com/vpc-access-egress": "all-traffic",
        } },
        spec: {
          taskCount: 1,
          parallelism: 1,
          template: { spec: {
            serviceAccountName: contract.job.serviceAccount,
            timeoutSeconds: 2700,
            maxRetries: 0,
            containers: live.template.template.containers,
            volumes: [{
              name: "tunnel-hmac",
              secret: { secretName: contract.job.hmacSecret.secretId, items: [{ key: "7", path: "tunnel_hmac_secret", mode: 256 }] },
            }],
          } },
        },
      },
    },
    status: { conditions: [{ type: "Ready", status: "True" }] },
  };
  assert.equal(assertRuntimeEvidenceJob(v1, contract).maxRetries, 0);
  const v1UsingV2VersionField = structuredClone(v1);
  const v1Item = v1UsingV2VersionField.spec.template.spec.template.spec.volumes[0].secret.items[0];
  v1Item.version = v1Item.key;
  delete v1Item.key;
  assert.throws(
    () => assertRuntimeEvidenceJob(v1UsingV2VersionField, contract),
    /LIVE_JOB_SECRET_VERSION_MISMATCH/u,
  );
  const v2UsingV1KeyField = structuredClone(live);
  const v2Item = v2UsingV1KeyField.template.template.volumes[0].secret.items[0];
  v2Item.key = v2Item.version;
  delete v2Item.version;
  assert.throws(
    () => assertRuntimeEvidenceJob(v2UsingV1KeyField, contract),
    /LIVE_JOB_SECRET_VERSION_MISMATCH/u,
  );
  const mixedV1SecretShape = structuredClone(v1);
  mixedV1SecretShape.spec.template.spec.template.spec.volumes[0].secret.items[0].version = "7";
  assert.throws(
    () => assertRuntimeEvidenceJob(mixedV1SecretShape, contract),
    /LIVE_JOB_SECRET_VERSION_MISMATCH/u,
  );
  const numericV1SecretVersion = structuredClone(v1);
  numericV1SecretVersion.spec.template.spec.template.spec.volumes[0].secret.items[0].key = 7;
  assert.throws(
    () => assertRuntimeEvidenceJob(numericV1SecretVersion, contract),
    /LIVE_JOB_SECRET_VERSION_MISMATCH/u,
  );
  const execution = {
    name: `projects/${contract.job.projectId}/locations/${contract.job.region}/jobs/${contract.job.jobName}/executions/${contract.job.jobName}-abc12`,
    labels: { "run.googleapis.com/job": contract.job.jobName },
    conditions: [{ type: "Completed", state: "CONDITION_SUCCEEDED" }],
    succeededCount: 1,
    failedCount: 0,
    taskCount: 1,
    parallelism: 1,
    template: { maxRetries: 0 },
  };
  assert.match(assertTerminalExecution(execution, contract).executionNameSha256, /^[a-f0-9]{64}$/);
  execution.template.maxRetries = 1;
  assert.throws(() => assertTerminalExecution(execution, contract), /EXECUTION_NOT_TERMINAL_SUCCESS/);
});

test("run-evidence commits a fixed-path create-only one-shot intent before its sole Job start", async () => {
  const { stageReceipt } = await baseFixture();
  const jobContract = jobContractFixture(stageReceipt);
  const jobContractReference = ref(`runtime-candidates/${sourceSha}/job-contract.json`, "job-contract");
  const intent = {
    schemaVersion: EXECUTION_INTENT_SCHEMA,
    status: "committed",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    jobContractReceipt: jobContractReference,
    job: {
      projectId: jobContract.job.projectId,
      region: jobContract.job.region,
      jobName: jobContract.job.jobName,
      policySha256: jobContract.job.policySha256,
    },
    workflow: workflow(sourceSha),
    executionPolicy: {
      maximumStarts: 1,
      automaticRetries: 0,
      overridesAllowed: false,
      resumeAfterIntentForbidden: true,
    },
    contentFree: true,
  };
  validateExecutionIntent(intent, { sourceSha, jobContract, jobContractReference });
  const tempRoot = await mkdtemp(join(tmpdir(), "azylgo-runtime-intent-"));
  try {
    const store = new Map();
    const records = new GcsRecords({
      runCommand: fakeGcsRunner(store), tempRoot, createOnlyUpload: fakeGcsCreateOnly(store),
    });
    const object = `gs://${manifestBucket}/runtime-candidates/${sourceSha}/${jobContractReference.sha256}/runtime-evidence-execution-intent.json`;
    const upload = await records.uploadJson(intent, object, "EXECUTION_INTENT");
    const intentReference = { object: upload.object, sha256: upload.rawSha256 };
    validateExecutionIntent(intent, {
      sourceSha,
      jobContract,
      jobContractReference,
      intentReference,
    });
    await assert.rejects(
      records.uploadJson(intent, object, "EXECUTION_INTENT"),
      /GCS_CREATE_ONLY_ALREADY_EXISTS/u,
    );
    const wrongAttempt = structuredClone(intent);
    wrongAttempt.workflow.runAttempt = "2";
    await assert.rejects(
      records.uploadJson(wrongAttempt, object, "EXECUTION_INTENT"),
      /GCS_CREATE_ONLY_ALREADY_EXISTS/u,
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
  const controllerText = await readFile(
    new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url),
    "utf8",
  );
  const runEvidenceText = controllerText.slice(
    controllerText.indexOf("async function runEvidence"),
    controllerText.indexOf("async function verifyReceipt"),
  );
  assert.ok(runEvidenceText.indexOf("records.uploadJson(intent") < runEvidenceText.indexOf("executeJobOnce(runCommand"));
  assert.equal((runEvidenceText.match(/executeJobOnce\(runCommand/gu) || []).length, 1);
  assert.doesNotMatch(runEvidenceText, /uploadDeterministicJson\(intent/u);
});

test("deterministic release objects resume only by byte-exact verification while receipts stay create-only", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "azylgo-runtime-resume-"));
  try {
    const store = new Map();
    const records = new GcsRecords({
      runCommand: fakeGcsRunner(store), tempRoot, createOnlyUpload: fakeGcsCreateOnly(store),
    });
    const object = `gs://${manifestBucket}/runtime-candidates/${sourceSha}/${digest("deterministic")}/model-manifest.json`;
    const first = await records.uploadDeterministicJson({ status: "candidate-disabled", sourceSha }, object, "CANDIDATE_MANIFEST");
    const resumed = await records.uploadDeterministicJson({ sourceSha, status: "candidate-disabled" }, object, "CANDIDATE_MANIFEST");
    assert.equal(first.disposition, "created");
    assert.equal(resumed.disposition, "verified-exact-existing");
    assert.equal(resumed.object, first.object);
    await assert.rejects(
      records.uploadDeterministicJson({ status: "production-active", sourceSha }, object, "CANDIDATE_MANIFEST"),
      /CANDIDATE_MANIFEST_EXISTING_OBJECT_CONFLICT/u,
    );

    let gcloudCalls = 0;
    const failClosed = new GcsRecords({
      tempRoot,
      runCommand: () => {
        gcloudCalls += 1;
        throw new Error("unexpected describe or readback");
      },
      createOnlyUpload: async () => { throw new Error("GCS_CREATE_ONLY_HTTP_500"); },
    });
    await assert.rejects(
      failClosed.uploadDeterministicJson({ sourceSha, status: "candidate-disabled" }, object, "CANDIDATE_MANIFEST"),
      /GCS_CREATE_ONLY_HTTP_500/u,
    );
    assert.equal(gcloudCalls, 0);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
  const controllerText = await readFile(
    new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url),
    "utf8",
  );
  const receiptText = controllerText.slice(
    controllerText.indexOf("async function publishReceipt"),
    controllerText.indexOf("async function loadAndVerifyStage"),
  );
  assert.match(receiptText, /records\.uploadBytes\(bytes, object, "RECEIPT"\)/u);
  assert.doesNotMatch(receiptText, /uploadDeterministic/u);
});

test("runtime staging keeps canonical internal records and accepts raw-bound external bootstrap JSON", async () => {
  const { stageReceipt } = await baseFixture();
  const tempRoot = await mkdtemp(join(tmpdir(), "azylgo-runtime-tools-"));
  try {
    const object = `gs://${releaseBucket}/private-ai-release/phase-b/runtime-tools/launcher.py.json`;
    const bytes = Buffer.from("#!/usr/bin/env python3\n");
    const store = new Map([[object, { bytes, generation: "41" }]]);
    const records = new GcsRecords({
      runCommand: fakeGcsRunner(store), tempRoot, createOnlyUpload: fakeGcsCreateOnly(store),
    });
    const downloaded = await records.downloadBytes({ object: `${object}#41`, sha256: sha256Hex(bytes) }, "LAUNCHER");
    assert.deepEqual(downloaded.bytes, bytes);
    await assert.rejects(
      records.downloadBytes({ object: `${object}#41`, sha256: "0".repeat(64) }, "LAUNCHER"),
      /LAUNCHER_DIGEST_MISMATCH/u,
    );

    const externalObject = `gs://${releaseBucket}/private-ai-release/bootstrap/governance/v1.json`;
    const externalValue = phaseBExternalGovernanceFixture();
    const externalBytes = Buffer.from(`${JSON.stringify(externalValue, null, 2).replaceAll("\n", "\r\n")}\r\n`);
    store.set(externalObject, { bytes: externalBytes, generation: "42" });
    const externalReference = {
      object: `${externalObject}#42`,
      sha256: sha256Hex(externalBytes),
    };
    const external = await records.downloadExternalJson(externalReference, "PHASE_B_GOVERNANCE");
    assert.deepEqual(external.value, externalValue);
    assert.deepEqual(external.bytes, externalBytes);
    await assert.rejects(
      records.download(externalReference, "PHASE_B_GOVERNANCE"),
      /PHASE_B_GOVERNANCE_BYTES_NOT_CANONICAL/u,
    );

    const compactObject = `gs://${manifestBucket}/runtime-candidates/${sourceSha}/job-contract.json`;
    const compactValue = jobContractFixture(stageReceipt);
    const compactBytes = Buffer.from(`${JSON.stringify(compactValue)}\n`);
    store.set(compactObject, { bytes: compactBytes, generation: "43" });
    const compactReference = {
      object: `${compactObject}#43`,
      sha256: sha256Hex(compactBytes),
    };
    const compact = await records.downloadCompactJson(compactReference, "JOB_CONTRACT_RECEIPT");
    assert.deepEqual(compact.value, compactValue);
    await assert.rejects(
      records.download(compactReference, "JOB_CONTRACT_RECEIPT"),
      /JOB_CONTRACT_RECEIPT_BYTES_NOT_CANONICAL/u,
    );

    const rejectedEncodings = [
      { bytes: Buffer.from(`${JSON.stringify(compactValue, null, 2)}\n`), code: /BYTES_NOT_COMPACT_JSON/u },
      { bytes: Buffer.from(`${JSON.stringify(compactValue)}\r\n`), code: /BYTES_NOT_COMPACT_JSON/u },
      { bytes: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), compactBytes]), code: /JSON_INVALID/u },
      {
        bytes: Buffer.from(`{"status":"tampered",${JSON.stringify(compactValue).slice(1)}\n`),
        code: /BYTES_NOT_COMPACT_JSON/u,
      },
    ];
    for (const [index, rejected] of rejectedEncodings.entries()) {
      const rejectedObject = `gs://${manifestBucket}/runtime-candidates/${sourceSha}/rejected-job-contract-${index}.json`;
      const generation = String(44 + index);
      store.set(rejectedObject, { bytes: rejected.bytes, generation });
      await assert.rejects(
        records.downloadCompactJson({
          object: `${rejectedObject}#${generation}`,
          sha256: sha256Hex(rejected.bytes),
        }, "JOB_CONTRACT_RECEIPT"),
        rejected.code,
      );
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
  const [controllerText, contractText] = await Promise.all([
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(controllerText, /records\.downloadBytes\(launcherReference, "PHASE_B_GPU_LAUNCHER"\)/u);
  assert.match(controllerText, /records\.download\(harmonyTransportReference, "PHASE_B_HARMONY_TRANSPORT"\)/u);
  assert.match(controllerText, /records\.downloadExternalJson\(distributedInputs\.network, "PHASE_B_NETWORK"\)/u);
  assert.match(controllerText, /records\.downloadExternalJson\(distributedInputs\.governance, "PHASE_B_GOVERNANCE"\)/u);
  assert.match(controllerText, /records\.downloadCompactJson\(jobReference, "JOB_CONTRACT_RECEIPT"\)/u);
  assert.match(contractText, /HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f"/u);
  assert.match(contractText, /harmonyBytes\.toString\("base64"\) !== harmonyTransport\.bytesBase64/u);
  assert.match(contractText, /sha256Hex\(harmonyBytes\) !== HARMONY_VOCAB_SHA256/u);
});

test("R accepts the immutable old-S0 v1 verification receipt with its historical four blockers", () => {
  const historical = {
    schemaVersion: VERIFY_EVIDENCE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    runEvidenceReceipt: ref(`runtime-candidates/${sourceSha}/run-evidence/receipt.json`, "run"),
    stageCandidateReceipt: ref(`runtime-candidates/${sourceSha}/stage-candidate-receipt.json`, "stage"),
    jobContractReceipt: ref(`runtime-candidates/${sourceSha}/job-contract/receipt.json`, "job"),
    runtimeEvidence: ref(`runtime-candidates/${sourceSha}/runtime-evidence/evidence.json`, "runtime"),
    verifiedBindings: {
      source: true,
      phaseB: true,
      candidateManifest: true,
      candidateProfile: true,
      launchDescriptor: true,
      jobPolicy: true,
      executionTerminalSuccess: true,
      outputGeneration: true,
      outputRawSha256: true,
    },
    workflow: workflow(sourceSha),
    mutations: {
      nonReceiptCloudMutationsPerformed: false,
      receiptCreateOnly: true,
      receiptReadbackVerified: true,
    },
    remainingActivationRequirements: [
      "APPLIED_TOPOLOGY_REVIEW_REQUIRED",
      "INDEPENDENT_ACTIVATION_REVIEW_REQUIRED",
      "NETWORK_POLICY_ENFORCEMENT_EVIDENCE_REQUIRED",
      "RESET_SAFE_REPLAY_EVIDENCE_REQUIRED",
    ],
    contentFree: true,
  };
  assert.equal(validateVerificationReceipt(historical, { sourceSha, producerSha: sourceSha }), historical);
  const retroactivelyChanged = structuredClone(historical);
  retroactivelyChanged.remainingActivationRequirements.push(
    "TWELVE_REAL_REVIEWED_ACTIVATION_RECORDS_REQUIRED",
    "APPROVED_DPIA_AND_OPERATIONS_GATES_REQUIRED",
  );
  assert.throws(
    () => validateVerificationReceipt(retroactivelyChanged, { sourceSha, producerSha: sourceSha }),
    /VERIFY_EVIDENCE_REMAINING_GATES_INVALID/u,
  );
});

test("run and verification receipts require their explicit historical producer SHA", () => {
  const runReceipt = {
    schemaVersion: RUN_EVIDENCE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    stageCandidateReceipt: ref(`runtime-candidates/${sourceSha}/stage.json`, "stage"),
    jobContractReceipt: ref(`runtime-candidates/${sourceSha}/job.json`, "job"),
    executionIntent: ref(`runtime-candidates/${sourceSha}/intent.json`, "intent"),
    launchDescriptor: ref(`runtime-candidates/${sourceSha}/launch.json`, "launch"),
    execution: {
      resourceType: "cloud-run-job",
      executionNameSha256: digest("execution"),
      terminalSuccess: true,
      taskCount: 1,
      retryCount: 0,
    },
    evidence: ref(`runtime-evidence/${sourceSha}/evidence.json`, "evidence"),
    workflow: workflow(producerSha),
    mutations: {
      jobExecutionsStarted: 1,
      executionOverridesUsed: false,
      automaticRetries: 0,
      receiptCreateOnly: true,
      receiptReadbackVerified: true,
    },
    contentFree: true,
  };
  assert.equal(validateRunEvidenceReceipt(runReceipt, { sourceSha, producerSha }), runReceipt);
  assert.throws(() => validateRunEvidenceReceipt(runReceipt, { sourceSha }), /WORKFLOW_SHA_INVALID/u);
  assert.throws(
    () => validateRunEvidenceReceipt(runReceipt, { sourceSha, producerSha: reviewSha }),
    /WORKFLOW_BINDING_INVALID/u,
  );

  const verification = {
    schemaVersion: VERIFY_EVIDENCE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    runEvidenceReceipt: ref(`runtime-candidates/${sourceSha}/run.json`, "run"),
    stageCandidateReceipt: runReceipt.stageCandidateReceipt,
    jobContractReceipt: runReceipt.jobContractReceipt,
    runtimeEvidence: runReceipt.evidence,
    verifiedBindings: {
      source: true,
      phaseB: true,
      candidateManifest: true,
      candidateProfile: true,
      launchDescriptor: true,
      jobPolicy: true,
      executionTerminalSuccess: true,
      outputGeneration: true,
      outputRawSha256: true,
    },
    workflow: workflow(producerSha),
    mutations: {
      nonReceiptCloudMutationsPerformed: false,
      receiptCreateOnly: true,
      receiptReadbackVerified: true,
    },
    remainingActivationRequirements: [
      "APPLIED_TOPOLOGY_REVIEW_REQUIRED",
      "INDEPENDENT_ACTIVATION_REVIEW_REQUIRED",
      "NETWORK_POLICY_ENFORCEMENT_EVIDENCE_REQUIRED",
      "RESET_SAFE_REPLAY_EVIDENCE_REQUIRED",
    ],
    contentFree: true,
  };
  assert.equal(validateVerificationReceipt(verification, { sourceSha, producerSha }), verification);
  assert.throws(() => validateVerificationReceipt(verification, { sourceSha }), /WORKFLOW_SHA_INVALID/u);
  assert.throws(
    () => validateVerificationReceipt(verification, { sourceSha, producerSha: reviewSha }),
    /WORKFLOW_BINDING_INVALID/u,
  );
});

test("owner break-glass release authorization is identity, digest, evidence and time bound", async () => {
  const authorizationBytes = await readFile(new URL(
    "../private-ai/governance/owner-break-glass-authorization.2026-09-03.json", import.meta.url));
  const ownerAuthorization = JSON.parse(authorizationBytes);
  const ownerSourceSha = ownerAuthorization.sourceSha;
  const ownerReviewSha = "2".repeat(40);
  const ownerWorkflow = {
    repository: "azylgo/azylgo",
    ref: "refs/heads/main",
    eventName: "workflow_dispatch",
    workflow: ".github/workflows/private-ai-runtime-evidence-review.yml",
    workflowSha: ownerReviewSha,
    runId: "987654321",
    runAttempt: "1",
    environment: "private-ai-image-release-phase-b",
  };
  const authorizationRecordRawSha256 = sha256Hex(authorizationBytes);
  const evidenceBindingSha256 = digest("owner-evidence-binding");
  const authorizedAt = new Date(Date.parse(ownerAuthorization.authorizedAt) + 60_000).toISOString();
  const recordedAt = new Date(Date.parse(ownerAuthorization.authorizedAt) + 600_000).toISOString();
  const ownerConfirmation = ownerBreakGlassConfirmation({
    sourceSha: ownerSourceSha,
    reviewSha: ownerReviewSha,
  });
  const authorizationSha256 = ownerBreakGlassAuthorizationSha256({
    authorizationRecordRawSha256,
    sourceSha: ownerSourceSha,
    reviewSha: ownerReviewSha,
    workflow: ownerWorkflow,
    authorizerIdentitySha256: ownerAuthorization.authorizer.ownerIdentitySha256,
    evidenceBindingSha256,
    ownerConfirmation,
    authorizedAt,
  });
  const authorization = {
    kind: "repository-owner-break-glass-authorization",
    environment: "private-ai-image-release-phase-b",
    decision: "owner-authorized",
    identitySha256: ownerAuthorization.authorizer.ownerIdentitySha256,
    authorizationSha256,
    authorizationRecordPath: OWNER_BREAK_GLASS_RECORD_PATH,
    authorizationRecordRawSha256,
    evidenceBindingSha256,
    independentReviewCompleted: false,
    ownerBreakGlassAuthorizationRecorded: true,
    authorizedAt,
    recordedAt,
  };
  const validationArgs = {
    sourceSha: ownerSourceSha,
    reviewSha: ownerReviewSha,
    workflow: ownerWorkflow,
    ownerAuthorization,
    ownerAuthorizationRawSha256: authorizationRecordRawSha256,
  };
  assert.equal(validateOwnerBreakGlassReleaseAuthorization(authorization, validationArgs), authorization);

  const forgedIdentity = digest("forged-owner");
  const forgedAuthorization = {
    ...authorization,
    identitySha256: forgedIdentity,
    authorizationSha256: ownerBreakGlassAuthorizationSha256({
      authorizationRecordRawSha256,
      sourceSha: ownerSourceSha,
      reviewSha: ownerReviewSha,
      workflow: ownerWorkflow,
      authorizerIdentitySha256: forgedIdentity,
      evidenceBindingSha256,
      ownerConfirmation,
      authorizedAt,
    }),
  };
  assert.throws(
    () => validateOwnerBreakGlassReleaseAuthorization(forgedAuthorization, validationArgs),
    /OWNER_BREAK_GLASS_RELEASE_AUTHORIZATION_INVALID/u,
  );

  assert.throws(
    () => validateOwnerBreakGlassReleaseAuthorization({
      ...authorization,
      authorizationSha256: digest("different-owner-authorization"),
    }, validationArgs),
    /OWNER_BREAK_GLASS_RELEASE_AUTHORIZATION_INVALID/u,
  );

  assert.throws(
    () => validateOwnerBreakGlassReleaseAuthorization({
      ...authorization,
      evidenceBindingSha256: digest("changed-evidence-binding"),
    }, validationArgs),
    /OWNER_BREAK_GLASS_RELEASE_AUTHORIZATION_INVALID/u,
  );

  const expiredAuthorizedAt = new Date(Date.parse(ownerAuthorization.expiresAt) + 1).toISOString();
  const expiredAuthorization = {
    ...authorization,
    authorizedAt: expiredAuthorizedAt,
    recordedAt: expiredAuthorizedAt,
    authorizationSha256: ownerBreakGlassAuthorizationSha256({
      authorizationRecordRawSha256,
      sourceSha: ownerSourceSha,
      reviewSha: ownerReviewSha,
      workflow: ownerWorkflow,
      authorizerIdentitySha256: ownerAuthorization.authorizer.ownerIdentitySha256,
      evidenceBindingSha256,
      ownerConfirmation,
      authorizedAt: expiredAuthorizedAt,
    }),
  };
  assert.throws(
    () => validateOwnerBreakGlassReleaseAuthorization(expiredAuthorization, validationArgs),
    /OWNER_BREAK_GLASS_AUTHORIZATION_RECORD_INVALID/u,
  );
});

test("promotion deterministically maps 12 verified Terraform records into 8 Worker digests", async () => {
  const { profile, staged, stageReceipt } = await baseFixture();
  const stageReference = ref(`runtime-candidates/${sourceSha}/stage/receipt.json`, "stage-receipt");
  const runReference = ref(`runtime-candidates/${sourceSha}/run/receipt.json`, "run-receipt");
  const verificationReference = ref(`runtime-candidates/${sourceSha}/verify/receipt.json`, "verify-receipt");
  const runtimeEvidenceReference = {
    object: `gs://${releaseBucket}/runtime-evidence/${sourceSha}/evidence.json#88`,
    sha256: digest("runtime-evidence"),
  };
  const verificationReceipt = {
    schemaVersion: VERIFY_EVIDENCE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    runEvidenceReceipt: runReference,
    stageCandidateReceipt: stageReference,
    jobContractReceipt: ref(`runtime-candidates/${sourceSha}/job/receipt.json`, "job"),
    runtimeEvidence: runtimeEvidenceReference,
    verifiedBindings: {
      source: true,
      phaseB: true,
      candidateManifest: true,
      candidateProfile: true,
      launchDescriptor: true,
      jobPolicy: true,
      executionTerminalSuccess: true,
      outputGeneration: true,
      outputRawSha256: true,
    },
    workflow: workflow(sourceSha),
    mutations: { nonReceiptCloudMutationsPerformed: false, receiptCreateOnly: true, receiptReadbackVerified: true },
    remainingActivationRequirements: [
      "APPLIED_TOPOLOGY_REVIEW_REQUIRED",
      "INDEPENDENT_ACTIVATION_REVIEW_REQUIRED",
      "NETWORK_POLICY_ENFORCEMENT_EVIDENCE_REQUIRED",
      "RESET_SAFE_REPLAY_EVIDENCE_REQUIRED",
    ],
    contentFree: true,
  };
  const evidenceWorkflow = {
    repository: "azylgo/azylgo",
    ref: "refs/heads/main",
    eventName: "workflow_dispatch",
    workflow: ".github/workflows/private-ai-runtime-evidence-review.yml",
    workflowSha: reviewSha,
    runId: "987654321",
    runAttempt: "1",
    environment: "private-ai-image-release-phase-b",
  };
  const reviewedEvidenceMeasurements = {};
  const reviewedEvidence = {};
  const evidence = {};
  const commonSourceEvidence = {
    stageCandidateReceipt: stageReference,
    jobContractReceipt: verificationReceipt.jobContractReceipt,
    phaseB: stageReceipt.phaseB,
    phaseBProducer: ref(`private-ai-release/phase-b/${sourceSha}/producer.json`, "phase-b-producer"),
    gateAProducer: ref(`runtime-candidates/${sourceSha}/gate-a/${reviewSha}/producer.json`, "gate-a-producer"),
    runtimeEvidence: runtimeEvidenceReference,
    verificationReceipt: verificationReference,
    syntheticEval: ref(`runtime-evidence/${sourceSha}/gate-a/synthetic-eval.json`, "synthetic-eval"),
    runtimeObservation: ref(`runtime-evidence/${sourceSha}/gate-a/runtime-observation.json`, "runtime-observation"),
    noEgressObservation: ref(`runtime-evidence/${sourceSha}/gate-a/no-egress-observation.json`, "no-egress"),
    recoveryObservation: ref(`runtime-evidence/${sourceSha}/gate-a/recovery-observation.json`, "recovery"),
  };
  const releaseAuthorization = {
    kind: "protected-environment-review",
    environment: "private-ai-image-release-phase-b",
    decision: "approved",
    identitySha256: digest("reviewer"),
    authorizationSha256: digest("release-authorization"),
    authorizationRecordPath: null,
    authorizationRecordRawSha256: null,
    evidenceBindingSha256: sha256Hex(canonicalJson(commonSourceEvidence)),
    independentReviewCompleted: true,
    ownerBreakGlassAuthorizationRecorded: false,
    authorizedAt: "2026-09-02T11:00:00.000Z",
    recordedAt: "2026-09-02T11:00:00.000Z",
  };
  for (let index = 0; index < TERRAFORM_EVIDENCE_KEYS.length; index += 1) {
    const key = TERRAFORM_EVIDENCE_KEYS[index];
    const claims = Object.fromEntries(REVIEWED_EVIDENCE_CLAIMS[key].map((claim) => [claim, true]));
    if (key === "profile_contract") claims.ownerBreakGlassAuthorizationRecorded = false;
    const measurement = {
      schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
      evidenceKey: key,
      status: "verified",
      sourceSha,
      reviewSha,
      activationAllowedByThisRecordAlone: false,
      workflow: evidenceWorkflow,
      producer: {
        kind: key === "dpia_approval" ? "human-governance-recorder" : "github-evidence-workflow",
        identitySha256: digest(`producer:${key}`),
        implementationSha256: digest(`implementation:${key}`),
        recordedAt: "2026-09-02T10:00:00.000Z",
      },
      sourceEvidence: structuredClone(commonSourceEvidence),
      ...(key === "dpia_approval" ? {
        repositoryGovernance: {
          path: PRIVATE_AI_GOVERNANCE_RECORD_PATH,
          rawSha256: digest("governance-v2"),
          schemaVersion: "azylgo.private-ai.dpia-operations-approval.v2",
          privacyPolicy: {
            path: PRIVATE_AI_PRIVACY_POLICY_PATH,
            rawSha256: digest("privacy-policy-pl"),
          },
        },
      } : {}),
      observations: claims,
      contentFree: true,
    };
    const measurementReference = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}/measurements/${key}/${sha256Hex(canonicalJson(measurement) + "\n")}/measurement.json#${200 + index}`,
      sha256: sha256Hex(canonicalJson(measurement) + "\n"),
    };
    const reviewed = {
      schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].reviewedSchemaVersion,
      evidenceKey: key,
      status: "verified",
      sourceSha,
      reviewSha,
      activationAllowedByThisRecordAlone: false,
      contentFree: true,
      bindings: {
        phaseB: stageReceipt.phaseB,
        runtimeEvidence: runtimeEvidenceReference,
        verificationReceipt: verificationReference,
      },
      workflow: evidenceWorkflow,
      reviewer: {
        ...releaseAuthorization,
        subjectSha256: measurementReference.sha256,
      },
      underlyingEvidence: {
        schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
        ...measurementReference,
      },
      claims,
    };
    evidence[key] = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}/reviewed/${key}/${sha256Hex(canonicalJson(reviewed) + "\n")}/reviewed-evidence.json#${100 + index}`,
      sha256: sha256Hex(canonicalJson(reviewed) + "\n"),
    };
    reviewedEvidence[key] = reviewed;
    reviewedEvidenceMeasurements[key] = { value: measurement, reference: measurementReference };
  }
  const request = {
    schemaVersion: PROMOTION_REQUEST_SCHEMA,
    status: "authorized-for-promotion",
    sourceSha,
    reviewSha,
    activationAllowedByThisRecordAlone: false,
    stageCandidateReceipt: stageReference,
    verificationReceipt: verificationReference,
    evidence,
    workflow: evidenceWorkflow,
    authorization: releaseAuthorization,
  };
  const requestRawSha256 = sha256Hex(canonicalJson(request) + "\n");
  const promotionArgs = {
    request,
    requestReference: {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}/${requestRawSha256}/promotion-request.json#301`,
      sha256: requestRawSha256,
    },
    sourceSha,
    reviewSha,
    promotionSha,
    stageReceipt,
    stageReceiptReference: stageReference,
    verificationReceipt,
    verificationReceiptReference: verificationReference,
    runtimeEvidenceReference,
    reviewedEvidence,
    reviewedEvidenceMeasurements,
    stagedManifest: staged.manifest,
    candidateProfile: profile,
  };
  const rewriteProfileAuthorizationClaims = ({
    measurements,
    reviewed,
    promotionRequest,
    independentReviewCompleted,
    ownerBreakGlassAuthorizationRecorded,
  }) => {
    const rewrittenMeasurements = structuredClone(measurements);
    const rewrittenEvidence = structuredClone(reviewed);
    const rewrittenRequest = structuredClone(promotionRequest);
    const profileMeasurement = rewrittenMeasurements.profile_contract.value;
    profileMeasurement.observations.independentReviewCompleted = independentReviewCompleted;
    profileMeasurement.observations.ownerBreakGlassAuthorizationRecorded =
      ownerBreakGlassAuthorizationRecorded;
    const measurementSha256 = sha256Hex(`${canonicalJson(profileMeasurement)}\n`);
    const measurementReference = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}`
        + `/measurements/profile_contract/${measurementSha256}/measurement.json#220`,
      sha256: measurementSha256,
    };
    rewrittenMeasurements.profile_contract.reference = measurementReference;
    const profileEvidence = rewrittenEvidence.profile_contract;
    profileEvidence.underlyingEvidence = {
      schemaVersion: REVIEWED_EVIDENCE_CONTRACTS.profile_contract.measurementSchemaVersion,
      ...measurementReference,
    };
    profileEvidence.reviewer.subjectSha256 = measurementSha256;
    profileEvidence.claims.independentReviewCompleted = independentReviewCompleted;
    profileEvidence.claims.ownerBreakGlassAuthorizationRecorded =
      ownerBreakGlassAuthorizationRecorded;
    const reviewedSha256 = sha256Hex(`${canonicalJson(profileEvidence)}\n`);
    rewrittenRequest.evidence.profile_contract = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}`
        + `/reviewed/profile_contract/${reviewedSha256}/reviewed-evidence.json#221`,
      sha256: reviewedSha256,
    };
    const requestSha256 = sha256Hex(`${canonicalJson(rewrittenRequest)}\n`);
    return {
      reviewedEvidenceMeasurements: rewrittenMeasurements,
      reviewedEvidence: rewrittenEvidence,
      request: rewrittenRequest,
      requestReference: {
        object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}`
          + `/${requestSha256}/promotion-request.json#222`,
        sha256: requestSha256,
      },
    };
  };
  const result = materializePromotionBundle(promotionArgs);
  const artifacts = materializePromotionArtifacts(promotionArgs);
  assert.deepEqual(Object.keys(result.bundle.terraformEvidence), TERRAFORM_EVIDENCE_KEYS);
  assert.deepEqual(Object.keys(result.bundle.workerEvidence), Object.keys(WORKER_EVIDENCE_INPUTS));
  assert.equal(result.manifest.value.status, "production-active");
  assert.equal(result.profile.value.status, "release-approved");
  assert.equal(result.boundary.value.deploymentReady, true);
  assert.equal(result.boundary.value.dataPolicy.realDossierEvaluationAllowed, true);
  assert.equal(result.boundary.value.dataPolicy.privateAiApplicationProfile, PRIVATE_AI_APPLICATION_PROFILE);
  assert.equal(result.boundary.value.dataPolicy.governanceApprovalSha256, digest("governance-v2"));
  assert.equal(result.boundary.value.dataPolicy.privacyPolicySha256, digest("privacy-policy-pl"));
  assert.equal(artifacts.plan.reviewSha, reviewSha);
  assert.equal(Object.hasOwn(artifacts.plan, "promotionSha"), false);
  assert.equal(JSON.stringify([
    artifacts.manifest.value,
    artifacts.profile.value,
    artifacts.boundary.value,
  ]).includes(promotionSha), false);
  assert.equal(result.bundle.reviewSha, reviewSha);
  assert.equal(result.bundle.promotionSha, promotionSha);
  assert.notEqual(result.bundle.workerEvidence.noEgressTestDigest, evidence.no_egress.sha256);
  assert.deepEqual(
    result.bundle.workerEvidenceProjections.noEgressTestDigest.inputs,
    [{ terraformEvidenceKey: "no_egress", object: evidence.no_egress.object, rawSha256: evidence.no_egress.sha256 }],
  );
  const protectedClaimAttack = rewriteProfileAuthorizationClaims({
    measurements: reviewedEvidenceMeasurements,
    reviewed: reviewedEvidence,
    promotionRequest: request,
    independentReviewCompleted: false,
    ownerBreakGlassAuthorizationRecorded: true,
  });
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, ...protectedClaimAttack }),
    /REVIEWED_EVIDENCE_CLAIMS_INVALID:profile_contract/u,
  );
  const productionPrefix = `runtime-candidates/${sourceSha}/reviews/${reviewSha}/promotions/${promotionSha}`;
  const productionObject = (name, artifact, generation) => ({
    object: `gs://${manifestBucket}/${productionPrefix}/${artifact.canonicalSha256}/${name}#${generation}`,
    rawSha256: sha256Hex(`${canonicalJson(artifact.value)}\n`),
    canonicalSha256: artifact.canonicalSha256,
  });
  const preflight = {
    schemaVersion: PRODUCTION_PREFLIGHT_SCHEMA,
    status: "ok",
    manifestId: result.manifest.value.manifestId,
    manifestDigest: result.manifest.canonicalSha256,
    modelCount: result.manifest.value.models.length,
    inferenceOnly: true,
    transportProfile: "private-tunnel-hmac",
    deploymentProfile: result.manifest.value.deploymentProfile.profileId,
    deploymentDigest: digest("production-deployment"),
  };
  const preflightCanonicalSha256 = canonicalSha256(preflight);
  const preflightArtifact = {
    object: `gs://${modelBucket}/${productionPreflightObjectName({
      imageSourceSha: sourceSha,
      producerSha: reviewSha,
      promotionSha,
      manifestDigest: preflight.manifestDigest,
      deploymentDigest: preflight.deploymentDigest,
      attestationCanonicalSha256: preflightCanonicalSha256,
    })}#405`,
    rawSha256: sha256Hex(`${canonicalJson(preflight)}\n`),
    canonicalSha256: preflightCanonicalSha256,
    deploymentDigest: preflight.deploymentDigest,
  };
  validateProductionPreflightArtifact(preflightArtifact, {
    attestation: preflight,
    imageSourceSha: sourceSha,
    producerSha: reviewSha,
    promotionSha,
  });
  const preflightExecution = {
    object: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/stage-production-preflight/${reviewSha}/${promotionSha}/execution.json#406`,
    sha256: digest("preflight-execution"),
  };
  const preflightManifestInput = {
    object: `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/stage-production-preflight/${reviewSha}/${promotionSha}/model-manifest.production.json#407`,
    sha256: sha256Hex(`${canonicalJson(result.manifest.value)}\n`),
  };
  const stagedBundle = materializeStageProductionBundle({
    promotionBundle: result.bundle,
    preflightAttestation: preflightArtifact,
    preflightExecution,
    preflightManifestInput,
  });
  assert.equal(stagedBundle.schemaVersion, STAGE_PRODUCTION_BUNDLE_SCHEMA);
  const bundleRawSha256 = sha256Hex(`${canonicalJson(stagedBundle)}\n`);
  const stageProductionReceipt = {
    schemaVersion: STAGE_PRODUCTION_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    reviewSha,
    promotionSha,
    activationAllowedByThisRecordAlone: false,
    request: promotionArgs.requestReference,
    stageCandidateReceipt: stageReference,
    verificationReceipt: verificationReference,
    promotionBundle: {
      object: `gs://${manifestBucket}/${productionPrefix}/${canonicalSha256(stagedBundle)}/promotion-bundle.json#401`,
      sha256: bundleRawSha256,
    },
    production: {
      manifest: productionObject("model-manifest.production.json", result.manifest, 402),
      profile: productionObject("profile.release.json", result.profile, 403),
      boundary: productionObject("private-ai-model-manifest.json", result.boundary, 404),
      preflightAttestation: preflightArtifact,
      preflightExecution,
      preflightManifestInput,
    },
    workflow: workflow(promotionSha),
    mutations: {
      createOrVerifyExactExisting: true,
      objectsCreatedOrVerified: 7,
      readbackVerified: true,
      oneShotPreflightExecutions: 1,
      preflightJobScrubbed: true,
    },
    contentFree: true,
  };
  const stageProductionArgs = {
    sourceSha,
    reviewSha,
    promotionSha,
    bundle: stagedBundle,
    requestReference: promotionArgs.requestReference,
    stageReceiptReference: stageReference,
    verificationReceiptReference: verificationReference,
    preflight,
  };
  assert.equal(validateStageProductionReceipt(stageProductionReceipt, stageProductionArgs), stageProductionReceipt);
  const emergencyAuthorization = {
    ...releaseAuthorization,
    kind: "repository-owner-break-glass-authorization",
    decision: "owner-authorized",
    authorizationSha256: digest("owner-break-glass-authorization"),
    authorizationRecordPath: "private-ai/governance/owner-break-glass-authorization.2026-09-03.json",
    authorizationRecordRawSha256: digest("owner-break-glass-record"),
    independentReviewCompleted: false,
    ownerBreakGlassAuthorizationRecorded: true,
    authorizedAt: "2026-09-02T09:00:00.000Z",
  };
  const emergencyEvidence = structuredClone(reviewedEvidence);
  const emergencyMeasurements = structuredClone(reviewedEvidenceMeasurements);
  emergencyMeasurements.profile_contract.value.observations.independentReviewCompleted = false;
  emergencyMeasurements.profile_contract.value.observations.ownerBreakGlassAuthorizationRecorded = true;
  const emergencyProfileMeasurementSha256 = sha256Hex(
    `${canonicalJson(emergencyMeasurements.profile_contract.value)}\n`);
  emergencyMeasurements.profile_contract.reference = {
    object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}`
      + `/measurements/profile_contract/${emergencyProfileMeasurementSha256}/measurement.json#200`,
    sha256: emergencyProfileMeasurementSha256,
  };
  const emergencyRequestEvidence = {};
  for (let index = 0; index < TERRAFORM_EVIDENCE_KEYS.length; index += 1) {
    const key = TERRAFORM_EVIDENCE_KEYS[index];
    if (key === "profile_contract") {
      emergencyEvidence[key].underlyingEvidence = {
        schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
        ...emergencyMeasurements[key].reference,
      };
      emergencyEvidence[key].claims.independentReviewCompleted = false;
      emergencyEvidence[key].claims.ownerBreakGlassAuthorizationRecorded = true;
    }
    emergencyEvidence[key].reviewer = {
      ...emergencyAuthorization,
      subjectSha256: emergencyMeasurements[key].reference.sha256,
    };
    const reviewedSha256 = sha256Hex(`${canonicalJson(emergencyEvidence[key])}\n`);
    emergencyRequestEvidence[key] = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}`
        + `/reviewed/${key}/${reviewedSha256}/reviewed-evidence.json#${100 + index}`,
      sha256: reviewedSha256,
    };
  }
  const emergencyRequest = {
    ...promotionArgs.request,
    evidence: emergencyRequestEvidence,
    authorization: emergencyAuthorization,
  };
  const emergencyRequestSha256 = sha256Hex(`${canonicalJson(emergencyRequest)}\n`);
  const emergencyRequestReference = {
    object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviews/${reviewSha}`
      + `/${emergencyRequestSha256}/promotion-request.json#301`,
    sha256: emergencyRequestSha256,
  };
  const emergencyResult = materializePromotionBundle({
    ...promotionArgs,
    request: emergencyRequest,
    requestReference: emergencyRequestReference,
    reviewedEvidence: emergencyEvidence,
    reviewedEvidenceMeasurements: emergencyMeasurements,
  });
  assert.equal(emergencyResult.plan.authorization.independentReviewCompleted, false);
  assert.equal(emergencyResult.plan.authorization.ownerBreakGlassAuthorizationRecorded, true);
  assert.equal(emergencyResult.bundle.authorization.authorizationSha256,
    emergencyAuthorization.authorizationSha256);
  const ownerClaimAttack = rewriteProfileAuthorizationClaims({
    measurements: emergencyMeasurements,
    reviewed: emergencyEvidence,
    promotionRequest: emergencyRequest,
    independentReviewCompleted: true,
    ownerBreakGlassAuthorizationRecorded: false,
  });
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, ...ownerClaimAttack }),
    /REVIEWED_EVIDENCE_CLAIMS_INVALID:profile_contract/u,
  );
  const wrongBundleReference = structuredClone(stageProductionReceipt);
  wrongBundleReference.promotionBundle.sha256 = digest("unrelated-bundle");
  assert.throws(
    () => validateStageProductionReceipt(wrongBundleReference, stageProductionArgs),
    /STAGE_PRODUCTION_BUNDLE_REFERENCE_INVALID/u,
  );
  const arbitrary = structuredClone(request);
  arbitrary.workerEvidence = { noEgressTestDigest: "f".repeat(64) };
  assert.throws(() => materializePromotionBundle({
    ...promotionArgs,
    request: arbitrary,
  }), /PROMOTION_REQUEST_SCHEMA_INVALID/);
  const claimsOnly = structuredClone(reviewedEvidence);
  delete claimsOnly.profile_contract.underlyingEvidence;
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: claimsOnly }),
    /REVIEWED_EVIDENCE_SCHEMA_INVALID:profile_contract/u,
  );
  const wrongReviewWorkflow = structuredClone(reviewedEvidence);
  wrongReviewWorkflow.runtime_compatibility.workflow.workflowSha = sourceSha;
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: wrongReviewWorkflow }),
    /REVIEWED_EVIDENCE_WORKFLOW:[a-z_]+_INVALID/u,
  );
  const unreviewed = structuredClone(reviewedEvidence);
  unreviewed.dpia_approval.reviewer.decision = "self-approved";
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: unreviewed }),
    /REVIEWED_EVIDENCE_REVIEWER_INVALID:dpia_approval/u,
  );
  const mixedAuthorization = structuredClone(reviewedEvidence);
  mixedAuthorization.no_egress.reviewer.authorizationSha256 = digest("different-authorization");
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: mixedAuthorization }),
    /PROMOTION_MIXED_RELEASE_AUTHORIZATIONS/u,
  );
  const wrongReviewSubject = structuredClone(reviewedEvidence);
  wrongReviewSubject.scale_to_zero_recovery.reviewer.subjectSha256 = digest("different-measurement");
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: wrongReviewSubject }),
    /REVIEWED_EVIDENCE_REVIEWER_INVALID:scale_to_zero_recovery/u,
  );
  const anonymousReviewer = structuredClone(reviewedEvidence);
  delete anonymousReviewer.no_egress.reviewer.identitySha256;
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: anonymousReviewer }),
    /REVIEWED_EVIDENCE_REVIEWER_SCHEMA_INVALID:no_egress/u,
  );
  const selfReviewed = structuredClone(reviewedEvidence);
  selfReviewed.no_egress.reviewer.identitySha256 =
    reviewedEvidenceMeasurements.no_egress.value.producer.identitySha256;
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: selfReviewed }),
    /REVIEWED_EVIDENCE_REVIEWER_INVALID:no_egress/u,
  );
  const humanTechnicalClaim = structuredClone(reviewedEvidenceMeasurements);
  humanTechnicalClaim.no_egress.value.producer.kind = "human-governance-recorder";
  assert.throws(
    () => materializePromotionBundle({
      ...promotionArgs,
      reviewedEvidenceMeasurements: humanTechnicalClaim,
    }),
    /ACTIVATION_MEASUREMENT_PRODUCER_INVALID:no_egress/u,
  );
  const automatedDpia = structuredClone(reviewedEvidenceMeasurements);
  automatedDpia.dpia_approval.value.producer.kind = "github-evidence-workflow";
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidenceMeasurements: automatedDpia }),
    /ACTIVATION_MEASUREMENT_DPIA_PRODUCER_INVALID/u,
  );
  const unboundDpia = structuredClone(reviewedEvidenceMeasurements);
  unboundDpia.dpia_approval.value.repositoryGovernance.path = "private-ai/governance/unreviewed.json";
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidenceMeasurements: unboundDpia }),
    /ACTIVATION_MEASUREMENT_DPIA_GOVERNANCE_INVALID/u,
  );
  const wrongProducerWorkflow = structuredClone(reviewedEvidenceMeasurements.private_routing_tls.value);
  wrongProducerWorkflow.workflow.workflow = ".github/workflows/requestbody.yml";
  const wrongProducerWorkflowReference = {
    object: reviewedEvidenceMeasurements.private_routing_tls.reference.object,
    sha256: sha256Hex(`${canonicalJson(wrongProducerWorkflow)}\n`),
  };
  assert.throws(() => validateActivationMeasurement(wrongProducerWorkflow, {
    key: "private_routing_tls",
    sourceSha,
    reviewSha,
    measurementReference: wrongProducerWorkflowReference,
  }), /ACTIVATION_MEASUREMENT_WORKFLOW:private_routing_tls_INVALID/u);
});

test("stage-production preflight is recomputed from exact images, verified locks and live L4 inventory", async () => {
  const [{ candidate }, spec] = await Promise.all([
    baseFixture(),
    readFile(new URL("../private-ai/release/cloud-run-images/image-release-spec.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const manifest = structuredClone(candidate);
  manifest.status = "production-active";
  manifest.activation = {
    allowed: true,
    blockers: [],
    evidence: Object.fromEntries([
      "licenseReviewDigest", "sbomDigest", "containerSignatureDigest", "syntheticEvalDigest",
      "noEgressTestDigest", "recoveryExerciseDigest", "dpiaApprovalDigest", "independentReviewDigest",
    ].map((name, index) => [name, String(index + 1).repeat(64)])),
  };
  const buildSet = {
    sourceSha,
    specSha256: canonicalSha256(spec),
    images: {},
  };
  let marker = 1;
  for (const [name, definition] of Object.entries(spec.images)) {
    const manifestDigest = `sha256:${marker.toString(16).padStart(64, "0")}`;
    buildSet.images[name] = {
      reference: `europe-west4-docker.pkg.dev/${spec.bootstrap.projectId}/${spec.bootstrap.artifactRegistryRepository}/${definition.target}@${manifestDigest}`,
      manifestDigest,
    };
    marker += 1;
  }
  const distributed = {
    sourceSha,
    imageBuildSetSha256: sha256Hex(`${canonicalJson(buildSet)}\n`),
    execution: { modelBucket, modelBucketAccess: "read-only" },
    images: Object.entries(buildSet.images).map(([imageName, image]) => ({
      imageName,
      reference: image.reference,
      manifestDigest: image.manifestDigest,
      sbomSha256: digest(`sbom:${imageName}`),
      signatureBundleSha256: digest(`signature:${imageName}`),
      provenanceSha256: digest(`provenance:${imageName}`),
      signerPublicKeySha256: digest("signer"),
      runtimeVersions: { runtime: "1.0.0" },
    })),
    artifacts: spec.artifacts.map((artifact, index) => ({
      artifactId: artifact.artifactId,
      modelId: artifact.modelId,
      revision: artifact.revision,
      rootDigest: artifact.rootDigest,
      objectPath: artifact.objectPath,
      fileCount: index + 1,
    })),
  };
  const gpu = {
    sourceSha,
    profileId: manifest.deploymentProfile.profileId,
    gpu: { model: "NVIDIA L4", count: 1, totalVramMiB: 23034 },
  };
  const inputs = materializeProductionPreflightInputs({
    manifest, spec, buildSet, distributed, gpu, imageSourceSha: sourceSha,
  });
  assert.deepEqual(Object.keys(inputs.images), [
    "AZYLGO_RUNTIME_IMAGE", "AZYLGO_OCR_IMAGE", "AZYLGO_TRANSLATION_IMAGE",
    "AZYLGO_RETRIEVAL_IMAGE", "AZYLGO_GPU_SUPERVISOR_IMAGE",
  ]);
  assert.equal(inputs.artifacts.length, 4);
  assert.equal(inputs.environment.AZYLGO_GPU_MODEL_DIR.endsWith(spec.artifacts[0].objectPath), true);
  const staticEnvironment = {
    AZYLGO_GPU_PROOF_PROFILE_ID: spec.cloudRunProfileId,
    AZYLGO_GPU_PROOF_REGION: spec.region,
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    VLLM_NO_USAGE_STATS: "1",
    VLLM_LOGGING_LEVEL: "WARNING",
    DO_NOT_TRACK: "1",
    CUDA_VISIBLE_DEVICES: "0",
    NVIDIA_DRIVER_CAPABILITIES: "compute,utility",
  };
  const placeholder = spec.twoPhaseRelease.phaseB.gpuProof.placeholderImage;
  assert.deepEqual(assertProductionPreflightJob({
    name: `projects/${spec.bootstrap.projectId}/locations/${spec.region}/jobs/${spec.bootstrap.productionGpuProofJob}`,
    annotations: { "azylgo.pl/private-ai-policy-sha256": spec.bootstrap.productionGpuProofJobPolicySha256 },
    template: {
      taskCount: 1,
      parallelism: 1,
      template: {
        serviceAccount: spec.bootstrap.productionGpuProofServiceAccount,
        timeout: "1800s",
        maxRetries: 0,
        nodeSelector: { accelerator: "nvidia-l4" },
        containers: [{
          name: "gpu-proof",
          image: placeholder,
          args: ["--one-shot-proof"],
          env: Object.entries(staticEnvironment).map(([name, value]) => ({ name, value })),
          resources: { limits: { cpu: "8", memory: "32Gi", "nvidia.com/gpu": "1" } },
          volumeMounts: [
            { name: "model-artifacts", mountPath: "/models" },
            { name: "release-inputs", mountPath: "/release-inputs" },
            { name: "proof-scratch", mountPath: "/tmp" },
          ],
        }],
        volumes: [
          { name: "model-artifacts", gcs: { bucket: modelBucket, readOnly: true } },
          { name: "release-inputs", gcs: { bucket: releaseBucket, readOnly: true } },
          { name: "proof-scratch", emptyDir: { medium: "MEMORY", sizeLimit: "4Gi" } },
        ],
        vpcAccess: {
          egress: "ALL_TRAFFIC",
          networkInterfaces: [{
            network: "azylgo-ai-cloud-run-private",
            subnetwork: "azylgo-ai-run-runtime-eu",
            tags: ["azylgo-ai-runtime"],
          }],
        },
      },
    },
    terminalCondition: { state: "CONDITION_SUCCEEDED" },
  }, spec, { image: placeholder, args: ["--one-shot-proof"], environment: staticEnvironment }), {
    jobName: spec.bootstrap.productionGpuProofJob,
    verified: true,
  });
  const gpuInventory = [{ index: 0, name: "NVIDIA L4", memoryTotalMiB: 23034 }];
  const attestation = {
    schemaVersion: PRODUCTION_PREFLIGHT_SCHEMA,
    status: "ok",
    manifestId: manifest.manifestId,
    manifestDigest: canonicalSha256(manifest),
    modelCount: manifest.models.length,
    inferenceOnly: true,
    transportProfile: inputs.transportProfile,
    deploymentProfile: manifest.deploymentProfile.profileId,
    deploymentDigest: canonicalSha256({
      images: inputs.images,
      artifacts: inputs.artifacts,
      gpuInventory,
      deploymentProfile: manifest.deploymentProfile,
      transportProfile: inputs.transportProfile,
    }),
  };
  const scriptSha256 = digest("reviewed-stage-production-preflight-script");
  const executionName = `${spec.bootstrap.productionGpuProofJob}-00001`;
  const envelope = {
    schemaVersion: PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA,
    status: "verified",
    imageSourceSha: sourceSha,
    producerSha: reviewSha,
    promotionSha,
    attestation,
    gpuInventory,
    execution: {
      jobName: spec.bootstrap.productionGpuProofJob,
      executionName,
      taskIndex: 0,
      taskCount: 1,
      parallelism: 1,
      maxRetries: 0,
      scriptSha256,
    },
    contentFree: true,
  };
  const verified = validateProductionPreflightExecution(envelope, {
    manifest, spec, buildSet, distributed, gpu, imageSourceSha: sourceSha, producerSha: reviewSha,
    promotionSha, executionName, scriptSha256,
  });
  assert.equal(verified.deploymentDigest, attestation.deploymentDigest);
  const forged = structuredClone(envelope);
  forged.gpuInventory[0].memoryTotalMiB += 1;
  await assert.rejects(async () => validateProductionPreflightExecution(forged, {
    manifest, spec, buildSet, distributed, gpu, imageSourceSha: sourceSha, producerSha: reviewSha,
    promotionSha, executionName, scriptSha256,
  }), /PRODUCTION_PREFLIGHT_GPU_INVENTORY_MISMATCH/u);
  const [jobScript, controllerSource, iam, variables, bootstrap] = await Promise.all([
    readFile(new URL("../private-ai/release/cloud-run-runtime/stage-production-preflight-job.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/infra/gcp-cloud-run/image-release-bootstrap.tf", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/infra/gcp-cloud-run/variables.tf", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/infra/gcp-cloud-run/bootstrap-foundation.ps1", import.meta.url), "utf8"),
  ]);
  assert.match(jobScript, /verifyActivation\(\{ manifest, environment: process\.env, verifyArtifacts: true, gpuInventory \}\)/u);
  assert.match(jobScript, /ifGenerationMatch=0/u);
  assert.match(jobScript, /imageSourceSha,[\s\S]+producerSha,[\s\S]+promotionSha,/u);
  const encodedJobScript = Buffer.from(jobScript).toString("base64");
  assert.equal(Buffer.from(atob(encodedJobScript), "latin1").toString("utf8"), jobScript);
  assert.match(controllerSource, /AZYLGO_PREFLIGHT_SCRIPT_B64: scriptBytes\.toString\("base64"\)/u);
  assert.match(controllerSource, /"show", `\$\{sourceSha\}:private-ai\/release\/cloud-run-images\/image-release-spec\.json`/u);
  assert.match(controllerSource, /"show", `\$\{reviewSha\}:\$\{STAGE_PRODUCTION_PREFLIGHT_SCRIPT\}`/u);
  assert.match(controllerSource, /return `\^;\^\$\{entries[\s\S]+join\(";"\)\}`/u);
  assert.doesNotMatch(controllerSource, /AZYLGO_PREFLIGHT_SCRIPT_B64: scriptBytes\.toString\("base64url"\)/u);
  assert.match(iam, /role_id\s+=\s+"azylgoProductionPreflightObjects"/u);
  assert.match(iam, /"storage\.objects\.create"[\s\S]+"storage\.objects\.get"/u);
  assert.doesNotMatch(iam.slice(iam.indexOf('role_id     = "azylgoProductionPreflightObjects"'),
    iam.indexOf('resource "google_storage_bucket_iam_member" "phase_b_production_preflight_objects"')), /storage\.objects\.(?:list|delete|update)/u);
  assert.match(iam, /objects\/release\/activation-preflight\/\$\{var\.runtime_image_source_sha\}\//u);
  assert.match(variables, /release\/activation-preflight\/\$\{var\.runtime_image_source_sha\}\/reviews/u);
  assert.match(bootstrap, /runtime-stage-production-receipt\.v4/u);
  assert.match(bootstrap, /candidateAuthorityRevocation -ne 35/u);
});

test("R governance binding rejects the historical v1 record and stale privacy-policy bytes", async () => {
  const [approvalSource, policyBytes] = await Promise.all([
    readFile(new URL("../private-ai/governance/dpia-and-operational-approval.2026-09-01.json", import.meta.url), "utf8"),
    readFile(new URL("../app/content/privacy-policy-pl.ts", import.meta.url)),
  ]);
  const historical = JSON.parse(approvalSource);
  historical.schemaVersion = "azylgo.private-ai.dpia-operations-approval.v1";
  historical.approval.signatureType = "repository-record-bound-to-file-sha256-and-release-commit";
  delete historical.approval.independentReviewClaimed;
  historical.processing.realDossierEvaluationAllowed = false;
  delete historical.processing.privateAiApplicationProfile;
  historical.processing.transparencyReferences = ["app/content/privacy-policy-fixed.ts", "docs/architecture/private-ai.md"];
  delete historical.processing.transparencySha256;
  assert.throws(
    () => validateS1GovernanceRecord(historical, policyBytes),
    /PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED/u,
  );

  // This is a validator-only shape test, not a production approval or reviewed evidence record.
  const v2Shape = structuredClone(historical);
  v2Shape.schemaVersion = "azylgo.private-ai.dpia-operations-approval.v2";
  v2Shape.approval.signatureType = "repository-record-bound-by-review-evidence-at-review-commit";
  v2Shape.approval.independentReviewClaimed = false;
  v2Shape.processing.realDossierEvaluationAllowed = true;
  v2Shape.processing.privateAiApplicationProfile = PRIVATE_AI_APPLICATION_PROFILE;
  v2Shape.processing.transparencyReferences = [PRIVATE_AI_PRIVACY_POLICY_PATH, "docs/architecture/private-ai.md"];
  v2Shape.processing.transparencySha256 = sha256Hex(policyBytes);
  assert.equal(validateS1GovernanceRecord(v2Shape, policyBytes), v2Shape);

  const missingOperationalControls = structuredClone(v2Shape);
  delete missingOperationalControls.mandatoryControls;
  delete missingOperationalControls.operations.incidentResponse;
  delete missingOperationalControls.operations.keyRotation;
  delete missingOperationalControls.operations.rollback;
  assert.throws(
    () => validateS1GovernanceRecord(missingOperationalControls, policyBytes),
    /PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED/u,
  );

  const falselyIndependent = structuredClone(v2Shape);
  falselyIndependent.approval.independentReviewClaimed = true;
  assert.throws(
    () => validateS1GovernanceRecord(falselyIndependent, policyBytes),
    /PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED/u,
  );

  const stalePolicyBinding = structuredClone(v2Shape);
  stalePolicyBinding.processing.transparencySha256 = digest("stale-policy");
  assert.throws(
    () => validateS1GovernanceRecord(stalePolicyBinding, policyBytes),
    /PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED/u,
  );
});

test("v3 promotion spec and controller require an ordered S0-R-P ancestry without broader GitHub permissions", async () => {
  const [spec, workflowText] = await Promise.all([
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-promotion-spec.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../.github/workflows/private-ai-runtime-release.yml", import.meta.url), "utf8"),
  ]);
  validateRuntimePromotionSpec(spec);
  assert.deepEqual(spec.commitChain.order, ["sourceSha", "reviewSha", "promotionSha"]);
  assert.deepEqual(spec.runtimeInputBlockers, [
    "TWELVE_REAL_REVIEWED_ACTIVATION_RECORDS_REQUIRED",
    "APPROVED_DPIA_AND_OPERATIONS_GATES_REQUIRED",
  ]);
  assert.equal(spec.evidence.reviewWorkflow, ".github/workflows/private-ai-runtime-evidence-review.yml");
  assert.equal(spec.evidence.reviewerIdentityBound, true);
  assert.equal(spec.governance.schemaVersion, "azylgo.private-ai.dpia-operations-approval.v2");
  assert.equal(spec.governance.privateAiApplicationProfile, "S1-sealed-document-analysis");
  assert.equal(spec.governance.realDossierEvaluationAllowed, true);
  assert.match(workflowText, /fetch-depth: 0/u);
  assert.match(workflowText, /git merge-base --is-ancestor "\$\{INPUT_S0_SHA\}" "\$\{INPUT_REVIEW_SHA\}"/u);
  assert.match(workflowText, /git merge-base --is-ancestor "\$\{INPUT_REVIEW_SHA\}" "\$\{INPUT_PROMOTION_SHA\}"/u);
  assert.match(workflowText, /permissions:\s*\n\s*contents: read\s*\n\s*id-token: write/u);
  assert.doesNotMatch(workflowText, /contents: write/u);

  const producerCalls = [];
  const runProducerGitCommand = (args) => {
    producerCalls.push(args);
    if (args[0] === "rev-parse") return { status: 0, stdout: `${producerSha}\n` };
    return { status: 0, stdout: "" };
  };
  assert.deepEqual(assertSourceProducerChain({
    sourceSha,
    producerSha,
    repositoryRoot: "/repo",
    runGitCommand: runProducerGitCommand,
  }), { sourceSha, producerSha, verified: true });
  assert.deepEqual(producerCalls.find((args) => args[0] === "merge-base"), [
    "merge-base", "--is-ancestor", sourceSha, producerSha,
  ]);
  assert.throws(() => assertSourceProducerChain({
    sourceSha,
    producerSha,
    repositoryRoot: "/repo",
    runGitCommand: (args) => args[0] === "merge-base"
      ? { status: 1, stdout: "" }
      : args[0] === "rev-parse" ? { status: 0, stdout: `${producerSha}\n` } : { status: 0, stdout: "" },
  }), /S0_NOT_ANCESTOR_OF_PRODUCER/u);

  const calls = [];
  const exactPromotionDiff = [
    "M\tinfra/cloudflare/private-ai-model-manifest.json",
    "M\tprivate-ai/infra/gcp-cloud-run/profile.release.json",
    "M\tprivate-ai/model-manifest.candidate.json",
  ].join("\n");
  const runGitCommand = (args) => {
    calls.push(args);
    if (args[0] === "rev-parse") return { status: 0, stdout: `${promotionSha}\n` };
    if (args[0] === "diff") return { status: 0, stdout: exactPromotionDiff };
    return { status: 0, stdout: "" };
  };
  assert.deepEqual(assertCommitChain({
    sourceSha, reviewSha, promotionSha, repositoryRoot: "/repo", runGitCommand,
  }), { sourceSha, reviewSha, promotionSha, verified: true });
  assert.equal(calls.filter((args) => args[0] === "merge-base").length, 2);
  assert.throws(() => assertCommitChain({
    sourceSha,
    reviewSha,
    promotionSha,
    repositoryRoot: "/repo",
    runGitCommand: (args) => args[0] === "merge-base" && args.at(-2) === reviewSha
      ? { status: 1, stdout: "" }
      : args[0] === "rev-parse" ? { status: 0, stdout: `${promotionSha}\n` }
        : args[0] === "diff" ? { status: 0, stdout: exactPromotionDiff } : { status: 0, stdout: "" },
  }), /REVIEW_NOT_ANCESTOR_OF_PROMOTION/u);
  assert.throws(() => assertCommitChain({
    sourceSha,
    reviewSha,
    promotionSha,
    repositoryRoot: "/repo",
    runGitCommand: (args) => args[0] === "rev-parse"
      ? { status: 0, stdout: `${promotionSha}\n` }
      : args[0] === "diff" ? { status: 0, stdout: `${exactPromotionDiff}\nM\tREADME.md` } : { status: 0, stdout: "" },
  }), /PROMOTION_COMMIT_CONTAINS_NON_ARTIFACT_CHANGES/u);
});

test("workflow pins authority and each evidence operation contains one non-overridden execute call", async () => {
  const [workflowText, controllerText, contractText, oidcVerifierText] = await Promise.all([
    readFile(new URL("../.github/workflows/private-ai-runtime-release.yml", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-images/verify-github-oidc-claims.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(workflowText, /environment: private-ai-image-release-phase-b/);
  assert.match(workflowText, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/u);
  assert.match(workflowText, /INPUT_PRODUCER_SHA: \$\{\{ inputs\.producer_sha \}\}/u);
  assert.match(workflowText, /test "\$\{GITHUB_SHA\}" = "\$\{INPUT_PRODUCER_SHA\}"/u);
  assert.match(workflowText, /git merge-base --is-ancestor "\$\{INPUT_S0_SHA\}" "\$\{INPUT_PRODUCER_SHA\}"/u);
  assert.match(workflowText, /test "\$\{INPUT_PRODUCER_SHA\}" = "\$\{INPUT_S0_SHA\}"/u);
  assert.match(workflowText, /test "\$\{INPUT_PRODUCER_SHA\}" = "\$\{INPUT_REVIEW_SHA\}"/u);
  assert.match(workflowText, /test "\$\{INPUT_PRODUCER_SHA\}" = "\$\{INPUT_PROMOTION_SHA\}"/u);
  assert.match(workflowText, /--producer "\$\{INPUT_PRODUCER_SHA\}"/u);
  assert.doesNotMatch(workflowText, /\$\{\{\s*runner\.temp\s*\}\}/u);
  assert.match(workflowText, /emit-workflow-values\.mjs "\$\{RELEASE_SPEC\}" phase-b/u);
  assert.match(workflowText, /verify-github-oidc-claims\.mjs/u);
  assert.match(workflowText, /azylgo-ai-release-proof@/u.test(workflowText) ? /azylgo-ai-release-proof@/ : /phase_b_service_account/);
  assert.match(workflowText, /actions\/checkout@[a-f0-9]{40}/);
  assert.match(workflowText, /actions\/setup-node@[a-f0-9]{40}/);
  assert.match(workflowText, /google-github-actions\/auth@[a-f0-9]{40}/);
  assert.match(workflowText, /google-github-actions\/setup-gcloud@[a-f0-9]{40}/);
  assert.match(workflowText, /actions\/upload-artifact@[a-f0-9]{40}/);
  assert.match(workflowText, /if-no-files-found: error/);
  assert.doesNotMatch(workflowText, /if-no-files-found: warn/);
  assert.match(workflowText, /\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/u);
  assert.match(oidcVerifierText, /repo:azylgo@\$\{EXPECTED\.repositoryOwnerId\}\/azylgo@\$\{EXPECTED\.repositoryId\}:environment:\$\{environment\}/u);
  assert.match(oidcVerifierText, /repositoryId: "1319572211"/u);
  assert.match(oidcVerifierText, /repositoryOwnerId: "311873853"/u);
  assert.equal((controllerText.match(/"run", "jobs", "execute"/g) || []).length, 2);
  const executeFunction = controllerText.slice(controllerText.indexOf("function executeJobOnce"), controllerText.indexOf("function describeExecution"));
  assert.match(executeFunction, /"--wait"/);
  assert.doesNotMatch(executeFunction, /override|update|retry|--args|--tasks|--max-retries/i);
  const productionPreflightExecuteFunction = controllerText.slice(
    controllerText.indexOf("function executeProductionPreflightJobOnce"),
    controllerText.indexOf("async function runEvidence"),
  );
  assert.match(productionPreflightExecuteFunction, /"--wait"/u);
  assert.doesNotMatch(productionPreflightExecuteFunction, /override|update|retry|--args|--tasks|--max-retries/iu);
  for (const [start, end] of [
    ["function updateProductionPreflightJob", "function scrubProductionPreflightJob"],
    ["function scrubProductionPreflightJob", "function executeProductionPreflightJobOnce"],
  ]) {
    const updateFunction = controllerText.slice(controllerText.indexOf(start), controllerText.indexOf(end));
    assert.ok(updateFunction.indexOf('"--quiet"') >= 0);
    assert.ok(updateFunction.indexOf('"--quiet"') < updateFunction.indexOf('"--container"'));
  }
  const phaseBChainText = controllerText.slice(
    controllerText.indexOf("async function loadCanonicalPhaseBChain"),
    controllerText.indexOf("async function stageCandidate"),
  );
  for (const code of ["PHASE_A", "PHASE_A_BUILD_SET", "PHASE_B_GPU", "PHASE_B_DISTRIBUTED"]) {
    assert.match(phaseBChainText, new RegExp(`records\\.download\\([^)]*"${code}"`, "u"));
  }
  for (const code of ["PHASE_B_NETWORK", "PHASE_B_GOVERNANCE"]) {
    assert.match(phaseBChainText, new RegExp(`records\\.downloadExternalJson\\([^)]*"${code}"`, "u"));
  }
  assert.match(phaseBChainText, /validateCanonicalPhaseBChain/u);
  assert.match(contractText, /verifyPhaseAEvidence\(/u);
  assert.match(contractText, /validateProductionGpuEvidence\(/u);
  assert.match(controllerText, /validateOwnerBreakGlassReleaseAuthorization\(request\.authorization/u);
  assert.match(controllerText, /`\$\{reviewSha\}:\$\{OWNER_BREAK_GLASS_RECORD_PATH\}`/u);
});

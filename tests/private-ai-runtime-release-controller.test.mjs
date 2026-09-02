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
  PROMOTION_REQUEST_SCHEMA,
  REVIEWED_EVIDENCE_CLAIMS,
  REVIEWED_EVIDENCE_CONTRACTS,
  STAGE_CANDIDATE_RECEIPT_SCHEMA,
  TERRAFORM_EVIDENCE_KEYS,
  VERIFY_EVIDENCE_RECEIPT_SCHEMA,
  WORKER_EVIDENCE_INPUTS,
  canonicalSha256,
  materializePromotionBundle,
  materializeS0Preflight,
  materializeStageCandidate,
  validateActivationMeasurement,
  validateCanonicalPhaseBChain,
  validateExecutionIntent,
  validateJobContractReceipt,
  validateS0BaseCandidate,
} from "../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs";
import {
  GcsRecords,
  assertRuntimeEvidenceJob,
  assertTerminalExecution,
  expectedRuntimeEvidenceEnvironment,
} from "../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs";

const sourceSha = "a".repeat(40);
const promotionSha = "b".repeat(40);
const manifestBucket = "azylgo-private-ai-20260831-runtime-manifest-eu";
const releaseBucket = "azylgo-private-ai-20260831-release-evidence-eu";

function digest(value) {
  return createHash("sha256").update(String(value)).digest("hex");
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

test("S0 unit inputs are immutable fixtures while stage-production retains exact checked-in S1 gates", async () => {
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
  assert.match(controllerText, /S1_MANIFEST_NOT_EXACT_PROMOTION/u);
  assert.match(controllerText, /S1_PROFILE_NOT_EXACT_PROMOTION/u);
  assert.match(controllerText, /S1_BOUNDARY_NOT_EXACT_PROMOTION/u);
});

test("stage-candidate adds only exact isolatedEvidence and preserves the S0 base digest", async () => {
  const { candidate, staged } = await baseFixture();
  const stripped = structuredClone(staged.manifest);
  delete stripped.isolatedEvidence;
  assert.deepEqual(stripped, candidate);
  assert.equal(canonicalSha256(stripped), staged.baseManifestCanonicalSha256);
  assert.equal(staged.manifest.status, "candidate-disabled");
  assert.equal(staged.manifest.activation.allowed, false);
  assert.equal(staged.manifest.isolatedEvidence.servingAllowed, false);
  assert.equal(staged.manifest.isolatedEvidence.realDossierDataAllowed, false);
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
              secret: { secretName: contract.job.hmacSecret.secretId, items: [{ version: "7", path: "tunnel_hmac_secret", mode: 256 }] },
            }],
          } },
        },
      },
    },
    status: { conditions: [{ type: "Ready", status: "True" }] },
  };
  assert.equal(assertRuntimeEvidenceJob(v1, contract).maxRetries, 0);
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
    const records = new GcsRecords({ runCommand: fakeGcsRunner(store), tempRoot });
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
      /412 precondition failed/u,
    );
    const wrongAttempt = structuredClone(intent);
    wrongAttempt.workflow.runAttempt = "2";
    await assert.rejects(
      records.uploadJson(wrongAttempt, object, "EXECUTION_INTENT"),
      /412 precondition failed/u,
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
    const records = new GcsRecords({ runCommand: fakeGcsRunner(store), tempRoot });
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
    workflowSha: promotionSha,
    runId: "987654321",
    runAttempt: "1",
    environment: "private-ai-image-release-phase-b",
  };
  const reviewedEvidenceMeasurements = {};
  const reviewedEvidence = {};
  const evidence = {};
  for (let index = 0; index < TERRAFORM_EVIDENCE_KEYS.length; index += 1) {
    const key = TERRAFORM_EVIDENCE_KEYS[index];
    const claims = Object.fromEntries(REVIEWED_EVIDENCE_CLAIMS[key].map((claim) => [claim, true]));
    const measurement = {
      schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
      evidenceKey: key,
      status: "verified",
      sourceSha,
      promotionSha,
      activationAllowedByThisRecordAlone: false,
      workflow: evidenceWorkflow,
      producer: {
        kind: "github-evidence-workflow",
        identitySha256: digest(`producer:${key}`),
        implementationSha256: digest(`implementation:${key}`),
        recordedAt: "2026-09-02T10:00:00.000Z",
      },
      observations: claims,
      contentFree: true,
    };
    const measurementReference = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/measurements/${key}.json#${200 + index}`,
      sha256: sha256Hex(canonicalJson(measurement) + "\n"),
    };
    const reviewed = {
      schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].reviewedSchemaVersion,
      evidenceKey: key,
      status: "verified",
      sourceSha,
      promotionSha,
      activationAllowedByThisRecordAlone: false,
      contentFree: true,
      bindings: {
        phaseB: stageReceipt.phaseB,
        runtimeEvidence: runtimeEvidenceReference,
        verificationReceipt: verificationReference,
      },
      workflow: evidenceWorkflow,
      reviewer: {
        kind: "protected-environment-review",
        environment: "private-ai-image-release-phase-b",
        decision: "approved",
        subjectSha256: digest(`reviewer:${key}`),
        reviewedAt: "2026-09-02T11:00:00.000Z",
      },
      underlyingEvidence: {
        schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
        ...measurementReference,
      },
      claims,
    };
    evidence[key] = {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/reviewed/${key}.json#${100 + index}`,
      sha256: sha256Hex(canonicalJson(reviewed) + "\n"),
    };
    reviewedEvidence[key] = reviewed;
    reviewedEvidenceMeasurements[key] = { value: measurement, reference: measurementReference };
  }
  const request = {
    schemaVersion: PROMOTION_REQUEST_SCHEMA,
    status: "reviewed",
    sourceSha,
    promotionSha,
    activationAllowedByThisRecordAlone: false,
    stageCandidateReceipt: stageReference,
    verificationReceipt: verificationReference,
    evidence,
  };
  const promotionArgs = {
    request,
    requestReference: ref(`runtime-candidates/${sourceSha}/promotion/request.json`, "promotion-request"),
    sourceSha,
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
  const result = materializePromotionBundle(promotionArgs);
  assert.deepEqual(Object.keys(result.bundle.terraformEvidence), TERRAFORM_EVIDENCE_KEYS);
  assert.deepEqual(Object.keys(result.bundle.workerEvidence), Object.keys(WORKER_EVIDENCE_INPUTS));
  assert.equal(result.manifest.value.status, "production-active");
  assert.equal(result.profile.value.status, "release-approved");
  assert.equal(result.boundary.value.deploymentReady, true);
  assert.notEqual(result.bundle.workerEvidence.noEgressTestDigest, evidence.no_egress.sha256);
  assert.deepEqual(
    result.bundle.workerEvidenceProjections.noEgressTestDigest.inputs,
    [{ terraformEvidenceKey: "no_egress", object: evidence.no_egress.object, rawSha256: evidence.no_egress.sha256 }],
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
  const wrongS1Workflow = structuredClone(reviewedEvidence);
  wrongS1Workflow.runtime_compatibility.workflow.workflowSha = sourceSha;
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: wrongS1Workflow }),
    /REVIEWED_EVIDENCE_WORKFLOW:[a-z_]+_INVALID/u,
  );
  const unreviewed = structuredClone(reviewedEvidence);
  unreviewed.dpia_approval.reviewer.decision = "self-approved";
  assert.throws(
    () => materializePromotionBundle({ ...promotionArgs, reviewedEvidence: unreviewed }),
    /REVIEWED_EVIDENCE_REVIEWER_INVALID:dpia_approval/u,
  );
  const contentBearingMeasurement = structuredClone(reviewedEvidenceMeasurements.private_routing_tls.value);
  contentBearingMeasurement.workflow.workflow = ".github/workflows/requestbody.yml";
  const contentBearingReference = {
    object: reviewedEvidenceMeasurements.private_routing_tls.reference.object,
    sha256: sha256Hex(`${canonicalJson(contentBearingMeasurement)}\n`),
  };
  assert.throws(() => validateActivationMeasurement(contentBearingMeasurement, {
    key: "private_routing_tls",
    sourceSha,
    promotionSha,
    measurementReference: contentBearingReference,
  }), /ACTIVATION_MEASUREMENT_NOT_CONTENT_FREE:private_routing_tls/u);
});

test("workflow and executor pin authority and contain one non-overridden execute call", async () => {
  const [workflowText, controllerText, contractText, oidcVerifierText] = await Promise.all([
    readFile(new URL("../.github/workflows/private-ai-runtime-release.yml", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-controller.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-images/verify-github-oidc-claims.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(workflowText, /environment: private-ai-image-release-phase-b/);
  assert.match(workflowText, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/u);
  assert.match(workflowText, /test "\$\{GITHUB_SHA\}" = "\$\{INPUT_S0_SHA\}"/u);
  assert.match(workflowText, /test "\$\{GITHUB_SHA\}" = "\$\{INPUT_S1_SHA\}"/u);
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
  assert.equal((controllerText.match(/"run", "jobs", "execute"/g) || []).length, 1);
  const executeFunction = controllerText.slice(controllerText.indexOf("function executeJobOnce"), controllerText.indexOf("function describeExecution"));
  assert.match(executeFunction, /"--wait"/);
  assert.doesNotMatch(executeFunction, /override|update|retry|--args|--tasks|--max-retries/i);
  const stageCandidateText = controllerText.slice(
    controllerText.indexOf("async function stageCandidate"),
    controllerText.indexOf("function describeJob"),
  );
  for (const code of [
    "PHASE_A", "PHASE_A_BUILD_SET", "PHASE_B_GPU", "PHASE_B_DISTRIBUTED", "PHASE_B_NETWORK", "PHASE_B_GOVERNANCE",
  ]) assert.match(stageCandidateText, new RegExp(`records\\.download\\([^)]*"${code}"`, "u"));
  assert.match(stageCandidateText, /validateCanonicalPhaseBChain/u);
  assert.match(contractText, /verifyPhaseAEvidence\(/u);
  assert.match(contractText, /validateProductionGpuEvidence\(/u);
});

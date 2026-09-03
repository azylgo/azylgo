import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  selectProtectedEnvironmentReviewer,
} from "../private-ai/release/cloud-run-runtime/runtime-evidence-review.mjs";
import {
  REVIEWED_EVIDENCE_CLAIMS,
  REVIEWED_EVIDENCE_CONTRACTS,
  validateActivationMeasurement,
} from "../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs";
import { canonicalJson } from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";

const sourceSha = "1".repeat(40);
const reviewSha = "2".repeat(40);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const ref = (name, seed) => ({
  object: `gs://azylgo-private-ai-20260831-release-evidence-eu/${name}#42`,
  sha256: sha(seed),
});

const workflow = Object.freeze({
  repository: "azylgo/azylgo",
  ref: "refs/heads/main",
  eventName: "workflow_dispatch",
  workflow: ".github/workflows/private-ai-runtime-evidence-review.yml",
  workflowSha: reviewSha,
  runId: "987654321",
  runAttempt: "1",
  environment: "private-ai-image-release-phase-b",
});

test("protected-environment review selects one actual approval and emits only a digest", () => {
  const reviewer = selectProtectedEnvironmentReviewer({
    workflow,
    run: {
      id: 987654321,
      run_attempt: 1,
      event: "workflow_dispatch",
      head_sha: reviewSha,
      triggering_actor: { id: 10, login: "dispatcher" },
    },
    approvals: [{
      state: "approved",
      environments: [{ name: "private-ai-image-release-phase-b" }],
      user: { id: 20, login: "reviewer", node_id: "MDQ6VXNlcjIw" },
    }],
    now: new Date("2026-09-03T01:02:03.000Z"),
  });
  assert.deepEqual(Object.keys(reviewer).sort(), [
    "decision", "environment", "identitySha256", "kind", "reviewedAt",
  ]);
  assert.match(reviewer.identitySha256, /^[a-f0-9]{64}$/u);
  assert.equal(reviewer.reviewedAt, "2026-09-03T01:02:03.000Z");
  assert.doesNotMatch(JSON.stringify(reviewer), /dispatcher|reviewer|MDQ6/u);
});

test("the authenticated owner may approve their run, while no or ambiguous approval fails closed", () => {
  const run = {
    id: 987654321,
    run_attempt: 1,
    event: "workflow_dispatch",
    head_sha: reviewSha,
    triggering_actor: { id: 10, login: "dispatcher" },
  };
  const approval = (id, login) => ({
    state: "approved",
    environments: [{ name: "private-ai-image-release-phase-b" }],
    user: { id, login, node_id: `node-${id}` },
  });
  assert.throws(() => selectProtectedEnvironmentReviewer({ approvals: [], run, workflow }),
    /EXACTLY_ONE_INDEPENDENT_PROTECTED_REVIEW_REQUIRED/u);
  const ownerReview = selectProtectedEnvironmentReviewer({
    approvals: [approval(10, "dispatcher")], run, workflow,
    now: new Date("2026-09-03T01:02:03.000Z"),
  });
  assert.equal(ownerReview.kind, "protected-environment-review");
  assert.match(ownerReview.identitySha256, /^[a-f0-9]{64}$/u);
  assert.throws(() => selectProtectedEnvironmentReviewer({
    approvals: [approval(20, "first"), approval(21, "second")], run, workflow,
  }), /EXACTLY_ONE_INDEPENDENT_PROTECTED_REVIEW_REQUIRED/u);
});

test("every measurement cryptographically names the real Gate-A inputs", () => {
  const key = "no_egress";
  const measurement = {
    schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
    evidenceKey: key,
    status: "verified",
    sourceSha,
    reviewSha,
    activationAllowedByThisRecordAlone: false,
    workflow,
    producer: {
      kind: "github-evidence-workflow",
      identitySha256: sha("producer"),
      implementationSha256: sha("workflow bytes"),
      recordedAt: "2026-09-03T01:02:03.000Z",
    },
    sourceEvidence: {
      stageCandidateReceipt: ref(`runtime-candidates/${sourceSha}/stage.json`, "stage"),
      jobContractReceipt: ref(`runtime-candidates/${sourceSha}/job.json`, "job"),
      phaseB: ref(`private-ai-release/phase-b/${sourceSha}/phase-b.json`, "phase-b"),
      phaseBProducer: ref(`private-ai-release/phase-b/${sourceSha}/producer.json`, "phase-b-producer"),
      gateAProducer: ref(`runtime-candidates/${sourceSha}/gate-a/${reviewSha}/producer.json`, "gate-a-producer"),
      runtimeEvidence: ref(`runtime-evidence/${sourceSha}/evidence.json`, "runtime"),
      verificationReceipt: ref(`runtime-candidates/${sourceSha}/verify.json`, "verify"),
      syntheticEval: ref(`runtime-evidence/${sourceSha}/gate-a/synthetic-eval.json`, "eval"),
      runtimeObservation: ref(`runtime-evidence/${sourceSha}/gate-a/runtime-observation.json`, "observation"),
      noEgressObservation: ref(`runtime-evidence/${sourceSha}/gate-a/no-egress-observation.json`, "no-egress"),
      recoveryObservation: ref(`runtime-evidence/${sourceSha}/gate-a/recovery-observation.json`, "recovery"),
    },
    observations: Object.fromEntries(REVIEWED_EVIDENCE_CLAIMS[key].map((claim) => [claim, true])),
    contentFree: true,
  };
  const measurementReference = ref(
    `runtime-candidates/${sourceSha}/reviews/${reviewSha}/measurement.json`,
    `${canonicalJson(measurement)}\n`,
  );
  assert.equal(validateActivationMeasurement(measurement, {
    key, sourceSha, reviewSha, measurementReference,
  }), measurement);

  const detached = structuredClone(measurement);
  delete detached.sourceEvidence.recoveryObservation;
  const detachedReference = ref("detached.json", `${canonicalJson(detached)}\n`);
  assert.throws(() => validateActivationMeasurement(detached, {
    key, sourceSha, reviewSha, measurementReference: detachedReference,
  }), /ACTIVATION_MEASUREMENT_SOURCE_EVIDENCE_SCHEMA_INVALID:no_egress/u);
});

test("review workflow is main-only, protected, read-only in GitHub, and uses the shared direct CAS publisher", async () => {
  const [workflowText, implementationText] = await Promise.all([
    readFile(new URL("../.github/workflows/private-ai-runtime-evidence-review.yml", import.meta.url), "utf8"),
    readFile(new URL("../private-ai/release/cloud-run-runtime/runtime-evidence-review.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(workflowText, /environment: private-ai-image-release-phase-b/u);
  assert.match(workflowText, /actions: read\s+contents: read\s+id-token: write/u);
  assert.doesNotMatch(workflowText, /(?:actions|contents): write/u);
  assert.match(workflowText, /git merge-base --is-ancestor "\$\{INPUT_S0_SHA\}" "\$\{GITHUB_SHA\}"/u);
  assert.match(workflowText, /PUBLISH_PRIVATE_AI_RUNTIME_REVIEW_EVIDENCE/u);
  assert.match(workflowText, /tests\/private-ai-runtime-evidence-job\.test\.mjs/u);
  assert.match(implementationText, /actions\/runs\/\$\{workflow\.runId\}.*approvals/su);
  assert.match(implementationText, /new GcsRecords\(options\)/u);
  assert.match(implementationText, /records\.uploadBytes\(measurement\.bytes/u);
  assert.doesNotMatch(implementationText, /gcloud["']?,\s*\[["']storage["'],\s*["']cp["'].*--if-generation-match/su);
});

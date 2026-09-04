import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  selectReleaseAuthorizer,
  selectProtectedEnvironmentReviewer,
} from "../private-ai/release/cloud-run-runtime/runtime-evidence-review.mjs";
import {
  REVIEWED_EVIDENCE_CLAIMS,
  REVIEWED_EVIDENCE_CONTRACTS,
  ownerBreakGlassAuthorizationSha256,
  ownerBreakGlassConfirmation,
  validateActivationMeasurement,
  validateOwnerBreakGlassAuthorization,
} from "../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs";
import { canonicalJson } from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";

const sourceSha = "1".repeat(40);
const reviewSha = "2".repeat(40);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const evidenceBindingSha256 = sha("evidence-binding");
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
      actor: { id: 10, login: "dispatcher", node_id: "node-dispatcher" },
      triggering_actor: { id: 11, login: "rerunner", node_id: "node-rerunner" },
    },
    approvals: [{
      state: "approved",
      environments: [{ name: "private-ai-image-release-phase-b" }],
      user: { id: 20, login: "reviewer", node_id: "MDQ6VXNlcjIw" },
    }],
    evidenceBindingSha256,
    now: new Date("2026-09-03T01:02:03.000Z"),
  });
  assert.deepEqual(Object.keys(reviewer).sort(), [
    "authorizationRecordPath", "authorizationRecordRawSha256", "authorizationSha256", "authorizedAt",
    "decision", "environment", "evidenceBindingSha256", "identitySha256", "independentReviewCompleted",
    "kind", "ownerBreakGlassAuthorizationRecorded", "recordedAt",
  ].sort());
  assert.match(reviewer.identitySha256, /^[a-f0-9]{64}$/u);
  assert.equal(reviewer.recordedAt, "2026-09-03T01:02:03.000Z");
  assert.equal(reviewer.independentReviewCompleted, true);
  assert.equal(reviewer.ownerBreakGlassAuthorizationRecorded, false);
  assert.doesNotMatch(JSON.stringify(reviewer), /dispatcher|reviewer|MDQ6/u);
});

test("protected review rejects self-review, missing approval and ambiguous approval", () => {
  const run = {
    id: 987654321,
    run_attempt: 1,
    event: "workflow_dispatch",
    head_sha: reviewSha,
    actor: { id: 10, login: "dispatcher", node_id: "node-dispatcher" },
    triggering_actor: { id: 11, login: "rerunner", node_id: "node-rerunner" },
  };
  const approval = (id, login) => ({
    state: "approved",
    environments: [{ name: "private-ai-image-release-phase-b" }],
    user: { id, login, node_id: `node-${id}` },
  });
  assert.throws(() => selectProtectedEnvironmentReviewer({ approvals: [], run, workflow, evidenceBindingSha256 }),
    /EXACTLY_ONE_INDEPENDENT_PROTECTED_REVIEW_REQUIRED/u);
  assert.throws(() => selectProtectedEnvironmentReviewer({
    approvals: [approval(10, "dispatcher")], run, workflow,
    evidenceBindingSha256,
    now: new Date("2026-09-03T01:02:03.000Z"),
  }), /PROTECTED_REVIEWER_MUST_DIFFER_FROM_WORKFLOW_ACTORS/u);
  assert.throws(() => selectProtectedEnvironmentReviewer({
    approvals: [approval(11, "rerunner")], run, workflow,
    evidenceBindingSha256,
    now: new Date("2026-09-03T01:02:03.000Z"),
  }), /PROTECTED_REVIEWER_MUST_DIFFER_FROM_WORKFLOW_ACTORS/u);
  assert.throws(() => selectProtectedEnvironmentReviewer({
    approvals: [approval(20, "first"), approval(21, "second")], run, workflow,
    evidenceBindingSha256,
  }), /EXACTLY_ONE_INDEPENDENT_PROTECTED_REVIEW_REQUIRED/u);
  const rerunWorkflow = { ...workflow, runAttempt: "2" };
  const rerun = {
    ...run,
    run_attempt: 2,
    actor: { id: 20, login: "original-reviewer", node_id: "node-original-reviewer" },
    triggering_actor: { id: 30, login: "rerunner", node_id: "node-rerunner" },
  };
  assert.throws(() => selectProtectedEnvironmentReviewer({
    approvals: [approval(20, "original-reviewer")],
    run: rerun,
    workflow: rerunWorkflow,
    evidenceBindingSha256,
  }), /PROTECTED_REVIEWER_MUST_DIFFER_FROM_WORKFLOW_ACTORS/u);
});

test("owner break-glass is explicit, S0/R/run/evidence bound and never claims independent review", async () => {
  const authorizationBytes = await readFile(new URL(
    "../private-ai/governance/owner-break-glass-authorization.2026-09-03.json", import.meta.url));
  const ownerAuthorization = JSON.parse(authorizationBytes);
  const ownerSourceSha = ownerAuthorization.sourceSha;
  const ownerAuthorizationRecordSha256 = sha(authorizationBytes);
  const exercisedAt = new Date(Date.parse(ownerAuthorization.authorizedAt) + 60_000).toISOString();
  const recordedAt = new Date(Date.parse(ownerAuthorization.authorizedAt) + 600_000).toISOString();
  const run = {
    id: 987654321,
    run_attempt: 1,
    event: "workflow_dispatch",
    head_sha: reviewSha,
    created_at: exercisedAt,
    actor: { id: 311873853, login: "azylgo", node_id: "U_kgDOEpbRPQ" },
    triggering_actor: { id: 311873853, login: "azylgo", node_id: "U_kgDOEpbRPQ" },
  };
  const args = {
    run,
    workflow,
    sourceSha: ownerSourceSha,
    authorizationMode: "owner-break-glass-v1",
    ownerConfirmation: `AUTHORIZE_PRIVATE_AI_OWNER_BREAK_GLASS_V1:${ownerSourceSha}:${reviewSha}:INDEPENDENT_REVIEW_NOT_COMPLETED`,
    ownerAuthorizationRecordSha256,
    ownerAuthorization,
    ownerAuthorizationRawSha256: ownerAuthorizationRecordSha256,
    evidenceBindingSha256,
    now: new Date(recordedAt),
  };
  const authorization = selectReleaseAuthorizer(args);
  assert.equal(authorization.kind, "repository-owner-break-glass-authorization");
  assert.equal(authorization.decision, "owner-authorized");
  assert.equal(authorization.independentReviewCompleted, false);
  assert.equal(authorization.ownerBreakGlassAuthorizationRecorded, true);
  assert.equal(authorization.authorizedAt, exercisedAt);
  assert.equal(authorization.recordedAt, recordedAt);
  assert.equal(authorization.authorizationSha256, ownerBreakGlassAuthorizationSha256({
    authorizationRecordRawSha256: ownerAuthorizationRecordSha256,
    sourceSha: ownerSourceSha,
    reviewSha,
    workflow,
    authorizerIdentitySha256: authorization.identitySha256,
    evidenceBindingSha256,
    ownerConfirmation: ownerBreakGlassConfirmation({ sourceSha: ownerSourceSha, reviewSha }),
    authorizedAt: authorization.authorizedAt,
  }));
  for (const boundary of [ownerAuthorization.authorizedAt, ownerAuthorization.expiresAt]) {
    const atBoundary = selectReleaseAuthorizer({
      ...args,
      run: { ...run, created_at: boundary },
      now: new Date(Date.parse(boundary) + 60_000),
    });
    assert.equal(atBoundary.authorizedAt, new Date(boundary).toISOString());
  }
  assert.throws(() => selectReleaseAuthorizer({ ...args, ownerConfirmation: "wrong" }),
    /OWNER_BREAK_GLASS_AUTHORIZATION_INPUT_INVALID/u);
  assert.throws(() => selectReleaseAuthorizer({ ...args, run: { ...run, run_attempt: 2 } }),
    /PROTECTED_ENVIRONMENT_REVIEW_CONTEXT_INVALID|OWNER_BREAK_GLASS_AUTHORIZATION_INPUT_INVALID/u);
  assert.throws(() => selectReleaseAuthorizer({
    ...args,
    run: {
      ...run,
      actor: { ...run.actor, id: 1, node_id: "node-other" },
    },
  }), /OWNER_BREAK_GLASS_ACTOR_NOT_REPOSITORY_OWNER/u);
  assert.throws(() => selectReleaseAuthorizer({
    ...args,
    run: { ...run, created_at: new Date(Date.parse(ownerAuthorization.authorizedAt) - 1).toISOString() },
  }), /OWNER_BREAK_GLASS_AUTHORIZATION_RECORD_INVALID/u);
  assert.throws(() => selectReleaseAuthorizer({
    ...args,
    run: { ...run, created_at: new Date(Date.parse(ownerAuthorization.expiresAt) + 1).toISOString() },
    now: new Date(Date.parse(ownerAuthorization.expiresAt) + 60_000),
  }), /OWNER_BREAK_GLASS_AUTHORIZATION_RECORD_INVALID/u);
  for (const alteredRecord of [
    { ...ownerAuthorization, expiresAt: "invalid" },
    { ...ownerAuthorization, expiresAt: ownerAuthorization.authorizedAt },
  ]) {
    assert.throws(
      () => validateOwnerBreakGlassAuthorization(alteredRecord, { sourceSha: ownerSourceSha }),
      /OWNER_BREAK_GLASS_AUTHORIZATION_RECORD_INVALID/u,
    );
  }
  const missingExpiry = structuredClone(ownerAuthorization);
  delete missingExpiry.expiresAt;
  assert.throws(
    () => validateOwnerBreakGlassAuthorization(missingExpiry, { sourceSha: ownerSourceSha }),
    /OWNER_BREAK_GLASS_AUTHORIZATION_RECORD_INVALID/u,
  );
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
  assert.match(workflowText, /owner-break-glass-v1/u);
  assert.match(workflowText, /INDEPENDENT_REVIEW_NOT_COMPLETED/u);
  assert.match(workflowText, /test "\$\{GITHUB_ACTOR\}" = "\$\{EXPECTED_OWNER_GITHUB_LOGIN\}"/u);
  assert.match(workflowText, /test "\$\{GITHUB_TRIGGERING_ACTOR\}" = "\$\{EXPECTED_OWNER_GITHUB_LOGIN\}"/u);
  assert.match(workflowText, /test "\$\{GITHUB_ACTOR_ID\}" = "\$\{EXPECTED_OWNER_GITHUB_ACTOR_ID\}"/u);
  const producerJob = workflowText.slice(
    workflowText.indexOf("produce_gate_a:"),
    workflowText.indexOf("review_and_publish:"),
  );
  for (const marker of [
    "GITHUB_ACTOR}", "GITHUB_TRIGGERING_ACTOR}", "GITHUB_ACTOR_ID}", "payload.created_at",
  ]) {
    assert.ok(producerJob.indexOf(marker) >= 0);
    assert.ok(producerJob.indexOf(marker) < producerJob.indexOf("google-github-actions/auth"));
  }
  assert.match(workflowText, /payload\.created_at/u);
  assert.match(workflowText, /tests\/private-ai-runtime-evidence-job\.test\.mjs/u);
  assert.match(implementationText, /actions\/runs\/\$\{workflow\.runId\}.*approvals/su);
  assert.match(implementationText, /new GcsRecords\(options\)/u);
  assert.match(implementationText, /records\.uploadBytes\(measurement\.bytes/u);
  assert.match(implementationText, /producerSha: stageProducerSha/u);
  assert.match(implementationText, /producerSha: runProducerSha/u);
  assert.match(implementationText, /producerSha: verificationProducerSha/u);
  assert.match(implementationText,
    /\["merge-base", "--is-ancestor", sourceSha, producerSha\]/u);
  assert.match(implementationText,
    /\["merge-base", "--is-ancestor", producerSha, reviewSha\]/u);
  assert.match(implementationText,
    /\["merge-base", "--is-ancestor", stageProducerSha, runProducerSha\]/u);
  assert.match(implementationText,
    /\["merge-base", "--is-ancestor", runProducerSha, verificationProducerSha\]/u);
  assert.doesNotMatch(implementationText, /gcloud["']?,\s*\[["']storage["'],\s*["']cp["'].*--if-generation-match/su);
});

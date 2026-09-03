import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  loadAndVerifyPrivateAiGovernanceApproval,
  verifyPrivateAiGovernanceApproval,
} from "../scripts/verify-private-ai-governance-approval.mjs";

test("private AI production approval binds the DPIA and operations decision", async () => {
  const { record, fileSha256 } = await loadAndVerifyPrivateAiGovernanceApproval();
  assert.match(fileSha256, /^[a-f0-9]{64}$/);
  assert.equal(record.decision, "approved-with-mandatory-controls");
  assert.equal(record.approval.scope, "inference-only-private-ai-production-v1");
  assert.equal(record.operations.activationConditions.length, 5);
});

test("private AI approval fails closed when a release condition or risk acceptance is weakened", async () => {
  const [{ record }, policyBytes] = await Promise.all([
    loadAndVerifyPrivateAiGovernanceApproval(),
    readFile(new URL("../app/content/privacy-policy-pl.ts", import.meta.url)),
  ]);
  const withoutLiveRecovery = structuredClone(record);
  withoutLiveRecovery.operations.activationConditions = withoutLiveRecovery.operations.activationConditions
    .filter((condition) => condition !== "live-no-egress-and-scale-from-zero-recovery-passed");
  assert.throws(
    () => verifyPrivateAiGovernanceApproval(withoutLiveRecovery, policyBytes),
    /v2 contract failed \(PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED\)/u,
  );
  const unacceptedRisk = structuredClone(record);
  unacceptedRisk.riskAssessment[0].accepted = false;
  assert.throws(
    () => verifyPrivateAiGovernanceApproval(unacceptedRisk, policyBytes),
    /v2 contract failed \(PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED\)/u,
  );
});

test("the repository governance gate accepts a complete R-bound v2 record and rejects omitted controls", async () => {
  const [{ record }, policyBytes] = await Promise.all([
    loadAndVerifyPrivateAiGovernanceApproval(),
    readFile(new URL("../app/content/privacy-policy-pl.ts", import.meta.url)),
  ]);
  const v2 = structuredClone(record);
  v2.schemaVersion = "azylgo.private-ai.dpia-operations-approval.v2";
  v2.approval.signatureType = "repository-record-bound-by-review-evidence-at-review-commit";
  v2.approval.independentReviewClaimed = false;
  v2.processing.realDossierEvaluationAllowed = true;
  v2.processing.privateAiApplicationProfile = "S1-sealed-document-analysis";
  v2.processing.transparencyReferences = [
    "app/content/privacy-policy-pl.ts",
    "docs/architecture/private-ai.md",
  ];
  v2.processing.transparencySha256 = createHash("sha256").update(policyBytes).digest("hex");
  assert.equal(verifyPrivateAiGovernanceApproval(v2, policyBytes), v2);

  const incomplete = structuredClone(v2);
  delete incomplete.operations.rollback;
  assert.throws(
    () => verifyPrivateAiGovernanceApproval(incomplete, policyBytes),
    /v2 contract failed \(PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED\)/u,
  );
});

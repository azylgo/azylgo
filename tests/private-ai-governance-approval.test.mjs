import assert from "node:assert/strict";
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
  const { record } = await loadAndVerifyPrivateAiGovernanceApproval();
  const withoutLiveRecovery = structuredClone(record);
  withoutLiveRecovery.operations.activationConditions = withoutLiveRecovery.operations.activationConditions
    .filter((condition) => condition !== "live-no-egress-and-scale-from-zero-recovery-passed");
  assert.throws(
    () => verifyPrivateAiGovernanceApproval(withoutLiveRecovery),
    /Expected values to be strictly deep-equal/,
  );
  const unacceptedRisk = structuredClone(record);
  unacceptedRisk.riskAssessment[0].accepted = false;
  assert.throws(
    () => verifyPrivateAiGovernanceApproval(unacceptedRisk),
    /each material risk needs controls and an explicit residual-risk decision/,
  );
});

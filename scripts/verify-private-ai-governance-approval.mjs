import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { validateS1GovernanceRecord } from "../private-ai/release/cloud-run-runtime/runtime-release-contract.mjs";

const APPROVAL_URL = new URL(
  "../private-ai/governance/dpia-and-operational-approval.2026-09-01.json",
  import.meta.url,
);
const PRIVACY_POLICY_URL = new URL("../app/content/privacy-policy-pl.ts", import.meta.url);

const EXACT_ACTIVATION_CONDITIONS = [
  "all-container-signatures-and-sboms-verified",
  "synthetic-multilingual-evaluation-passed",
  "live-no-egress-and-scale-from-zero-recovery-passed",
  "certificate-and-private-routing-evidence-passed",
  "one-independent-release-review-passed",
];

const REQUIRED_RISKS = new Set([
  "R1-data-exfiltration",
  "R2-inaccurate-or-invented-output",
  "R3-cross-dossier-access",
  "R4-sensitive-data-retained-too-long",
  "R5-model-or-image-supply-chain-substitution",
  "R6-service-unavailability-or-cost-runaway",
]);

function invariant(condition, message) {
  assert.ok(condition, `Private AI governance approval rejected: ${message}`);
}

export function verifyPrivateAiGovernanceApproval(record, policyBytes = undefined) {
  if (record?.schemaVersion === "azylgo.private-ai.dpia-operations-approval.v2") {
    invariant(Buffer.isBuffer(policyBytes) || policyBytes instanceof Uint8Array,
      "v2 privacy-policy bytes are required");
    try {
      validateS1GovernanceRecord(record, policyBytes);
    } catch (error) {
      invariant(false, `v2 contract failed (${error?.message || "unknown"})`);
    }
    return record;
  }
  invariant(record?.schemaVersion === "azylgo.private-ai.dpia-operations-approval.v1",
    "schema is not approved");
  invariant(record.recordId === "private-ai-production-approval-2026-09-01",
    "record identity changed");
  invariant(record.decision === "approved-with-mandatory-controls",
    "production decision is not approved");
  invariant(record.approvedAt === "2026-09-01T14:26:50Z",
    "approval timestamp is missing or ambiguous");
  assert.deepEqual(record.approval, {
    controller: "AzylGo",
    signerRole: "data-controller-and-production-owner",
    authoritySource: "explicit-production-release-authorization-in-owner-controlled-codex-session-2026-09-01",
    signatureType: "repository-record-bound-to-file-sha256-and-release-commit",
    legalCounselOpinionClaimed: false,
    scope: "inference-only-private-ai-production-v1",
  });
  invariant(record.processing?.automatedLegalDecisionMaking === false,
    "automated legal decisions must remain disabled");
  invariant(record.processing?.modelTrainingFromDossierContent === false,
    "dossier training data must remain disabled");
  invariant(record.processing?.externalHostedAiReceivesDossierContent === false,
    "external hosted AI must remain excluded");
  invariant(record.processing?.realDossierEvaluationAllowed === false,
    "real dossier evaluation must remain excluded");
  invariant(record.processing?.humanConfirmationRequiredForConsequentialOutput === true,
    "human confirmation must remain mandatory");
  invariant(record.mandatoryControls?.retentionAndPurge?.includes(
    "audit-archive-accepts-only-pseudonymous-metadata-never-dossier-content",
  ), "audit archive content restriction is missing");
  const risks = Array.isArray(record.riskAssessment) ? record.riskAssessment : [];
  assert.deepEqual(new Set(risks.map(({ id }) => id)), REQUIRED_RISKS);
  invariant(risks.every(({ controls, residualRisk, accepted }) => Array.isArray(controls)
    && controls.length >= 3 && ["low", "medium"].includes(residualRisk) && accepted === true),
  "each material risk needs controls and an explicit residual-risk decision");
  assert.deepEqual(record.operations?.activationConditions, EXACT_ACTIVATION_CONDITIONS);
  invariant(record.operations?.onCallOwner && record.operations?.privacyIncidentOwner
    && record.operations?.costOwner, "operational ownership is incomplete");
  invariant(record.operations?.incidentResponse?.length >= 5
    && record.operations?.keyRotation?.length >= 5
    && record.operations?.rollback?.length >= 4,
  "incident, rotation or rollback procedure is incomplete");
  invariant(record.residualRiskDecision?.accepted === true
    && record.residualRiskDecision?.reassessmentTriggers?.length >= 6,
  "residual risk or reassessment decision is incomplete");
  return record;
}

export async function loadAndVerifyPrivateAiGovernanceApproval(url = APPROVAL_URL) {
  const [bytes, policyBytes] = await Promise.all([readFile(url), readFile(PRIVACY_POLICY_URL)]);
  const record = verifyPrivateAiGovernanceApproval(JSON.parse(bytes.toString("utf8")), policyBytes);
  return Object.freeze({
    record,
    fileSha256: createHash("sha256").update(bytes).digest("hex"),
  });
}

export async function main() {
  const { fileSha256 } = await loadAndVerifyPrivateAiGovernanceApproval();
  console.log(`Private AI DPIA/operations approval passed (${fileSha256}).`);
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) await main();

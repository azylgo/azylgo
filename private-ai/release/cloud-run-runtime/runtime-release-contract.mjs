import {
  activationBlockers,
  validateActiveManifest,
  validateIsolatedEvidenceManifest,
} from "../../runtime/src/activation-preflight.mjs";
import {
  RUNTIME_EVIDENCE_LAUNCH_SCHEMA,
  RUNTIME_EVIDENCE_SCHEMA,
} from "../../runtime/src/runtime-evidence-probe.mjs";
import {
  canonicalJson,
  parseQualifiedGcsObject,
  sha256Hex,
  validateProductionGpuEvidence,
  verifyPhaseAEvidence,
} from "../cloud-run-images/phase-evidence-contract.mjs";
import { materializeIsolatedCandidateManifest } from "./materialize-isolated-manifest.mjs";

export const S0_PREFLIGHT_SCHEMA = "azylgo.private-ai.s0-candidate-preflight.v1";
export const STAGE_CANDIDATE_RECEIPT_SCHEMA = "azylgo.private-ai.runtime-stage-candidate-receipt.v1";
export const JOB_CONTRACT_RECEIPT_SCHEMA = "azylgo.private-ai.runtime-evidence-job-contract-receipt.v1";
export const EXECUTION_INTENT_SCHEMA = "azylgo.private-ai.runtime-evidence-execution-intent.v1";
export const RUN_EVIDENCE_RECEIPT_SCHEMA = "azylgo.private-ai.runtime-run-evidence-receipt.v1";
export const VERIFY_EVIDENCE_RECEIPT_SCHEMA = "azylgo.private-ai.runtime-verify-evidence-receipt.v1";
export const RUNTIME_PROMOTION_SPEC_SCHEMA = "azylgo.private-ai.runtime-promotion-spec.v3";
export const PROMOTION_REQUEST_SCHEMA = "azylgo.private-ai.runtime-promotion-request.v3";
export const REVIEWED_EVIDENCE_SCHEMA = "azylgo.private-ai.reviewed-activation-evidence.v3";
export const PROMOTION_ARTIFACT_PLAN_SCHEMA = "azylgo.private-ai.runtime-promotion-artifact-plan.v3";
export const PROMOTION_BUNDLE_SCHEMA = "azylgo.private-ai.runtime-promotion-bundle.v3";
export const STAGE_PRODUCTION_BUNDLE_SCHEMA = "azylgo.private-ai.runtime-stage-production-bundle.v2";
export const STAGE_PRODUCTION_RECEIPT_SCHEMA = "azylgo.private-ai.runtime-stage-production-receipt.v4";
export const PRODUCTION_PREFLIGHT_SCHEMA = "azylgo.private-ai.preflight.v1";
export const PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA = "azylgo.private-ai.production-preflight-execution.v1";
export const RUNTIME_EVIDENCE_REVIEW_WORKFLOW = ".github/workflows/private-ai-runtime-evidence-review.yml";
export const PRIVATE_AI_GOVERNANCE_RECORD_PATH = "private-ai/governance/dpia-and-operational-approval.2026-09-01.json";
export const PRIVATE_AI_PRIVACY_POLICY_PATH = "app/content/privacy-policy-pl.ts";
export const OWNER_BREAK_GLASS_RECORD_PATH = "private-ai/governance/owner-break-glass-authorization.2026-09-03.json";
export const OWNER_BREAK_GLASS_AUTHORIZATION_SCHEMA = "azylgo.private-ai.owner-break-glass-authorization.v1";
export const OWNER_BREAK_GLASS_PUBLICATION_AUTHORIZATION_SCHEMA =
  "azylgo.private-ai.owner-break-glass-publication-authorization.v1";
export const PRIVATE_AI_APPLICATION_PROFILE = "S1-sealed-document-analysis";

export const RUNTIME_PROMOTION_INPUT_BLOCKERS = Object.freeze([
  "TWELVE_REAL_REVIEWED_ACTIVATION_RECORDS_REQUIRED",
  "APPROVED_DPIA_AND_OPERATIONS_GATES_REQUIRED",
]);

// This list is part of the immutable v1 receipt emitted by an S0 checkout.
// Promotion-only gates are deliberately enforced by the later R-bound
// promotion contract rather than retroactively changing the S0 receipt.
export const S0_VERIFICATION_REMAINING_REQUIREMENTS = Object.freeze([
  "APPLIED_TOPOLOGY_REVIEW_REQUIRED",
  "INDEPENDENT_ACTIVATION_REVIEW_REQUIRED",
  "NETWORK_POLICY_ENFORCEMENT_EVIDENCE_REQUIRED",
  "RESET_SAFE_REPLAY_EVIDENCE_REQUIRED",
]);

export const S0_RUNTIME_FIELD_SOURCES = Object.freeze({
  "models.ocr-layout.runtime": Object.freeze({
    engine: "reviewed candidate role contract",
    version: "private-ai/release/cloud-run-images/specialist-runtime.requirements.lock:paddleocr,paddlepaddle",
    quantization: "immutable CPU execution contract",
    executionDevice: "private-ai/runtime/src/activation-preflight.mjs:role device policy",
    gpuResidentMiB: "immutable CPU execution contract",
  }),
  "models.document-translation.runtime": Object.freeze({
    engine: "reviewed candidate role contract",
    version: "private-ai/release/cloud-run-images/specialist-runtime.requirements.lock:transformers,torch",
    quantization: "immutable CPU execution contract",
    executionDevice: "private-ai/runtime/src/activation-preflight.mjs:role device policy",
    gpuResidentMiB: "immutable CPU execution contract",
  }),
  "models.multilingual-retrieval.runtime": Object.freeze({
    engine: "reviewed candidate role contract",
    version: "private-ai/release/cloud-run-images/specialist-runtime.requirements.lock:sentence-transformers,transformers,torch",
    quantization: "immutable CPU execution contract",
    executionDevice: "private-ai/runtime/src/activation-preflight.mjs:role device policy",
    gpuResidentMiB: "immutable CPU execution contract",
  }),
  "models.structured-reasoning.runtime": Object.freeze({
    engine: "private-ai/release/cloud-run-images/image-release-spec.json:baseImages.vllm",
    version: "private-ai/release/cloud-run-images/image-release-spec.json:baseImages.vllm.runtime",
    quantization: "immutable openai/gpt-oss-20b artifact format",
    executionDevice: "private-ai/runtime/src/activation-preflight.mjs:shared serial GPU policy",
    gpuResidentMiB: "infra/gcp/cloud-run-proof/evidence.2026-09-01.json",
  }),
  "models.grounded-drafting.runtime": Object.freeze({
    engine: "private-ai/release/cloud-run-images/image-release-spec.json:baseImages.vllm",
    version: "private-ai/release/cloud-run-images/image-release-spec.json:baseImages.vllm.runtime",
    quantization: "immutable openai/gpt-oss-20b artifact format",
    executionDevice: "private-ai/runtime/src/activation-preflight.mjs:shared serial GPU policy",
    gpuResidentMiB: "infra/gcp/cloud-run-proof/evidence.2026-09-01.json",
  }),
  "deploymentProfile.evidenceDigest": Object.freeze({
    value: "infra/gcp/cloud-run-proof/evidence.2026-09-01.json canonical SHA-256",
  }),
});

const S0_RUNTIME_VALUES = Object.freeze({
  "ocr-layout": Object.freeze({ engine: "paddle-inference", version: "paddleocr-3.7.0+paddlepaddle-3.3.1", quantization: "none", executionDevice: "cpu", gpuResidentMiB: 0 }),
  "document-translation": Object.freeze({ engine: "transformers", version: "transformers-5.16.1+torch-2.13.0", quantization: "none", executionDevice: "cpu", gpuResidentMiB: 0 }),
  "multilingual-retrieval": Object.freeze({ engine: "sentence-transformers", version: "sentence-transformers-6.0.1+transformers-5.16.1+torch-2.13.0", quantization: "none", executionDevice: "cpu", gpuResidentMiB: 0 }),
  "structured-reasoning": Object.freeze({ engine: "vllm", version: "vllm-0.12.0+cuda-12.9", quantization: "MXFP4", executionDevice: "serial-gpu", gpuResidentMiB: 19276 }),
  "grounded-drafting": Object.freeze({ engine: "vllm", version: "vllm-0.12.0+cuda-12.9", quantization: "MXFP4", executionDevice: "serial-gpu", gpuResidentMiB: 19276 }),
});
const S0_COMPATIBILITY_EVIDENCE_SHA256 = "b91abae409833432d07db67689194c14b93a13e487eeb341b7a738ae6d6846d6";

export const TERRAFORM_EVIDENCE_KEYS = Object.freeze([
  "profile_contract",
  "runtime_compatibility",
  "image_signatures",
  "artifact_locks",
  "distributed_preflight",
  "gcs_cas_store",
  "private_routing_tls",
  "hmac_replay",
  "no_egress",
  "scale_to_zero_recovery",
  "multilingual_eval",
  "dpia_approval",
]);

export const WORKER_EVIDENCE_INPUTS = Object.freeze({
  licenseReviewDigest: Object.freeze(["artifact_locks"]),
  sbomDigest: Object.freeze(["image_signatures"]),
  containerSignatureDigest: Object.freeze(["image_signatures"]),
  syntheticEvalDigest: Object.freeze(["multilingual_eval"]),
  noEgressTestDigest: Object.freeze(["no_egress"]),
  recoveryExerciseDigest: Object.freeze(["scale_to_zero_recovery"]),
  dpiaApprovalDigest: Object.freeze(["dpia_approval"]),
  independentReviewDigest: Object.freeze([...TERRAFORM_EVIDENCE_KEYS]),
});

const REVIEWED_CLAIMS = Object.freeze({
  profile_contract: Object.freeze([
    "fiveServiceTopologyReviewed", "independentReviewCompleted", "ownerBreakGlassAuthorizationRecorded",
    "releaseAuthorizationRecorded", "privateIngressReviewed", "profileMatchesCandidate",
  ]),
  runtime_compatibility: Object.freeze([
    "runtimeEvidenceVerified", "singleTaskZeroRetryVerified", "syntheticOnlyVerified",
  ]),
  image_signatures: Object.freeze([
    "allImageDigestsPinned", "allSbomsBound", "allSignaturesVerified",
  ]),
  artifact_locks: Object.freeze([
    "allArtifactDigestsVerified", "allRevisionsPinned", "licenseReviewComplete",
    "unsafePayloadReviewComplete",
  ]),
  distributed_preflight: Object.freeze([
    "distributedPreflightVerified", "phaseBSourceBound",
  ]),
  gcs_cas_store: Object.freeze([
    "cleanupVerified", "createOnlyConflictObserved", "generationCasVerified",
  ]),
  private_routing_tls: Object.freeze([
    "chainAuthorized", "publicOriginAbsent", "rfc1918Only", "sanVerified", "verifyFull",
  ]),
  hmac_replay: Object.freeze([
    "clockSkewRejected", "keyVersionBound", "restartSafeReplayVerified", "sameProcessReplayRejected",
  ]),
  no_egress: Object.freeze([
    "defaultDenyEnforced", "generalInternetBlocked", "hostedAiBlocked", "restrictedGoogleApisAllowed",
  ]),
  scale_to_zero_recovery: Object.freeze([
    "allServicesObserved", "baselineZero", "boundedRecoveryVerified", "runtimeRecovered",
  ]),
  multilingual_eval: Object.freeze([
    "allRequiredLocalesPassed", "humanReviewRequired", "syntheticOnly",
  ]),
  dpia_approval: Object.freeze([
    "costOwnerAssigned", "dpiaApproved", "incidentResponseApproved", "operationsOwnerAssigned",
  ]),
});

export const REVIEWED_EVIDENCE_CLAIMS = REVIEWED_CLAIMS;

export const REVIEWED_EVIDENCE_CONTRACTS = Object.freeze(Object.fromEntries(
  TERRAFORM_EVIDENCE_KEYS.map((key) => {
    const slug = key.replaceAll("_", "-");
    return [key, Object.freeze({
      reviewedSchemaVersion: `azylgo.private-ai.reviewed-activation-evidence.${slug}.v3`,
      measurementSchemaVersion: `azylgo.private-ai.activation-measurement.${slug}.v3`,
      claims: REVIEWED_CLAIMS[key],
    })];
  }),
));

const RUNTIME_PROMOTION_SPEC_COMMIT_CHAIN = Object.freeze({
  sourceRole: "S0-immutable-runtime-candidate",
  reviewRole: "R-immutable-review-implementation",
  promotionRole: "P-production-artifacts",
  order: Object.freeze(["sourceSha", "reviewSha", "promotionSha"]),
  ancestryVerifier: "git-merge-base-is-ancestor",
  checkoutFetchDepth: 0,
  promotionChangedPaths: Object.freeze([
    "infra/cloudflare/private-ai-model-manifest.json",
    "private-ai/infra/gcp-cloud-run/profile.release.json",
    "private-ai/model-manifest.candidate.json",
  ]),
});

const RUNTIME_PROMOTION_SPEC_GOVERNANCE = Object.freeze({
  recordPath: PRIVATE_AI_GOVERNANCE_RECORD_PATH,
  schemaVersion: "azylgo.private-ai.dpia-operations-approval.v2",
  privacyPolicyPath: PRIVATE_AI_PRIVACY_POLICY_PATH,
  privateAiApplicationProfile: PRIVATE_AI_APPLICATION_PROFILE,
  realDossierEvaluationAllowed: true,
  legalCounselOpinionClaimed: false,
});

const RUNTIME_REVIEW_AUTHORIZATION_MODES = Object.freeze([
  "protected-environment-review",
  "repository-owner-break-glass-authorization",
]);

const S1_GOVERNANCE_ACTIVATION_CONDITIONS = Object.freeze([
  "all-container-signatures-and-sboms-verified",
  "synthetic-multilingual-evaluation-passed",
  "live-no-egress-and-scale-from-zero-recovery-passed",
  "certificate-and-private-routing-evidence-passed",
  "one-independent-release-review-passed",
]);

const S1_GOVERNANCE_RISK_IDS = Object.freeze([
  "R1-data-exfiltration",
  "R2-inaccurate-or-invented-output",
  "R3-cross-dossier-access",
  "R4-sensitive-data-retained-too-long",
  "R5-model-or-image-supply-chain-substitution",
  "R6-service-unavailability-or-cost-runaway",
]);

const S1_GOVERNANCE_REQUIRED_CONTROLS = Object.freeze({
  dataBoundary: Object.freeze([
    "eu-only-storage-and-compute",
    "no-public-runtime-inbound",
    "deny-default-general-egress",
    "no-hosted-ai-provider-binding-on-content-workers",
  ]),
  contentHandling: Object.freeze([
    "sealed-ciphertext-at-cloudflare-boundary",
    "bounded-memory-backed-plaintext-scratch",
    "logs-and-metrics-contain-no-document-text-prompt-or-result-body",
  ]),
  integrity: Object.freeze([
    "immutable-digest-pinned-signed-images",
    "hmac-timestamp-attempt-and-replay-validation",
    "gcs-generation-precondition-cas",
    "source-anchored-output-and-human-review",
  ]),
  access: Object.freeze([
    "least-privilege-service-identities",
    "purpose-bound-jit-dossier-access",
    "audit-on-sensitive-read-and-mutation",
  ]),
  retentionAndPurge: Object.freeze([
    "runtime-current-metadata-maximum-30-days",
    "dossier-deletion-executor-with-identity-verification-and-legal-hold",
    "audit-archive-accepts-only-pseudonymous-metadata-never-dossier-content",
  ]),
});

export function validateRuntimePromotionSpec(value) {
  requireExactKeys(value, [
    "schemaVersion", "repository", "ref", "workflow", "protectedEnvironment",
    "commitChain", "evidence", "governance", "runtimeInputBlockers",
  ], "RUNTIME_PROMOTION_SPEC_SCHEMA_INVALID");
  if (value.schemaVersion !== RUNTIME_PROMOTION_SPEC_SCHEMA
    || value.repository !== "azylgo/azylgo" || value.ref !== "refs/heads/main"
    || value.workflow !== ".github/workflows/private-ai-runtime-release.yml"
    || value.protectedEnvironment !== "private-ai-image-release-phase-b") {
    fail("RUNTIME_PROMOTION_SPEC_INVALID");
  }
  requireExactKeys(value.commitChain, [
    "sourceRole", "reviewRole", "promotionRole", "order", "ancestryVerifier", "checkoutFetchDepth",
    "promotionChangedPaths",
  ], "RUNTIME_PROMOTION_COMMIT_CHAIN_SCHEMA_INVALID");
  if (canonicalJson(value.commitChain) !== canonicalJson(RUNTIME_PROMOTION_SPEC_COMMIT_CHAIN)) {
    fail("RUNTIME_PROMOTION_COMMIT_CHAIN_INVALID");
  }
  requireExactKeys(value.evidence, [
    "requiredCount", "keys", "generationQualified", "claimsOnlyAllowed",
    "reviewWorkflow", "reviewWorkflowRequiredAtReviewSha", "producerImplementationBoundToReviewSha",
    "reviewerIdentityBound", "authorizationDigestBound", "authorizationModes",
    "ownerBreakGlassIndependentReviewClaimed",
  ], "RUNTIME_PROMOTION_EVIDENCE_POLICY_SCHEMA_INVALID");
  if (value.evidence.requiredCount !== TERRAFORM_EVIDENCE_KEYS.length
    || canonicalJson(value.evidence.keys) !== canonicalJson(TERRAFORM_EVIDENCE_KEYS)
    || value.evidence.generationQualified !== true || value.evidence.claimsOnlyAllowed !== false
    || value.evidence.reviewWorkflow !== RUNTIME_EVIDENCE_REVIEW_WORKFLOW
    || value.evidence.reviewWorkflowRequiredAtReviewSha !== true
    || value.evidence.producerImplementationBoundToReviewSha !== true
    || value.evidence.reviewerIdentityBound !== true
    || value.evidence.authorizationDigestBound !== true
    || canonicalJson(value.evidence.authorizationModes) !== canonicalJson(RUNTIME_REVIEW_AUTHORIZATION_MODES)
    || value.evidence.ownerBreakGlassIndependentReviewClaimed !== false
    || canonicalJson(value.runtimeInputBlockers) !== canonicalJson(RUNTIME_PROMOTION_INPUT_BLOCKERS)) {
    fail("RUNTIME_PROMOTION_EVIDENCE_POLICY_INVALID");
  }
  requireExactKeys(value.governance, Object.keys(RUNTIME_PROMOTION_SPEC_GOVERNANCE),
    "RUNTIME_PROMOTION_GOVERNANCE_SCHEMA_INVALID");
  if (canonicalJson(value.governance) !== canonicalJson(RUNTIME_PROMOTION_SPEC_GOVERNANCE)) {
    fail("RUNTIME_PROMOTION_GOVERNANCE_INVALID");
  }
  return value;
}

const ACTIVATION_ONLY_BLOCKERS = new Set([
  "MANIFEST_NOT_ACTIVE",
  "MANIFEST_ACTIVATION_DISABLED",
  "MANIFEST_HAS_BLOCKERS",
  "ACTIVATION_EVIDENCE_SCHEMA_INVALID",
  ...Object.keys(WORKER_EVIDENCE_INPUTS).map((key) => `ACTIVATION_EVIDENCE_MISSING:${key}`),
]);

const SHA256 = /^[a-f0-9]{64}$/;
const GIT_SHA = /^[a-f0-9]{40}$/;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const REGION = /^[a-z]+-[a-z]+[0-9]$/;
const SERVICE = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;
const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const IMAGE = /^europe-west4-docker\.pkg\.dev\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/[a-z0-9._-]+\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/;
const GENERATION = /^[1-9][0-9]*$/;
const RUN_ID = /^[1-9][0-9]{0,19}$/;
const RUNTIME_MANIFEST_BUCKET = "azylgo-private-ai-20260831-runtime-manifest-eu";
const VLLM_STARTUP_DIAGNOSTICS_PATH = "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py";
const VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME = "vllm-startup-diagnostics.py.json";
const HARMONY_VOCAB_NAME = "o200k_base.tiktoken";
const HARMONY_VOCAB_SOURCE_URL = "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken";
const HARMONY_VOCAB_SIZE_BYTES = 3_613_922;
const HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d";
const HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f";
const PHASE_B_EXACT_GOVERNANCE_APPROVAL = Object.freeze({
  controller: "AzylGo",
  signerRole: "data-controller-and-production-owner",
  authoritySource: "explicit-production-release-authorization-in-owner-controlled-codex-session-2026-09-01",
  signatureType: "repository-record-bound-to-file-sha256-and-release-commit",
  legalCounselOpinionClaimed: false,
  scope: "inference-only-private-ai-production-v1",
});
const PHASE_B_EXACT_GOVERNANCE_ACTIVATION_CONDITIONS = Object.freeze([
  "all-container-signatures-and-sboms-verified",
  "synthetic-multilingual-evaluation-passed",
  "live-no-egress-and-scale-from-zero-recovery-passed",
  "certificate-and-private-routing-evidence-passed",
  "one-independent-release-review-passed",
]);
const PHASE_B_REQUIRED_GOVERNANCE_RISK_IDS = Object.freeze([
  "R1-data-exfiltration",
  "R2-inaccurate-or-invented-output",
  "R3-cross-dossier-access",
  "R4-sensitive-data-retained-too-long",
  "R5-model-or-image-supply-chain-substitution",
  "R6-service-unavailability-or-cost-runaway",
]);
const MODEL_ARTIFACT_BUCKET = "azylgo-private-ai-models-eu-20260831";
const PRODUCTION_PREFLIGHT_PREFIX = "release/activation-preflight";
const PRODUCTION_PREFLIGHT_IMAGE_BINDINGS = Object.freeze({
  AZYLGO_RUNTIME_IMAGE: "gateway_runtime",
  AZYLGO_OCR_IMAGE: "ocr",
  AZYLGO_TRANSLATION_IMAGE: "translation",
  AZYLGO_RETRIEVAL_IMAGE: "retrieval",
  AZYLGO_GPU_SUPERVISOR_IMAGE: "gpu_supervisor",
});
const PRODUCTION_PREFLIGHT_DIRECTORY_BINDINGS = Object.freeze({
  "ocr-layout": "AZYLGO_OCR_MODEL_DIR",
  "document-translation": "AZYLGO_TRANSLATION_MODEL_DIR",
  "multilingual-retrieval": "AZYLGO_RETRIEVAL_MODEL_DIR",
  "structured-reasoning": "AZYLGO_GPU_MODEL_DIR",
  "grounded-drafting": "AZYLGO_GPU_MODEL_DIR",
});

function fail(code) {
  throw new Error(code);
}

function objectValue(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function exactKeys(value, keys) {
  return objectValue(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function requireExactKeys(value, keys, code) {
  if (!exactKeys(value, keys)) fail(code);
}

export function validatePhaseBGovernanceApproval(governance) {
  const processing = governance?.processing;
  const risks = Array.isArray(governance?.riskAssessment) ? governance.riskAssessment : [];
  const riskIds = new Set(risks.map((risk) => risk?.id));
  const operations = governance?.operations;
  if (governance?.schemaVersion !== "azylgo.private-ai.dpia-operations-approval.v1"
    || governance.recordId !== "private-ai-production-approval-2026-09-01"
    || governance.decision !== "approved-with-mandatory-controls"
    || governance.approvedAt !== "2026-09-01T14:26:50Z"
    || !exactKeys(governance.approval, Object.keys(PHASE_B_EXACT_GOVERNANCE_APPROVAL))
    || Object.entries(PHASE_B_EXACT_GOVERNANCE_APPROVAL)
      .some(([key, value]) => governance.approval[key] !== value)
    || processing?.automatedLegalDecisionMaking !== false
    || processing?.modelTrainingFromDossierContent !== false
    || processing?.externalHostedAiReceivesDossierContent !== false
    || processing?.realDossierEvaluationAllowed !== false
    || processing?.humanConfirmationRequiredForConsequentialOutput !== true
    || !governance.mandatoryControls?.retentionAndPurge?.includes(
      "audit-archive-accepts-only-pseudonymous-metadata-never-dossier-content",
    )
    || riskIds.size !== PHASE_B_REQUIRED_GOVERNANCE_RISK_IDS.length
    || PHASE_B_REQUIRED_GOVERNANCE_RISK_IDS.some((riskId) => !riskIds.has(riskId))
    || !risks.every((risk) => Array.isArray(risk?.controls) && risk.controls.length >= 3
      && ["low", "medium"].includes(risk.residualRisk) && risk.accepted === true)
    || !Array.isArray(operations?.activationConditions)
    || canonicalJson(operations?.activationConditions)
      !== canonicalJson(PHASE_B_EXACT_GOVERNANCE_ACTIVATION_CONDITIONS)
    || !operations?.onCallOwner || !operations?.privacyIncidentOwner || !operations?.costOwner
    || !(operations?.incidentResponse?.length >= 5)
    || !(operations?.keyRotation?.length >= 5)
    || !(operations?.rollback?.length >= 4)
    || governance.residualRiskDecision?.accepted !== true
    || !(governance.residualRiskDecision?.reassessmentTriggers?.length >= 6)) {
    fail("PHASE_B_GOVERNANCE_BINDING_INVALID");
  }
  return governance;
}

function requireSha(value, code) {
  if (typeof value !== "string" || !SHA256.test(value)) fail(code);
  return value;
}

function requireSourceSha(value, code = "SOURCE_SHA_INVALID") {
  if (typeof value !== "string" || !GIT_SHA.test(value)) fail(code);
  return value;
}

function parseJsonBytes(bytes, code) {
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    fail(code);
  }
}

function requireCanonicalBytes(value, bytes, code) {
  const expected = Buffer.from(canonicalJson(value) + "\n");
  if (!Buffer.from(bytes).equals(expected)) fail(code);
  return expected;
}

export function canonicalSha256(value) {
  return sha256Hex(canonicalJson(value));
}

export function rawSha256(bytes) {
  return sha256Hex(Buffer.from(bytes));
}

export function validateObjectReference(value, code = "OBJECT_REFERENCE_INVALID") {
  requireExactKeys(value, ["object", "sha256"], code);
  parseQualifiedGcsObject(value.object, code);
  requireSha(value.sha256, code);
  return value;
}

function unqualified(value) {
  const parsed = parseQualifiedGcsObject(value, "OBJECT_REFERENCE_INVALID");
  return `gs://${parsed.bucket}/${parsed.name}`;
}

function validateReviewScopedReference(value, { sourceSha, reviewSha, suffix, code }) {
  validateObjectReference(value, code);
  const parsed = parseQualifiedGcsObject(value.object, code);
  const expected = `runtime-candidates/${sourceSha}/reviews/${reviewSha}/${suffix}`;
  if (parsed.bucket !== RUNTIME_MANIFEST_BUCKET || parsed.name !== expected) fail(code);
  return value;
}

function validateContentFree(value, code) {
  const serialized = canonicalJson(value);
  if (/requestBody|responseBody|documentText|promptText|bytesBase64|accessToken|identityToken|secretValue|credentialMaterial/i.test(serialized)) {
    fail(code);
  }
}

export function validateWorkflowBinding(value, expectedSha) {
  requireSourceSha(expectedSha, "WORKFLOW_SHA_INVALID");
  requireExactKeys(value, [
    "repository", "ref", "eventName", "workflow", "workflowSha", "runId", "runAttempt",
  ], "WORKFLOW_BINDING_SCHEMA_INVALID");
  if (value.repository !== "azylgo/azylgo" || value.ref !== "refs/heads/main"
    || value.eventName !== "workflow_dispatch"
    || value.workflow !== ".github/workflows/private-ai-runtime-release.yml"
    || value.workflowSha !== expectedSha || !RUN_ID.test(String(value.runId || ""))
    || !RUN_ID.test(String(value.runAttempt || ""))) {
    fail("WORKFLOW_BINDING_INVALID");
  }
  return value;
}

function validateCandidateProfile(profile) {
  if (profile?.schemaVersion !== "azylgo.private-ai.deployment-profile.v1"
    || profile.profileId !== "gcp-cloud-run-europe-west4-split-l4-v1"
    || profile.status !== "candidate-disabled" || profile.region !== "europe-west4"
    || profile.activation?.allowed !== false || !Array.isArray(profile.activation?.blockers)
    || profile.activation.blockers.length < 1
    || profile.execution?.serviceCount !== 5
    || profile.execution?.minimumInstancesPerService !== 0
    || profile.execution?.maximumInstancesPerService !== 1
    || profile.execution?.requestConcurrencyPerService !== 1
    || profile.execution?.defaultRunAppUrlsDisabled !== true
    || profile.network?.publicInbound !== false
    || profile.network?.runtimeEgress !== "all-traffic-through-private-vpc-with-deny-default"
    || profile.network?.originHostname !== "private-ai-origin.azylgo.pl"
    || profile.network?.originHttpsPort !== 8443
    || profile.network?.originTlsVerification !== "verify_full"
    || profile.storage?.plaintextPersistentStorageAllowed !== false) {
    fail("S0_CANDIDATE_PROFILE_INVALID");
  }
}

export function validateS0BaseCandidate({ candidate, profile, sourceSha, phaseB = undefined }) {
  requireSourceSha(sourceSha);
  if (candidate?.status !== "candidate-disabled" || candidate?.activation?.allowed !== false
    || !exactKeys(candidate.activation, ["allowed", "blockers"])
    || !Array.isArray(candidate.activation.blockers) || candidate.activation.blockers.length < 1
    || candidate.isolatedEvidence !== undefined) {
    fail("S0_BASE_CANDIDATE_STATE_INVALID");
  }
  const remaining = activationBlockers(candidate).filter((code) => !ACTIVATION_ONLY_BLOCKERS.has(code));
  if (remaining.length > 0) fail(`S0_BASE_CANDIDATE_INCOMPLETE:${remaining.join(",")}`);
  const byRole = new Map(candidate.models.map((model) => [model.role, model]));
  for (const [role, runtime] of Object.entries(S0_RUNTIME_VALUES)) {
    if (canonicalJson(byRole.get(role)?.runtime) !== canonicalJson(runtime)) {
      fail(`S0_RUNTIME_LOCK_MISMATCH:${role}`);
    }
  }
  if (candidate.deploymentProfile?.evidenceDigest !== S0_COMPATIBILITY_EVIDENCE_SHA256
    || candidate.deploymentProfile?.compatibilityProof?.status !== "passed-production-disabled"
    || candidate.deploymentProfile?.compatibilityProof?.resourceType !== "job"
    || candidate.deploymentProfile?.compatibilityProof?.evidenceFile !== "infra/gcp/cloud-run-proof/evidence.2026-09-01.json"
    || candidate.deploymentProfile?.compatibilityProof?.evidenceSha256 !== S0_COMPATIBILITY_EVIDENCE_SHA256) {
    fail("S0_COMPATIBILITY_PROOF_MISMATCH");
  }
  validateCandidateProfile(profile);
  const manifestCanonicalSha256 = canonicalSha256(candidate);
  const profileCanonicalSha256 = canonicalSha256(profile);
  if (phaseB !== undefined && (phaseB?.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-evidence.v1"
    || phaseB.status !== "verified" || phaseB.phase !== "B"
    || phaseB.activationAllowedByThisRecordAlone !== false || phaseB.sourceSha !== sourceSha
    || phaseB.candidate?.manifestSha256 !== manifestCanonicalSha256
    || phaseB.candidate?.profileSha256 !== profileCanonicalSha256
    || phaseB.candidate?.status !== "candidate-disabled"
    || phaseB.candidate?.activationAllowed !== false)) {
    fail("S0_PHASE_B_CANDIDATE_BINDING_INVALID");
  }
  return Object.freeze({ manifestCanonicalSha256, profileCanonicalSha256 });
}

export function materializeS0Preflight({ candidate, profile, sourceSha }) {
  const digests = validateS0BaseCandidate({ candidate, profile, sourceSha });
  return Object.freeze({
    schemaVersion: S0_PREFLIGHT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    candidate: {
      ...digests,
      fullyPopulatedBeforePhaseB: true,
      fieldSources: S0_RUNTIME_FIELD_SOURCES,
    },
    contentFree: true,
  });
}

function requireCanonicalRecord(record, code) {
  requireCanonicalBytes(record.value, record.bytes, `${code}_BYTES_NOT_CANONICAL`);
  if (rawSha256(record.bytes) !== record.ref.sha256) fail(`${code}_RAW_SHA256_MISMATCH`);
  return record.value;
}

function requireExternalBootstrapRecord(record, code) {
  const value = parseRawBoundJsonEvidence(record?.bytes, record?.ref?.sha256, code);
  if (canonicalJson(value) !== canonicalJson(record?.value)) fail(`${code}_VALUE_MISMATCH`);
  return value;
}

function requirePhaseReference(actual, expected, code) {
  validateObjectReference(actual, code);
  if (canonicalJson(actual) !== canonicalJson(expected)) fail(code);
}

function validatePhaseAExact(index) {
  requireExactKeys(index, [
    "schemaVersion", "status", "phase", "activationAllowedByThisRecordAlone",
    "postBuildEvidenceConsumed", "repository", "ref", "region", "profileId", "buildId",
    "executionProfileSha256", "sourceSha", "specSha256", "candidate", "buildSet", "objects",
  ], "PHASE_A_INDEX_SCHEMA_INVALID");
  requireExactKeys(index.candidate, [
    "manifestSha256", "manifestStatus", "manifestActivationAllowed",
    "profileSha256", "profileStatus", "profileActivationAllowed",
  ], "PHASE_A_CANDIDATE_SCHEMA_INVALID");
  requireExactKeys(index.buildSet, ["object", "relativePath", "sha256"], "PHASE_A_BUILD_SET_REFERENCE_SCHEMA_INVALID");
  if (!Array.isArray(index.objects) || index.objects.some((item) => !exactKeys(item, ["object", "relativePath", "sha256"]))) {
    fail("PHASE_A_OBJECT_SET_SCHEMA_INVALID");
  }
}

function validateBuildSetExact(buildSet) {
  requireExactKeys(buildSet, [
    "schemaVersion", "repository", "ref", "sourceSha", "specSha256", "region", "profileId",
    "builderExecution", "dependencies", "images",
  ], "PHASE_A_BUILD_SET_SCHEMA_INVALID");
  requireExactKeys(buildSet.builderExecution, [
    "schemaVersion", "provider", "projectId", "region", "machineType", "diskSizeGb",
    "timeoutSeconds", "queueTtlSeconds", "retryCount", "executorImage", "buildServiceAccount",
    "profileSha256", "buildId",
  ], "PHASE_A_BUILDER_EXECUTION_SCHEMA_INVALID");
}

export function validateGpuEvidenceExact(gpu) {
  requireExactKeys(gpu, [
    "schemaVersion", "status", "activation", "activationAllowedByThisRecordAlone", "servingAllowed",
    "profileId", "region", "sourceSha", "specSha256", "phaseA", "candidate", "image",
    "imageReference", "artifactId", "artifactRootDigest", "modelId", "modelRevision", "gpu",
    "syntheticOutputDigest", "execution", "startedAt", "finishedAt", "durationMs",
  ], "PHASE_B_GPU_EVIDENCE_SCHEMA_INVALID");
  requireExactKeys(gpu.activation, ["allowed"], "PHASE_B_GPU_ACTIVATION_SCHEMA_INVALID");
  requireExactKeys(gpu.phaseA, ["evidenceIndexObject", "evidenceIndexSha256", "buildSetSha256"],
    "PHASE_B_GPU_PHASE_A_SCHEMA_INVALID");
  requireExactKeys(gpu.candidate, ["manifestSha256", "status", "activationAllowed"],
    "PHASE_B_GPU_CANDIDATE_SCHEMA_INVALID");
  requireExactKeys(gpu.image, ["reference", "manifestDigest", "signatureBundleSha256", "signerPublicKeySha256"],
    "PHASE_B_GPU_IMAGE_SCHEMA_INVALID");
  requireExactKeys(gpu.gpu, [
    "model", "count", "totalVramMiB", "driverVersion", "cudaRuntime", "peakVramMiB",
    "readinessDurationMs", "inferenceDurationMs",
  ], "PHASE_B_GPU_MEASUREMENT_SCHEMA_INVALID");
  requireExactKeys(gpu.execution, [
    "resourceType", "jobName", "executionName", "taskIndex", "taskCount", "parallelism", "maxRetries",
  ], "PHASE_B_GPU_EXECUTION_SCHEMA_INVALID");
}

function validateDistributedExact(distributed) {
  requireExactKeys(distributed, [
    "schemaVersion", "status", "activationAllowedByThisRecordAlone", "generatedBy", "repository", "ref",
    "sourceSha", "region", "profileId", "releaseSpecSha256", "candidateManifestSha256",
    "candidateProfileSha256", "candidateState", "phaseA", "phaseBInputs", "imageBuildSetSha256",
    "gpuEvidenceSha256", "networkEvidenceSha256", "governanceEvidenceSha256", "execution", "artifacts",
    "buildDependencies", "images",
  ], "PHASE_B_DISTRIBUTED_SCHEMA_INVALID");
  requireExactKeys(distributed.candidateState, ["manifest", "profile"], "PHASE_B_DISTRIBUTED_CANDIDATE_SCHEMA_INVALID");
  for (const key of ["manifest", "profile"]) {
    requireExactKeys(distributed.candidateState[key], ["status", "activationAllowed", "blockers"],
      "PHASE_B_DISTRIBUTED_CANDIDATE_STATE_SCHEMA_INVALID");
  }
  requireExactKeys(distributed.phaseA, [
    "evidenceIndexObject", "evidenceIndexSha256", "buildSetObject", "buildSetSha256",
  ], "PHASE_B_DISTRIBUTED_PHASE_A_SCHEMA_INVALID");
  requireExactKeys(distributed.phaseBInputs, ["governance", "gpu", "network"],
    "PHASE_B_DISTRIBUTED_INPUT_SCHEMA_INVALID");
  for (const key of ["governance", "gpu", "network"]) {
    validateObjectReference(distributed.phaseBInputs[key], "PHASE_B_DISTRIBUTED_INPUT_REFERENCE_INVALID");
  }
  requireExactKeys(distributed.execution, [
    "jobName", "executionId", "serviceAccount", "networkPolicyDigest", "modelBucket", "modelBucketAccess",
    "publicInbound", "generalInternetEgressDenied", "privateGoogleApiEgress",
  ], "PHASE_B_DISTRIBUTED_EXECUTION_SCHEMA_INVALID");
  if (!Array.isArray(distributed.artifacts) || !Array.isArray(distributed.buildDependencies)
    || !Array.isArray(distributed.images)) fail("PHASE_B_DISTRIBUTED_OUTPUT_SET_INVALID");
}

export function validateCanonicalPhaseBChain({
  spec,
  candidate,
  profile,
  sourceSha,
  phaseBRecord,
  phaseARecord,
  buildSetRecord,
  gpuRecord,
  distributedRecord,
  networkRecord,
  governanceRecord,
  launcherRecord,
  harmonyTransportRecord,
}) {
  requireSourceSha(sourceSha);
  const phaseB = requireCanonicalRecord(phaseBRecord, "PHASE_B");
  const phaseA = requireCanonicalRecord(phaseARecord, "PHASE_A");
  const buildSet = requireCanonicalRecord(buildSetRecord, "PHASE_A_BUILD_SET");
  const gpu = requireCanonicalRecord(gpuRecord, "PHASE_B_GPU");
  const distributed = requireCanonicalRecord(distributedRecord, "PHASE_B_DISTRIBUTED");
  const network = requireExternalBootstrapRecord(networkRecord, "PHASE_B_NETWORK");
  const governance = requireExternalBootstrapRecord(governanceRecord, "PHASE_B_GOVERNANCE");
  const specSha256 = canonicalSha256(spec);
  const candidateSha256 = canonicalSha256(candidate);
  const profileSha256 = canonicalSha256(profile);
  requireExactKeys(phaseB, [
    "schemaVersion", "status", "phase", "activationAllowedByThisRecordAlone", "candidate", "sourceSha",
    "specSha256", "executionId", "phaseA", "gpuProof", "distributedPreflight",
  ], "PHASE_B_SCHEMA_INVALID");
  requireExactKeys(phaseB.candidate, [
    "manifestPath", "manifestSha256", "profilePath", "profileSha256", "status", "activationAllowed",
  ], "PHASE_B_CANDIDATE_SCHEMA_INVALID");
  requireExactKeys(phaseB.phaseA, [
    "evidenceIndexObject", "evidenceIndexSha256", "buildSetObject", "buildSetSha256",
  ], "PHASE_B_PHASE_A_SCHEMA_INVALID");
  requireExactKeys(phaseB.gpuProof, [
    "evidenceObject", "evidenceSha256", "execution", "job", "image", "terminalStateVerified",
    "dynamicConfigurationScrubbed", "startupDiagnosticsLauncher", "offlineHarmonyVocab",
  ], "PHASE_B_GPU_PROOF_SCHEMA_INVALID");
  requireExactKeys(phaseB.gpuProof.startupDiagnosticsLauncher, ["object", "sha256", "repositoryPath"],
    "PHASE_B_GPU_LAUNCHER_SCHEMA_INVALID");
  requireExactKeys(phaseB.gpuProof.offlineHarmonyVocab, [
    "name", "sourceUrl", "sizeBytes", "sha256", "transportObject", "transportSha256",
  ], "PHASE_B_HARMONY_VOCAB_SCHEMA_INVALID");
  requireExactKeys(phaseB.distributedPreflight, ["evidenceObject", "evidenceSha256", "execution", "image"],
    "PHASE_B_DISTRIBUTED_PREFLIGHT_SCHEMA_INVALID");
  const prefix = `private-ai-release/phase-b/${sourceSha}/${specSha256}/${phaseB.phaseA.evidenceIndexSha256}`;
  const phaseBParsed = parseQualifiedGcsObject(phaseBRecord.ref.object, "PHASE_B_OBJECT_NOT_GENERATION_QUALIFIED");
  if (phaseB.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-evidence.v1"
    || phaseB.status !== "verified" || phaseB.phase !== "B"
    || phaseB.activationAllowedByThisRecordAlone !== false || phaseB.sourceSha !== sourceSha
    || phaseB.specSha256 !== specSha256 || !/^[A-Za-z0-9._-]{8,100}$/.test(phaseB.executionId || "")
    || phaseBParsed.bucket !== spec.bootstrap.releaseEvidenceBucket
    || phaseBParsed.name !== `${prefix}/phase-b-evidence.json`
    || phaseB.candidate.manifestPath !== `/evidence/${prefix}/model-manifest.candidate.json`
    || phaseB.candidate.profilePath !== `/evidence/${prefix}/profile.release.json`
    || phaseB.candidate.manifestSha256 !== candidateSha256 || phaseB.candidate.profileSha256 !== profileSha256
    || phaseB.candidate.status !== "candidate-disabled" || phaseB.candidate.activationAllowed !== false) {
    fail("PHASE_B_RELEASE_BINDING_INVALID");
  }
  requirePhaseReference({ object: phaseB.phaseA.evidenceIndexObject, sha256: phaseB.phaseA.evidenceIndexSha256 },
    phaseARecord.ref, "PHASE_B_PHASE_A_REFERENCE_INVALID");
  requirePhaseReference({ object: phaseB.phaseA.buildSetObject, sha256: phaseB.phaseA.buildSetSha256 },
    buildSetRecord.ref, "PHASE_B_BUILD_SET_REFERENCE_INVALID");
  validatePhaseAExact(phaseA);
  validateBuildSetExact(buildSet);
  const phaseAVerification = verifyPhaseAEvidence({
    spec,
    index: phaseA,
    indexBytes: phaseARecord.bytes,
    expectedObject: phaseARecord.ref.object,
    expectedSha256: phaseARecord.ref.sha256,
    sourceSha,
    buildSetBytes: buildSetRecord.bytes,
  });
  if (phaseAVerification.candidateManifestSha256 !== candidateSha256
    || phaseAVerification.candidateProfileSha256 !== profileSha256
    || phaseAVerification.buildSetObject !== buildSetRecord.ref.object
    || phaseAVerification.buildSetSha256 !== buildSetRecord.ref.sha256) fail("PHASE_B_PHASE_A_CANDIDATE_MISMATCH");
  requirePhaseReference({ object: phaseB.gpuProof.evidenceObject, sha256: phaseB.gpuProof.evidenceSha256 },
    gpuRecord.ref, "PHASE_B_GPU_REFERENCE_INVALID");
  requirePhaseReference({ object: phaseB.distributedPreflight.evidenceObject, sha256: phaseB.distributedPreflight.evidenceSha256 },
    distributedRecord.ref, "PHASE_B_DISTRIBUTED_REFERENCE_INVALID");
  const gpuParsed = parseQualifiedGcsObject(gpuRecord.ref.object, "PHASE_B_GPU_OBJECT_INVALID");
  const distributedParsed = parseQualifiedGcsObject(distributedRecord.ref.object, "PHASE_B_DISTRIBUTED_OBJECT_INVALID");
  const launcherParsed = parseQualifiedGcsObject(
    phaseB.gpuProof.startupDiagnosticsLauncher.object,
    "PHASE_B_GPU_LAUNCHER_OBJECT_INVALID",
  );
  const harmonyTransportParsed = parseQualifiedGcsObject(
    phaseB.gpuProof.offlineHarmonyVocab.transportObject,
    "PHASE_B_HARMONY_VOCAB_OBJECT_INVALID",
  );
  if (gpuParsed.bucket !== phaseBParsed.bucket || gpuParsed.name !== `${prefix}/production-gpu-evidence.json`
    || distributedParsed.bucket !== phaseBParsed.bucket || distributedParsed.name !== `${prefix}/distributed-preflight.json`
    || !SHA256.test(phaseB.gpuProof.startupDiagnosticsLauncher.sha256 || "")
    || phaseB.gpuProof.startupDiagnosticsLauncher.repositoryPath !== VLLM_STARTUP_DIAGNOSTICS_PATH
    || launcherParsed.bucket !== phaseBParsed.bucket
    || launcherParsed.name !== `${prefix}/runtime-tools/${phaseB.gpuProof.startupDiagnosticsLauncher.sha256}/${VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME}`
    || phaseB.gpuProof.offlineHarmonyVocab.name !== HARMONY_VOCAB_NAME
    || phaseB.gpuProof.offlineHarmonyVocab.sourceUrl !== HARMONY_VOCAB_SOURCE_URL
    || phaseB.gpuProof.offlineHarmonyVocab.sizeBytes !== HARMONY_VOCAB_SIZE_BYTES
    || phaseB.gpuProof.offlineHarmonyVocab.sha256 !== HARMONY_VOCAB_SHA256
    || phaseB.gpuProof.offlineHarmonyVocab.transportSha256 !== HARMONY_VOCAB_TRANSPORT_SHA256
    || harmonyTransportParsed.bucket !== phaseBParsed.bucket
    || harmonyTransportParsed.name !== `${prefix}/runtime-tools/harmony/${HARMONY_VOCAB_SHA256}/${HARMONY_VOCAB_NAME}.json`
    || phaseB.gpuProof.job !== spec.bootstrap.productionGpuProofJob
    || phaseB.gpuProof.image !== buildSet.images.gpu_supervisor.reference
    || phaseB.gpuProof.image !== phaseAVerification.gpuSupervisorImage
    || !IMAGE.test(phaseB.gpuProof.image || "") || phaseB.gpuProof.terminalStateVerified !== true
    || phaseB.gpuProof.dynamicConfigurationScrubbed !== true
    || phaseB.distributedPreflight.image !== buildSet.dependencies.distributed_preflight.reference
    || phaseB.distributedPreflight.image !== phaseAVerification.distributedPreflightImage
    || !IMAGE.test(phaseB.distributedPreflight.image || "")
    || typeof phaseB.distributedPreflight.execution !== "string"
    || !phaseB.distributedPreflight.execution.startsWith(`${spec.bootstrap.distributedPreflightJob}-`)) {
    fail("PHASE_B_EXECUTION_OR_IMAGE_BINDING_INVALID");
  }
  if (!(launcherRecord?.bytes instanceof Uint8Array)) fail("PHASE_B_GPU_LAUNCHER_RECORD_INVALID");
  const harmonyTransport = requireCanonicalRecord(harmonyTransportRecord, "PHASE_B_HARMONY_TRANSPORT");
  requirePhaseReference({
    object: phaseB.gpuProof.startupDiagnosticsLauncher.object,
    sha256: phaseB.gpuProof.startupDiagnosticsLauncher.sha256,
  }, launcherRecord.ref, "PHASE_B_GPU_LAUNCHER_REFERENCE_INVALID");
  if (sha256Hex(launcherRecord.bytes) !== launcherRecord.ref.sha256) {
    fail("PHASE_B_GPU_LAUNCHER_DIGEST_INVALID");
  }
  requirePhaseReference({
    object: phaseB.gpuProof.offlineHarmonyVocab.transportObject,
    sha256: phaseB.gpuProof.offlineHarmonyVocab.transportSha256,
  }, harmonyTransportRecord.ref, "PHASE_B_HARMONY_TRANSPORT_REFERENCE_INVALID");
  requireExactKeys(harmonyTransport, [
    "schemaVersion", "name", "sourceUrl", "sizeBytes", "sha256", "bytesBase64",
  ], "PHASE_B_HARMONY_TRANSPORT_SCHEMA_INVALID");
  let harmonyBytes;
  try {
    harmonyBytes = Buffer.from(harmonyTransport.bytesBase64, "base64");
  } catch {
    fail("PHASE_B_HARMONY_TRANSPORT_BASE64_INVALID");
  }
  if (harmonyTransport.schemaVersion !== "azylgo.private-ai.harmony-vocab-transport.v1"
    || harmonyTransport.name !== HARMONY_VOCAB_NAME
    || harmonyTransport.sourceUrl !== HARMONY_VOCAB_SOURCE_URL
    || harmonyTransport.sizeBytes !== HARMONY_VOCAB_SIZE_BYTES
    || harmonyTransport.sha256 !== HARMONY_VOCAB_SHA256
    || typeof harmonyTransport.bytesBase64 !== "string"
    || harmonyBytes.toString("base64") !== harmonyTransport.bytesBase64
    || harmonyBytes.byteLength !== HARMONY_VOCAB_SIZE_BYTES
    || sha256Hex(harmonyBytes) !== HARMONY_VOCAB_SHA256) {
    fail("PHASE_B_HARMONY_TRANSPORT_BINDING_INVALID");
  }
  validateGpuEvidenceExact(gpu);
  validateProductionGpuEvidence({
    spec,
    phaseA: phaseAVerification,
    buildSet,
    evidence: gpu,
    expectedJobName: phaseB.gpuProof.job,
    expectedExecutionName: phaseB.gpuProof.execution,
  });
  validateDistributedExact(distributed);
  if (distributed.schemaVersion !== "azylgo.private-ai.cloud-run-distributed-preflight.v1"
    || distributed.status !== "verified" || distributed.activationAllowedByThisRecordAlone !== false
    || distributed.generatedBy !== "one-shot-read-only-model-verifier"
    || distributed.repository !== spec.repository || distributed.ref !== spec.ref
    || distributed.sourceSha !== sourceSha || distributed.region !== spec.region
    || distributed.profileId !== spec.cloudRunProfileId || distributed.releaseSpecSha256 !== specSha256
    || distributed.candidateManifestSha256 !== candidateSha256
    || distributed.candidateProfileSha256 !== profileSha256
    || canonicalJson(distributed.phaseA) !== canonicalJson(phaseB.phaseA)
    || distributed.imageBuildSetSha256 !== buildSetRecord.ref.sha256
    || distributed.gpuEvidenceSha256 !== gpuRecord.ref.sha256
    || distributed.execution.jobName !== spec.bootstrap.distributedPreflightJob
    || distributed.execution.executionId !== phaseB.executionId
    || distributed.execution.serviceAccount !== spec.bootstrap.distributedPreflightServiceAccount
    || distributed.execution.networkPolicyDigest !== spec.bootstrap.distributedPreflightNetworkPolicyEvidenceSha256
    || distributed.execution.modelBucketAccess !== "read-only"
    || distributed.execution.publicInbound !== false
    || distributed.execution.generalInternetEgressDenied !== true
    || distributed.execution.privateGoogleApiEgress !== true) fail("PHASE_B_DISTRIBUTED_BINDING_INVALID");
  requirePhaseReference(distributed.phaseBInputs.gpu, gpuRecord.ref, "PHASE_B_DISTRIBUTED_GPU_INPUT_INVALID");
  requirePhaseReference(distributed.phaseBInputs.network, networkRecord.ref, "PHASE_B_DISTRIBUTED_NETWORK_INPUT_INVALID");
  requirePhaseReference(distributed.phaseBInputs.governance, governanceRecord.ref, "PHASE_B_DISTRIBUTED_GOVERNANCE_INPUT_INVALID");
  requireExactKeys(network, [
    "schemaVersion", "status", "region", "publicInbound", "privateGoogleApiEgress", "readOnlyModelBucket",
    "generalInternetEgressDenied", "networkPolicyDigest",
  ], "PHASE_B_NETWORK_SCHEMA_INVALID");
  if (network.schemaVersion !== "azylgo.private-ai.distributed-network-evidence.v1" || network.status !== "passed"
    || network.region !== spec.region || network.publicInbound !== false || network.privateGoogleApiEgress !== true
    || network.readOnlyModelBucket !== true || network.generalInternetEgressDenied !== true
    || network.networkPolicyDigest !== spec.bootstrap.distributedPreflightNetworkPolicyEvidenceSha256
    || networkRecord.ref.object !== spec.bootstrap.distributedNetworkEvidenceObject
    || networkRecord.ref.sha256 !== spec.bootstrap.distributedNetworkEvidenceSha256
    || distributed.networkEvidenceSha256 !== networkRecord.ref.sha256) fail("PHASE_B_NETWORK_BINDING_INVALID");
  validatePhaseBGovernanceApproval(governance);
  if (governanceRecord.ref.object !== spec.bootstrap.governanceEvidenceObject
    || governanceRecord.ref.sha256 !== spec.bootstrap.governanceEvidenceSha256
    || distributed.governanceEvidenceSha256 !== governanceRecord.ref.sha256) fail("PHASE_B_GOVERNANCE_BINDING_INVALID");
  validateContentFree({ phaseB, phaseA, buildSet, gpu, distributed, network, governance }, "PHASE_B_CHAIN_NOT_CONTENT_FREE");
  return Object.freeze({ phaseB, phaseA, buildSet, gpu, distributed, network, governance, phaseAVerification });
}

function productionArtifactDirectory(objectPath, code) {
  if (typeof objectPath !== "string" || objectPath.length < 3 || objectPath.length > 500
    || objectPath.startsWith("/") || objectPath.includes("\\")
    || objectPath.split("/").some((part) => !part || part === "." || part === "..")) fail(code);
  return objectPath.split("/").at(-1);
}

export function materializeProductionPreflightInputs({
  manifest,
  spec,
  buildSet,
  distributed,
  gpu,
  imageSourceSha,
}) {
  requireSourceSha(imageSourceSha, "IMAGE_SOURCE_SHA_INVALID");
  validateActiveManifest(manifest);
  if (buildSet?.sourceSha !== imageSourceSha || buildSet?.specSha256 !== canonicalSha256(spec)
    || distributed?.sourceSha !== imageSourceSha || distributed?.imageBuildSetSha256 !== rawSha256(Buffer.from(`${canonicalJson(buildSet)}\n`))
    || distributed?.execution?.modelBucket !== MODEL_ARTIFACT_BUCKET
    || distributed.execution.modelBucket !== spec?.artifactStagingEvidence?.bucket
    || distributed.execution.modelBucketAccess !== "read-only"
    || gpu?.sourceSha !== imageSourceSha || gpu?.profileId !== manifest.deploymentProfile.profileId
    || gpu?.gpu?.model !== "NVIDIA L4" || gpu.gpu.count !== 1
    || !Number.isSafeInteger(gpu.gpu.totalVramMiB)
    || gpu.gpu.totalVramMiB < manifest.deploymentProfile.minimumVramMiB) {
    fail("PRODUCTION_PREFLIGHT_PHASE_B_BINDING_INVALID");
  }

  const distributedImages = new Map();
  for (const image of distributed.images || []) {
    if (!exactKeys(image, [
      "imageName", "reference", "manifestDigest", "sbomSha256", "signatureBundleSha256",
      "provenanceSha256", "signerPublicKeySha256", "runtimeVersions",
    ]) || distributedImages.has(image.imageName) || !IMAGE.test(image.reference || "")) {
      fail("PRODUCTION_PREFLIGHT_DISTRIBUTED_IMAGE_INVALID");
    }
    distributedImages.set(image.imageName, image);
  }
  const images = {};
  for (const [environmentName, buildName] of Object.entries(PRODUCTION_PREFLIGHT_IMAGE_BINDINGS)) {
    const built = buildSet?.images?.[buildName];
    const verified = distributedImages.get(buildName);
    if (!built || !verified || built.reference !== verified.reference
      || built.manifestDigest !== verified.manifestDigest || !IMAGE.test(built.reference || "")) {
      fail(`PRODUCTION_PREFLIGHT_IMAGE_NOT_VERIFIED:${buildName}`);
    }
    images[environmentName] = built.reference;
  }

  const specArtifacts = new Map();
  for (const artifact of spec?.artifacts || []) {
    if (!exactKeys(artifact, ["artifactId", "roles", "modelId", "revision", "rootDigest", "objectPath"])
      || specArtifacts.has(artifact.artifactId) || !SHA256.test(artifact.rootDigest || "")) {
      fail("PRODUCTION_PREFLIGHT_SPEC_ARTIFACT_INVALID");
    }
    specArtifacts.set(artifact.artifactId, artifact);
  }
  const verifiedArtifacts = new Map();
  for (const artifact of distributed.artifacts || []) {
    if (!exactKeys(artifact, ["artifactId", "modelId", "revision", "rootDigest", "objectPath", "fileCount"])
      || verifiedArtifacts.has(artifact.artifactId) || !Number.isSafeInteger(artifact.fileCount)
      || artifact.fileCount < 1 || !SHA256.test(artifact.rootDigest || "")) {
      fail("PRODUCTION_PREFLIGHT_DISTRIBUTED_ARTIFACT_INVALID");
    }
    const expected = specArtifacts.get(artifact.artifactId);
    if (!expected || canonicalJson({
      artifactId: artifact.artifactId,
      modelId: artifact.modelId,
      revision: artifact.revision,
      rootDigest: artifact.rootDigest,
      objectPath: artifact.objectPath,
    }) !== canonicalJson({
      artifactId: expected.artifactId,
      modelId: expected.modelId,
      revision: expected.revision,
      rootDigest: expected.rootDigest,
      objectPath: expected.objectPath,
    })) fail(`PRODUCTION_PREFLIGHT_ARTIFACT_NOT_VERIFIED:${artifact.artifactId}`);
    verifiedArtifacts.set(artifact.artifactId, artifact);
  }
  if (verifiedArtifacts.size !== specArtifacts.size) fail("PRODUCTION_PREFLIGHT_ARTIFACT_SET_INCOMPLETE");

  const environment = {
    AZYLGO_RUNTIME_MODE: "inference-only",
    AZYLGO_TRAINING_ALLOWED: "false",
    AZYLGO_GATEWAY_BIND_IP: "127.0.0.1",
    AZYLGO_DEPLOYMENT_PROFILE: manifest.deploymentProfile.profileId,
    AZYLGO_TRANSPORT_PROFILE: "private-tunnel-hmac",
    AZYLGO_HMAC_SECRET_PATH: "/runtime-secrets/tunnel_hmac_secret",
    ...images,
  };
  const artifacts = [];
  const seen = new Set();
  for (const model of manifest.models) {
    const matches = [...specArtifacts.values()].filter((artifact) => artifact.modelId === model.modelId
      && artifact.revision === model.artifact.revision && artifact.rootDigest === model.artifact.sha256
      && artifact.roles.includes(model.role));
    if (matches.length !== 1) fail(`PRODUCTION_PREFLIGHT_MANIFEST_ARTIFACT_INVALID:${model.role}`);
    const artifact = matches[0];
    const environmentName = PRODUCTION_PREFLIGHT_DIRECTORY_BINDINGS[model.role];
    const directory = `/models/${artifact.objectPath}`;
    if (!environmentName || (environment[environmentName] !== undefined && environment[environmentName] !== directory)) {
      fail(`PRODUCTION_PREFLIGHT_ARTIFACT_DIRECTORY_INVALID:${model.role}`);
    }
    environment[environmentName] = directory;
    const identity = canonicalJson({ directory, modelId: model.modelId, revision: model.artifact.revision, sha256: model.artifact.sha256 });
    if (!seen.has(identity)) {
      seen.add(identity);
      artifacts.push({
        role: model.role,
        modelId: model.modelId,
        revision: model.artifact.revision,
        rootDigest: model.artifact.sha256,
        directory: productionArtifactDirectory(artifact.objectPath, `PRODUCTION_PREFLIGHT_ARTIFACT_PATH_INVALID:${model.role}`),
      });
    }
  }
  return Object.freeze({
    environment: Object.freeze(environment),
    images: Object.freeze(images),
    artifacts: Object.freeze(artifacts),
    gatewayRuntimeImage: images.AZYLGO_RUNTIME_IMAGE,
    modelBucket: MODEL_ARTIFACT_BUCKET,
    transportProfile: environment.AZYLGO_TRANSPORT_PROFILE,
  });
}

export function validateProductionPreflightExecution(value, {
  manifest,
  spec,
  buildSet,
  distributed,
  gpu,
  imageSourceSha,
  producerSha,
  promotionSha,
  executionName,
  scriptSha256,
}) {
  requireSourceSha(imageSourceSha, "IMAGE_SOURCE_SHA_INVALID");
  requireSourceSha(producerSha, "PRODUCER_SHA_INVALID");
  requireSourceSha(promotionSha, "PROMOTION_SHA_INVALID");
  requireSha(scriptSha256, "PRODUCTION_PREFLIGHT_SCRIPT_SHA256_INVALID");
  requireExactKeys(value, [
    "schemaVersion", "status", "imageSourceSha", "producerSha", "promotionSha", "attestation",
    "gpuInventory", "execution", "contentFree",
  ], "PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA_INVALID");
  requireExactKeys(value.execution, [
    "jobName", "executionName", "taskIndex", "taskCount", "parallelism", "maxRetries", "scriptSha256",
  ], "PRODUCTION_PREFLIGHT_EXECUTION_IDENTITY_SCHEMA_INVALID");
  if (value.schemaVersion !== PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA || value.status !== "verified"
    || value.imageSourceSha !== imageSourceSha || value.producerSha !== producerSha
    || value.promotionSha !== promotionSha
    || value.contentFree !== true || value.execution.jobName !== spec?.bootstrap?.productionGpuProofJob
    || value.execution.executionName !== executionName || value.execution.taskIndex !== 0
    || value.execution.taskCount !== 1 || value.execution.parallelism !== 1 || value.execution.maxRetries !== 0
    || value.execution.scriptSha256 !== scriptSha256) fail("PRODUCTION_PREFLIGHT_EXECUTION_INVALID");
  const inputs = materializeProductionPreflightInputs({
    manifest, spec, buildSet, distributed, gpu, imageSourceSha,
  });
  const expectedGpuInventory = [{
    index: 0,
    name: gpu.gpu.model,
    memoryTotalMiB: gpu.gpu.totalVramMiB,
  }];
  if (canonicalJson(value.gpuInventory) !== canonicalJson(expectedGpuInventory)) {
    fail("PRODUCTION_PREFLIGHT_GPU_INVENTORY_MISMATCH");
  }
  const expected = {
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
      gpuInventory: expectedGpuInventory,
      deploymentProfile: manifest.deploymentProfile,
      transportProfile: inputs.transportProfile,
    }),
  };
  requireExactKeys(value.attestation, [
    "schemaVersion", "status", "manifestId", "manifestDigest", "modelCount", "inferenceOnly",
    "transportProfile", "deploymentProfile", "deploymentDigest",
  ], "PRODUCTION_PREFLIGHT_ATTESTATION_SCHEMA_INVALID");
  if (canonicalJson(value.attestation) !== canonicalJson(expected)) fail("PRODUCTION_PREFLIGHT_ATTESTATION_INVALID");
  validateContentFree(value, "PRODUCTION_PREFLIGHT_EXECUTION_NOT_CONTENT_FREE");
  return Object.freeze({
    attestation: Object.freeze(expected),
    canonicalSha256: canonicalSha256(expected),
    rawSha256: rawSha256(Buffer.from(`${canonicalJson(expected)}\n`)),
    deploymentDigest: expected.deploymentDigest,
    inputs,
  });
}

export function productionPreflightObjectName({
  imageSourceSha,
  producerSha,
  promotionSha,
  manifestDigest,
  deploymentDigest,
  attestationCanonicalSha256,
}) {
  for (const [value, code] of [
    [imageSourceSha, "IMAGE_SOURCE_SHA_INVALID"],
    [producerSha, "PRODUCER_SHA_INVALID"],
    [promotionSha, "PROMOTION_SHA_INVALID"],
  ]) requireSourceSha(value, code);
  for (const [value, code] of [
    [manifestDigest, "PRODUCTION_PREFLIGHT_MANIFEST_SHA256_INVALID"],
    [deploymentDigest, "PRODUCTION_PREFLIGHT_DEPLOYMENT_SHA256_INVALID"],
    [attestationCanonicalSha256, "PRODUCTION_PREFLIGHT_ATTESTATION_SHA256_INVALID"],
  ]) requireSha(value, code);
  return `${PRODUCTION_PREFLIGHT_PREFIX}/${imageSourceSha}/reviews/${producerSha}/promotions/${promotionSha}`
    + `/${manifestDigest}/${deploymentDigest}/${attestationCanonicalSha256}/preflight.json`;
}

export function validateProductionPreflightArtifact(value, {
  attestation,
  imageSourceSha,
  producerSha,
  promotionSha,
}) {
  requireExactKeys(value, ["object", "rawSha256", "canonicalSha256", "deploymentDigest"],
    "PRODUCTION_PREFLIGHT_ARTIFACT_SCHEMA_INVALID");
  const canonicalDigest = canonicalSha256(attestation);
  const rawDigest = rawSha256(Buffer.from(`${canonicalJson(attestation)}\n`));
  const name = productionPreflightObjectName({
    imageSourceSha,
    producerSha,
    promotionSha,
    manifestDigest: attestation.manifestDigest,
    deploymentDigest: attestation.deploymentDigest,
    attestationCanonicalSha256: canonicalDigest,
  });
  const parsed = parseQualifiedGcsObject(value.object, "PRODUCTION_PREFLIGHT_ARTIFACT_OBJECT_INVALID");
  if (parsed.bucket !== MODEL_ARTIFACT_BUCKET || parsed.name !== name || value.rawSha256 !== rawDigest
    || value.canonicalSha256 !== canonicalDigest || value.deploymentDigest !== attestation.deploymentDigest) {
    fail("PRODUCTION_PREFLIGHT_ARTIFACT_INVALID");
  }
  return value;
}

export function materializeStageCandidate({ candidate, profile, phaseB, phaseBBytes, phaseBObject, phaseBSha256, sourceSha }) {
  requireCanonicalBytes(phaseB, phaseBBytes, "PHASE_B_BYTES_NOT_CANONICAL");
  if (rawSha256(phaseBBytes) !== phaseBSha256) fail("PHASE_B_RAW_SHA256_MISMATCH");
  const base = validateS0BaseCandidate({ candidate, profile, sourceSha, phaseB });
  const manifest = materializeIsolatedCandidateManifest({
    candidate,
    phaseB,
    phaseBBytes,
    phaseBObject,
    phaseBSha256,
    imageSourceSha: sourceSha,
  });
  validateIsolatedEvidenceManifest(manifest, {
    imageSourceSha: sourceSha,
    phaseBEvidenceObject: phaseBObject,
    phaseBEvidenceSha256: phaseBSha256,
  });
  return Object.freeze({
    manifest,
    profile,
    baseManifestCanonicalSha256: base.manifestCanonicalSha256,
    isolatedManifestCanonicalSha256: canonicalSha256(manifest),
    profileCanonicalSha256: base.profileCanonicalSha256,
  });
}

function validateStageCandidateObject(value, canonicalDigest, expectedPath, code) {
  requireExactKeys(value, ["object", "rawSha256", "canonicalSha256"], code);
  const parsed = parseQualifiedGcsObject(value.object, code);
  if (value.canonicalSha256 !== canonicalDigest || !SHA256.test(value.rawSha256)
    || parsed.name !== expectedPath) fail(code);
  return value;
}

export function validateStageCandidateReceipt(value, {
  sourceSha,
  producerSha = sourceSha,
  receiptReference = undefined,
} = {}) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "activationAllowedByThisRecordAlone",
    "servingAllowed", "realDossierDataAllowed", "phaseB", "candidate", "workflow",
    "mutations", "contentFree",
  ], "STAGE_CANDIDATE_RECEIPT_SCHEMA_INVALID");
  if (value.schemaVersion !== STAGE_CANDIDATE_RECEIPT_SCHEMA || value.status !== "verified"
    || value.sourceSha !== sourceSha || value.activationAllowedByThisRecordAlone !== false
    || value.servingAllowed !== false || value.realDossierDataAllowed !== false
    || value.contentFree !== true) fail("STAGE_CANDIDATE_RECEIPT_INVALID");
  validateObjectReference(value.phaseB, "STAGE_CANDIDATE_PHASE_B_INVALID");
  requireExactKeys(value.candidate, [
    "baseManifestCanonicalSha256", "isolatedManifestCanonicalSha256", "profileCanonicalSha256",
    "manifest", "profile",
  ], "STAGE_CANDIDATE_BINDING_SCHEMA_INVALID");
  for (const key of ["baseManifestCanonicalSha256", "isolatedManifestCanonicalSha256", "profileCanonicalSha256"]) {
    requireSha(value.candidate[key], "STAGE_CANDIDATE_DIGEST_INVALID");
  }
  const prefix = `runtime-candidates/${sourceSha}`;
  validateStageCandidateObject(value.candidate.manifest, value.candidate.isolatedManifestCanonicalSha256,
    `${prefix}/${value.candidate.isolatedManifestCanonicalSha256}/model-manifest.json`, "STAGE_CANDIDATE_MANIFEST_INVALID");
  validateStageCandidateObject(value.candidate.profile, value.candidate.profileCanonicalSha256,
    `${prefix}/${value.candidate.profileCanonicalSha256}/profile.release.json`, "STAGE_CANDIDATE_PROFILE_INVALID");
  const manifestBucket = parseQualifiedGcsObject(value.candidate.manifest.object).bucket;
  if (parseQualifiedGcsObject(value.candidate.profile.object).bucket !== manifestBucket) {
    fail("STAGE_CANDIDATE_BUCKET_MISMATCH");
  }
  validateWorkflowBinding(value.workflow, producerSha);
  requireExactKeys(value.mutations, ["createOrVerifyExactExisting", "objectsCreatedOrVerified", "readbackVerified"],
    "STAGE_CANDIDATE_MUTATION_SCHEMA_INVALID");
  if (value.mutations.createOrVerifyExactExisting !== true || value.mutations.objectsCreatedOrVerified !== 2
    || value.mutations.readbackVerified !== true) fail("STAGE_CANDIDATE_MUTATION_INVALID");
  if (receiptReference !== undefined) validateObjectReference(receiptReference, "STAGE_CANDIDATE_RECEIPT_REFERENCE_INVALID");
  validateContentFree(value, "STAGE_CANDIDATE_RECEIPT_NOT_CONTENT_FREE");
  return value;
}

export function validateJobContractReceipt(value, { sourceSha, stageReceipt, stageReceiptReference }) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "activationAllowedByThisRecordAlone",
    "stageCandidateReceipt", "terraform", "launchDescriptor", "job", "contentFree",
  ], "JOB_CONTRACT_RECEIPT_SCHEMA_INVALID");
  if (value.schemaVersion !== JOB_CONTRACT_RECEIPT_SCHEMA || value.status !== "verified"
    || value.sourceSha !== sourceSha || value.activationAllowedByThisRecordAlone !== false
    || value.contentFree !== true) fail("JOB_CONTRACT_RECEIPT_INVALID");
  validateObjectReference(value.stageCandidateReceipt, "JOB_CONTRACT_STAGE_RECEIPT_INVALID");
  if (canonicalJson(value.stageCandidateReceipt) !== canonicalJson(stageReceiptReference)) {
    fail("JOB_CONTRACT_STAGE_RECEIPT_MISMATCH");
  }
  requireExactKeys(value.terraform, [
    "savedPlanSha256", "savedPlanApplied", "provisionResources", "provisionRuntimeCandidate", "activateRuntime",
  ], "JOB_CONTRACT_TERRAFORM_SCHEMA_INVALID");
  if (!SHA256.test(value.terraform.savedPlanSha256 || "") || value.terraform.savedPlanApplied !== true
    || value.terraform.provisionResources !== true || value.terraform.provisionRuntimeCandidate !== true
    || value.terraform.activateRuntime !== false) fail("JOB_CONTRACT_TERRAFORM_INVALID");
  requireExactKeys(value.launchDescriptor, ["object", "rawSha256"], "JOB_CONTRACT_LAUNCH_SCHEMA_INVALID");
  parseQualifiedGcsObject(value.launchDescriptor.object, "JOB_CONTRACT_LAUNCH_INVALID");
  requireSha(value.launchDescriptor.rawSha256, "JOB_CONTRACT_LAUNCH_INVALID");
  requireExactKeys(value.job, [
    "projectId", "region", "sourceSha", "jobName", "serviceAccount", "policySha256", "gatewayService",
    "casBucket", "privateOrigin", "outputObject", "taskCount", "parallelism", "maxRetries",
    "externalTimeoutSeconds", "internalDeadlineSeconds", "candidatePhaseOnly", "executionAuthorityActive",
    "executionOverridesAllowed", "inertAfterActivation", "candidateManifest", "candidateProfile", "phaseB",
    "container", "hmacSecret", "network", "launchDescriptorObject", "launchDescriptorPublisher",
    "stageCandidateReceipt",
  ], "JOB_CONTRACT_JOB_SCHEMA_INVALID");
  const job = value.job;
  if (!PROJECT_ID.test(job.projectId || "") || !REGION.test(job.region || "") || !SERVICE.test(job.jobName || "")
    || !SERVICE_ACCOUNT.test(job.serviceAccount || "") || !SHA256.test(job.policySha256 || "")
    || job.sourceSha !== sourceSha || !SERVICE.test(job.gatewayService || "")
    || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(job.casBucket || "")
    || job.privateOrigin !== "https://private-ai-origin.azylgo.pl:8443"
    || job.outputObject !== `gs://${parseQualifiedGcsObject(stageReceipt.phaseB.object).bucket}/runtime-evidence/${sourceSha}/evidence.json`
    || job.taskCount !== 1 || job.parallelism !== 1 || job.maxRetries !== 0
    || job.externalTimeoutSeconds !== 2700 || job.internalDeadlineSeconds !== 2400
    || job.candidatePhaseOnly !== true || job.executionAuthorityActive !== true
    || job.executionOverridesAllowed !== false || job.inertAfterActivation !== false
    || job.launchDescriptorObject !== unqualified(value.launchDescriptor.object)
    || job.launchDescriptorPublisher !== "foundation-bootstrap-same-plan-principal-v1"
    || canonicalJson(job.stageCandidateReceipt) !== canonicalJson(value.stageCandidateReceipt)) {
    fail("JOB_CONTRACT_JOB_INVALID");
  }
  requireExactKeys(job.candidateManifest, ["object", "baseCanonicalSha256", "generatedCanonicalSha256"],
    "JOB_CONTRACT_MANIFEST_SCHEMA_INVALID");
  requireExactKeys(job.candidateProfile, ["object", "canonicalSha256"], "JOB_CONTRACT_PROFILE_SCHEMA_INVALID");
  requireExactKeys(job.phaseB, ["object", "sha256"], "JOB_CONTRACT_PHASE_B_SCHEMA_INVALID");
  if (job.candidateManifest.object !== unqualified(stageReceipt.candidate.manifest.object)
    || job.candidateManifest.baseCanonicalSha256 !== stageReceipt.candidate.baseManifestCanonicalSha256
    || job.candidateManifest.generatedCanonicalSha256 !== stageReceipt.candidate.isolatedManifestCanonicalSha256
    || job.candidateProfile.object !== unqualified(stageReceipt.candidate.profile.object)
    || job.candidateProfile.canonicalSha256 !== stageReceipt.candidate.profileCanonicalSha256
    || canonicalJson(job.phaseB) !== canonicalJson(stageReceipt.phaseB)) fail("JOB_CONTRACT_CANDIDATE_BINDING_INVALID");
  requireExactKeys(job.container, ["name", "image", "command", "args", "cpu", "memory"],
    "JOB_CONTRACT_CONTAINER_SCHEMA_INVALID");
  if (job.container.name !== "runtime-evidence" || !IMAGE.test(job.container.image || "")
    || canonicalJson(job.container.command) !== canonicalJson(["node"])
    || canonicalJson(job.container.args) !== canonicalJson(["src/runtime-evidence-probe.mjs"])
    || job.container.cpu !== "1" || job.container.memory !== "1Gi") fail("JOB_CONTRACT_CONTAINER_INVALID");
  requireExactKeys(job.hmacSecret, ["secretId", "version", "mountPath", "filePath", "fileMode"],
    "JOB_CONTRACT_HMAC_SCHEMA_INVALID");
  if (!SERVICE.test(job.hmacSecret.secretId || "") || !GENERATION.test(String(job.hmacSecret.version || ""))
    || job.hmacSecret.mountPath !== "/runtime-secrets"
    || job.hmacSecret.filePath !== "/runtime-secrets/tunnel_hmac_secret"
    || job.hmacSecret.fileMode !== 256) fail("JOB_CONTRACT_HMAC_INVALID");
  requireExactKeys(job.network, ["egress", "network", "subnetwork", "tags"], "JOB_CONTRACT_NETWORK_SCHEMA_INVALID");
  if (job.network.egress !== "ALL_TRAFFIC" || typeof job.network.network !== "string" || !job.network.network
    || typeof job.network.subnetwork !== "string" || !job.network.subnetwork
    || canonicalJson(job.network.tags) !== canonicalJson(["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"])) {
    fail("JOB_CONTRACT_NETWORK_INVALID");
  }
  validateContentFree(value, "JOB_CONTRACT_RECEIPT_NOT_CONTENT_FREE");
  return value;
}

export function validateLaunchDescriptorRecord({ descriptor, bytes, qualifiedObject, jobContract }) {
  requireCanonicalBytes(descriptor, bytes, "LAUNCH_DESCRIPTOR_BYTES_INVALID");
  requireExactKeys(descriptor, [
    "schemaVersion", "projectId", "region", "sourceSha", "jobName", "jobPolicySha256", "terraform",
  ], "LAUNCH_DESCRIPTOR_SCHEMA_INVALID");
  requireExactKeys(descriptor.terraform, [
    "savedPlanSha256", "savedPlanApplied", "provisionResources", "provisionRuntimeCandidate", "activateRuntime",
  ], "LAUNCH_DESCRIPTOR_TERRAFORM_SCHEMA_INVALID");
  const job = jobContract.job;
  if (descriptor.schemaVersion !== RUNTIME_EVIDENCE_LAUNCH_SCHEMA
    || descriptor.projectId !== job.projectId || descriptor.region !== job.region
    || descriptor.sourceSha !== jobContract.sourceSha || descriptor.jobName !== job.jobName
    || descriptor.jobPolicySha256 !== job.policySha256
    || descriptor.terraform.savedPlanSha256 !== jobContract.terraform.savedPlanSha256
    || descriptor.terraform.savedPlanApplied !== true || descriptor.terraform.provisionResources !== true
    || descriptor.terraform.provisionRuntimeCandidate !== true || descriptor.terraform.activateRuntime !== false
    || qualifiedObject !== jobContract.launchDescriptor.object
    || rawSha256(bytes) !== jobContract.launchDescriptor.rawSha256) {
    fail("LAUNCH_DESCRIPTOR_BINDING_INVALID");
  }
  return descriptor;
}

export function validateExecutionIntent(value, {
  sourceSha,
  producerSha = sourceSha,
  jobContract,
  jobContractReference,
  intentReference = undefined,
}) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "activationAllowedByThisRecordAlone",
    "jobContractReceipt", "job", "workflow", "executionPolicy", "contentFree",
  ], "EXECUTION_INTENT_SCHEMA_INVALID");
  if (value.schemaVersion !== EXECUTION_INTENT_SCHEMA || value.status !== "committed"
    || value.sourceSha !== sourceSha || value.activationAllowedByThisRecordAlone !== false
    || value.contentFree !== true) fail("EXECUTION_INTENT_INVALID");
  validateObjectReference(value.jobContractReceipt, "EXECUTION_INTENT_JOB_CONTRACT_REFERENCE_INVALID");
  if (canonicalJson(value.jobContractReceipt) !== canonicalJson(jobContractReference)) {
    fail("EXECUTION_INTENT_JOB_CONTRACT_MISMATCH");
  }
  requireExactKeys(value.job, ["projectId", "region", "jobName", "policySha256"],
    "EXECUTION_INTENT_JOB_SCHEMA_INVALID");
  if (value.job.projectId !== jobContract.job.projectId || value.job.region !== jobContract.job.region
    || value.job.jobName !== jobContract.job.jobName || value.job.policySha256 !== jobContract.job.policySha256) {
    fail("EXECUTION_INTENT_JOB_MISMATCH");
  }
  validateWorkflowBinding(value.workflow, producerSha);
  requireExactKeys(value.executionPolicy, [
    "maximumStarts", "automaticRetries", "overridesAllowed", "resumeAfterIntentForbidden",
  ], "EXECUTION_INTENT_POLICY_SCHEMA_INVALID");
  if (value.executionPolicy.maximumStarts !== 1 || value.executionPolicy.automaticRetries !== 0
    || value.executionPolicy.overridesAllowed !== false
    || value.executionPolicy.resumeAfterIntentForbidden !== true) fail("EXECUTION_INTENT_POLICY_INVALID");
  if (intentReference !== undefined) {
    validateObjectReference(intentReference, "EXECUTION_INTENT_REFERENCE_INVALID");
    const parsed = parseQualifiedGcsObject(intentReference.object, "EXECUTION_INTENT_REFERENCE_INVALID");
    const expected = `runtime-candidates/${sourceSha}/${jobContractReference.sha256}/runtime-evidence-execution-intent.json`;
    if (parsed.name !== expected || intentReference.sha256 !== rawSha256(Buffer.from(canonicalJson(value) + "\n"))) {
      fail("EXECUTION_INTENT_REFERENCE_MISMATCH");
    }
  }
  validateContentFree(value, "EXECUTION_INTENT_NOT_CONTENT_FREE");
  return value;
}

function validateRuntimeEvidenceTls(value) {
  requireExactKeys(value, [
    "protocol", "sanVerified", "chainAuthorized", "observedFingerprintSha256", "remoteAddressSha256",
  ], "RUNTIME_EVIDENCE_TLS_SCHEMA_INVALID");
  if (!/^TLSv1\.[23]$/.test(value.protocol || "") || value.sanVerified !== true || value.chainAuthorized !== true
    || !SHA256.test(value.observedFingerprintSha256 || "") || !SHA256.test(value.remoteAddressSha256 || "")) {
    fail("RUNTIME_EVIDENCE_TLS_INVALID");
  }
}

export function validateRuntimeEvidence({
  evidence,
  bytes,
  sourceSha,
  stageReceipt,
  jobContract,
  executionNameSha256,
}) {
  requireCanonicalBytes(evidence, bytes, "RUNTIME_EVIDENCE_BYTES_NOT_CANONICAL");
  requireExactKeys(evidence, [
    "schemaVersion", "status", "activationAllowedByThisRecordAlone", "servingAllowed", "realDossierDataUsed",
    "release", "execution", "metadataIdentity", "privateOrigin", "authenticatedGateway",
    "restrictedGcsGenerationCas", "egressReachabilityObservation", "scaleRecovery",
  ], "RUNTIME_EVIDENCE_SCHEMA_INVALID");
  if (evidence.schemaVersion !== RUNTIME_EVIDENCE_SCHEMA || evidence.status !== "verified"
    || evidence.activationAllowedByThisRecordAlone !== false || evidence.servingAllowed !== false
    || evidence.realDossierDataUsed !== false) fail("RUNTIME_EVIDENCE_STATE_INVALID");
  requireExactKeys(evidence.release, [
    "sourceSha", "candidateManifestSha256", "generatedManifestSha256", "candidateProfileSha256",
    "launchDescriptor", "phaseBEvidence", "terraformPlanBinding", "expectedRegion", "expectedPrivateOrigin",
  ], "RUNTIME_EVIDENCE_RELEASE_SCHEMA_INVALID");
  const release = evidence.release;
  requireExactKeys(release.launchDescriptor, ["object", "bytesSha256", "savedPlanSha256"],
    "RUNTIME_EVIDENCE_LAUNCH_SCHEMA_INVALID");
  requireExactKeys(release.phaseBEvidence, ["object", "sha256"], "RUNTIME_EVIDENCE_PHASE_B_SCHEMA_INVALID");
  requireExactKeys(release.terraformPlanBinding, ["sha256", "appliedTopologyVerifiedByThisRecord"],
    "RUNTIME_EVIDENCE_TERRAFORM_SCHEMA_INVALID");
  if (release.sourceSha !== sourceSha
    || release.candidateManifestSha256 !== stageReceipt.candidate.baseManifestCanonicalSha256
    || release.generatedManifestSha256 !== stageReceipt.candidate.isolatedManifestCanonicalSha256
    || release.candidateProfileSha256 !== stageReceipt.candidate.profileCanonicalSha256
    || release.launchDescriptor.object !== jobContract.launchDescriptor.object
    || release.launchDescriptor.bytesSha256 !== jobContract.launchDescriptor.rawSha256
    || release.launchDescriptor.savedPlanSha256 !== jobContract.terraform.savedPlanSha256
    || canonicalJson(release.phaseBEvidence) !== canonicalJson(stageReceipt.phaseB)
    || release.terraformPlanBinding.sha256 !== jobContract.terraform.savedPlanSha256
    || release.terraformPlanBinding.appliedTopologyVerifiedByThisRecord !== false
    || release.expectedRegion !== jobContract.job.region
    || release.expectedPrivateOrigin !== jobContract.job.privateOrigin) {
    fail("RUNTIME_EVIDENCE_RELEASE_BINDING_INVALID");
  }
  requireExactKeys(evidence.execution, [
    "resourceType", "executionNameSha256", "taskIndex", "taskAttempt", "taskCount", "automaticRetryCount",
    "globalDeadlineMs", "startedAt", "checksCompletedAt",
  ], "RUNTIME_EVIDENCE_EXECUTION_SCHEMA_INVALID");
  const startedAt = Date.parse(evidence.execution.startedAt || "");
  const completedAt = Date.parse(evidence.execution.checksCompletedAt || "");
  if (evidence.execution.resourceType !== "cloud-run-job"
    || evidence.execution.executionNameSha256 !== executionNameSha256
    || evidence.execution.taskIndex !== 0 || evidence.execution.taskAttempt !== 0
    || evidence.execution.taskCount !== 1 || evidence.execution.automaticRetryCount !== 0
    || evidence.execution.globalDeadlineMs !== 2_400_000 || !Number.isFinite(startedAt)
    || !Number.isFinite(completedAt) || completedAt < startedAt
    || completedAt - startedAt > evidence.execution.globalDeadlineMs) {
    fail("RUNTIME_EVIDENCE_EXECUTION_INVALID");
  }
  requireExactKeys(evidence.metadataIdentity, [
    "obtainedFromMetadataServer", "audience", "expiresAt", "presentedToPrivateOrigin", "platformEnforcementClaimed",
  ], "RUNTIME_EVIDENCE_METADATA_IDENTITY_SCHEMA_INVALID");
  if (evidence.metadataIdentity.obtainedFromMetadataServer !== true
    || evidence.metadataIdentity.audience !== jobContract.job.privateOrigin
    || !Number.isFinite(Date.parse(evidence.metadataIdentity.expiresAt || ""))
    || evidence.metadataIdentity.presentedToPrivateOrigin !== true
    || evidence.metadataIdentity.platformEnforcementClaimed !== false) {
    fail("RUNTIME_EVIDENCE_METADATA_IDENTITY_INVALID");
  }
  requireExactKeys(evidence.privateOrigin, ["dns", "tls", "listener"], "RUNTIME_EVIDENCE_PRIVATE_ORIGIN_SCHEMA_INVALID");
  requireExactKeys(evidence.privateOrigin.dns, ["allAddressesRfc1918", "addressCount", "addressSetDigest"],
    "RUNTIME_EVIDENCE_DNS_SCHEMA_INVALID");
  if (evidence.privateOrigin.dns.allAddressesRfc1918 !== true
    || !Number.isSafeInteger(evidence.privateOrigin.dns.addressCount) || evidence.privateOrigin.dns.addressCount < 1
    || !/^sha256:[a-f0-9]{64}$/.test(evidence.privateOrigin.dns.addressSetDigest || "")) {
    fail("RUNTIME_EVIDENCE_DNS_INVALID");
  }
  validateRuntimeEvidenceTls(evidence.privateOrigin.tls);
  requireExactKeys(evidence.privateOrigin.listener, [
    "status", "runtimeListenerReachedBeforeHmacMinted", "ordinaryServingRejected",
  ], "RUNTIME_EVIDENCE_LISTENER_SCHEMA_INVALID");
  if (evidence.privateOrigin.listener.status !== 503
    || evidence.privateOrigin.listener.runtimeListenerReachedBeforeHmacMinted !== true
    || evidence.privateOrigin.listener.ordinaryServingRejected !== true) fail("RUNTIME_EVIDENCE_LISTENER_INVALID");
  requireExactKeys(evidence.authenticatedGateway, [
    "exactPath", "exactMethod", "hmacVersion", "result", "replayRejection", "clockSkewRejection",
  ], "RUNTIME_EVIDENCE_GATEWAY_SCHEMA_INVALID");
  const gateway = evidence.authenticatedGateway;
  if (gateway.exactPath !== "/v1/evidence-probe" || gateway.exactMethod !== "POST"
    || gateway.hmacVersion !== "hmac-sha256-v1" || gateway.result?.status !== "verified"
    || gateway.result?.servingAllowed !== false || gateway.result?.realDossierDataUsed !== false
    || !/^sha256:[a-f0-9]{64}$/.test(gateway.result?.responseDigest || "")
    || gateway.result?.syntheticSequence?.schemaVersion !== "azylgo.private-ai.isolated-synthetic-sequence.v1"
    || gateway.result?.syntheticSequence?.serviceCount !== 4
    || gateway.result?.syntheticSequence?.realDossierDataUsed !== false
    || !/^sha256:[a-f0-9]{64}$/.test(gateway.result?.syntheticSequence?.resultDigest || "")
    || gateway.replayRejection?.status !== 409 || gateway.replayRejection?.code !== "REQUEST_REPLAY_DETECTED"
    || gateway.replayRejection?.scope !== "same-runtime-process"
    || gateway.replayRejection?.resetSafeReplayProtectionClaimed !== false
    || gateway.clockSkewRejection?.past?.status !== 401
    || gateway.clockSkewRejection?.past?.code !== "REQUEST_CLOCK_SKEW"
    || gateway.clockSkewRejection?.future?.status !== 401
    || gateway.clockSkewRejection?.future?.code !== "REQUEST_CLOCK_SKEW") {
    fail("RUNTIME_EVIDENCE_GATEWAY_INVALID");
  }
  const cas = evidence.restrictedGcsGenerationCas;
  if (cas?.schemaVersion !== "azylgo.private-ai.gcs-cas-evidence.v1" || cas.status !== "verified"
    || !String(cas.prefix || "").startsWith(`private-ai-evidence/synthetic/v1/${sourceSha}/`)
    || !SHA256.test(cas.objectNameSha256 || "") || !GENERATION.test(String(cas.generation || ""))
    || !SHA256.test(cas.contentSha256 || "") || cas.createOnlyConflictStatus !== 412
    || cas.cleanupVerified !== true || cas.realDossierDataUsed !== false) fail("RUNTIME_EVIDENCE_CAS_INVALID");
  const egress = evidence.egressReachabilityObservation;
  if (egress?.schemaVersion !== "azylgo.private-ai.egress-reachability-observation.v1"
    || egress.status !== "observed" || egress.coverage !== "fixed-target-single-attempt"
    || egress.attemptsPerTarget !== 1 || !Array.isArray(egress.targets) || egress.targets.length !== 3
    || egress.targets.some((item) => item?.connectionEstablished !== false)
    || egress.hostedAiConnectionObserved !== false || egress.generalInternetConnectionObserved !== false
    || egress.networkPolicyEnforcementClaimed !== false) fail("RUNTIME_EVIDENCE_EGRESS_INVALID");
  const scale = evidence.scaleRecovery;
  if (scale?.schemaVersion !== "azylgo.private-ai.scale-recovery-observation.v1"
    || scale.metricType !== "run.googleapis.com/container/instance_count"
    || scale.resourceType !== "cloud_run_revision" || scale.baseline?.total !== 0
    || !Number.isSafeInteger(scale.recovery?.total) || scale.recovery.total < 1
    || scale.monitoringVisibilityWaitMs !== 190_000) fail("RUNTIME_EVIDENCE_SCALE_INVALID");
  validateContentFree(evidence, "RUNTIME_EVIDENCE_NOT_CONTENT_FREE");
  return evidence;
}

export function validateRunEvidenceReceipt(value, {
  sourceSha,
  producerSha = sourceSha,
  reference = undefined,
}) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "activationAllowedByThisRecordAlone", "servingAllowed",
    "realDossierDataAllowed", "stageCandidateReceipt", "jobContractReceipt", "executionIntent", "launchDescriptor",
    "execution", "evidence", "workflow", "mutations", "contentFree",
  ], "RUN_EVIDENCE_RECEIPT_SCHEMA_INVALID");
  if (value.schemaVersion !== RUN_EVIDENCE_RECEIPT_SCHEMA || value.status !== "verified"
    || value.sourceSha !== sourceSha || value.activationAllowedByThisRecordAlone !== false
    || value.servingAllowed !== false || value.realDossierDataAllowed !== false || value.contentFree !== true) {
    fail("RUN_EVIDENCE_RECEIPT_INVALID");
  }
  for (const [key, code] of [
    ["stageCandidateReceipt", "RUN_EVIDENCE_STAGE_REFERENCE_INVALID"],
    ["jobContractReceipt", "RUN_EVIDENCE_JOB_CONTRACT_REFERENCE_INVALID"],
    ["executionIntent", "RUN_EVIDENCE_INTENT_REFERENCE_INVALID"],
    ["launchDescriptor", "RUN_EVIDENCE_LAUNCH_REFERENCE_INVALID"],
    ["evidence", "RUN_EVIDENCE_OUTPUT_REFERENCE_INVALID"],
  ]) validateObjectReference(value[key], code);
  requireExactKeys(value.execution, ["resourceType", "executionNameSha256", "terminalSuccess", "taskCount", "retryCount"],
    "RUN_EVIDENCE_EXECUTION_SCHEMA_INVALID");
  if (value.execution.resourceType !== "cloud-run-job" || !SHA256.test(value.execution.executionNameSha256 || "")
    || value.execution.terminalSuccess !== true || value.execution.taskCount !== 1 || value.execution.retryCount !== 0) {
    fail("RUN_EVIDENCE_EXECUTION_INVALID");
  }
  validateWorkflowBinding(value.workflow, producerSha);
  requireExactKeys(value.mutations, ["jobExecutionsStarted", "executionOverridesUsed", "automaticRetries", "receiptCreateOnly", "receiptReadbackVerified"],
    "RUN_EVIDENCE_MUTATION_SCHEMA_INVALID");
  if (value.mutations.jobExecutionsStarted !== 1 || value.mutations.executionOverridesUsed !== false
    || value.mutations.automaticRetries !== 0 || value.mutations.receiptCreateOnly !== true
    || value.mutations.receiptReadbackVerified !== true) fail("RUN_EVIDENCE_MUTATION_INVALID");
  if (reference !== undefined) validateObjectReference(reference, "RUN_EVIDENCE_RECEIPT_REFERENCE_INVALID");
  validateContentFree(value, "RUN_EVIDENCE_RECEIPT_NOT_CONTENT_FREE");
  return value;
}

export function validateVerificationReceipt(value, {
  sourceSha,
  producerSha = sourceSha,
  reference = undefined,
}) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "activationAllowedByThisRecordAlone", "servingAllowed",
    "realDossierDataAllowed", "runEvidenceReceipt", "stageCandidateReceipt", "jobContractReceipt",
    "runtimeEvidence", "verifiedBindings", "workflow", "mutations", "remainingActivationRequirements", "contentFree",
  ], "VERIFY_EVIDENCE_RECEIPT_SCHEMA_INVALID");
  if (value.schemaVersion !== VERIFY_EVIDENCE_RECEIPT_SCHEMA || value.status !== "verified"
    || value.sourceSha !== sourceSha || value.activationAllowedByThisRecordAlone !== false
    || value.servingAllowed !== false || value.realDossierDataAllowed !== false || value.contentFree !== true) {
    fail("VERIFY_EVIDENCE_RECEIPT_INVALID");
  }
  for (const key of ["runEvidenceReceipt", "stageCandidateReceipt", "jobContractReceipt", "runtimeEvidence"]) {
    validateObjectReference(value[key], "VERIFY_EVIDENCE_REFERENCE_INVALID");
  }
  requireExactKeys(value.verifiedBindings, [
    "source", "phaseB", "candidateManifest", "candidateProfile", "launchDescriptor", "jobPolicy",
    "executionTerminalSuccess", "outputGeneration", "outputRawSha256",
  ], "VERIFY_EVIDENCE_BINDING_SCHEMA_INVALID");
  if (Object.values(value.verifiedBindings).some((item) => item !== true)) fail("VERIFY_EVIDENCE_BINDING_INVALID");
  validateWorkflowBinding(value.workflow, producerSha);
  requireExactKeys(value.mutations, ["nonReceiptCloudMutationsPerformed", "receiptCreateOnly", "receiptReadbackVerified"],
    "VERIFY_EVIDENCE_MUTATION_SCHEMA_INVALID");
  if (value.mutations.nonReceiptCloudMutationsPerformed !== false || value.mutations.receiptCreateOnly !== true
    || value.mutations.receiptReadbackVerified !== true) fail("VERIFY_EVIDENCE_MUTATION_INVALID");
  if (canonicalJson(value.remainingActivationRequirements)
    !== canonicalJson(S0_VERIFICATION_REMAINING_REQUIREMENTS)) {
    fail("VERIFY_EVIDENCE_REMAINING_GATES_INVALID");
  }
  if (reference !== undefined) validateObjectReference(reference, "VERIFY_EVIDENCE_RECEIPT_REFERENCE_INVALID");
  validateContentFree(value, "VERIFY_EVIDENCE_RECEIPT_NOT_CONTENT_FREE");
  return value;
}

function validateEvidenceWorkflowProvenance(value, reviewSha, code) {
  requireExactKeys(value, [
    "repository", "ref", "eventName", "workflow", "workflowSha", "runId", "runAttempt", "environment",
  ], `${code}_SCHEMA_INVALID`);
  if (value.repository !== "azylgo/azylgo" || value.ref !== "refs/heads/main"
    || value.eventName !== "workflow_dispatch"
    || value.workflow !== RUNTIME_EVIDENCE_REVIEW_WORKFLOW
    || value.workflowSha !== reviewSha || !RUN_ID.test(String(value.runId || ""))
    || !RUN_ID.test(String(value.runAttempt || ""))
    || value.environment !== "private-ai-image-release-phase-b") fail(`${code}_INVALID`);
  return value;
}

function validateRepositoryGovernanceBinding(value, code) {
  requireExactKeys(value, ["path", "rawSha256", "schemaVersion", "privacyPolicy"], `${code}_SCHEMA_INVALID`);
  requireExactKeys(value.privacyPolicy, ["path", "rawSha256"], `${code}_PRIVACY_POLICY_SCHEMA_INVALID`);
  if (value.path !== PRIVATE_AI_GOVERNANCE_RECORD_PATH
    || value.schemaVersion !== RUNTIME_PROMOTION_SPEC_GOVERNANCE.schemaVersion
    || !SHA256.test(value.rawSha256 || "")
    || value.privacyPolicy.path !== PRIVATE_AI_PRIVACY_POLICY_PATH
    || !SHA256.test(value.privacyPolicy.rawSha256 || "")) fail(`${code}_INVALID`);
  return value;
}

export function validateOwnerBreakGlassAuthorization(value, { sourceSha, exercisedAt = undefined }) {
  const boundaryKeys = [
    "runtimeEvidenceRequired", "noEgressVerificationRequired", "signatureAndSbomVerificationRequired",
    "dpiaAndHumanReviewControlsRequired",
  ];
  const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
  const recordAuthorizedAt = Date.parse(value?.authorizedAt || "");
  const expiresAt = Date.parse(value?.expiresAt || "");
  const exercisedTimestamp = exercisedAt === undefined ? undefined : Date.parse(exercisedAt || "");
  if (!exactKeys(value, [
    "schemaVersion", "status", "repository", "ref", "sourceSha", "authorizedAt", "expiresAt",
    "authorizer", "scope", "safetyBoundary",
  ]) || value.schemaVersion !== OWNER_BREAK_GLASS_AUTHORIZATION_SCHEMA
    || value.status !== "authorized" || value.repository !== "azylgo/azylgo" || value.ref !== "refs/heads/main"
    || value.sourceSha !== sourceSha || !GIT_SHA.test(value.sourceSha || "")
    || typeof value.authorizedAt !== "string" || !timestampPattern.test(value.authorizedAt)
    || typeof value.expiresAt !== "string" || !timestampPattern.test(value.expiresAt)
    || !Number.isFinite(recordAuthorizedAt) || !Number.isFinite(expiresAt) || expiresAt <= recordAuthorizedAt
    || (exercisedAt !== undefined && (!Number.isFinite(exercisedTimestamp)
      || exercisedTimestamp < recordAuthorizedAt || exercisedTimestamp > expiresAt))
    || !exactKeys(value.authorizer, [
      "githubLogin", "ownerIdentitySha256", "role", "authoritySource", "independentReviewClaimed",
    ]) || value.authorizer.githubLogin !== "azylgo"
    || value.authorizer.ownerIdentitySha256 !== "d156f9a5bb5c9a98f127efda0aad6df979a2a11658f43903ad101805b7960646"
    || value.authorizer.role !== "repository-owner-and-production-owner"
    || value.authorizer.authoritySource
      !== "explicit-production-release-authorization-in-owner-controlled-codex-session-2026-09-03"
    || value.authorizer.independentReviewClaimed !== false
    || !exactKeys(value.scope, [
      "release", "waivedCondition", "replacementCondition", "reason", "workflowRunBoundAtPublication",
    ]) || value.scope.release !== "private-ai-production-v1"
    || value.scope.waivedCondition !== "one-independent-release-review-passed"
    || value.scope.replacementCondition !== "one-owner-break-glass-release-authorization-recorded"
    || value.scope.reason !== "repository-environment-has-no-required-reviewer-protection"
    || value.scope.workflowRunBoundAtPublication !== true
    || !exactKeys(value.safetyBoundary, boundaryKeys)
    || boundaryKeys.some((key) => value.safetyBoundary[key] !== true)) {
    fail("OWNER_BREAK_GLASS_AUTHORIZATION_RECORD_INVALID");
  }
  return value;
}

export function ownerBreakGlassConfirmation({ sourceSha, reviewSha }) {
  requireSourceSha(sourceSha);
  requireSourceSha(reviewSha, "REVIEW_SHA_INVALID");
  if (sourceSha === reviewSha) fail("OWNER_BREAK_GLASS_AUTHORIZATION_INPUT_INVALID");
  return `AUTHORIZE_PRIVATE_AI_OWNER_BREAK_GLASS_V1:${sourceSha}`
    + `:${reviewSha}:INDEPENDENT_REVIEW_NOT_COMPLETED`;
}

export function ownerBreakGlassAuthorizationSha256({
  authorizationRecordRawSha256,
  sourceSha,
  reviewSha,
  workflow,
  authorizerIdentitySha256,
  evidenceBindingSha256,
  ownerConfirmation,
  authorizedAt,
}) {
  validateEvidenceWorkflowProvenance(workflow, reviewSha, "OWNER_BREAK_GLASS_AUTHORIZATION_WORKFLOW");
  const expectedConfirmation = ownerBreakGlassConfirmation({ sourceSha, reviewSha });
  if (workflow.runAttempt !== "1"
    || !SHA256.test(authorizationRecordRawSha256 || "")
    || !SHA256.test(authorizerIdentitySha256 || "")
    || !SHA256.test(evidenceBindingSha256 || "")
    || ownerConfirmation !== expectedConfirmation
    || typeof authorizedAt !== "string" || !Number.isFinite(Date.parse(authorizedAt))) {
    fail("OWNER_BREAK_GLASS_AUTHORIZATION_INPUT_INVALID");
  }
  return sha256Hex(canonicalJson({
    schemaVersion: OWNER_BREAK_GLASS_PUBLICATION_AUTHORIZATION_SCHEMA,
    authorizationMode: "owner-break-glass-v1",
    authorizationRecordPath: OWNER_BREAK_GLASS_RECORD_PATH,
    authorizationRecordRawSha256,
    sourceSha,
    reviewSha,
    repository: workflow.repository,
    ref: workflow.ref,
    workflow: workflow.workflow,
    runId: workflow.runId,
    runAttempt: workflow.runAttempt,
    environment: workflow.environment,
    eventName: workflow.eventName,
    authorizerIdentitySha256,
    evidenceBindingSha256,
    confirmationSha256: rawSha256(Buffer.from(ownerConfirmation)),
    authorizedAt,
  }));
}

const RELEASE_AUTHORIZATION_FIELDS = Object.freeze([
  "kind", "environment", "decision", "identitySha256", "authorizationSha256",
  "authorizationRecordPath", "authorizationRecordRawSha256", "evidenceBindingSha256",
  "independentReviewCompleted", "ownerBreakGlassAuthorizationRecorded", "authorizedAt", "recordedAt",
]);

function validateReleaseAuthorization(value, code, {
  subjectSha256 = undefined,
  measurementRecordedAt = undefined,
  expectedEvidenceBindingSha256 = undefined,
} = {}) {
  const keys = subjectSha256 === undefined
    ? RELEASE_AUTHORIZATION_FIELDS
    : [...RELEASE_AUTHORIZATION_FIELDS, "subjectSha256"];
  const protectedReview = value?.kind === "protected-environment-review"
    && value?.decision === "approved"
    && value?.independentReviewCompleted === true
    && value?.ownerBreakGlassAuthorizationRecorded === false
    && value?.authorizationRecordPath === null
    && value?.authorizationRecordRawSha256 === null;
  const ownerBreakGlass = value?.kind === "repository-owner-break-glass-authorization"
    && value?.decision === "owner-authorized"
    && value?.independentReviewCompleted === false
    && value?.ownerBreakGlassAuthorizationRecorded === true
    && value?.authorizationRecordPath === OWNER_BREAK_GLASS_RECORD_PATH
    && SHA256.test(value?.authorizationRecordRawSha256 || "");
  const authorizedAt = Date.parse(value?.authorizedAt || "");
  const recordedAt = Date.parse(value?.recordedAt || "");
  const measurementAt = measurementRecordedAt === undefined ? undefined : Date.parse(measurementRecordedAt || "");
  if (!exactKeys(value, keys) || (!protectedReview && !ownerBreakGlass)
    || value.environment !== "private-ai-image-release-phase-b"
    || !SHA256.test(value.identitySha256 || "") || !SHA256.test(value.authorizationSha256 || "")
    || !SHA256.test(value.evidenceBindingSha256 || "")
    || !Number.isFinite(authorizedAt) || !Number.isFinite(recordedAt) || recordedAt < authorizedAt
    || (subjectSha256 !== undefined && value.subjectSha256 !== subjectSha256)
    || (expectedEvidenceBindingSha256 !== undefined
      && value.evidenceBindingSha256 !== expectedEvidenceBindingSha256)
    || (measurementAt !== undefined && (!Number.isFinite(measurementAt)
      || (protectedReview && authorizedAt < measurementAt)
      || (ownerBreakGlass && (authorizedAt > measurementAt || recordedAt < measurementAt))))) {
    fail(code);
  }
  return value;
}

export function validateOwnerBreakGlassReleaseAuthorization(value, {
  sourceSha,
  reviewSha,
  workflow,
  ownerAuthorization,
  ownerAuthorizationRawSha256,
}) {
  validateReleaseAuthorization(value, "OWNER_BREAK_GLASS_RELEASE_AUTHORIZATION_INVALID");
  if (value.kind !== "repository-owner-break-glass-authorization"
    || value.authorizationRecordPath !== OWNER_BREAK_GLASS_RECORD_PATH
    || value.authorizationRecordRawSha256 !== ownerAuthorizationRawSha256) {
    fail("OWNER_BREAK_GLASS_RELEASE_AUTHORIZATION_INVALID");
  }
  validateOwnerBreakGlassAuthorization(ownerAuthorization, {
    sourceSha,
    exercisedAt: value.authorizedAt,
  });
  const ownerConfirmation = ownerBreakGlassConfirmation({ sourceSha, reviewSha });
  const expectedAuthorizationSha256 = ownerBreakGlassAuthorizationSha256({
    authorizationRecordRawSha256: ownerAuthorizationRawSha256,
    sourceSha,
    reviewSha,
    workflow,
    authorizerIdentitySha256: value.identitySha256,
    evidenceBindingSha256: value.evidenceBindingSha256,
    ownerConfirmation,
    authorizedAt: value.authorizedAt,
  });
  if (value.identitySha256 !== ownerAuthorization.authorizer.ownerIdentitySha256
    || value.authorizationSha256 !== expectedAuthorizationSha256) {
    fail("OWNER_BREAK_GLASS_RELEASE_AUTHORIZATION_INVALID");
  }
  return value;
}

export function validateS1GovernanceRecord(value, policyBytes) {
  const stringArray = (candidate, minimum) => Array.isArray(candidate)
    && candidate.length >= minimum
    && new Set(candidate).size === candidate.length
    && candidate.every((item) => typeof item === "string" && item.trim().length > 0);
  const containsEvery = (candidate, required) => stringArray(candidate, required.length)
    && required.every((item) => candidate.includes(item));
  const bytesValid = Buffer.isBuffer(policyBytes) || policyBytes instanceof Uint8Array;
  const rootValid = exactKeys(value, [
    "schemaVersion", "recordId", "decision", "approvedAt", "approval", "processing",
    "necessityAndProportionality", "mandatoryControls", "riskAssessment", "operations",
    "residualRiskDecision",
  ]);
  const approvalValid = exactKeys(value?.approval, [
    "controller", "signerRole", "authoritySource", "signatureType", "legalCounselOpinionClaimed",
    "independentReviewClaimed", "scope",
  ]);
  const processingValid = exactKeys(value?.processing, [
    "purposes", "dataSubjects", "dataCategories", "legalBasisRecordedInProductNotice",
    "automatedLegalDecisionMaking", "modelTrainingFromDossierContent",
    "externalHostedAiReceivesDossierContent", "realDossierEvaluationAllowed",
    "privateAiApplicationProfile", "humanConfirmationRequiredForConsequentialOutput",
    "transparencyReferences", "transparencySha256",
  ]);
  const necessityValid = exactKeys(value?.necessityAndProportionality, [
    "necessity", "proportionality", "lessIntrusiveAlternatives",
  ]);
  const mandatoryControlsValid = exactKeys(value?.mandatoryControls,
    Object.keys(S1_GOVERNANCE_REQUIRED_CONTROLS))
    && Object.entries(S1_GOVERNANCE_REQUIRED_CONTROLS)
      .every(([key, required]) => containsEvery(value.mandatoryControls[key], required));
  const risks = Array.isArray(value?.riskAssessment) ? value.riskAssessment : [];
  const risksValid = risks.length === S1_GOVERNANCE_RISK_IDS.length
    && canonicalJson(risks.map((risk) => risk?.id).sort()) === canonicalJson([...S1_GOVERNANCE_RISK_IDS].sort())
    && risks.every((risk) => exactKeys(risk, ["id", "inherentRisk", "controls", "residualRisk", "accepted"])
      && new Set(["critical", "high", "medium"]).has(risk.inherentRisk)
      && stringArray(risk.controls, 3)
      && new Set(["low", "medium"]).has(risk.residualRisk)
      && risk.accepted === true);
  const operationsValid = exactKeys(value?.operations, [
    "onCallOwner", "privacyIncidentOwner", "costOwner", "costDecision", "incidentResponse",
    "keyRotation", "rollback", "activationConditions",
  ])
    && [value.operations.onCallOwner, value.operations.privacyIncidentOwner,
      value.operations.costOwner, value.operations.costDecision]
      .every((item) => typeof item === "string" && item.trim().length > 0)
    && stringArray(value.operations.incidentResponse, 5)
    && stringArray(value.operations.keyRotation, 5)
    && stringArray(value.operations.rollback, 4)
    && canonicalJson(value.operations.activationConditions) === canonicalJson(S1_GOVERNANCE_ACTIVATION_CONDITIONS);
  const residualRiskValid = exactKeys(value?.residualRiskDecision, ["accepted", "reason", "reassessmentTriggers"])
    && value.residualRiskDecision.accepted === true
    && typeof value.residualRiskDecision.reason === "string"
    && value.residualRiskDecision.reason.trim().length > 0
    && stringArray(value.residualRiskDecision.reassessmentTriggers, 6);
  if (!rootValid || !approvalValid || !processingValid || !necessityValid
    || !mandatoryControlsValid || !risksValid || !operationsValid || !residualRiskValid
    || value.schemaVersion !== RUNTIME_PROMOTION_SPEC_GOVERNANCE.schemaVersion
    || typeof value.recordId !== "string" || value.recordId.trim().length < 8 || value.recordId.length > 160
    || value.decision !== "approved-with-mandatory-controls"
    || typeof value.approvedAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value.approvedAt)
    || !Number.isFinite(Date.parse(value.approvedAt))
    || value.approval.controller !== "AzylGo"
    || value.approval.signerRole !== "data-controller-and-production-owner"
    || !/^explicit-production-release-authorization-in-owner-controlled-codex-session-\d{4}-\d{2}-\d{2}$/
      .test(value.approval.authoritySource)
    || value.approval.signatureType !== "repository-record-bound-by-review-evidence-at-review-commit"
    || value.approval.legalCounselOpinionClaimed !== false
    || value.approval.independentReviewClaimed !== false
    || value.approval.scope !== "inference-only-private-ai-production-v1"
    || !stringArray(value.processing.purposes, 5)
    || !stringArray(value.processing.dataSubjects, 3)
    || !stringArray(value.processing.dataCategories, 5)
    || !stringArray(value.processing.legalBasisRecordedInProductNotice, 3)
    || value.processing.automatedLegalDecisionMaking !== false
    || value.processing.modelTrainingFromDossierContent !== false
    || value.processing.externalHostedAiReceivesDossierContent !== false
    || value.processing.realDossierEvaluationAllowed !== true
    || value.processing.privateAiApplicationProfile !== PRIVATE_AI_APPLICATION_PROFILE
    || value.processing.humanConfirmationRequiredForConsequentialOutput !== true
    || !stringArray(value.processing.transparencyReferences, 2)
    || canonicalJson([...value.processing.transparencyReferences].sort())
      !== canonicalJson([PRIVATE_AI_PRIVACY_POLICY_PATH, "docs/architecture/private-ai.md"].sort())
    || !bytesValid || value.processing.transparencySha256 !== rawSha256(policyBytes)
    || typeof value.necessityAndProportionality.necessity !== "string"
    || value.necessityAndProportionality.necessity.trim().length < 20
    || typeof value.necessityAndProportionality.proportionality !== "string"
    || value.necessityAndProportionality.proportionality.trim().length < 20
    || !stringArray(value.necessityAndProportionality.lessIntrusiveAlternatives, 3)) {
    fail("PRIVATE_AI_S1_GOVERNANCE_REAPPROVAL_REQUIRED");
  }
  return value;
}

function validateStrictActivationContentFree(value, code) {
  validateContentFree(value, code);
  if (/prompt(?:Text|Content)|document(?:Text|Content)|requestBody|responseBody|tokenText|bytesBase64|secretValue|credentialMaterial|accessToken|identityToken|payload(?:Text|Content|Bytes)/i
    .test(canonicalJson(value))) fail(code);
}

function reviewedClaimsValid(key, claims, contract) {
  if (!exactKeys(claims, contract.claims)) return false;
  if (key !== "profile_contract") return contract.claims.every((claim) => claims[claim] === true);
  const modeValid = claims.releaseAuthorizationRecorded === true
    && claims.independentReviewCompleted !== claims.ownerBreakGlassAuthorizationRecorded
    && [claims.independentReviewCompleted, claims.ownerBreakGlassAuthorizationRecorded]
      .every((claim) => typeof claim === "boolean");
  return modeValid && contract.claims
    .filter((claim) => !new Set(["independentReviewCompleted", "ownerBreakGlassAuthorizationRecorded"])
      .has(claim))
    .every((claim) => claims[claim] === true);
}

export function validateActivationMeasurement(value, {
  key,
  sourceSha,
  reviewSha,
  measurementReference,
}) {
  const contract = REVIEWED_EVIDENCE_CONTRACTS[key];
  if (!contract) fail(`ACTIVATION_MEASUREMENT_KEY_INVALID:${key}`);
  const measurementKeys = [
    "schemaVersion", "evidenceKey", "status", "sourceSha", "reviewSha",
    "activationAllowedByThisRecordAlone", "workflow", "producer", "sourceEvidence", "observations", "contentFree",
  ];
  if (key === "dpia_approval") measurementKeys.push("repositoryGovernance");
  requireExactKeys(value, measurementKeys, `ACTIVATION_MEASUREMENT_SCHEMA_INVALID:${key}`);
  if (value.schemaVersion !== contract.measurementSchemaVersion || value.evidenceKey !== key
    || value.status !== "verified" || value.sourceSha !== sourceSha || value.reviewSha !== reviewSha
    || sourceSha === reviewSha || value.activationAllowedByThisRecordAlone !== false
    || value.contentFree !== true) fail(`ACTIVATION_MEASUREMENT_INVALID:${key}`);
  validateEvidenceWorkflowProvenance(value.workflow, reviewSha, `ACTIVATION_MEASUREMENT_WORKFLOW:${key}`);
  requireExactKeys(value.producer, ["kind", "identitySha256", "implementationSha256", "recordedAt"],
    `ACTIVATION_MEASUREMENT_PRODUCER_SCHEMA_INVALID:${key}`);
  if (key === "dpia_approval" && value.producer.kind !== "human-governance-recorder") {
    fail("ACTIVATION_MEASUREMENT_DPIA_PRODUCER_INVALID");
  }
  const allowedProducerKinds = key === "dpia_approval"
    ? new Set(["human-governance-recorder"])
    : new Set(["cloud-runtime-observer", "github-evidence-workflow"]);
  if (!allowedProducerKinds.has(value.producer.kind)
    || !SHA256.test(value.producer.identitySha256 || "")
    || !SHA256.test(value.producer.implementationSha256 || "")
    || !Number.isFinite(Date.parse(value.producer.recordedAt || ""))) {
    fail(`ACTIVATION_MEASUREMENT_PRODUCER_INVALID:${key}`);
  }
  requireExactKeys(value.sourceEvidence, [
    "stageCandidateReceipt", "jobContractReceipt", "phaseB", "phaseBProducer", "gateAProducer", "runtimeEvidence", "verificationReceipt",
    "syntheticEval", "runtimeObservation", "noEgressObservation", "recoveryObservation",
  ], `ACTIVATION_MEASUREMENT_SOURCE_EVIDENCE_SCHEMA_INVALID:${key}`);
  for (const [sourceKey, sourceReference] of Object.entries(value.sourceEvidence)) {
    validateObjectReference(sourceReference,
      `ACTIVATION_MEASUREMENT_SOURCE_EVIDENCE_INVALID:${key}:${sourceKey}`);
  }
  if (key === "dpia_approval") {
    validateRepositoryGovernanceBinding(value.repositoryGovernance, "ACTIVATION_MEASUREMENT_DPIA_GOVERNANCE");
  }
  if (!reviewedClaimsValid(key, value.observations, contract)) {
    fail(`ACTIVATION_MEASUREMENT_OBSERVATIONS_INVALID:${key}`);
  }
  validateObjectReference(measurementReference, `ACTIVATION_MEASUREMENT_REFERENCE_INVALID:${key}`);
  if (measurementReference.sha256 !== rawSha256(Buffer.from(canonicalJson(value) + "\n"))) {
    fail(`ACTIVATION_MEASUREMENT_RAW_SHA256_MISMATCH:${key}`);
  }
  validateStrictActivationContentFree(value, `ACTIVATION_MEASUREMENT_NOT_CONTENT_FREE:${key}`);
  return value;
}

export function validateReviewedEvidenceRecord(value, {
  key,
  sourceSha,
  reviewSha,
  phaseB,
  runtimeEvidence,
  verificationReceipt,
  stageCandidateReceipt,
  jobContractReceipt,
  phaseBProducerReceipt = undefined,
  gateAProducerReceipt = undefined,
  measurement,
  measurementReference,
}) {
  const contract = REVIEWED_EVIDENCE_CONTRACTS[key];
  if (!contract) fail(`REVIEWED_EVIDENCE_KEY_INVALID:${key}`);
  requireExactKeys(value, [
    "schemaVersion", "evidenceKey", "status", "sourceSha", "reviewSha",
    "activationAllowedByThisRecordAlone", "contentFree", "bindings", "workflow", "reviewer",
    "underlyingEvidence", "claims",
  ], `REVIEWED_EVIDENCE_SCHEMA_INVALID:${key}`);
  if (value.schemaVersion !== contract.reviewedSchemaVersion || value.evidenceKey !== key
    || value.status !== "verified" || value.sourceSha !== sourceSha || value.reviewSha !== reviewSha
    || sourceSha === reviewSha || value.activationAllowedByThisRecordAlone !== false
    || value.contentFree !== true) fail(`REVIEWED_EVIDENCE_INVALID:${key}`);
  requireExactKeys(value.bindings, ["phaseB", "runtimeEvidence", "verificationReceipt"],
    `REVIEWED_EVIDENCE_BINDINGS_SCHEMA_INVALID:${key}`);
  if (canonicalJson(value.bindings.phaseB) !== canonicalJson(phaseB)
    || canonicalJson(value.bindings.runtimeEvidence) !== canonicalJson(runtimeEvidence)
    || canonicalJson(value.bindings.verificationReceipt) !== canonicalJson(verificationReceipt)) {
    fail(`REVIEWED_EVIDENCE_BINDINGS_INVALID:${key}`);
  }
  validateEvidenceWorkflowProvenance(value.workflow, reviewSha, `REVIEWED_EVIDENCE_WORKFLOW:${key}`);
  requireExactKeys(value.reviewer, [...RELEASE_AUTHORIZATION_FIELDS, "subjectSha256"],
    `REVIEWED_EVIDENCE_REVIEWER_SCHEMA_INVALID:${key}`);
  validateReleaseAuthorization(value.reviewer, `REVIEWED_EVIDENCE_REVIEWER_INVALID:${key}`, {
    subjectSha256: measurementReference?.sha256,
    measurementRecordedAt: measurement?.producer?.recordedAt,
    expectedEvidenceBindingSha256: measurement?.sourceEvidence
      ? sha256Hex(canonicalJson(measurement.sourceEvidence))
      : undefined,
  });
  if (value.reviewer.identitySha256 === measurement?.producer?.identitySha256) {
    fail(`REVIEWED_EVIDENCE_REVIEWER_INVALID:${key}`);
  }
  requireExactKeys(value.underlyingEvidence, ["schemaVersion", "object", "sha256"],
    `REVIEWED_EVIDENCE_UNDERLYING_SCHEMA_INVALID:${key}`);
  if (value.underlyingEvidence.schemaVersion !== contract.measurementSchemaVersion) {
    fail(`REVIEWED_EVIDENCE_UNDERLYING_SCHEMA_MISMATCH:${key}`);
  }
  const embeddedReference = { object: value.underlyingEvidence.object, sha256: value.underlyingEvidence.sha256 };
  if (canonicalJson(embeddedReference) !== canonicalJson(measurementReference)) {
    fail(`REVIEWED_EVIDENCE_UNDERLYING_REFERENCE_MISMATCH:${key}`);
  }
  validateActivationMeasurement(measurement, {
    key,
    sourceSha,
    reviewSha,
    measurementReference,
  });
  if (canonicalJson(measurement.sourceEvidence.phaseB) !== canonicalJson(phaseB)
    || canonicalJson(measurement.sourceEvidence.runtimeEvidence) !== canonicalJson(runtimeEvidence)
    || canonicalJson(measurement.sourceEvidence.verificationReceipt) !== canonicalJson(verificationReceipt)
    || canonicalJson(measurement.sourceEvidence.stageCandidateReceipt) !== canonicalJson(stageCandidateReceipt)
    || canonicalJson(measurement.sourceEvidence.jobContractReceipt) !== canonicalJson(jobContractReceipt)
    || (phaseBProducerReceipt !== undefined
      && canonicalJson(measurement.sourceEvidence.phaseBProducer) !== canonicalJson(phaseBProducerReceipt))
    || (gateAProducerReceipt !== undefined
      && canonicalJson(measurement.sourceEvidence.gateAProducer) !== canonicalJson(gateAProducerReceipt))) {
    fail(`REVIEWED_EVIDENCE_SOURCE_BINDINGS_INVALID:${key}`);
  }
  if (!reviewedClaimsValid(key, value.claims, contract)
    || canonicalJson(value.claims) !== canonicalJson(measurement.observations)
    || (key === "profile_contract"
      && (value.claims.independentReviewCompleted !== value.reviewer.independentReviewCompleted
        || value.claims.ownerBreakGlassAuthorizationRecorded
          !== value.reviewer.ownerBreakGlassAuthorizationRecorded))) {
    fail(`REVIEWED_EVIDENCE_CLAIMS_INVALID:${key}`);
  }
  validateStrictActivationContentFree(value, `REVIEWED_EVIDENCE_NOT_CONTENT_FREE:${key}`);
  return value;
}

export function validatePromotionRequest(value, { sourceSha, reviewSha }) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "reviewSha", "activationAllowedByThisRecordAlone",
    "stageCandidateReceipt", "verificationReceipt", "evidence", "workflow", "authorization",
  ], "PROMOTION_REQUEST_SCHEMA_INVALID");
  if (value.schemaVersion !== PROMOTION_REQUEST_SCHEMA || value.status !== "authorized-for-promotion"
    || value.sourceSha !== sourceSha || value.reviewSha !== reviewSha || sourceSha === reviewSha
    || value.activationAllowedByThisRecordAlone !== false) fail("PROMOTION_REQUEST_INVALID");
  validateObjectReference(value.stageCandidateReceipt, "PROMOTION_STAGE_REFERENCE_INVALID");
  validateObjectReference(value.verificationReceipt, "PROMOTION_VERIFICATION_REFERENCE_INVALID");
  requireExactKeys(value.evidence, TERRAFORM_EVIDENCE_KEYS, "PROMOTION_EVIDENCE_SET_INVALID");
  for (const key of TERRAFORM_EVIDENCE_KEYS) validateObjectReference(value.evidence[key], `PROMOTION_EVIDENCE_REFERENCE_INVALID:${key}`);
  validateEvidenceWorkflowProvenance(value.workflow, reviewSha, "PROMOTION_REQUEST_WORKFLOW");
  validateReleaseAuthorization(value.authorization, "PROMOTION_REQUEST_AUTHORIZATION_INVALID");
  return value;
}

function releaseAuthorizationProjection(reviewer) {
  return Object.freeze(Object.fromEntries(RELEASE_AUTHORIZATION_FIELDS.map((key) => [key, reviewer?.[key]])));
}

function workerEvidenceProjection(key, sourceSha, reviewSha, inputs, evidenceReferences) {
  const projection = {
    schemaVersion: "azylgo.private-ai.worker-evidence-projection.v1",
    key,
    sourceSha,
    reviewSha,
    inputs: inputs.map((input) => ({
      terraformEvidenceKey: input,
      object: evidenceReferences[input].object,
      rawSha256: evidenceReferences[input].sha256,
    })),
  };
  return Object.freeze({ projection, sha256: canonicalSha256(projection) });
}

function expectedProductionProfile(candidateProfile) {
  return {
    ...structuredClone(candidateProfile),
    status: "release-approved",
    activation: { allowed: true, blockers: [] },
  };
}

function expectedProductionBoundary(manifest, compatibilityDigest, governanceBinding) {
  return {
    schemaVersion: 1,
    sourceManifest: "../../private-ai/model-manifest.candidate.json",
    releaseMode: "inference-only",
    trainingAllowed: false,
    fineTuneReady: true,
    runtime: {
      jurisdiction: "eu",
      egress: "default-deny",
      state: "provisioned",
      computeCandidate: {
        platform: "gcp-cloud-run",
        region: "europe-west4",
        gpu: "nvidia-l4",
        maximumInstances: 1,
        containerConcurrency: 1,
        scaleToZero: true,
        compatibilityProof: "verified-runtime-evidence",
        compatibilityEvidenceSha256: compatibilityDigest,
      },
    },
    dataPolicy: {
      externalAiAllowed: false,
      realDossierEvaluationAllowed: true,
      privateAiApplicationProfile: PRIVATE_AI_APPLICATION_PROFILE,
      governanceApprovalSha256: governanceBinding.rawSha256,
      privacyPolicySha256: governanceBinding.privacyPolicy.rawSha256,
      syntheticEvaluationRequired: true,
    },
    models: manifest.models.map((model) => ({
      id: model.modelId,
      role: model.role,
      upstreamRevision: model.artifact.revision,
      artifactDigest: model.artifact.sha256,
    })),
    deploymentReady: true,
    blockingGates: [],
  };
}

function validateProductionProfile(profile) {
  if (profile?.schemaVersion !== "azylgo.private-ai.deployment-profile.v1"
    || profile.profileId !== "gcp-cloud-run-europe-west4-split-l4-v1"
    || profile.status !== "release-approved" || profile.region !== "europe-west4"
    || profile.activation?.allowed !== true || !Array.isArray(profile.activation?.blockers)
    || profile.activation.blockers.length !== 0 || profile.network?.publicInbound !== false
    || profile.network?.originHostname !== "private-ai-origin.azylgo.pl"
    || profile.network?.originHttpsPort !== 8443 || profile.network?.originTlsVerification !== "verify_full"
    || profile.storage?.plaintextPersistentStorageAllowed !== false) fail("PRODUCTION_PROFILE_INVALID");
}

function validateProductionBoundary(boundary, manifest) {
  if (boundary?.schemaVersion !== 1 || boundary.releaseMode !== "inference-only"
    || boundary.trainingAllowed !== false || boundary.runtime?.jurisdiction !== "eu"
    || boundary.runtime?.egress !== "default-deny" || boundary.runtime?.state !== "provisioned"
    || boundary.dataPolicy?.externalAiAllowed !== false || boundary.dataPolicy?.realDossierEvaluationAllowed !== true
    || boundary.dataPolicy?.privateAiApplicationProfile !== PRIVATE_AI_APPLICATION_PROFILE
    || !SHA256.test(boundary.dataPolicy?.governanceApprovalSha256 || "")
    || !SHA256.test(boundary.dataPolicy?.privacyPolicySha256 || "")
    || boundary.deploymentReady !== true || !Array.isArray(boundary.blockingGates) || boundary.blockingGates.length !== 0
    || !SHA256.test(boundary.runtime?.computeCandidate?.compatibilityEvidenceSha256 || "")
    || !Array.isArray(boundary.models) || boundary.models.length !== manifest.models.length) {
    fail("PRODUCTION_BOUNDARY_INVALID");
  }
}

export function materializePromotionArtifacts({
  request,
  requestReference,
  sourceSha,
  reviewSha,
  stageReceipt,
  stageReceiptReference,
  verificationReceipt,
  verificationReceiptReference,
  runtimeEvidenceReference,
  reviewedEvidence,
  reviewedEvidenceMeasurements,
  stagedManifest,
  candidateProfile,
}) {
  requireSourceSha(sourceSha);
  requireSourceSha(reviewSha, "REVIEW_SHA_INVALID");
  validatePromotionRequest(request, { sourceSha, reviewSha });
  validateReviewScopedReference(requestReference, {
    sourceSha,
    reviewSha,
    suffix: `${requestReference?.sha256}/promotion-request.json`,
    code: "PROMOTION_REQUEST_REFERENCE_INVALID",
  });
  if (requestReference.sha256 !== rawSha256(Buffer.from(canonicalJson(request) + "\n"))) {
    fail("PROMOTION_REQUEST_RAW_SHA256_MISMATCH");
  }
  validateStageCandidateReceipt(stageReceipt, {
    sourceSha,
    producerSha: stageReceipt?.workflow?.workflowSha,
    receiptReference: stageReceiptReference,
  });
  validateVerificationReceipt(verificationReceipt, {
    sourceSha,
    producerSha: verificationReceipt?.workflow?.workflowSha,
    reference: verificationReceiptReference,
  });
  if (canonicalJson(request.stageCandidateReceipt) !== canonicalJson(stageReceiptReference)
    || canonicalJson(request.verificationReceipt) !== canonicalJson(verificationReceiptReference)
    || canonicalJson(verificationReceipt.runtimeEvidence) !== canonicalJson(runtimeEvidenceReference)) {
    fail("PROMOTION_RECEIPT_CHAIN_INVALID");
  }
  let commonPhaseBProducerReference;
  let commonGateAProducerReference;
  let commonAuthorization;
  for (const key of TERRAFORM_EVIDENCE_KEYS) {
    if (!reviewedEvidence[key]) fail(`PROMOTION_EVIDENCE_MISSING:${key}`);
    validateReviewScopedReference(request.evidence[key], {
      sourceSha,
      reviewSha,
      suffix: `reviewed/${key}/${request.evidence[key].sha256}/reviewed-evidence.json`,
      code: `PROMOTION_EVIDENCE_REFERENCE_SCOPE_INVALID:${key}`,
    });
    const measurementReference = reviewedEvidenceMeasurements?.[key]?.reference;
    validateReviewScopedReference(measurementReference, {
      sourceSha,
      reviewSha,
      suffix: `measurements/${key}/${measurementReference?.sha256}/measurement.json`,
      code: `PROMOTION_MEASUREMENT_REFERENCE_SCOPE_INVALID:${key}`,
    });
    validateReviewedEvidenceRecord(reviewedEvidence[key], {
      key,
      sourceSha,
      reviewSha,
      phaseB: stageReceipt.phaseB,
      runtimeEvidence: runtimeEvidenceReference,
      verificationReceipt: verificationReceiptReference,
      stageCandidateReceipt: stageReceiptReference,
      jobContractReceipt: verificationReceipt.jobContractReceipt,
      phaseBProducerReceipt: reviewedEvidenceMeasurements?.[key]?.value?.sourceEvidence?.phaseBProducer,
      gateAProducerReceipt: reviewedEvidenceMeasurements?.[key]?.value?.sourceEvidence?.gateAProducer,
      measurement: reviewedEvidenceMeasurements?.[key]?.value,
      measurementReference: reviewedEvidenceMeasurements?.[key]?.reference,
    });
    const authorization = releaseAuthorizationProjection(reviewedEvidence[key].reviewer);
    validateReleaseAuthorization(authorization, `PROMOTION_AUTHORIZATION_INVALID:${key}`);
    if (commonAuthorization === undefined) commonAuthorization = authorization;
    else if (canonicalJson(commonAuthorization) !== canonicalJson(authorization)) {
      fail("PROMOTION_MIXED_RELEASE_AUTHORIZATIONS");
    }
    const phaseBProducerReference = reviewedEvidenceMeasurements?.[key]?.value?.sourceEvidence?.phaseBProducer;
    if (commonPhaseBProducerReference === undefined) commonPhaseBProducerReference = phaseBProducerReference;
    else if (canonicalJson(commonPhaseBProducerReference) !== canonicalJson(phaseBProducerReference)) {
      fail("PROMOTION_PHASE_B_PRODUCER_REFERENCE_MISMATCH");
    }
    const gateAProducerReference = reviewedEvidenceMeasurements?.[key]?.value?.sourceEvidence?.gateAProducer;
    if (commonGateAProducerReference === undefined) commonGateAProducerReference = gateAProducerReference;
    else if (canonicalJson(commonGateAProducerReference) !== canonicalJson(gateAProducerReference)) {
      fail("PROMOTION_GATE_A_PRODUCER_REFERENCE_MISMATCH");
    }
    if (request.evidence[key].sha256 !== rawSha256(Buffer.from(canonicalJson(reviewedEvidence[key]) + "\n"))) {
      fail(`PROMOTION_EVIDENCE_RAW_SHA256_MISMATCH:${key}`);
    }
  }
  if (canonicalJson(request.authorization) !== canonicalJson(commonAuthorization)) {
    fail("PROMOTION_REQUEST_AUTHORIZATION_MISMATCH");
  }
  const profileAuthorizationClaims = reviewedEvidence.profile_contract.claims;
  if (profileAuthorizationClaims.independentReviewCompleted
      !== request.authorization.independentReviewCompleted
    || profileAuthorizationClaims.ownerBreakGlassAuthorizationRecorded
      !== request.authorization.ownerBreakGlassAuthorizationRecorded) {
    fail("PROMOTION_REQUEST_AUTHORIZATION_CLAIMS_MISMATCH");
  }
  const terraformEvidence = Object.fromEntries(TERRAFORM_EVIDENCE_KEYS.map((key) => [key, request.evidence[key].sha256]));
  const workerProjections = {};
  const workerEvidence = {};
  for (const [key, inputs] of Object.entries(WORKER_EVIDENCE_INPUTS)) {
    const materialized = workerEvidenceProjection(key, sourceSha, reviewSha, inputs, request.evidence);
    workerProjections[key] = materialized.projection;
    workerEvidence[key] = materialized.sha256;
  }
  const manifest = structuredClone(stagedManifest);
  delete manifest.isolatedEvidence;
  manifest.status = "production-active";
  manifest.activation = { allowed: true, blockers: [], evidence: workerEvidence };
  manifest.deploymentProfile.evidenceDigest = terraformEvidence.runtime_compatibility;
  validateActiveManifest(manifest);
  const profile = expectedProductionProfile(candidateProfile);
  validateProductionProfile(profile);
  const governanceBinding = reviewedEvidenceMeasurements.dpia_approval.value.repositoryGovernance;
  const boundary = expectedProductionBoundary(manifest, terraformEvidence.runtime_compatibility, governanceBinding);
  validateProductionBoundary(boundary, manifest);
  const artifacts = {
    manifest: { value: manifest, canonicalSha256: canonicalSha256(manifest) },
    profile: { value: profile, canonicalSha256: canonicalSha256(profile) },
    boundary: { value: boundary, canonicalSha256: canonicalSha256(boundary) },
  };
  const plan = {
    schemaVersion: PROMOTION_ARTIFACT_PLAN_SCHEMA,
    status: "ready-for-production-artifact-commit",
    sourceSha,
    reviewSha,
    activationAllowedByThisRecordAlone: false,
    request: requestReference,
    stageCandidateReceipt: stageReceiptReference,
    verificationReceipt: verificationReceiptReference,
    runtimeEvidence: runtimeEvidenceReference,
    authorization: commonAuthorization,
    terraformEvidence,
    workerEvidence,
    workerEvidenceProjections: workerProjections,
    artifacts: {
      manifestCanonicalSha256: artifacts.manifest.canonicalSha256,
      profileCanonicalSha256: artifacts.profile.canonicalSha256,
      boundaryCanonicalSha256: artifacts.boundary.canonicalSha256,
    },
    targetPaths: {
      manifest: "private-ai/model-manifest.candidate.json",
      profile: "private-ai/infra/gcp-cloud-run/profile.release.json",
      boundary: "infra/cloudflare/private-ai-model-manifest.json",
    },
    requiredEvidence: {
      count: TERRAFORM_EVIDENCE_KEYS.length,
      keys: [...TERRAFORM_EVIDENCE_KEYS],
      allRecordsVerified: true,
      dpiaAndOperationsApproved: true,
      independentReviewCompleted: commonAuthorization.independentReviewCompleted,
      ownerBreakGlassAuthorizationRecorded: commonAuthorization.ownerBreakGlassAuthorizationRecorded,
    },
    contentFree: true,
  };
  validateContentFree(plan, "PROMOTION_ARTIFACT_PLAN_NOT_CONTENT_FREE");
  return Object.freeze({ ...artifacts, plan: Object.freeze(plan) });
}

export function materializePromotionBundle(args) {
  const promotionSha = requireSourceSha(args.promotionSha, "PROMOTION_SHA_INVALID");
  const reviewSha = requireSourceSha(args.reviewSha, "REVIEW_SHA_INVALID");
  if (promotionSha === args.sourceSha || promotionSha === reviewSha) fail("PROMOTION_COMMIT_CHAIN_INVALID");
  const materialized = materializePromotionArtifacts(args);
  const bundle = {
    schemaVersion: PROMOTION_BUNDLE_SCHEMA,
    status: "verified",
    sourceSha: args.sourceSha,
    reviewSha,
    promotionSha,
    activationAllowedByThisRecordAlone: false,
    artifactPlanSha256: canonicalSha256(materialized.plan),
    request: materialized.plan.request,
    stageCandidateReceipt: materialized.plan.stageCandidateReceipt,
    verificationReceipt: materialized.plan.verificationReceipt,
    runtimeEvidence: materialized.plan.runtimeEvidence,
    authorization: materialized.plan.authorization,
    terraformEvidence: materialized.plan.terraformEvidence,
    workerEvidence: materialized.plan.workerEvidence,
    workerEvidenceProjections: materialized.plan.workerEvidenceProjections,
    artifacts: materialized.plan.artifacts,
    contentFree: true,
  };
  validateContentFree(bundle, "PROMOTION_BUNDLE_NOT_CONTENT_FREE");
  return Object.freeze({
    manifest: materialized.manifest,
    profile: materialized.profile,
    boundary: materialized.boundary,
    plan: materialized.plan,
    bundle: Object.freeze(bundle),
  });
}

export function materializeStageProductionBundle({
  promotionBundle,
  preflightAttestation,
  preflightExecution,
  preflightManifestInput,
}) {
  requireExactKeys(preflightAttestation, ["object", "rawSha256", "canonicalSha256", "deploymentDigest"],
    "STAGE_PRODUCTION_PREFLIGHT_REFERENCE_SCHEMA_INVALID");
  validateObjectReference(preflightExecution, "STAGE_PRODUCTION_PREFLIGHT_EXECUTION_REFERENCE_INVALID");
  validateObjectReference(preflightManifestInput, "STAGE_PRODUCTION_PREFLIGHT_MANIFEST_REFERENCE_INVALID");
  if (promotionBundle?.schemaVersion !== PROMOTION_BUNDLE_SCHEMA || promotionBundle.status !== "verified"
    || promotionBundle.activationAllowedByThisRecordAlone !== false || promotionBundle.contentFree !== true
    || !SHA256.test(preflightAttestation.rawSha256 || "")
    || !SHA256.test(preflightAttestation.canonicalSha256 || "")
    || !SHA256.test(preflightAttestation.deploymentDigest || "")) {
    fail("STAGE_PRODUCTION_BUNDLE_INPUT_INVALID");
  }
  const result = {
    ...structuredClone(promotionBundle),
    schemaVersion: STAGE_PRODUCTION_BUNDLE_SCHEMA,
    basePromotionBundleCanonicalSha256: canonicalSha256(promotionBundle),
    preflightAttestation: structuredClone(preflightAttestation),
    preflightExecution: structuredClone(preflightExecution),
    preflightManifestInput: structuredClone(preflightManifestInput),
  };
  validateContentFree(result, "STAGE_PRODUCTION_BUNDLE_NOT_CONTENT_FREE");
  return Object.freeze(result);
}

function validateProductionObject(value, canonicalDigest, expectedPath, code) {
  requireExactKeys(value, ["object", "rawSha256", "canonicalSha256"], code);
  const parsed = parseQualifiedGcsObject(value.object, code);
  if (value.canonicalSha256 !== canonicalDigest || !SHA256.test(value.rawSha256 || "")
    || parsed.bucket !== RUNTIME_MANIFEST_BUCKET || parsed.name !== expectedPath) fail(code);
  return value;
}

export function validateStageProductionReceipt(value, {
  sourceSha,
  reviewSha,
  promotionSha,
  bundle,
  requestReference,
  stageReceiptReference,
  verificationReceiptReference,
  preflight,
} = {}) {
  requireExactKeys(value, [
    "schemaVersion", "status", "sourceSha", "reviewSha", "promotionSha", "activationAllowedByThisRecordAlone",
    "request", "stageCandidateReceipt", "verificationReceipt", "promotionBundle", "production",
    "workflow", "mutations", "contentFree",
  ], "STAGE_PRODUCTION_RECEIPT_SCHEMA_INVALID");
  if (value.schemaVersion !== STAGE_PRODUCTION_RECEIPT_SCHEMA || value.status !== "verified"
    || value.sourceSha !== sourceSha || value.reviewSha !== reviewSha || value.promotionSha !== promotionSha
    || new Set([sourceSha, reviewSha, promotionSha]).size !== 3
    || value.activationAllowedByThisRecordAlone !== false || value.contentFree !== true) {
    fail("STAGE_PRODUCTION_RECEIPT_INVALID");
  }
  for (const key of ["request", "stageCandidateReceipt", "verificationReceipt", "promotionBundle"]) {
    validateObjectReference(value[key], "STAGE_PRODUCTION_REFERENCE_INVALID");
  }
  if (canonicalJson(value.request) !== canonicalJson(requestReference)
    || canonicalJson(value.stageCandidateReceipt) !== canonicalJson(stageReceiptReference)
    || canonicalJson(value.verificationReceipt) !== canonicalJson(verificationReceiptReference)) {
    fail("STAGE_PRODUCTION_CHAIN_INVALID");
  }
  if (bundle.schemaVersion !== STAGE_PRODUCTION_BUNDLE_SCHEMA
    || bundle.sourceSha !== sourceSha || bundle.reviewSha !== reviewSha || bundle.promotionSha !== promotionSha
    || bundle.activationAllowedByThisRecordAlone !== false || bundle.contentFree !== true) {
    fail("STAGE_PRODUCTION_BUNDLE_COMMIT_CHAIN_INVALID");
  }
  const baseBundle = structuredClone(bundle);
  delete baseBundle.basePromotionBundleCanonicalSha256;
  delete baseBundle.preflightAttestation;
  delete baseBundle.preflightExecution;
  delete baseBundle.preflightManifestInput;
  baseBundle.schemaVersion = PROMOTION_BUNDLE_SCHEMA;
  if (bundle.basePromotionBundleCanonicalSha256 !== canonicalSha256(baseBundle)) {
    fail("STAGE_PRODUCTION_BASE_BUNDLE_DIGEST_INVALID");
  }
  const prefix = `runtime-candidates/${sourceSha}/reviews/${reviewSha}/promotions/${promotionSha}`;
  const bundleDigest = canonicalSha256(bundle);
  const parsedBundleObject = parseQualifiedGcsObject(value.promotionBundle.object,
    "STAGE_PRODUCTION_BUNDLE_REFERENCE_INVALID");
  if (value.promotionBundle.sha256 !== rawSha256(Buffer.from(`${canonicalJson(bundle)}\n`))
    || parsedBundleObject.bucket !== RUNTIME_MANIFEST_BUCKET
    || parsedBundleObject.name !== `${prefix}/${bundleDigest}/promotion-bundle.json`) {
    fail("STAGE_PRODUCTION_BUNDLE_REFERENCE_INVALID");
  }
  requireExactKeys(value.production, [
    "manifest", "profile", "boundary", "preflightAttestation", "preflightExecution", "preflightManifestInput",
  ],
    "STAGE_PRODUCTION_OBJECTS_SCHEMA_INVALID");
  validateProductionObject(value.production.manifest, bundle.artifacts.manifestCanonicalSha256,
    `${prefix}/${bundle.artifacts.manifestCanonicalSha256}/model-manifest.production.json`,
    "STAGE_PRODUCTION_MANIFEST_INVALID");
  validateProductionObject(value.production.profile, bundle.artifacts.profileCanonicalSha256,
    `${prefix}/${bundle.artifacts.profileCanonicalSha256}/profile.release.json`,
    "STAGE_PRODUCTION_PROFILE_INVALID");
  validateProductionObject(value.production.boundary, bundle.artifacts.boundaryCanonicalSha256,
    `${prefix}/${bundle.artifacts.boundaryCanonicalSha256}/private-ai-model-manifest.json`,
    "STAGE_PRODUCTION_BOUNDARY_INVALID");
  validateProductionPreflightArtifact(value.production.preflightAttestation, {
    attestation: preflight,
    imageSourceSha: sourceSha,
    producerSha: reviewSha,
    promotionSha,
  });
  if (canonicalJson(value.production.preflightAttestation) !== canonicalJson(bundle.preflightAttestation)) {
    fail("STAGE_PRODUCTION_PREFLIGHT_BUNDLE_MISMATCH");
  }
  for (const key of ["preflightExecution", "preflightManifestInput"]) {
    validateObjectReference(value.production[key], "STAGE_PRODUCTION_PREFLIGHT_SOURCE_REFERENCE_INVALID");
    if (canonicalJson(value.production[key]) !== canonicalJson(bundle[key])) {
      fail("STAGE_PRODUCTION_PREFLIGHT_SOURCE_BUNDLE_MISMATCH");
    }
  }
  validateWorkflowBinding(value.workflow, promotionSha);
  requireExactKeys(value.mutations, [
    "createOrVerifyExactExisting", "objectsCreatedOrVerified", "readbackVerified",
    "oneShotPreflightExecutions", "preflightJobScrubbed",
  ],
    "STAGE_PRODUCTION_MUTATION_SCHEMA_INVALID");
  if (value.mutations.createOrVerifyExactExisting !== true || value.mutations.objectsCreatedOrVerified !== 7
    || value.mutations.readbackVerified !== true || value.mutations.oneShotPreflightExecutions !== 1
    || value.mutations.preflightJobScrubbed !== true) fail("STAGE_PRODUCTION_MUTATION_INVALID");
  validateContentFree(value, "STAGE_PRODUCTION_RECEIPT_NOT_CONTENT_FREE");
  return value;
}

export function parseRawBoundJsonEvidence(bytes, expectedRawSha256, code) {
  requireSha(expectedRawSha256, `${code}_SHA256_INVALID`);
  if (rawSha256(bytes) !== expectedRawSha256) fail(`${code}_RAW_SHA256_MISMATCH`);
  return parseJsonBytes(bytes, `${code}_JSON_INVALID`);
}

export function parseCanonicalEvidence(bytes, expectedRawSha256, code) {
  const value = parseRawBoundJsonEvidence(bytes, expectedRawSha256, code);
  requireCanonicalBytes(value, bytes, `${code}_BYTES_NOT_CANONICAL`);
  return value;
}

export function parseCompactJsonEvidence(bytes, expectedRawSha256, code) {
  const value = parseRawBoundJsonEvidence(bytes, expectedRawSha256, code);
  const expected = Buffer.from(`${JSON.stringify(value)}\n`);
  if (!Buffer.from(bytes).equals(expected)) fail(`${code}_BYTES_NOT_COMPACT_JSON`);
  return value;
}

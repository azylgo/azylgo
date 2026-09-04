import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  canonicalJson,
  DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY,
  generateDistributedPreflight,
  uploadEvidenceCreateOnly,
} from "../private-ai/release/cloud-run-images/generate-distributed-preflight.mjs";
import {
  IN_TOTO_PAYLOAD_TYPE,
  IN_TOTO_STATEMENT_TYPE,
  SBOM_REFERENCE_PREDICATE_TYPE,
  SIGSTORE_BUNDLE_MEDIA_TYPE,
  createSbomReferencePredicate,
  sha256Hex,
  validatePhaseABuildSet,
  validatePhaseAIndexHeader,
  verifyPhaseAEvidence,
} from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";
import {
  HARMONY_VOCAB,
  HARMONY_VOCAB_TRANSPORT_SHA256,
  assertExactDistributedPreflightContainer,
  assertJobPolicy,
  describeOptionalObject,
  downloadHarmonyVocabTransport,
  jobShape,
  materializeHarmonyVocabTransport,
  phaseBRunMode,
} from "../private-ai/release/cloud-run-images/run-phase-b-release.mjs";

const repository = resolve(import.meta.dirname, "..");
const releaseDirectory = join(repository, "private-ai", "release", "cloud-run-images");
const specPath = join(releaseDirectory, "image-release-spec.json");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const hex = (character) => character.repeat(64);

// Phase B consumed this immutable v1 approval. Keep the test-owned snapshot
// separate from the mutable repository governance record, which advances at S1.
const phaseBGovernanceApprovalV1 = () => ({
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
    purposes: [
      "document-ocr-and-layout-reconstruction",
      "user-requested-document-translation",
      "cross-language-dossier-retrieval",
      "grounded-fact-and-conflict-extraction",
      "human-reviewed-grounded-draft-assistance",
    ],
    dataSubjects: [
      "applicants-and-family-members",
      "authorized-professionals-and-staff",
      "persons-mentioned-in-user-provided-case-material",
    ],
    dataCategories: [
      "identity-and-contact-data",
      "immigration-and-asylum-case-data",
      "official-documents-and-correspondence",
      "special-category-data-that-may-appear-in-legal-claims",
      "pseudonymous-security-and-audit-metadata",
    ],
    legalBasisRecordedInProductNotice: [
      "GDPR-Article-6-1-b-requested-service",
      "GDPR-Article-6-1-f-security-and-integrity",
      "GDPR-Article-9-2-f-legal-claims-where-applicable",
    ],
    automatedLegalDecisionMaking: false,
    modelTrainingFromDossierContent: false,
    externalHostedAiReceivesDossierContent: false,
    realDossierEvaluationAllowed: false,
    humanConfirmationRequiredForConsequentialOutput: true,
    transparencyReferences: [
      "app/content/privacy-policy-fixed.ts",
      "docs/architecture/private-ai.md",
    ],
  },
  necessityAndProportionality: {
    necessity: "The five fixed model roles automate bounded preparation work that users otherwise perform manually while preserving originals and source anchors.",
    proportionality: "Only an explicitly requested dossier operation reaches the private plane; inputs are sealed in transit, plaintext is memory-backed, outputs remain suggestions, and no public or hosted-model fallback exists.",
    lessIntrusiveAlternatives: [
      "manual-document-grouping-remains-available",
      "manual-correction-and-review-remain-available",
      "private-ai-unavailability-fails-closed",
      "user-can-request-deletion-subject-to-legal-hold",
    ],
  },
  mandatoryControls: {
    dataBoundary: [
      "eu-only-storage-and-compute",
      "no-public-runtime-inbound",
      "workers-vpc-verify-full-tls",
      "deny-default-general-egress",
      "no-hosted-ai-provider-binding-on-content-workers",
    ],
    contentHandling: [
      "sealed-ciphertext-at-cloudflare-boundary",
      "bounded-memory-backed-plaintext-scratch",
      "plaintext-removed-on-acknowledgement-ttl-or-restart",
      "persistent-runtime-metadata-contains-no-dossier-body",
      "logs-and-metrics-contain-no-document-text-prompt-or-result-body",
    ],
    integrity: [
      "exact-upstream-revisions-and-full-artifact-lock-digests",
      "immutable-digest-pinned-signed-images",
      "hmac-timestamp-attempt-and-replay-validation",
      "gcs-generation-precondition-cas",
      "source-anchored-output-and-human-review",
    ],
    access: [
      "least-privilege-service-identities",
      "exact-email-cloudflare-access-for-staff",
      "purpose-bound-jit-dossier-access",
      "four-eyes-for-destructive-administration",
      "audit-on-sensitive-read-and-mutation",
    ],
    retentionAndPurge: [
      "runtime-current-metadata-maximum-30-days",
      "runtime-noncurrent-generations-maximum-1-day",
      "runtime-soft-delete-7-days",
      "dossier-deletion-executor-with-identity-verification-and-legal-hold",
      "audit-archive-accepts-only-pseudonymous-metadata-never-dossier-content",
    ],
  },
  riskAssessment: [
    {
      id: "R1-data-exfiltration",
      inherentRisk: "critical",
      controls: ["private-network-only", "deny-default-egress", "sealed-transport", "no-hosted-ai-fallback"],
      residualRisk: "low",
      accepted: true,
    },
    {
      id: "R2-inaccurate-or-invented-output",
      inherentRisk: "high",
      controls: ["grounded-citations", "unsupported-claim-gate", "human-confirmation", "original-preservation"],
      residualRisk: "medium",
      accepted: true,
    },
    {
      id: "R3-cross-dossier-access",
      inherentRisk: "critical",
      controls: ["opaque-job-identifiers", "authority-checks", "purpose-bound-jit", "cas-idempotency", "audit"],
      residualRisk: "low",
      accepted: true,
    },
    {
      id: "R4-sensitive-data-retained-too-long",
      inherentRisk: "high",
      controls: ["tmpfs-scratch", "bounded-runtime-metadata", "deletion-workflow", "legal-hold-state", "no-content-audit-archive"],
      residualRisk: "medium",
      accepted: true,
    },
    {
      id: "R5-model-or-image-supply-chain-substitution",
      inherentRisk: "high",
      controls: ["full-file-lock", "pinned-revision", "pinned-image-digest", "sbom", "keyless-signature-verification"],
      residualRisk: "low",
      accepted: true,
    },
    {
      id: "R6-service-unavailability-or-cost-runaway",
      inherentRisk: "medium",
      controls: ["bounded-retry", "scale-to-zero-model-services", "maximum-one-l4", "single-always-on-connector", "fail-closed-manual-fallback"],
      residualRisk: "low",
      accepted: true,
    },
  ],
  operations: {
    onCallOwner: "AzylGo production owner",
    privacyIncidentOwner: "AzylGo data controller",
    costOwner: "AzylGo production owner",
    costDecision: "approved-for-one-l4-max-one-and-one-always-on-private-connector",
    incidentResponse: [
      "disable-private-ai-worker-capability",
      "set-manifest-candidate-disabled-and-stop-new-jobs",
      "preserve-content-free-evidence-and-rotate-affected-credentials",
      "assess-notification-obligations-and-record-the-decision",
      "restore-only-after-root-cause-and-recovery-gates-pass",
    ],
    keyRotation: [
      "tunnel-hmac-secret-version",
      "internal-model-token-version",
      "input-wrap-key-version",
      "loopback-tls-key-and-certificate-version",
      "kms-key-version-per-provider-policy-or-incident",
    ],
    rollback: [
      "disable-routing-before-runtime-rollback",
      "roll-workers-and-cloud-run-to-recorded-immutable-versions",
      "never-delete-protected-state-certificates-secrets-or-kms-keys-during-service-rollback",
      "re-run-capability-no-egress-replay-cas-and-recovery-evidence-before-reenable",
    ],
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
    reason: "The private inference-only design materially reduces exposure compared with hosted AI, retains human control, and remains fail-closed until every named activation condition has evidence.",
    reassessmentTriggers: [
      "training-or-fine-tuning-enablement",
      "new-model-or-new-processing-purpose",
      "non-eu-processing-or-new-subprocessor",
      "material-security-or-privacy-incident",
      "removal-of-human-confirmation",
      "change-to-retention-or-audit-content",
    ],
  },
});

async function json(path) { return JSON.parse(await readFile(path, "utf8")); }

test("release spec declares exactly nine deployable images and stays fail-closed", async () => {
  const spec = await json(specPath);
  assert.equal(spec.schemaVersion, "azylgo.private-ai.cloud-run-image-release-spec.v3");
  assert.equal(spec.status, "candidate-disabled");
  assert.equal(spec.repository, "azylgo/azylgo");
  assert.equal(spec.ref, "refs/heads/main");
  assert.equal(spec.region, "europe-west4");
  assert.equal(spec.cloudRunProfileId, "gcp-cloud-run-europe-west4-split-l4-v1");
  assert.deepEqual(Object.keys(spec.images).sort(), [
    "boundary_proxy", "cloudflared", "gateway_runtime", "gpu_supervisor", "model_proxy",
    "ocr", "retrieval", "secret_bootstrap", "translation",
  ]);
  assert.deepEqual(Object.keys(spec.buildDependencies).sort(), ["distributed_preflight", "specialist_runtime_base"]);
  for (const base of Object.values(spec.baseImages)) assert.match(base.reference, /@sha256:[a-f0-9]{64}$/);
  assert.equal(spec.specialistRuntime.actualRuntimeVersions, null);
  assert.equal(spec.specialistRuntime.requirementsLock,
    "private-ai/release/cloud-run-images/specialist-runtime.requirements.lock");
  assert.match(spec.specialistRuntime.requirementsLockSha256, /^[a-f0-9]{64}$/);
  assert.equal(spec.specialistRuntime.requiredDirectPackages.paddlex, "3.7.2");
  assert.equal(spec.specialistRuntime.requiredDirectPackages.torch, "2.13.0+cpu");
  assert.equal(spec.images.ocr.runtimeVersions.paddlex, "3.7.2");
  assert.equal(spec.buildDependencies.specialist_runtime_base.runtimeVersions.torch, "2.13.0+cpu");
  assert.equal(spec.images.translation.runtimeVersions.torch, "2.13.0+cpu");
  assert.equal(spec.images.retrieval.runtimeVersions.torch, "2.13.0+cpu");
  assert.equal(spec.activation.blockers.includes("SPECIALIST_TRANSITIVE_WHEEL_LOCK_NOT_RECORDED"), false);
  assert.equal(spec.activation.allowed, false);
  assert.ok(spec.activation.blockers.includes("IMMUTABLE_IMAGE_BUILD_NOT_EXECUTED"));
  assert.ok(spec.activation.blockers.includes("PRODUCTION_GPU_PROOF_NOT_EXECUTED"));
  assert.ok(spec.activation.blockers.includes("DISTRIBUTED_PREFLIGHT_NOT_EXECUTED"));
  assert.equal(spec.activation.blockers.includes("BUILDKIT_IMAGE_DIGEST_NOT_RECORDED"), false);
  assert.equal(spec.toolchain.buildkit.reference,
    `moby/buildkit:v0.20.0@sha256:${"a0d92faca92274d3d5326ce911b9ec7bb89e4ce86596de38c836777353f35049"}`);
  assert.equal(spec.twoPhaseRelease.phaseA.managedCloudBuildCount, 1);
  assert.equal(spec.twoPhaseRelease.phaseA.automaticRetryCount, 0);
  assert.equal(spec.twoPhaseRelease.phaseA.postBuildEvidenceRequired, false);
  assert.equal(spec.twoPhaseRelease.phaseA.evidenceSchemaVersion, "azylgo.private-ai.cloud-run-phase-a-evidence.v2");
  assert.deepEqual(spec.evidenceExpectations.sbom, {
    format: "spdx-json",
    mediaType: "application/spdx+json",
    digest: "sha256",
    storage: "phase-a-generation-qualified-gcs",
    attestationMode: "content-addressed-reference",
    predicateSchemaVersion: "azylgo.private-ai.sbom-reference.v1",
    predicateType: "https://azylgo.pl/schemas/private-ai/sbom-reference.v1.json",
    transparencyLog: "required",
  });
  assert.equal(spec.twoPhaseRelease.phaseB.managedCloudBuildCount, 0);
  assert.equal(spec.twoPhaseRelease.phaseB.automaticRetryCount, 0);
  assert.equal(spec.twoPhaseRelease.phaseB.candidatePromotionAllowed, false);
  assert.equal(spec.bootstrap.cosignKmsKeyVersion,
    "gcpkms://projects/azylgo-private-ai-20260831/locations/europe-west4/keyRings/azylgo-private-ai-eu/cryptoKeys/image-signing/cryptoKeyVersions/1");
  assert.equal(spec.bootstrap.cosignPublicKeySha256,
    "de3da7f7099b80adbb261585c9524cf8c9328c64e2b6bc722e9e96522868b033");
  assert.equal(spec.artifactStagingEvidence.recordSha256, "85017e4181ea04131aeefb22a62946e4cdfc3e09aefc16fc21cc608ee8a7d2fa");
  const [manifest, profile] = await Promise.all([
    json(join(repository, "private-ai", "model-manifest.candidate.json")),
    json(join(repository, "private-ai", "infra", "gcp-cloud-run", "profile.release.json")),
  ]);
  for (const [actual, expected] of [
    [manifest, DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY.manifest],
    [profile, DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY.profile],
  ]) {
    assert.equal(actual.schemaVersion, expected.schemaVersion);
    assert.equal(actual.status, expected.status);
    assert.equal(actual.activation.allowed, expected.activationAllowed);
    assert.deepEqual(actual.activation.blockers, [...expected.blockers]);
  }
});

test("specialist image downloads exact CPU wheels and installs only an offline wheelhouse", async () => {
  const dockerfile = await readFile(join(releaseDirectory, "specialist-runtime.Dockerfile"), "utf8");
  const nativeStageMarker = "FROM ${PYTHON_IMAGE} AS native-runtime";
  const finalStageMarker = "FROM native-runtime";
  const nativeStageOffset = dockerfile.indexOf(nativeStageMarker);
  const finalStageOffset = dockerfile.indexOf(finalStageMarker);
  assert.ok(nativeStageOffset > 0);
  assert.ok(finalStageOffset > nativeStageOffset);
  const wheelFetchStage = dockerfile.slice(0, nativeStageOffset);
  const nativeStage = dockerfile.slice(nativeStageOffset, finalStageOffset);
  const finalStage = dockerfile.slice(finalStageOffset);
  assert.match(wheelFetchStage,
    /^[ \t]*--find-links=https:\/\/download\.pytorch\.org\/whl\/cpu\/torch\/[ \t]+\\[ \t]*$/m);
  assert.equal((wheelFetchStage.match(/--find-links=/g) || []).length, 1);
  assert.match(wheelFetchStage, /^[ \t]*--dest[ \t]+\/wheelhouse[ \t]+\\[ \t]*$/m);
  assert.doesNotMatch(wheelFetchStage,
    /--destination\b|--(?:extra-)?index-url|download\.pytorch\.org\/whl\/(?:test|cu\d+)\//);
  assert.match(finalStage, /RUN --network=none python -m pip install/);
  assert.match(finalStage, /--no-index/);
  assert.match(finalStage, /--only-binary=:all:/);
  assert.match(finalStage, /--require-hashes/);
  assert.doesNotMatch(finalStage, /apt-get|curl|wget|pip download/);
  assert.match(nativeStage, /apt-get install -y --no-install-recommends/);
  assert.match(nativeStage, /libgl1=1\.6\.0-1/);
  assert.match(nativeStage, /libglib2\.0-0=2\.74\.6-2\+deb12u9/);
  assert.match(nativeStage, /libgomp1=12\.2\.0-14\+deb12u1/);
  assert.match(finalStage,
    /RUN --network=none python -c "from paddlex\.utils\.deps import require_extra; require_extra\('ocr'\); import cv2; from paddleocr import PaddleOCRVL"/);
});

test("offline plan binds ready Phase A and leaves Phase B blocked only on exact Phase-A evidence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-image-plan-"));
  try {
    const output = join(directory, "plan.json");
    const result = spawnSync(process.execPath, [
      join(releaseDirectory, "validate-image-release-spec.mjs"), "plan",
      "--spec", specPath, "--source-sha", "1".repeat(40),
      "--repository-root", repository, "--output", output,
    ], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const plan = await json(output);
    assert.equal(plan.status, "phase-a-ready");
    assert.equal(plan.mutationAllowed, false);
    assert.deepEqual(plan.phaseABlockers, []);
    assert.deepEqual(plan.phaseBBlockers, ["PHASE_A_EVIDENCE_INPUT_REQUIRED"]);
    assert.equal(Object.hasOwn(plan, "publishBlockers"), false);
    assert.deepEqual(plan.imageNames, Object.keys((await json(specPath)).images).sort());
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("workflow is main-only, keyless and separates one managed Phase-A build from no-build Phase B", async () => {
  const workflow = await readFile(join(repository, ".github", "workflows", "private-ai-cloud-run-images.yml"), "utf8");
  assert.match(workflow, /default: plan/);
  assert.match(workflow, /options: \[plan, phase-a, recover-phase-a, phase-b\]/);
  assert.match(workflow, /refs\/heads\/main/);
  assert.match(workflow, /azylgo\/azylgo/);
  assert.match(workflow, /confirm-source-sha/);
  assert.match(workflow, /confirm-spec-sha256/);
  assert.match(workflow, /confirm-phrase/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /workload_identity_provider/);
  assert.match(workflow, /Phase A - one managed build, sign and offline probe/);
  assert.match(workflow, /Phase B - one-shot GPU proof and distributed preflight/);
  assert.match(workflow, /phase_a_index_object/);
  assert.match(workflow, /verify-phase-a-evidence\.mjs/);
  assert.match(workflow, /run-phase-b-release\.mjs/);
  assert.match(workflow, /materialize-managed-cloud-build\.mjs/);
  assert.match(workflow, /gcloud builds submit/);
  const ownershipCheck = workflow.indexOf("Verify exact source-staging bucket ownership");
  const managedSubmit = workflow.indexOf("gcloud builds submit");
  assert.ok(ownershipCheck >= 0 && ownershipCheck < managedSubmit);
  assert.match(workflow, /gcloud storage buckets describe[\s\S]*--raw --format='value\(name,projectNumber\)'/);
  assert.match(workflow, /test "\$\{OBSERVED_PROJECT_NUMBER\}" = "\$\{EXPECTED_PROJECT_NUMBER\}"/);
  assert.match(workflow, /--gcs-source-staging-dir "\$\{CLOUD_BUILD_SOURCE_STAGING_DIR\}"/);
  assert.doesNotMatch(workflow, /gcloud storage buckets list/);
  assert.match(workflow, /--region "\$\{CLOUD_BUILD_REGION\}"/);
  assert.equal((workflow.match(/gcloud builds submit/g) || []).length, 1);
  assert.match(workflow, /gcloud builds submit[\s\S]*--async --format='value\(id\)'/);
  assert.match(workflow, /gcloud builds log "\$\{BUILD_ID\}" --stream[\s\S]*gcloud builds describe/);
  assert.doesNotMatch(workflow, /\b(for|while|until)\b[\s\S]{0,160}gcloud builds submit/);
  const phaseB = workflow.slice(workflow.indexOf("  phase_b:"));
  assert.doesNotMatch(phaseB, /gcloud builds submit|materialize-managed-cloud-build/);
  assert.match(phaseB, /git merge-base --is-ancestor "\$\{IMAGE_SOURCE_SHA\}" "\$\{GITHUB_SHA\}"/);
  assert.match(phaseB, /git archive --format=tar "\$\{IMAGE_SOURCE_SHA\}"/);
  assert.match(phaseB, /--source-sha "\$\{IMAGE_SOURCE_SHA\}"/);
  assert.match(phaseB, /--repository-root "\$\{IMAGE_SOURCE_ROOT\}"/);
  assert.match(phaseB, /phase-b\/\$\{IMAGE_SOURCE_SHA\}\/\$\{CONFIRMED_SPEC_SHA256\}/);
  assert.doesNotMatch(phaseB, /--source-sha "\$\{GITHUB_SHA\}"/);
  assert.doesNotMatch(workflow, /runs-on:\s*\[self-hosted/i);
  assert.doesNotMatch(workflow, /service_account_key|credentials_json|GCP_SA_KEY|client_secret/i);
  for (const match of workflow.matchAll(/uses:\s+([^\s#]+)/g)) assert.match(match[1], /@[a-f0-9]{40}$/);
});

async function fixture({ pythonCanonicalArtifactOrder = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-distributed-preflight-"));
  const models = join(directory, "models");
  const inputs = join(directory, "inputs");
  await mkdir(models, { recursive: true });
  await mkdir(inputs, { recursive: true });
  const spec = structuredClone(await json(specPath));
  Object.assign(spec.bootstrap, {
    artifactRegistryRepository: "private-ai-release",
    cosignPublicKeySha256: hex("a"),
    cloudBuildSubmitterServiceAccount: "image-submit@azylgo-private-ai-20260831.iam.gserviceaccount.com",
    cloudBuildServiceAccount: "image-build@azylgo-private-ai-20260831.iam.gserviceaccount.com",
  });
  spec.cloudBuildExecution.executorImage = `europe-west4-docker.pkg.dev/${spec.bootstrap.projectId}/private-ai-release/cloud-build-executor:1@sha256:${hex("b")}`;
  const manifestContract = DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY.manifest;
  const manifest = {
    schemaVersion: manifestContract.schemaVersion,
    status: manifestContract.status,
    activation: { allowed: manifestContract.activationAllowed, blockers: [...manifestContract.blockers] },
    models: [],
  };
  const bindings = [];
  for (let index = 0; index < spec.artifacts.length; index += 1) {
    const artifact = spec.artifacts[index];
    const relativeDirectory = `${artifact.artifactId}/root`;
    const root = join(models, artifact.artifactId, "root");
    await mkdir(root, { recursive: true });
    const artifactFiles = pythonCanonicalArtifactOrder && index === 0
      ? ["README.md", "config.json", "tokenizer.json", "tokenizer_config.json", "weights.bin"]
      : ["weights.bin"];
    const lockedFiles = [];
    for (const path of artifactFiles) {
      const bytes = Buffer.from(`artifact-${index}-${path}`, "utf8");
      await writeFile(join(root, path), bytes);
      lockedFiles.push({
        path, bytes: bytes.length, sha256: digest(bytes), sourceId: "source",
        upstream: { gitOid: "1".repeat(40), lfsSha256: null },
      });
    }
    const lock = {
      schemaVersion: "azylgo.private-ai.artifact-lock.v2",
      artifactId: artifact.artifactId,
      primary: { modelId: artifact.modelId, revision: artifact.revision, sourceId: "source" },
      sourceSpecSha256: spec.artifactStagingEvidence.sourceSpecSha256,
      sources: [],
      files: lockedFiles,
    };
    artifact.rootDigest = digest(canonicalJson(lock));
    artifact.objectPath = `synthetic/${artifact.artifactId}/${artifact.rootDigest}`;
    await writeFile(join(root, "artifact-lock.json"), canonicalJson(lock));
    bindings.push({
      artifactId: artifact.artifactId, directory: relativeDirectory, objectPath: artifact.objectPath,
      revision: artifact.revision, rootDigest: artifact.rootDigest,
    });
    manifest.models.push({ modelId: artifact.modelId, artifact: { revision: artifact.revision, sha256: artifact.rootDigest } });
  }
  const profileContract = DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY.profile;
  const profile = {
    schemaVersion: profileContract.schemaVersion,
    status: profileContract.status, profileId: spec.cloudRunProfileId, region: spec.region,
    activation: { allowed: profileContract.activationAllowed, blockers: [...profileContract.blockers] },
  };
  const record = (name, definition, marker) => {
    const manifestDigest = `sha256:${marker.repeat(64)}`;
    return {
      imageName: name,
      reference: `${spec.region}-docker.pkg.dev/${spec.bootstrap.projectId}/${spec.bootstrap.artifactRegistryRepository}/${definition.target}@${manifestDigest}`,
      manifestDigest,
      sbomSha256: hex("c"),
      sbomBytes: 1234,
      sbomFormat: "spdx-json",
      sbomReferencePredicateSha256: hex("a"),
      sbomAttestationPredicateType: "https://azylgo.pl/schemas/private-ai/sbom-reference.v1.json",
      sbomAttestationBundleSha256: hex("b"),
      signatureBundleSha256: hex("d"),
      provenanceSha256: hex("e"),
      signerPublicKeySha256: spec.bootstrap.cosignPublicKeySha256,
      runtimeVersions: Object.fromEntries(Object.entries(definition.runtimeVersions).map(([key, value]) => [key, value === "probe-after-build" ? "3.12.11" : value])),
      verified: true,
    };
  };
  const buildSet = {
    schemaVersion: "azylgo.private-ai.cloud-run-image-build-set.v3",
    repository: spec.repository, ref: spec.ref, sourceSha: "2".repeat(40), region: spec.region,
    profileId: spec.cloudRunProfileId,
    builderExecution: {
      schemaVersion: spec.cloudBuildExecution.schemaVersion,
      provider: "gcp-cloud-build",
      projectId: spec.cloudBuildExecution.projectId,
      region: spec.cloudBuildExecution.region,
      machineType: spec.cloudBuildExecution.machineType,
      diskSizeGb: spec.cloudBuildExecution.diskSizeGb,
      timeoutSeconds: spec.cloudBuildExecution.timeoutSeconds,
      queueTtlSeconds: spec.cloudBuildExecution.queueTtlSeconds,
      retryCount: spec.cloudBuildExecution.retryCount,
      executorImage: spec.cloudBuildExecution.executorImage,
      buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
      profileSha256: digest(canonicalJson({
        ...spec.cloudBuildExecution,
        buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
        submitterServiceAccount: spec.bootstrap.cloudBuildSubmitterServiceAccount,
      })),
      buildId: "11111111-1111-1111-1111-111111111111",
    },
    dependencies: {}, images: {}, specSha256: "",
  };
  let marker = 1;
  for (const [name, definition] of Object.entries(spec.buildDependencies)) {
    buildSet.dependencies[name] = record(name, definition, marker.toString(16)); marker += 1;
  }
  for (const [name, definition] of Object.entries(spec.images)) {
    buildSet.images[name] = record(name, definition, marker.toString(16)); marker += 1;
  }
  buildSet.specSha256 = digest(canonicalJson(spec));
  const gpu = {
    schemaVersion: "azylgo.private-ai.cloud-run-production-gpu-evidence.v1", status: "passed",
    profileId: spec.cloudRunProfileId, region: spec.region, artifactId: spec.artifacts[0].artifactId,
    artifactRootDigest: spec.artifacts[0].rootDigest, imageReference: buildSet.images.gpu_supervisor.reference,
    gpu: { model: "NVIDIA L4", count: 1, readinessDurationMs: 708128, inferenceDurationMs: 7571 },
    syntheticOutputDigest: `sha256:${hex("f")}`,
  };
  const network = {
    schemaVersion: "azylgo.private-ai.distributed-network-evidence.v1", status: "passed", region: spec.region,
    publicInbound: false, privateGoogleApiEgress: true, readOnlyModelBucket: true,
    generalInternetEgressDenied: true, networkPolicyDigest: hex("6"),
  };
  const governance = phaseBGovernanceApprovalV1();
  assert.equal(governance.schemaVersion, "azylgo.private-ai.dpia-operations-approval.v1");
  assert.equal(governance.recordId, "private-ai-production-approval-2026-09-01");
  const paths = {};
  for (const [name, value] of Object.entries({ spec, manifest, profile, buildSet, gpu, network, governance })) {
    paths[name] = join(inputs, `${name}.json`);
    await writeFile(paths[name], canonicalJson(value));
  }
  const request = {
    schemaVersion: "azylgo.private-ai.distributed-preflight-request.v3",
    releaseBinding: { sourceSha: buildSet.sourceSha, specSha256: buildSet.specSha256 },
    candidateEligibility: JSON.parse(canonicalJson(DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY)),
    phaseABinding: {
      evidenceIndexObject: "gs://release-evidence/phase-a-evidence.json#1",
      evidenceIndexSha256: hex("4"),
      buildSetObject: "gs://release-evidence/build-set.json#2",
      buildSetSha256: digest(canonicalJson(buildSet)),
    },
    phaseBEvidence: {
      gpu: { object: "gs://release-evidence/production-gpu-evidence.json#3", sha256: digest(canonicalJson(gpu)) },
      network: { object: "gs://release-evidence/distributed-network-evidence.json#4", sha256: digest(canonicalJson(network)) },
      governance: { object: "gs://release-evidence/governance-evidence.json#5", sha256: digest(canonicalJson(governance)) },
    },
    execution: {
      jobName: "private-ai-preflight", executionId: "execution-1", region: spec.region,
      serviceAccount: "preflight@azylgo-private-ai-20260831.iam.gserviceaccount.com",
      networkPolicyDigest: network.networkPolicyDigest,
    },
    inputs: {
      releaseSpec: paths.spec, manifest: paths.manifest, profile: paths.profile, buildSet: paths.buildSet,
      gpuEvidence: paths.gpu, networkEvidence: paths.network, governanceEvidence: paths.governance,
    },
    artifactMount: { bucket: spec.artifactStagingEvidence.bucket, access: "read-only", root: models, artifacts: bindings },
  };
  paths.request = join(inputs, "request.json");
  await writeFile(paths.request, canonicalJson(request));
  return { directory, paths, models, spec, buildSet, gpu, network, governance };
}

test("Phase-A index recursively binds exact registry targets, runtime versions and source/spec", async () => {
  const context = await fixture();
  try {
    const { spec, buildSet } = context;
    const sourceSha = buildSet.sourceSha;
    const specSha256 = buildSet.specSha256;
    const buildId = buildSet.builderExecution.buildId;
    const prefix = `gs://${spec.bootstrap.releaseEvidenceBucket}/${spec.twoPhaseRelease.phaseA.evidencePrefix}/${sourceSha}/${specSha256}/${buildId}`;
    const evidenceBytes = new Map();
    for (const [name, record] of [...Object.entries(buildSet.dependencies), ...Object.entries(buildSet.images)]) {
      const sbomRelativePath = `${name}/sbom.spdx.json`;
      const rawSbom = Buffer.from(canonicalJson({ SPDXID: "SPDXRef-DOCUMENT", name, spdxVersion: "SPDX-2.3" }) + "\n");
      record.sbomSha256 = sha256Hex(rawSbom);
      record.sbomBytes = rawSbom.length;
      const referenceValues = {
        imageName: name,
        reference: record.reference,
        manifestDigest: record.manifestDigest,
        repository: buildSet.repository,
        ref: buildSet.ref,
        sourceSha,
        specSha256,
        sbomRelativePath,
        sbomSha256: record.sbomSha256,
        sbomBytes: record.sbomBytes,
      };
      const predicate = createSbomReferencePredicate(referenceValues);
      const predicateBytes = Buffer.from(canonicalJson(predicate) + "\n");
      record.sbomReferencePredicateSha256 = sha256Hex(predicateBytes);
      const statement = {
        _type: IN_TOTO_STATEMENT_TYPE,
        subject: [{
          name: record.reference.slice(0, record.reference.lastIndexOf("@")),
          digest: { sha256: record.manifestDigest.slice("sha256:".length) },
        }],
        predicateType: SBOM_REFERENCE_PREDICATE_TYPE,
        predicate,
      };
      const bundle = {
        mediaType: SIGSTORE_BUNDLE_MEDIA_TYPE,
        dsseEnvelope: {
          payloadType: IN_TOTO_PAYLOAD_TYPE,
          payload: Buffer.from(canonicalJson(statement)).toString("base64"),
          signatures: [{ keyid: "", sig: "c2lnbmF0dXJl" }],
        },
        verificationMaterial: {
          tlogEntries: [{
            logIndex: "0",
            integratedTime: "0",
            logId: { keyId: "cmVrb3ItdjIta2V5" },
            kindVersion: { kind: "hashedrekord", version: "0.0.2" },
            canonicalizedBody: "cmVrb3ItdjItY2Fub25pY2FsLWJvZHk=",
            inclusionPromise: { signedEntryTimestamp: "c2lnbmVkLWVudHJ5LXRpbWVzdGFtcA==" },
          }],
        },
      };
      const bundleBytes = Buffer.from(canonicalJson(bundle) + "\n");
      record.sbomAttestationBundleSha256 = sha256Hex(bundleBytes);
      evidenceBytes.set(sbomRelativePath, rawSbom);
      evidenceBytes.set(`${name}/sbom-reference.json`, predicateBytes);
      evidenceBytes.set(`${name}/sbom-reference.bundle.json`, bundleBytes);
    }
    const buildSetBytes = Buffer.from(canonicalJson(buildSet));
    const objects = [
      { object: `${prefix}/build-set.json#1`, relativePath: "build-set.json", sha256: sha256Hex(buildSetBytes) },
      { object: `${prefix}/cloud-build-execution.json#2`, relativePath: "cloud-build-execution.json", sha256: hex("1") },
    ];
    let generation = 3;
    for (const [name, record] of [...Object.entries(buildSet.dependencies), ...Object.entries(buildSet.images)]) {
      for (const [file, sha256] of [
        ["sbom.spdx.json", record.sbomSha256],
        ["sbom-reference.json", record.sbomReferencePredicateSha256],
        ["sbom-reference.bundle.json", record.sbomAttestationBundleSha256],
        ["signature.bundle.json", record.signatureBundleSha256],
        ["slsa-provenance.json", record.provenanceSha256],
      ]) {
        objects.push({ object: `${prefix}/${name}/${file}#${generation}`, relativePath: `${name}/${file}`, sha256 });
        generation += 1;
      }
    }
    const index = {
      schemaVersion: spec.twoPhaseRelease.phaseA.evidenceSchemaVersion,
      status: "verified", phase: "A", activationAllowedByThisRecordAlone: false,
      postBuildEvidenceConsumed: false, repository: spec.repository, ref: spec.ref, region: spec.region,
      profileId: spec.cloudRunProfileId, buildId, executionProfileSha256: buildSet.builderExecution.profileSha256,
      sourceSha, specSha256,
      candidate: { manifestSha256: hex("3"), manifestStatus: "candidate-disabled", manifestActivationAllowed: false,
        profileSha256: hex("4"), profileStatus: "candidate-disabled", profileActivationAllowed: false },
      buildSet: objects[0], objects,
    };
    const indexBytes = Buffer.from(canonicalJson(index) + "\n");
    const expectedObject = `${prefix}/phase-a-evidence.json#4`;
    const values = { spec, index, indexBytes, expectedObject, expectedSha256: sha256Hex(indexBytes), sourceSha };
    const header = validatePhaseAIndexHeader(values);
    assert.equal(header.status, "header-verified");
    assert.equal(verifyPhaseAEvidence({ ...values, buildSetBytes, evidenceBytes }).status, "verified");

    const tagged = structuredClone(buildSet);
    tagged.images.gpu_supervisor.reference = tagged.images.gpu_supervisor.reference.replace("@sha256:", ":latest@sha256:");
    assert.throws(() => validatePhaseABuildSet({ spec, index, buildSet: tagged }), /PHASE_A_IMAGE_RECORD_INVALID/);
    const wrongTarget = structuredClone(buildSet);
    wrongTarget.images.gpu_supervisor.reference = wrongTarget.images.gpu_supervisor.reference.replace("/gpu-supervisor@", "/wrong-target@");
    assert.throws(() => validatePhaseABuildSet({ spec, index, buildSet: wrongTarget }), /PHASE_A_IMAGE_RECORD_INVALID/);
    const wrongRuntime = structuredClone(buildSet);
    wrongRuntime.images.gpu_supervisor.runtimeVersions.extra = "unexpected";
    assert.throws(() => validatePhaseABuildSet({ spec, index, buildSet: wrongRuntime }), /PHASE_A_IMAGE_RECORD_INVALID/);
    const legacyBuildSet = structuredClone(buildSet);
    legacyBuildSet.schemaVersion = "azylgo.private-ai.cloud-run-image-build-set.v2";
    assert.throws(() => validatePhaseABuildSet({ spec, index, buildSet: legacyBuildSet }), /PHASE_A_BUILD_SET_BINDING_INVALID/);
    const incompleteRecord = structuredClone(buildSet);
    delete incompleteRecord.images.gpu_supervisor.sbomAttestationBundleSha256;
    assert.throws(() => validatePhaseABuildSet({ spec, index, buildSet: incompleteRecord }), /PHASE_A_IMAGE_RECORD_INVALID/);
    assert.throws(() => validatePhaseAIndexHeader({ ...values, expectedObject: expectedObject.replace(/#4$/, "") }),
      /PHASE_A_INDEX_OBJECT_NOT_GENERATION_QUALIFIED/);
    assert.throws(() => verifyPhaseAEvidence({ ...values, buildSetBytes: Buffer.from("tampered") }),
      /PHASE_A_BUILD_SET_DIGEST_MISMATCH/);
    const tamperedEvidence = new Map(evidenceBytes);
    tamperedEvidence.set("gpu_supervisor/sbom.spdx.json", Buffer.from("tampered"));
    assert.throws(() => verifyPhaseAEvidence({ ...values, buildSetBytes, evidenceBytes: tamperedEvidence }),
      /PHASE_A_SBOM_CONTENT_INVALID/);
    const missingBundleIndex = structuredClone(index);
    missingBundleIndex.objects = missingBundleIndex.objects.filter(
      (item) => item.relativePath !== "gpu_supervisor/sbom-reference.bundle.json",
    );
    const missingBundleIndexBytes = Buffer.from(canonicalJson(missingBundleIndex) + "\n");
    assert.throws(() => verifyPhaseAEvidence({
      ...values,
      index: missingBundleIndex,
      indexBytes: missingBundleIndexBytes,
      expectedSha256: sha256Hex(missingBundleIndexBytes),
      buildSetBytes,
      evidenceBytes,
    }), /PHASE_A_INDEXED_ATTESTATION_MISSING:gpu_supervisor\/sbom-reference\.bundle\.json/);
  } finally {
    await rm(context.directory, { recursive: true, force: true });
  }
});

test("Phase B mounts self-verifying vLLM startup diagnostics, consumes GPU evidence once, and never rebuilds", async () => {
  const [runner, materializer, phaseAEntrypoint, diagnosticsLauncher, gpuPolicy] = await Promise.all([
    readFile(join(releaseDirectory, "run-phase-b-release.mjs"), "utf8"),
    readFile(join(releaseDirectory, "materialize-phase-b-release.mjs"), "utf8"),
    readFile(join(releaseDirectory, "run-managed-cloud-build-release.mjs"), "utf8"),
    readFile(join(releaseDirectory, "vllm-startup-diagnostics.py"), "utf8"),
    readFile(join(repository, "private-ai", "infra", "gcp-cloud-run", "gpu-proof-job.tf"), "utf8"),
  ]);
  assert.match(runner, /"--service-account"[\s\S]*?"--max-retries", "0", "--quiet",\s*\n\s*"--container", "gpu-proof"/);
  assert.doesNotMatch(runner, /"--container", "gpu-proof"[^\]]*"--quiet"/);
  assert.match(runner, /--remove-env-vars=\$\{dynamicEnvironmentKeys\.join\(","\)\}/);
  assert.match(runner, /--update-env-vars=\$\{environmentFlag\(gpuEnvironment\)\}/);
  assert.doesNotMatch(runner, /--set-env-vars/);
  assert.match(runner, /const runMode = phaseBRunMode\(phaseB\)/);
  assert.ok(runner.indexOf("describeOptionalObject(phaseB.gpuProof.evidenceObject)")
    < runner.indexOf("gpuJobMutationAttempted = true"));
  assert.match(runner, /GPU_EVIDENCE_ALREADY_EXISTS:resume_execution_id=\$\{existingIntent\.executionId\}/);
  const resumeBranchStart = runner.indexOf("if (runMode.resumed) {", runner.indexOf("let gpuBytes"));
  const freshBranchStart = runner.indexOf("\n  } else {", resumeBranchStart);
  assert.ok(resumeBranchStart > 0 && freshBranchStart > resumeBranchStart);
  const resumeBranch = runner.slice(resumeBranchStart, freshBranchStart);
  assert.match(resumeBranch, /"executions", "describe"/);
  assert.doesNotMatch(resumeBranch, /"jobs", "update"|"jobs", "execute"|GPU_JOB_SCRUB_FAILED/);
  assert.match(runner, /runtime-tools\/\$\{gpuLauncherSha256\}\/\$\{VLLM_STARTUP_DIAGNOSTICS_OBJECT_NAME\}/);
  assert.match(runner, /const gpuLauncherPath = resolve\(IMPLEMENTATION_DIRECTORY, "vllm-startup-diagnostics\.py"\)/);
  assert.doesNotMatch(runner, /resolve\(repositoryRoot, VLLM_STARTUP_DIAGNOSTICS\)/);
  assert.match(runner, /committedBytes\(process\.env\.GITHUB_SHA, VLLM_STARTUP_DIAGNOSTICS\)/);
  assert.match(runner, /if \(!gpuLauncherBytes\.equals\(committedGpuLauncherBytes\)\) fail\("PRODUCER_IMPLEMENTATION_WORKTREE_MISMATCH"\)/);
  assert.match(runner, /uploadGcsBytesCreateOnlyOrVerify\(\{ bytes: gpuLauncherBytes, object: gpuLauncherObject \}\)/);
  assert.match(runner, /vllm-startup-diagnostics\.py\.json/);
  assert.match(runner, /const harmonyVocabTransport = await downloadHarmonyVocabTransport\(\)/);
  assert.ok(runner.indexOf("await downloadHarmonyVocabTransport()") < runner.indexOf("gpuJobMutationAttempted = true"));
  assert.match(runner, /runtime-tools\/harmony\/\$\{HARMONY_VOCAB\.sha256\}\/\$\{HARMONY_VOCAB\.name\}\.json/);
  assert.doesNotMatch(runner, /AZYLGO_HARMONY_VOCAB_|AZYLGO_VLLM_STARTUP_DIAGNOSTICS_SHA256/);
  assert.match(runner, /const gpuEnvironment = phaseB\.gpuProof\.dynamicEnvironment/);
  assert.match(runner, /GPU_PROOF_ENVIRONMENT_POLICY_MISMATCH/);
  const dynamicKeys = (source, start, end) => [...source.slice(source.indexOf(start), source.indexOf(end))
    .matchAll(/"(AZYLGO_GPU_PROOF_[A-Z_]+)"/gu)].map((match) => match[1]);
  assert.deepEqual(
    dynamicKeys(runner, "const GPU_PROOF_DYNAMIC_ENVIRONMENT_KEYS", "function fail"),
    dynamicKeys(gpuPolicy, "production_gpu_proof_dynamic_env_keys", "production_gpu_proof_job_policy"),
  );
  assert.match(runner, /offlineHarmonyVocab:[\s\S]*?transportObject: harmonyVocabUpload\.object,[\s\S]*?transportSha256: HARMONY_VOCAB_TRANSPORT_SHA256/);
  assert.match(runner, /"--command=python3", `--args=\$\{gpuLauncherRuntimePath\},--one-shot-proof`/);
  assert.match(runner, /command: \["python3"\],[\s\S]*?args: \[gpuLauncherRuntimePath, "--one-shot-proof"\]/);
  assert.match(runner, /"--command=", "--args=--one-shot-proof"/);
  assert.match(runner, /let gpuJobMutationAttempted = false;\s*try \{[\s\S]*?gpuJobMutationAttempted = true;[\s\S]*?"execute"[\s\S]*?\} finally \{\s*if \(gpuJobMutationAttempted\) \{[\s\S]*?GPU_JOB_SCRUB_FAILED/);
  assert.match(runner, /startupDiagnosticsLauncher:[\s\S]*?object: gpuLauncherUpload\.object,[\s\S]*?sha256: gpuLauncherSha256/);
  assert.match(diagnosticsLauncher, /expected = path\.parent\.name/);
  assert.match(diagnosticsLauncher, /REQUEST_LOGGING_DISABLED_FLAG = "--disable-log-requests"/);
  assert.match(diagnosticsLauncher, /values\.count\(REQUEST_LOGGING_DISABLED_FLAG\) != 1/);
  assert.match(diagnosticsLauncher, /\(subprocess\.DEVNULL, subprocess\.DEVNULL\),\s*\(None, None\)/);
  assert.match(diagnosticsLauncher, /if \(stdout, stderr\) == \(subprocess\.DEVNULL, subprocess\.DEVNULL\):/);
  assert.match(diagnosticsLauncher, /kwargs\["stdout"\] = None/);
  assert.match(diagnosticsLauncher, /kwargs\["stderr"\] = None/);
  assert.match(diagnosticsLauncher, /"LOGNAME": "azylgo-runtime"/);
  assert.match(diagnosticsLauncher, /"USER": "azylgo-runtime"/);
  assert.match(diagnosticsLauncher, /"HOME": "\/tmp"/);
  assert.match(diagnosticsLauncher, /"TORCHINDUCTOR_CACHE_DIR": "\/tmp\/torchinductor"/);
  assert.match(diagnosticsLauncher, /"TRITON_CACHE_DIR": "\/tmp\/triton"/);
  assert.match(diagnosticsLauncher, /SIGNED_TIKTOKEN_ENCODINGS_DIRECTORY = Path\("\/opt\/azylgo\/tiktoken-encodings"\)/);
  assert.match(diagnosticsLauncher, /environment\.get\("TIKTOKEN_ENCODINGS_BASE"\) != str\(SIGNED_TIKTOKEN_ENCODINGS_DIRECTORY\)/);
  assert.match(diagnosticsLauncher, /VLLM_STARTUP_DIAGNOSTICS_TIKTOKEN_BASE_UNEXPECTED/);
  assert.doesNotMatch(diagnosticsLauncher, /"TIKTOKEN_ENCODINGS_BASE":/);
  assert.match(diagnosticsLauncher, /def prepare_harmony_vocab\(\) -> Path:/);
  assert.match(diagnosticsLauncher, /AZYLGO_GPU_PROOF_MANIFEST_PATH/);
  assert.match(diagnosticsLauncher, /AZYLGO_MANIFEST_PATH/);
  assert.match(diagnosticsLauncher, /hashlib\.sha256\(transport_bytes\)\.hexdigest\(\) != HARMONY_VOCAB_TRANSPORT_SHA256/);
  assert.match(diagnosticsLauncher, /base64\.b64decode\(record\["bytesBase64"\], validate=True\)/);
  assert.match(diagnosticsLauncher, /hashlib\.sha256\(vocab_bytes\)\.hexdigest\(\) != HARMONY_VOCAB_SHA256/);
  assert.match(diagnosticsLauncher, /prepare_harmony_vocab\(\)\s*\n\s*subprocess\.Popen = diagnostic_popen/);
  assert.match(diagnosticsLauncher, /"VLLM_LOGGING_LEVEL": "INFO"/);
  assert.match(diagnosticsLauncher, /AZYLGO_VLLM_CHILD_EXIT returnCode=\{return_code\}/);
  assert.match(diagnosticsLauncher, /return DiagnosedProcess\(_ORIGINAL_POPEN\(command, \*args, \*\*kwargs\)\)/);
  assert.match(diagnosticsLauncher, /actual = hashlib\.sha256\(path\.read_bytes\(\)\)\.hexdigest\(\)/);
  assert.doesNotMatch(diagnosticsLauncher, /shell\s*=\s*True/);
  assert.match(runner, /stagedGpuObject = gpuObject/);
  assert.match(runner, /gpuProof: \{ evidenceObject: stagedGpuObject/);
  assert.doesNotMatch(runner, /gpuProof: \{ evidenceObject: gpuObject/);
  assert.doesNotMatch(runner, /uploadCreateOnly\(gpuPath/);
  assert.match(runner, /expectedExecutionName: gpuExecutionName/);
  assert.doesNotMatch(runner, /cleanupVerified/);
  assert.match(runner, /GPU_JOB_SCRUB_FAILED/);
  assert.match(runner, /dynamicConfigurationScrubbed: true/);
  assert.match(runner, /committedBytes\(process\.env\.GITHUB_SHA, DISTRIBUTED_PREFLIGHT\)/);
  assert.match(runner, /runtime-tools\/\$\{process\.env\.GITHUB_SHA\}\/\$\{DISTRIBUTED_PREFLIGHT_OBJECT_NAME\}/);
  assert.match(runner, /const preflightCommand = \["\/bin\/sh"\]/);
  assert.match(runner, /`--command=\$\{preflightCommand\[0\]\}`/);
  assert.match(runner, /assertExactDistributedPreflightContainer\(JSON\.parse\(preflightJobAfter\)/);
  const preflightUpdateStart = runner.indexOf(
    'run("gcloud", ["run", "jobs", "update", phaseB.distributedPreflight.job',
  );
  const preflightUpdateEnd = runner.indexOf(
    '{ code: "PREFLIGHT_JOB_UPDATE_FAILED" }',
    preflightUpdateStart,
  );
  assert.ok(preflightUpdateStart >= 0 && preflightUpdateEnd > preflightUpdateStart);
  const preflightUpdate = runner.slice(preflightUpdateStart, preflightUpdateEnd);
  const orderedPreflightUpdateFlags = [
    '"--project"',
    '"--region"',
    '"--service-account"',
    '"--tasks"',
    '"--parallelism"',
    '"--max-retries"',
    '"--quiet"',
    '"--container"',
    '"--image"',
    '`--command=',
    '`--args=',
  ];
  let previousPreflightFlagIndex = -1;
  for (const flag of orderedPreflightUpdateFlags) {
    const flagIndex = preflightUpdate.indexOf(flag);
    assert.ok(flagIndex > previousPreflightFlagIndex, `${flag} must follow the preceding Cloud Run update flag`);
    previousPreflightFlagIndex = flagIndex;
  }
  assert.match(runner, /DISTRIBUTED_PREFLIGHT_DIGEST_EVAL/);
  assert.match(runner, /node -e .*DISTRIBUTED_PREFLIGHT_DIGEST_EVAL/);
  assert.doesNotMatch(runner, /--command=node/);
  assert.match(materializer, /\/release-inputs\/\$\{evidencePrefix\}\/model-manifest\.candidate\.json/);
  assert.match(materializer, /dynamicEnvironment/);
  assert.match(materializer, /staticEnvironment/);
  assert.doesNotMatch(runner, /gcloud["'], \["builds"|gcloud builds submit/);
  assert.doesNotMatch(runner, /gcloud["'], \["storage", "cp"[^\n]*--if-generation-match=0/u);
  assert.match(runner, /await uploadCreateOnly\(intentPath/u);
  assert.match(runner, /for \(const \[name, path\] of localInputs\) await uploadCreateOnly\(path/u);
  assert.match(runner, /await uploadCreateOnly\(requestPath/u);
  assert.match(runner, /const finalUpload = await uploadCreateOnly\(finalPath/u);
  assert.doesNotMatch(phaseAEntrypoint, /productionGpuEvidence|distributedNetworkEvidence|governanceEvidence|activeManifestObject/);
  assert.doesNotMatch(phaseAEntrypoint, /\["run", "jobs"/);
});

test("Phase B materializes the exact OpenAI Harmony vocabulary before GPU mutation", async () => {
  assert.deepEqual(HARMONY_VOCAB, {
    schemaVersion: "azylgo.private-ai.harmony-vocab-transport.v1",
    name: "o200k_base.tiktoken",
    sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
    sizeBytes: 3_613_922,
    sha256: "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d",
  });
  assert.equal(HARMONY_VOCAB_TRANSPORT_SHA256,
    "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f");
  const raw = Buffer.from("harmony-vocab-fixture\n");
  const descriptor = {
    schemaVersion: HARMONY_VOCAB.schemaVersion,
    name: "fixture.tiktoken",
    sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/fixture.tiktoken",
    sizeBytes: raw.byteLength,
    sha256: digest(raw),
  };
  const materialized = materializeHarmonyVocabTransport(raw, descriptor);
  assert.deepEqual(JSON.parse(materialized.bytes), {
    ...descriptor,
    bytesBase64: raw.toString("base64"),
  });
  assert.equal(materialized.sha256, digest(materialized.bytes));

  let request;
  const downloaded = await downloadHarmonyVocabTransport({
    descriptor,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        status: 200,
        ok: true,
        headers: { get: (name) => name === "content-length" ? String(raw.byteLength) : null },
        arrayBuffer: async () => raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
      };
    },
  });
  assert.equal(request.url, descriptor.sourceUrl);
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.redirect, "error");
  assert.deepEqual(downloaded.bytes, materialized.bytes);
  assert.throws(() => materializeHarmonyVocabTransport(Buffer.from("wrong"), descriptor), /HARMONY_VOCAB_SIZE_MISMATCH/);
  await assert.rejects(downloadHarmonyVocabTransport({
    descriptor,
    fetchImpl: async () => ({ status: 302, ok: false }),
  }), /HARMONY_VOCAB_DOWNLOAD_HTTP_302/);
});

test("vLLM launcher verifies transport evidence and preserves the signed offline Harmony vocabulary", () => {
  const python = process.env.AZYLGO_TEST_PYTHON || process.env.PYTHON
    || (process.platform === "win32" ? "python" : "python3");
  const result = spawnSync(python, [
    join(repository, "tests", "fixtures", "verify-vllm-harmony-offline.py"),
    join(releaseDirectory, "vllm-startup-diagnostics.py"),
  ], { encoding: "utf8", timeout: 30_000, windowsHide: true });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /AZYLGO_VLLM_STARTUP_DIAGNOSTICS enabled/);
});

test("Phase B parses the exact nested gcloud v1 Job JSON and rejects ambiguous or shallower shapes", async () => {
  const fixturePath = new URL("./fixtures/private-ai-cloud-run/gcloud-v1-gpu-job.json", import.meta.url);
  const bytes = await readFile(fixturePath, "utf8");
  const value = JSON.parse(bytes);
  const shape = jobShape(value, "gpu-proof");
  assert.equal(shape.name, "azylgo-private-ai-production-gpu-proof");
  assert.equal(shape.serviceAccount,
    "azylgo-ai-gpu-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com");
  assert.equal(shape.taskCount, 1);
  assert.equal(shape.parallelism, 1);
  assert.equal(shape.maxRetries, 0);
  assert.equal(shape.container.name, "gpu-proof");
  assert.equal(shape.container.resources.limits["nvidia.com/gpu"], "1");
  assert.doesNotThrow(() => assertJobPolicy({
    bytes,
    expectedJob: "azylgo-private-ai-production-gpu-proof",
    expectedServiceAccount: "azylgo-ai-gpu-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com",
    expectedPolicySha256: "a".repeat(64),
    gpu: true,
  }));

  const shallower = structuredClone(value);
  shallower.spec.template.spec.containers = shallower.spec.template.spec.template.spec.containers;
  delete shallower.spec.template.spec.template;
  assert.throws(() => jobShape(shallower, "gpu-proof"), /CLOUD_RUN_JOB_SHAPE_UNSUPPORTED/u);

  const ambiguous = structuredClone(value);
  ambiguous.template = {
    taskCount: 1,
    parallelism: 1,
    template: structuredClone(value.spec.template.spec.template.spec),
  };
  assert.throws(() => jobShape(ambiguous, "gpu-proof"), /CLOUD_RUN_JOB_SHAPE_UNSUPPORTED/u);
});

test("Phase B resume mode is explicit and object discovery distinguishes absence from infrastructure failure", async () => {
  assert.deepEqual(phaseBRunMode(
    { executionId: "33703235263-1" },
    { GITHUB_RUN_ID: "33703235263", GITHUB_RUN_ATTEMPT: "1" },
  ), { currentExecutionId: "33703235263-1", resumed: false });
  assert.deepEqual(phaseBRunMode(
    { executionId: "33691020391-1" },
    { GITHUB_RUN_ID: "33703235263", GITHUB_RUN_ATTEMPT: "1" },
  ), { currentExecutionId: "33703235263-1", resumed: true });
  assert.throws(() => phaseBRunMode(
    { executionId: "33691020391-1" },
    { GITHUB_RUN_ID: "", GITHUB_RUN_ATTEMPT: "" },
  ), /PHASE_B_EXECUTION_ID_INVALID/u);

  const object = "gs://release-evidence/path/object.json";
  const metadataUrl = "https://storage.googleapis.com/storage/v1/b/release-evidence/o/path%2Fobject.json?fields=bucket%2Cname%2Cgeneration";
  const accessToken = "unit-test-access-token-with-valid-length";
  const accessTokenProvider = async () => accessToken;
  const calls = [];
  assert.equal(await describeOptionalObject(object, {
    accessTokenProvider,
    fetchImpl: async (url, request) => {
      calls.push({ url: url.href, request: { ...request, headers: { ...request.headers } } });
      return {
        status: 200,
        ok: true,
        url: url.href,
        json: async () => ({ bucket: "release-evidence", name: "path/object.json", generation: "42" }),
      };
    },
  }), `${object}#42`);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, metadataUrl);
  assert.equal(calls[0].request.method, "GET");
  assert.equal(calls[0].request.redirect, "error");
  assert.equal(calls[0].request.headers.Accept, "application/json");
  assert.equal(calls[0].request.headers.Authorization, `Bearer ${accessToken}`);
  assert.ok(calls[0].request.signal instanceof AbortSignal);

  assert.equal(await describeOptionalObject(object, {
    accessTokenProvider,
    fetchImpl: async (url) => ({ status: 404, ok: false, url: url.href }),
  }), null);
  await assert.rejects(() => describeOptionalObject(object, {
    accessTokenProvider,
    fetchImpl: async (url) => ({ status: 403, ok: false, url: url.href }),
  }), /OBJECT_DESCRIBE_HTTP_403/u);
  await assert.rejects(() => describeOptionalObject(object, {
    accessTokenProvider,
    fetchImpl: async (url) => ({
      status: 200,
      ok: true,
      url: url.href,
      json: async () => ({ bucket: "release-evidence", name: "other.json", generation: "42" }),
    }),
  }), /OBJECT_DESCRIPTION_INVALID/u);
  await assert.rejects(() => describeOptionalObject(object, {
    accessTokenProvider,
    fetchImpl: async (url) => ({
      status: 200,
      ok: true,
      url: url.href,
      json: async () => ({ bucket: "release-evidence", name: "path/object.json", generation: 42 }),
    }),
  }), /OBJECT_DESCRIPTION_INVALID/u);
  await assert.rejects(() => describeOptionalObject(object, {
    accessTokenProvider,
    fetchImpl: async () => ({ status: 404, ok: false, url: `${metadataUrl}-unrelated` }),
  }), /OBJECT_DESCRIBE_ENDPOINT_MISMATCH/u);
});

test("Phase B verifies the exact staged distributed-preflight launcher command", async () => {
  const fixturePath = new URL("./fixtures/private-ai-cloud-run/gcloud-v1-gpu-job.json", import.meta.url);
  const value = JSON.parse(await readFile(fixturePath, "utf8"));
  value.metadata.name = "azylgo-private-ai-distributed-preflight";
  const container = value.spec.template.spec.template.spec.containers[0];
  container.name = "distributed-preflight";
  container.image = `europe-west4-docker.pkg.dev/project/repository/distributed-preflight@sha256:${hex("a")}`;
  container.command = ["/bin/sh"];
  container.args = ["-c", "verified wrapper", "--", "mounted.json"];
  assert.doesNotThrow(() => assertExactDistributedPreflightContainer(value, {
    image: container.image,
    command: ["/bin/sh"],
    args: ["-c", "verified wrapper", "--", "mounted.json"],
  }));
  assert.throws(() => assertExactDistributedPreflightContainer(value, {
    image: container.image,
    command: ["/bin/sh"],
    args: ["-c", "different wrapper", "--", "mounted.json"],
  }), /PREFLIGHT_JOB_CONTAINER_IMAGE_OR_ARGS_NOT_EXACT/u);
});

test("distributed preflight uses workload identity and a create-only GCS generation precondition", async () => {
  const calls = [];
  const result = await uploadEvidenceCreateOnly({
    object: "gs://release-evidence/private-ai-release/phase-b/result.json",
    bytes: Buffer.from("{}\n"),
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, init });
      if (String(url).startsWith("http://metadata.google.internal/")) {
        return { ok: true, json: async () => ({ access_token: "x".repeat(40) }) };
      }
      return { ok: true, json: async () => ({ generation: "42" }) };
    },
  });
  assert.equal(result.object, "gs://release-evidence/private-ai-release/phase-b/result.json#42");
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /ifGenerationMatch=0/);
  assert.equal(calls[1].init.method, "POST");
  await assert.rejects(uploadEvidenceCreateOnly({
    object: "gs://release-evidence/private-ai-release/phase-b/result.json",
    bytes: Buffer.from("{}"),
    fetchImpl: async (url) => String(url).startsWith("http://metadata.google.internal/")
      ? { ok: true, json: async () => ({ access_token: "x".repeat(40) }) }
      : { ok: false, status: 412 },
  }), /OUTPUT_GCS_OBJECT_ALREADY_EXISTS/);
});

test("one-shot preflight binds content-free artifacts, images, runtime versions, GPU and network evidence", async () => {
  const context = await fixture();
  try {
    const output = join(context.directory, "attestation.json");
    const attestation = await generateDistributedPreflight({ requestPath: context.paths.request, outputPath: output });
    assert.equal(attestation.status, "verified");
    assert.equal(attestation.activationAllowedByThisRecordAlone, false);
    assert.equal(attestation.candidateState.manifest.status, "candidate-disabled");
    assert.equal(attestation.candidateState.manifest.activationAllowed, false);
    assert.deepEqual(attestation.candidateState.manifest.blockers, [
      "signed-runtime-artifacts", "synthetic-multilingual-eval-evidence", "no-egress-and-recovery-evidence",
    ]);
    assert.equal(attestation.candidateState.profile.status, "candidate-disabled");
    assert.equal(attestation.candidateState.profile.activationAllowed, false);
    assert.equal(attestation.artifacts.length, 4);
    assert.equal(attestation.images.length, 9);
    assert.equal(attestation.buildDependencies.length, 2);
    assert.equal(attestation.execution.modelBucketAccess, "read-only");
    assert.equal(attestation.execution.generalInternetEgressDenied, true);
    assert.doesNotMatch(await readFile(output, "utf8"), /prompt|documentText|responseBody|bytesBase64/i);
    const manifest = await json(context.paths.manifest);
    manifest.activation.blockers = [...manifest.activation.blockers, "unexpected-blocker"];
    await writeFile(context.paths.manifest, canonicalJson(manifest));
    await assert.rejects(
      generateDistributedPreflight({ requestPath: context.paths.request, outputPath: join(context.directory, "wrong-candidate.json") }),
      /CANDIDATE_MANIFEST_CONTRACT_MISMATCH/,
    );
    manifest.activation.blockers.pop();
    await writeFile(context.paths.manifest, canonicalJson(manifest));
    const profile = await json(context.paths.profile);
    const originalProfile = structuredClone(profile);
    profile.status = "release-approved";
    profile.activation = { allowed: true, blockers: [] };
    await writeFile(context.paths.profile, canonicalJson(profile));
    await assert.rejects(
      generateDistributedPreflight({ requestPath: context.paths.request, outputPath: join(context.directory, "promoted-profile.json") }),
      /CANDIDATE_PROFILE_CONTRACT_MISMATCH/,
    );
    await writeFile(context.paths.profile, canonicalJson(originalProfile));
    const governance = await json(context.paths.governance);
    governance.decision = "rejected";
    await writeFile(context.paths.governance, canonicalJson(governance));
    await assert.rejects(
      generateDistributedPreflight({ requestPath: context.paths.request, outputPath: join(context.directory, "rejected-governance.json") }),
      /RISK_OPERATIONS_APPROVAL_INVALID/,
    );
    governance.decision = "approved-with-mandatory-controls";
    await writeFile(context.paths.governance, canonicalJson(governance));
    const request = await json(context.paths.request);
    request.releaseBinding.sourceSha = "9".repeat(40);
    const wrongBindingPath = join(context.directory, "wrong-binding-request.json");
    await writeFile(wrongBindingPath, canonicalJson(request));
    await assert.rejects(
      generateDistributedPreflight({ requestPath: wrongBindingPath, outputPath: join(context.directory, "wrong-binding.json") }),
      /RELEASE_BINDING_MISMATCH/,
    );
    await writeFile(join(context.models, attestation.artifacts[0].artifactId, "root", "weights.bin"), "tampered");
    await assert.rejects(
      generateDistributedPreflight({ requestPath: context.paths.request, outputPath: join(context.directory, "tampered.json") }),
      /ARTIFACT_FILE_DIGEST_MISMATCH/,
    );
  } finally {
    await rm(context.directory, { recursive: true, force: true });
  }
});

test("one-shot preflight accepts Python-canonical artifact path ordering", async () => {
  const context = await fixture({ pythonCanonicalArtifactOrder: true });
  try {
    const output = join(context.directory, "python-canonical-order-attestation.json");
    const attestation = await generateDistributedPreflight({ requestPath: context.paths.request, outputPath: output });
    assert.equal(attestation.status, "verified");
    assert.equal(
      attestation.artifacts.find((artifact) => artifact.artifactId === context.spec.artifacts[0].artifactId)?.fileCount,
      5,
    );
  } finally {
    await rm(context.directory, { recursive: true, force: true });
  }
});

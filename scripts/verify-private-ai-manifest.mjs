import { readFile } from "node:fs/promises";

const manifestUrl = new URL("../private-ai/model-manifest.candidate.json", import.meta.url);
const stagingRecordUrl = new URL("../private-ai/artifacts/attempts/staging-20260901-2.success.json", import.meta.url);
const [manifest, stagingRecord] = await Promise.all([
  readFile(manifestUrl, "utf8").then(JSON.parse),
  readFile(stagingRecordUrl, "utf8").then(JSON.parse),
]);
const expectedRoles = [
  "ocr-layout",
  "document-translation",
  "multilingual-retrieval",
  "structured-reasoning",
  "grounded-drafting",
];
const allowedLicenses = new Set(["Apache-2.0", "MIT"]);
const productionDigest = /^[a-f0-9]{64}$/;
const expectedUpstreamRevisions = new Map([
  ["ocr-layout", "c5630abae1d940eafe0697512a0325494b02ab42"],
  ["document-translation", "fa184c675da0b5c9e1c8694fccd4e12e2d422094"],
  ["multilingual-retrieval", "5617a9f61b028005a4858fdac845db406aefb181"],
  ["structured-reasoning", "6cee5e81ee83917806bbde320786a8fb61efebee"],
  ["grounded-drafting", "6cee5e81ee83917806bbde320786a8fb61efebee"],
]);
const activationEvidenceKeys = [
  "licenseReviewDigest",
  "sbomDigest",
  "containerSignatureDigest",
  "syntheticEvalDigest",
  "noEgressTestDigest",
  "recoveryExerciseDigest",
  "dpiaApprovalDigest",
  "independentReviewDigest",
];
const stagingReferenceKeys = [
  "schemaVersion", "status", "attemptId", "record", "sourceSpecSha256", "bucket", "prefix",
  "remoteEvidenceObject", "remoteEvidenceGeneration", "remoteEvidenceSha256", "localEvidenceSha256",
  "artifactCount", "artifactBytes", "cleanupVerified",
];

function fail(message) {
  throw new Error(`Private AI manifest rejected: ${message}`);
}

if (manifest.schemaVersion !== "azylgo.private-ai.manifest.v1") fail("unknown schema version");
if (manifest.dataBoundary?.publicInbound !== false) fail("public inbound must be disabled");
if (manifest.dataBoundary?.runtimeEgress !== "deny-all") fail("runtime egress must be deny-all");
if (manifest.dataBoundary?.hostedAiProvidersAllowedForDossierContent?.length !== 0) {
  fail("hosted providers cannot receive dossier content");
}
if (manifest.trainingPolicy?.currentMode !== "inference-only") fail("current release must be inference-only");
if (manifest.trainingPolicy?.runtimeTrainingAllowed !== false) fail("runtime training must be prohibited");
if (manifest.trainingPolicy?.dossierContentMayBecomeTrainingData !== false) {
  fail("dossier content cannot become training data");
}

const roles = manifest.models?.map((model) => model.role) ?? [];
if (JSON.stringify(roles) !== JSON.stringify(expectedRoles)) fail("model roles or order changed without review");

for (const model of manifest.models) {
  if (!allowedLicenses.has(model.license)) fail(`${model.role} has an unapproved license`);
  if (model.futureFineTunable !== true) fail(`${model.role} has no future fine-tuning path`);
  if (!model.evalGate) fail(`${model.role} has no release-blocking evaluation`);
  if (model.artifact?.revision !== expectedUpstreamRevisions.get(model.role)) {
    fail(`${model.role} is not pinned to the reviewed upstream revision`);
  }
}

if (stagingRecord?.schemaVersion !== "azylgo.private-ai.artifact-staging-success.v1"
  || stagingRecord.terminalStatus !== "ok" || stagingRecord.terminalCode !== "OK"
  || stagingRecord.cleanupVerified !== true || stagingRecord.automaticRetryAllowed !== false
  || !Array.isArray(stagingRecord.artifacts) || stagingRecord.artifacts.length !== 4) {
  fail("reviewed artifact staging evidence is invalid");
}
const staging = manifest.artifactStaging;
if (!staging || JSON.stringify(Object.keys(staging).sort()) !== JSON.stringify([...stagingReferenceKeys].sort())
  || staging.schemaVersion !== "azylgo.private-ai.artifact-staging-reference.v1"
  || staging.status !== "verified" || staging.attemptId !== stagingRecord.attemptId
  || staging.record !== "artifacts/attempts/staging-20260901-2.success.json"
  || staging.sourceSpecSha256 !== stagingRecord.sourceSpecSha256
  || staging.bucket !== stagingRecord.gcs?.bucket || staging.prefix !== stagingRecord.gcs?.prefix
  || staging.remoteEvidenceObject !== stagingRecord.gcs?.evidenceObject
  || staging.remoteEvidenceGeneration !== stagingRecord.gcs?.evidenceGeneration
  || staging.remoteEvidenceSha256 !== stagingRecord.gcs?.evidenceSha256
  || staging.localEvidenceSha256 !== stagingRecord.localOrchestratorEvidenceSha256
  || staging.artifactCount !== stagingRecord.artifactCount
  || staging.artifactBytes !== stagingRecord.artifactBytes || staging.cleanupVerified !== true) {
  fail("artifact staging reference does not match the reviewed success record");
}
const stagedByModelId = new Map(stagingRecord.artifacts.map((artifact) => [artifact.modelId, artifact]));
for (const model of manifest.models) {
  const artifact = stagedByModelId.get(model.modelId);
  if (!artifact || artifact.revision !== model.artifact.revision
    || artifact.rootDigest !== model.artifact.sha256 || !productionDigest.test(model.artifact.sha256 ?? "")) {
    fail(`${model.role} artifact is not bound to the reviewed staging record`);
  }
}

if (manifest.status === "candidate-disabled") {
  if (manifest.activation?.allowed !== false) fail("disabled candidate cannot allow activation");
  if (manifest.activation?.evidence !== undefined) fail("disabled candidate cannot carry activation evidence");
  if (manifest.deploymentProfile?.evidenceDigest !== null) {
    fail("disabled candidate cannot carry deployment evidence");
  }
  for (const model of manifest.models) {
    if (model.runtime?.version !== null) fail(`${model.role} cannot carry an unreviewed runtime version`);
    if (Object.hasOwn(model.runtime ?? {}, "gpuResidentMiB") && model.runtime.gpuResidentMiB !== null) {
      fail(`${model.role} cannot carry unreviewed GPU residency evidence`);
    }
  }
} else if (manifest.status === "production-active") {
  if (manifest.activation?.allowed !== true) fail("active manifest must explicitly allow activation");
  for (const model of manifest.models) {
    if (!model.artifact?.revision || !productionDigest.test(model.artifact?.sha256 ?? "")) {
      fail(`${model.role} is not pinned by revision and SHA-256`);
    }
    if (!model.runtime?.version) fail(`${model.role} runtime is not pinned`);
  }
  const evidence = manifest.activation?.evidence;
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)
    || JSON.stringify(Object.keys(evidence).sort()) !== JSON.stringify([...activationEvidenceKeys].sort())
    || activationEvidenceKeys.some((key) => !productionDigest.test(evidence[key] ?? ""))) {
    fail("active manifest must carry the exact eight named SHA-256 promotion evidence digests");
  }
} else {
  fail(`unsupported status ${JSON.stringify(manifest.status)}`);
}

const serialized = JSON.stringify(manifest).toLowerCase();
for (const forbidden of ["api.openai.com", "api.anthropic.com", "workers.ai", "generativelanguage.googleapis.com"]) {
  if (serialized.includes(forbidden)) fail(`hosted endpoint ${forbidden} is present`);
}

console.log(`Private AI manifest passed in ${manifest.status} mode (${manifest.models.length} fixed roles).`);

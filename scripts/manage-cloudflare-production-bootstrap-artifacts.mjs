import { createHash } from "node:crypto";
import { access, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  createRenderOutputsEvidence,
  verifyD1RestoreDrillEvidence,
  verifyFullControlPlaneReleaseEvidence,
} from "./assemble-cloudflare-full-release-attestation.mjs";

const RELEASE_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const RUN_ID = /^[1-9][0-9]{0,19}$/;
const RUN_ATTEMPT = /^[1-9][0-9]{0,5}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const STORE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const REF = "refs/heads/main";
const FULL_WORKFLOW = ".github/workflows/bootstrap-cloudflare-full-release-prerequisites.yml";
const PRIVATE_WORKFLOW = ".github/workflows/check-private-ai-cloudflare-control-plane.yml";

const CONTRACT_FILES = Object.freeze({
  fullControlPlane: new URL("../infra/cloudflare/full-control-plane.release.json", import.meta.url),
  fullReleasePrerequisites: new URL(
    "../infra/cloudflare/full-release-prerequisites.release.json",
    import.meta.url,
  ),
  gcpDnsAuthorization: new URL(
    "../private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
    import.meta.url,
  ),
  privateAiControlPlane: new URL(
    "../infra/cloudflare/private-ai-control-plane.release.json",
    import.meta.url,
  ),
  privateAiVpcService: new URL(
    "../infra/cloudflare/private-ai-vpc-service.release.json",
    import.meta.url,
  ),
});
const RESOURCE_MANIFEST_URL = new URL("../infra/cloudflare/resource-manifest.json", import.meta.url);

const PRIVATE_MANAGED_SECRETS = Object.freeze(["azylgo-private-ai-tunnel-hmac"]);
const PRIVATE_PREREQUISITE_SECRETS = Object.freeze([
  "azylgo-intake-pii-current",
  "azylgo-normalized-pdf-callback-hmac",
  "azylgo-audit-hmac-key",
  "azylgo-internal-notification-hmac",
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isObject(value)) {
    return Object.fromEntries(Object.keys(value).sort()
      .map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function sameJson(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

function digest(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function rawDigest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function exact(value, pattern, label, { lower = false } = {}) {
  const normalized = String(value ?? "").trim();
  const result = lower ? normalized.toLowerCase() : normalized;
  invariant(pattern.test(result), `${label} is invalid.`);
  return result;
}

function exactSha256(value, label) {
  return exact(value, SHA256, label, { lower: true });
}

function exactContractDigests(value, keys) {
  invariant(isObject(value) && sameJson(Object.keys(value).sort(), [...keys].sort()),
    "Cloudflare bootstrap contract digest set is invalid.");
  return Object.freeze(Object.fromEntries(keys.map((key) => [
    key,
    exactSha256(value[key], `${key} contract digest`),
  ])));
}

function exactSource(value, workflow) {
  invariant(isObject(value), "Cloudflare bootstrap source provenance is missing.");
  const result = {
    repository: exact(value.repository, REPOSITORY, "Artifact source repository"),
    ref: String(value.ref ?? "").trim(),
    sha: exact(value.sha, RELEASE_SHA, "Artifact source SHA", { lower: true }),
    workflow: String(value.workflow ?? "").trim(),
    runId: exact(value.runId, RUN_ID, "Artifact source run ID"),
    runAttempt: exact(value.runAttempt, RUN_ATTEMPT, "Artifact source run attempt"),
  };
  invariant(result.ref === REF, "Cloudflare bootstrap artifact source ref is not main.");
  invariant(result.workflow === workflow, "Cloudflare bootstrap artifact workflow is invalid.");
  invariant(sameJson(Object.keys(value).sort(), Object.keys(result).sort()),
    "Cloudflare bootstrap source provenance has unexpected fields.");
  return Object.freeze(result);
}

function isPrivateIpv4(value) {
  const parts = String(value ?? "").split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  return parts[0] === 10
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

function verifyPrivateAiControlPlaneEvidence(evidence) {
  invariant(isObject(evidence)
    && evidence.schemaVersion === 1
    && evidence.kind === "azylgo-private-ai-cloudflare-check"
    && evidence.result === "pass",
  "Private AI Cloudflare evidence is not a successful check record.");
  const planDigest = exactSha256(evidence.planDigest, "Private AI Cloudflare plan digest");
  const resources = evidence.resources;
  invariant(isObject(resources)
    && UUID.test(String(resources.tunnelId ?? ""))
    && resources.tunnelStatus === "healthy"
    && UUID.test(String(resources.vpcServiceId ?? ""))
    && STORE_ID.test(String(resources.secretsStoreId ?? ""))
    && sameJson(resources.managedSecretNames, PRIVATE_MANAGED_SECRETS)
    && sameJson(resources.prerequisiteSecretNames, PRIVATE_PREREQUISITE_SECRETS)
    && resources.derivativesMultipartLifecycle === "exact-existing",
  "Private AI Cloudflare resource evidence is invalid.");
  const origin = evidence.originContract;
  invariant(isObject(origin)
    && isPrivateIpv4(origin.ipv4)
    && origin.requestHostname === "private-ai-origin.azylgo.pl"
    && origin.requiredCertificateSan === "private-ai-origin.azylgo.pl"
    && origin.httpsPort === 8443
    && origin.tlsVerification === "verify_full",
  "Private AI Cloudflare origin contract is invalid.");
  invariant(evidence.tls?.configuredVerification === "verify_full"
    && evidence.tls?.requestHostnameAndSni === "private-ai-origin.azylgo.pl"
    && evidence.tls?.certificateSanRequired === "private-ai-origin.azylgo.pl"
    && evidence.tls?.liveCertificateProven === false
    && evidence.tls?.liveProofRequired === "synthetic-worker-vpc-capability-probe",
  "Private AI Cloudflare TLS evidence is invalid.");
  invariant(evidence.api?.readOnly === true
    && sameJson(evidence.api?.methods, ["GET"])
    && Number.isInteger(evidence.api?.requestCount)
    && evidence.api.requestCount >= 1,
  "Private AI Cloudflare check was not GET-only.");
  invariant(evidence.sensitiveValuesRecorded === false
    && evidence.rawCloudflarePayloadRecorded === false,
  "Private AI Cloudflare evidence recorded forbidden content.");
  return Object.freeze({
    planDigest,
    sourceDigest: digest(evidence),
    outputs: Object.freeze({
      AZYLGO_PRIVATE_AI_VPC_SERVICE_ID: String(resources.vpcServiceId).toLowerCase(),
      AZYLGO_SECRETS_STORE_ID: String(resources.secretsStoreId),
    }),
  });
}

export function createPrivateAiRenderOutputsEvidence(evidence) {
  const verified = verifyPrivateAiControlPlaneEvidence(evidence);
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-render-outputs",
    result: "pass",
    source: {
      kind: "azylgo-private-ai-cloudflare-check",
      planDigest: verified.planDigest,
      evidenceSha256: verified.sourceDigest,
    },
    outputs: verified.outputs,
    contentRecorded: false,
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export function createFullControlPlaneBootstrapArtifact({
  source,
  contractDigests,
  controlPlaneEvidence,
  d1RestoreDrillEvidence,
  renderOutputsEvidence,
}) {
  const exactArtifactSource = exactSource(source, FULL_WORKFLOW);
  const contracts = exactContractDigests(contractDigests, [
    "fullControlPlane",
    "fullReleasePrerequisites",
    "fullQueueTopology",
    "gcpDnsAuthorization",
  ]);
  const controlPlane = verifyFullControlPlaneReleaseEvidence(controlPlaneEvidence);
  invariant(controlPlaneEvidence.kind === "azylgo-cloudflare-full-control-plane-check",
    "Release bootstrap requires a current GET-only full control-plane check.");
  invariant(contracts.gcpDnsAuthorization
    === controlPlaneEvidence.resources?.certificateDnsAuthorization?.sourceSha256,
  "Full control-plane evidence is not bound to the exact tracked GCP DNS authorization.");
  const drillSource = d1RestoreDrillEvidence?.kind === "azylgo-cloudflare-full-control-plane-provision"
    ? d1RestoreDrillEvidence.d1RestoreDrill
    : d1RestoreDrillEvidence;
  const drill = verifyD1RestoreDrillEvidence(drillSource, controlPlane.planDigest);
  const exactRenderOutputs = createRenderOutputsEvidence(controlPlaneEvidence);
  invariant(sameJson(renderOutputsEvidence, exactRenderOutputs),
    "Full control-plane render outputs do not match the current check evidence.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-release-bootstrap",
    result: "pass",
    source: exactArtifactSource,
    contracts,
    planDigest: controlPlane.planDigest,
    sources: {
      controlPlane: {
        kind: controlPlane.sourceKind,
        sha256: controlPlane.sourceDigest,
        evidence: structuredClone(controlPlaneEvidence),
      },
      d1RestoreDrill: {
        kind: drill.sourceKind,
        sha256: drill.sourceDigest,
        evidence: structuredClone(drillSource),
      },
    },
    renderOutputsSha256: digest(exactRenderOutputs),
    contentRecorded: false,
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawProviderPayloadRecorded: false,
  });
}

export function createPrivateAiControlPlaneBootstrapArtifact({
  source,
  contractDigests,
  controlPlaneEvidence,
  renderOutputsEvidence,
}) {
  const exactArtifactSource = exactSource(source, PRIVATE_WORKFLOW);
  const contracts = exactContractDigests(contractDigests, [
    "privateAiControlPlane",
    "privateAiVpcService",
  ]);
  const controlPlane = verifyPrivateAiControlPlaneEvidence(controlPlaneEvidence);
  const exactRenderOutputs = createPrivateAiRenderOutputsEvidence(controlPlaneEvidence);
  invariant(sameJson(renderOutputsEvidence, exactRenderOutputs),
    "Private AI render outputs do not match the current check evidence.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-private-ai-cloudflare-release-bootstrap",
    result: "pass",
    source: exactArtifactSource,
    contracts,
    planDigest: controlPlane.planDigest,
    controlPlane: {
      kind: "azylgo-private-ai-cloudflare-check",
      sha256: controlPlane.sourceDigest,
      evidence: structuredClone(controlPlaneEvidence),
    },
    renderOutputsSha256: digest(exactRenderOutputs),
    contentRecorded: false,
    sensitiveValuesRecorded: false,
    rawProviderPayloadRecorded: false,
  });
}

function exactExpectedArtifact(value, label) {
  invariant(isObject(value), `${label} selector is missing.`);
  return Object.freeze({
    sourceSha: exact(value.sourceSha, RELEASE_SHA, `${label} source SHA`, { lower: true }),
    runId: exact(value.runId, RUN_ID, `${label} run ID`),
    runAttempt: exact(value.runAttempt, RUN_ATTEMPT, `${label} run attempt`),
  });
}

function requireExpectedSource(actual, expected, repository, label) {
  invariant(actual.repository === repository
    && actual.ref === REF
    && actual.sha === expected.sourceSha
    && actual.runId === expected.runId
    && actual.runAttempt === expected.runAttempt,
  `${label} artifact provenance does not match the exact selected run.`);
}

export function verifyProductionBootstrapArtifacts({
  release,
  repository,
  ref,
  expectedFull,
  expectedPrivateAi,
  currentContractDigests,
  fullArtifact,
  fullRenderOutputs,
  privateAiArtifact,
  privateAiRenderOutputs,
}) {
  const exactRelease = exact(release, RELEASE_SHA, "Production release SHA", { lower: true });
  const exactRepository = exact(repository, REPOSITORY, "Production repository");
  invariant(String(ref ?? "").trim() === REF, "Production ref is not main.");
  const fullSelector = exactExpectedArtifact(expectedFull, "Full control-plane artifact");
  const privateSelector = exactExpectedArtifact(expectedPrivateAi, "Private AI artifact");
  const fullContracts = exactContractDigests(currentContractDigests, [
    "fullControlPlane",
    "fullReleasePrerequisites",
    "fullQueueTopology",
    "gcpDnsAuthorization",
    "privateAiControlPlane",
    "privateAiVpcService",
  ]);

  const rebuiltFull = createFullControlPlaneBootstrapArtifact({
    source: fullArtifact?.source,
    contractDigests: {
      fullControlPlane: fullContracts.fullControlPlane,
      fullReleasePrerequisites: fullContracts.fullReleasePrerequisites,
      fullQueueTopology: fullContracts.fullQueueTopology,
      gcpDnsAuthorization: fullContracts.gcpDnsAuthorization,
    },
    controlPlaneEvidence: fullArtifact?.sources?.controlPlane?.evidence,
    d1RestoreDrillEvidence: fullArtifact?.sources?.d1RestoreDrill?.evidence,
    renderOutputsEvidence: fullRenderOutputs,
  });
  invariant(sameJson(fullArtifact, rebuiltFull),
    "Full control-plane bootstrap artifact is not canonical or was altered.");
  requireExpectedSource(rebuiltFull.source, fullSelector, exactRepository, "Full control-plane");

  const rebuiltPrivate = createPrivateAiControlPlaneBootstrapArtifact({
    source: privateAiArtifact?.source,
    contractDigests: {
      privateAiControlPlane: fullContracts.privateAiControlPlane,
      privateAiVpcService: fullContracts.privateAiVpcService,
    },
    controlPlaneEvidence: privateAiArtifact?.controlPlane?.evidence,
    renderOutputsEvidence: privateAiRenderOutputs,
  });
  invariant(sameJson(privateAiArtifact, rebuiltPrivate),
    "Private AI bootstrap artifact is not canonical or was altered.");
  requireExpectedSource(rebuiltPrivate.source, privateSelector, exactRepository, "Private AI");

  const fullOutputs = createRenderOutputsEvidence(
    rebuiltFull.sources.controlPlane.evidence,
  ).outputs;
  const privateOutputs = createPrivateAiRenderOutputsEvidence(
    rebuiltPrivate.controlPlane.evidence,
  ).outputs;
  invariant(fullOutputs.AZYLGO_SECRETS_STORE_ID === privateOutputs.AZYLGO_SECRETS_STORE_ID,
    "Full and private-AI evidence disagree on the exact Secrets Store ID.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-production-bootstrap-consumption",
    result: "pass",
    release: exactRelease,
    artifactSources: {
      fullControlPlane: structuredClone(rebuiltFull.source),
      privateAi: structuredClone(rebuiltPrivate.source),
    },
    planDigests: {
      fullControlPlane: rebuiltFull.planDigest,
      privateAi: rebuiltPrivate.planDigest,
    },
    outputs: Object.freeze({
      AZYLGO_CORE_D1_ID: fullOutputs.AZYLGO_CORE_D1_ID,
      AZYLGO_AUDIT_D1_ID: fullOutputs.AZYLGO_AUDIT_D1_ID,
      AZYLGO_SECRETS_STORE_ID: fullOutputs.AZYLGO_SECRETS_STORE_ID,
      AZYLGO_ACCESS_APPLICATION_AUD: fullOutputs.AZYLGO_ACCESS_APPLICATION_AUD,
      AZYLGO_ACCESS_TEAM_DOMAIN: fullOutputs.AZYLGO_ACCESS_TEAM_DOMAIN,
      AZYLGO_CLOUDFLARE_ZONE_ID: fullOutputs.AZYLGO_CLOUDFLARE_ZONE_ID,
      AZYLGO_PRIVATE_AI_VPC_SERVICE_ID: privateOutputs.AZYLGO_PRIVATE_AI_VPC_SERVICE_ID,
    }),
    fullReleaseAttestationRequiredInCurrentRun: true,
    contentRecorded: false,
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawProviderPayloadRecorded: false,
  });
}

async function currentContractDigests() {
  const entries = await Promise.all(Object.entries(CONTRACT_FILES).map(async ([key, url]) => [
    key,
    rawDigest(await readFile(url)),
  ]));
  const resourceManifest = JSON.parse(await readFile(RESOURCE_MANIFEST_URL, "utf8"));
  entries.push(["fullQueueTopology", digest({
    schemaVersion: resourceManifest.schemaVersion,
    dataBoundary: resourceManifest.dataBoundary,
    queues: resourceManifest.queues,
    requiredControlPlaneGates: resourceManifest.requiredControlPlaneGates,
  })]);
  return Object.freeze(Object.fromEntries(entries));
}

async function readJsonFile(file, label) {
  const resolved = path.resolve(String(file ?? ""));
  try {
    const stat = await lstat(resolved);
    invariant(stat.isFile() && !stat.isSymbolicLink(), `${label} is not one regular file.`);
    return JSON.parse(await readFile(resolved, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`${label} is not valid JSON.`);
    if (error instanceof Error && error.message.startsWith(label)) throw error;
    throw new Error(`${label} is not one readable JSON file.`);
  }
}

async function assertNewFile(file) {
  const resolved = path.resolve(String(file ?? ""));
  invariant(file && path.extname(resolved) === ".json", "Output must be one exact JSON file.");
  try {
    await access(resolved);
    throw new Error(`Refusing to overwrite ${path.basename(resolved)}.`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return resolved;
}

async function writeNewJson(file, value) {
  const resolved = await assertNewFile(file);
  await mkdir(path.dirname(resolved), { recursive: true });
  await writeFile(resolved, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  return resolved;
}

function parseArgs(args) {
  invariant(args.length >= 1 && ["full", "private-ai", "consume"].includes(args[0]),
    "Artifact action must be full, private-ai or consume.");
  const action = args[0];
  const allowedByAction = {
    full: ["--source-sha", "--repository", "--ref", "--run-id", "--run-attempt",
      "--control-plane", "--d1-drill", "--render-outputs", "--out"],
    "private-ai": ["--source-sha", "--repository", "--ref", "--run-id", "--run-attempt",
      "--control-plane", "--render-outputs", "--out"],
    consume: ["--release", "--repository", "--ref", "--full-source-sha", "--full-run-id",
      "--full-run-attempt", "--private-source-sha", "--private-run-id",
      "--private-run-attempt", "--full", "--full-render-outputs", "--private-ai",
      "--private-ai-render-outputs", "--out", "--sources-out-dir"],
  };
  const allowed = new Set(allowedByAction[action]);
  const values = {};
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    invariant(allowed.has(flag) && value && !value.startsWith("--"),
      "Artifact arguments are invalid.");
    invariant(values[flag] === undefined, `${flag} was provided more than once.`);
    values[flag] = value;
  }
  invariant(Object.keys(values).length === allowed.size
    && [...allowed].every((flag) => values[flag] !== undefined),
  "Artifact arguments are incomplete.");
  return { action, values };
}

function sourceFromArgs(values, workflow) {
  return {
    repository: values["--repository"],
    ref: values["--ref"],
    sha: values["--source-sha"],
    workflow,
    runId: values["--run-id"],
    runAttempt: values["--run-attempt"],
  };
}

export async function main(args = process.argv.slice(2)) {
  const { action, values } = parseArgs(args);
  const contracts = await currentContractDigests();
  let result;
  if (action === "full") {
    const [controlPlaneEvidence, d1RestoreDrillEvidence, renderOutputsEvidence] = await Promise.all([
      readJsonFile(values["--control-plane"], "Full control-plane evidence"),
      readJsonFile(values["--d1-drill"], "D1 restore-drill evidence"),
      readJsonFile(values["--render-outputs"], "Full control-plane render outputs"),
    ]);
    result = createFullControlPlaneBootstrapArtifact({
      source: sourceFromArgs(values, FULL_WORKFLOW),
      contractDigests: {
        fullControlPlane: contracts.fullControlPlane,
        fullReleasePrerequisites: contracts.fullReleasePrerequisites,
        fullQueueTopology: contracts.fullQueueTopology,
        gcpDnsAuthorization: contracts.gcpDnsAuthorization,
      },
      controlPlaneEvidence,
      d1RestoreDrillEvidence,
      renderOutputsEvidence,
    });
    await writeNewJson(values["--out"], result);
  } else if (action === "private-ai") {
    const controlPlaneEvidence = await readJsonFile(
      values["--control-plane"],
      "Private AI control-plane evidence",
    );
    const renderOutputsEvidence = createPrivateAiRenderOutputsEvidence(controlPlaneEvidence);
    await writeNewJson(values["--render-outputs"], renderOutputsEvidence);
    result = createPrivateAiControlPlaneBootstrapArtifact({
      source: sourceFromArgs(values, PRIVATE_WORKFLOW),
      contractDigests: {
        privateAiControlPlane: contracts.privateAiControlPlane,
        privateAiVpcService: contracts.privateAiVpcService,
      },
      controlPlaneEvidence,
      renderOutputsEvidence,
    });
    await writeNewJson(values["--out"], result);
  } else {
    const [fullArtifact, fullRenderOutputs, privateAiArtifact, privateAiRenderOutputs] =
      await Promise.all([
        readJsonFile(values["--full"], "Full control-plane bootstrap artifact"),
        readJsonFile(values["--full-render-outputs"], "Full control-plane render outputs"),
        readJsonFile(values["--private-ai"], "Private AI bootstrap artifact"),
        readJsonFile(values["--private-ai-render-outputs"], "Private AI render outputs"),
      ]);
    result = verifyProductionBootstrapArtifacts({
      release: values["--release"],
      repository: values["--repository"],
      ref: values["--ref"],
      expectedFull: {
        sourceSha: values["--full-source-sha"],
        runId: values["--full-run-id"],
        runAttempt: values["--full-run-attempt"],
      },
      expectedPrivateAi: {
        sourceSha: values["--private-source-sha"],
        runId: values["--private-run-id"],
        runAttempt: values["--private-run-attempt"],
      },
      currentContractDigests: contracts,
      fullArtifact,
      fullRenderOutputs,
      privateAiArtifact,
      privateAiRenderOutputs,
    });
    const output = await assertNewFile(values["--out"]);
    const sourceDir = path.resolve(values["--sources-out-dir"]);
    const controlPlaneSource = await assertNewFile(path.join(sourceDir, "full-control-plane-source.json"));
    const drillSource = await assertNewFile(path.join(sourceDir, "d1-restore-drill-source.json"));
    await mkdir(sourceDir, { recursive: true });
    await Promise.all([
      writeNewJson(output, result),
      writeNewJson(controlPlaneSource, fullArtifact.sources.controlPlane.evidence),
      writeNewJson(drillSource, fullArtifact.sources.d1RestoreDrill.evidence),
    ]);
  }
  console.log(JSON.stringify({
    ok: true,
    action,
    kind: result.kind,
    result: result.result,
    release: result.release ?? null,
    artifactWritten: true,
    contentRecorded: false,
    sensitiveValuesRecorded: false,
  }));
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      contentRecorded: false,
      sensitiveValuesRecorded: false,
    }));
    process.exitCode = 1;
  });
}

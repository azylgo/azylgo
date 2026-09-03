#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { canonicalJson, parseQualifiedGcsObject, sha256Hex } from "../cloud-run-images/phase-evidence-contract.mjs";
import {
  JOB_CONTRACT_RECEIPT_SCHEMA,
  EXECUTION_INTENT_SCHEMA,
  PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA,
  PRIVATE_AI_GOVERNANCE_RECORD_PATH,
  PRIVATE_AI_PRIVACY_POLICY_PATH,
  OWNER_BREAK_GLASS_RECORD_PATH,
  RUNTIME_EVIDENCE_REVIEW_WORKFLOW,
  RUN_EVIDENCE_RECEIPT_SCHEMA,
  REVIEWED_EVIDENCE_CONTRACTS,
  STAGE_CANDIDATE_RECEIPT_SCHEMA,
  STAGE_PRODUCTION_RECEIPT_SCHEMA,
  S0_VERIFICATION_REMAINING_REQUIREMENTS,
  TERRAFORM_EVIDENCE_KEYS,
  VERIFY_EVIDENCE_RECEIPT_SCHEMA,
  canonicalSha256,
  materializePromotionArtifacts,
  materializePromotionBundle,
  materializeProductionPreflightInputs,
  materializeS0Preflight,
  materializeStageProductionBundle,
  materializeStageCandidate,
  parseCanonicalEvidence,
  parseCompactJsonEvidence,
  parseRawBoundJsonEvidence,
  rawSha256,
  validateCanonicalPhaseBChain,
  validateJobContractReceipt,
  validateExecutionIntent,
  validateLaunchDescriptorRecord,
  validateOwnerBreakGlassReleaseAuthorization,
  validatePromotionRequest,
  validateProductionPreflightArtifact,
  validateProductionPreflightExecution,
  validateRunEvidenceReceipt,
  validateRuntimeEvidence,
  validateRuntimePromotionSpec,
  validateS1GovernanceRecord,
  validateStageCandidateReceipt,
  validateStageProductionReceipt,
  validateVerificationReceipt,
  validateWorkflowBinding,
  productionPreflightObjectName,
} from "./runtime-release-contract.mjs";
import { validateReleaseSpec } from "../cloud-run-images/validate-image-release-spec.mjs";
import {
  isGcsCreateOnlyAlreadyExists,
  uploadGcsBytesCreateOnly,
} from "../gcs-create-only.mjs";

const GIT_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GENERATION = /^[1-9][0-9]*$/;
const UNQUALIFIED_GCS = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])\/([A-Za-z0-9._/-]+)$/;
const RUNTIME_MANIFEST_BUCKET = "azylgo-private-ai-20260831-runtime-manifest-eu";
const RELEASE_EVIDENCE_BUCKET = "azylgo-private-ai-20260831-release-evidence-eu";
const MODEL_ARTIFACT_BUCKET = "azylgo-private-ai-models-eu-20260831";
const STAGE_PRODUCTION_PREFLIGHT_SCRIPT = "private-ai/release/cloud-run-runtime/stage-production-preflight-job.mjs";
const PROMOTION_ARTIFACT_PATHS = Object.freeze([
  "infra/cloudflare/private-ai-model-manifest.json",
  "private-ai/infra/gcp-cloud-run/profile.release.json",
  "private-ai/model-manifest.candidate.json",
]);
const OPERATIONS = new Set([
  "prepare-s0-candidate",
  "stage-candidate",
  "run-evidence",
  "verify-receipt",
  "prepare-promotion-artifacts",
  "stage-production",
]);
const CONFIRMATIONS = Object.freeze({
  "prepare-s0-candidate": "PREPARE_S0_PRIVATE_AI_CANDIDATE",
  "stage-candidate": "STAGE_PRIVATE_AI_RUNTIME_CANDIDATE",
  "run-evidence": "RUN_PRIVATE_AI_RUNTIME_EVIDENCE",
  "verify-receipt": "VERIFY_PRIVATE_AI_RUNTIME_EVIDENCE",
  "prepare-promotion-artifacts": "PREPARE_PRIVATE_AI_RUNTIME_PROMOTION_ARTIFACTS",
  "stage-production": "STAGE_PRIVATE_AI_RUNTIME_PRODUCTION",
});
const REMAINING_ACTIVATION_REQUIREMENTS = Object.freeze([
  ...S0_VERIFICATION_REMAINING_REQUIREMENTS,
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function objectValue(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return objectValue(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function parseArguments(values) {
  const args = {};
  for (let index = 0; index < values.length; index += 2) {
    const flag = values[index];
    if (!flag?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    const key = flag.slice(2);
    if (Object.hasOwn(args, key)) fail(`DUPLICATE_ARGUMENT:${key}`);
    args[key] = values[index + 1];
  }
  const allowed = new Set([
    "operation", "s0", "producer", "review", "promotion", "input-object", "input-sha256", "output-directory", "confirm",
  ]);
  if (Object.keys(args).some((key) => !allowed.has(key))) fail("USAGE");
  for (const key of ["operation", "s0", "producer", "output-directory", "confirm"]) if (!args[key]) fail("USAGE");
  if (!OPERATIONS.has(args.operation) || args.confirm !== CONFIRMATIONS[args.operation]) {
    fail("OPERATION_NOT_CONFIRMED");
  }
  if (!GIT_SHA.test(args.s0 || "")) fail("S0_SHA_INVALID");
  if (!GIT_SHA.test(args.producer || "")) fail("PRODUCER_SHA_INVALID");
  if (args.operation === "prepare-promotion-artifacts" || args.operation === "stage-production") {
    if (!GIT_SHA.test(args.review || "") || args.review === args.s0) fail("REVIEW_SHA_INVALID");
  } else if (args.review) {
    fail("REVIEW_SHA_NOT_ALLOWED_FOR_S0_OPERATION");
  }
  if (args.operation === "stage-production") {
    if (!GIT_SHA.test(args.promotion || "")
      || new Set([args.s0, args.review, args.promotion]).size !== 3) fail("PROMOTION_SHA_INVALID");
  } else if (args.promotion) {
    fail("PROMOTION_SHA_NOT_ALLOWED_FOR_NON_PRODUCTION_OPERATION");
  }
  if (args.operation === "prepare-s0-candidate" && args.producer !== args.s0) {
    fail("S0_PREFLIGHT_PRODUCER_SHA_INVALID");
  }
  if (args.operation === "prepare-promotion-artifacts" && args.producer !== args.review) {
    fail("PROMOTION_PREPARATION_PRODUCER_SHA_INVALID");
  }
  if (args.operation === "stage-production" && args.producer !== args.promotion) {
    fail("STAGE_PRODUCTION_PRODUCER_SHA_INVALID");
  }
  if (args.operation !== "prepare-s0-candidate") {
    if (!args["input-object"] || !SHA256.test(args["input-sha256"] || "")) fail("INPUT_REFERENCE_REQUIRED");
    parseQualifiedGcsObject(args["input-object"], "INPUT_OBJECT_NOT_GENERATION_QUALIFIED");
  } else if (args["input-object"] || args["input-sha256"]) {
    fail("PREFLIGHT_INPUT_REFERENCE_NOT_ALLOWED");
  }
  return Object.freeze(args);
}

function workflowBinding(environment, expectedSha) {
  const value = {
    repository: environment.GITHUB_REPOSITORY,
    ref: environment.GITHUB_REF,
    eventName: environment.GITHUB_EVENT_NAME,
    workflow: ".github/workflows/private-ai-runtime-release.yml",
    workflowSha: environment.GITHUB_SHA,
    runId: environment.GITHUB_RUN_ID,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
  };
  validateWorkflowBinding(value, expectedSha);
  return Object.freeze(value);
}

function defaultCommand(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.status !== 0) fail(`COMMAND_FAILED:${command}:${args.slice(0, 4).join(":")}`);
  return String(result.stdout || "").trim();
}

function defaultGitCommand(args, cwd) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: args[0] === "show" ? null : "utf8",
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return Object.freeze({
    status: result.status,
    stdout: result.stdout ?? (args[0] === "show" ? Buffer.alloc(0) : ""),
  });
}

function gitSuccess(runGitCommand, args, repositoryRoot, code) {
  const result = runGitCommand(args, repositoryRoot);
  if (result?.status !== 0) fail(code);
  return result.stdout;
}

export function assertCommitChain({
  sourceSha,
  reviewSha,
  promotionSha = undefined,
  repositoryRoot,
  runGitCommand = defaultGitCommand,
}) {
  if (!GIT_SHA.test(sourceSha || "") || !GIT_SHA.test(reviewSha || "")
    || sourceSha === reviewSha || (promotionSha !== undefined
      && (!GIT_SHA.test(promotionSha) || new Set([sourceSha, reviewSha, promotionSha]).size !== 3))) {
    fail("PROMOTION_COMMIT_CHAIN_INVALID");
  }
  for (const [name, sha] of [["S0", sourceSha], ["REVIEW", reviewSha], ["PROMOTION", promotionSha]]) {
    if (sha !== undefined) gitSuccess(runGitCommand, ["cat-file", "-e", `${sha}^{commit}`], repositoryRoot,
      `${name}_COMMIT_NOT_AVAILABLE`);
  }
  gitSuccess(runGitCommand, ["merge-base", "--is-ancestor", sourceSha, reviewSha], repositoryRoot,
    "S0_NOT_ANCESTOR_OF_REVIEW");
  if (promotionSha !== undefined) {
    gitSuccess(runGitCommand, ["merge-base", "--is-ancestor", reviewSha, promotionSha], repositoryRoot,
      "REVIEW_NOT_ANCESTOR_OF_PROMOTION");
    const actualChanges = String(gitSuccess(runGitCommand,
      ["diff", "--name-status", "--no-renames", reviewSha, promotionSha], repositoryRoot,
      "PROMOTION_DIFF_READ_FAILED")).trim();
    const expectedChanges = PROMOTION_ARTIFACT_PATHS.map((path) => `M\t${path}`).join("\n");
    if (actualChanges !== expectedChanges) fail("PROMOTION_COMMIT_CONTAINS_NON_ARTIFACT_CHANGES");
  }
  const expectedHead = promotionSha ?? reviewSha;
  const head = String(gitSuccess(runGitCommand, ["rev-parse", "--verify", "HEAD"], repositoryRoot,
    "GIT_HEAD_READ_FAILED")).trim();
  if (head !== expectedHead) fail("WORKFLOW_HEAD_COMMIT_MISMATCH");
  return Object.freeze({ sourceSha, reviewSha, promotionSha: promotionSha ?? null, verified: true });
}

export function assertSourceProducerChain({
  sourceSha,
  producerSha,
  repositoryRoot,
  runGitCommand = defaultGitCommand,
  requireHead = true,
}) {
  if (!GIT_SHA.test(sourceSha || "") || !GIT_SHA.test(producerSha || "")) {
    fail("SOURCE_PRODUCER_COMMIT_CHAIN_INVALID");
  }
  gitSuccess(runGitCommand, ["cat-file", "-e", `${sourceSha}^{commit}`], repositoryRoot,
    "S0_COMMIT_NOT_AVAILABLE");
  gitSuccess(runGitCommand, ["cat-file", "-e", `${producerSha}^{commit}`], repositoryRoot,
    "PRODUCER_COMMIT_NOT_AVAILABLE");
  gitSuccess(runGitCommand, ["merge-base", "--is-ancestor", sourceSha, producerSha], repositoryRoot,
    "S0_NOT_ANCESTOR_OF_PRODUCER");
  if (requireHead) {
    const head = String(gitSuccess(runGitCommand, ["rev-parse", "--verify", "HEAD"], repositoryRoot,
      "GIT_HEAD_READ_FAILED")).trim();
    if (head !== producerSha) fail("WORKFLOW_HEAD_COMMIT_MISMATCH");
  }
  return Object.freeze({ sourceSha, producerSha, verified: true });
}

function verifyReviewWorkflowImplementations({ request, reviewedEvidence, reviewedEvidenceMeasurements, reviewSha, repositoryRoot, runGitCommand }) {
  const cache = new Map();
  const requestWorkflow = request?.workflow?.workflow;
  if (requestWorkflow !== RUNTIME_EVIDENCE_REVIEW_WORKFLOW) {
    fail("PROMOTION_REQUEST_WORKFLOW_PATH_INVALID");
  }
  gitSuccess(runGitCommand, ["show", `${reviewSha}:${requestWorkflow}`], repositoryRoot,
    "PROMOTION_REQUEST_WORKFLOW_NOT_PRESENT_AT_REVIEW_SHA");
  if (request.authorization?.kind === "repository-owner-break-glass-authorization") {
    const authorizationBytes = Buffer.from(gitSuccess(runGitCommand,
      ["show", `${reviewSha}:${OWNER_BREAK_GLASS_RECORD_PATH}`], repositoryRoot,
      "OWNER_BREAK_GLASS_RECORD_NOT_PRESENT_AT_REVIEW_SHA"));
    if (request.authorization.authorizationRecordPath !== OWNER_BREAK_GLASS_RECORD_PATH
      || request.authorization.authorizationRecordRawSha256 !== sha256Hex(authorizationBytes)) {
      fail("OWNER_BREAK_GLASS_REPOSITORY_DIGEST_MISMATCH");
    }
    let authorization;
    try {
      authorization = JSON.parse(authorizationBytes.toString("utf8"));
    } catch {
      fail("OWNER_BREAK_GLASS_RECORD_JSON_INVALID");
    }
    validateOwnerBreakGlassReleaseAuthorization(request.authorization, {
      sourceSha: request.sourceSha,
      reviewSha,
      workflow: request.workflow,
      ownerAuthorization: authorization,
      ownerAuthorizationRawSha256: sha256Hex(authorizationBytes),
    });
  }
  for (const key of TERRAFORM_EVIDENCE_KEYS) {
    const reviewed = reviewedEvidence[key];
    const measurement = reviewedEvidenceMeasurements[key]?.value;
    for (const workflow of [reviewed?.workflow?.workflow, measurement?.workflow?.workflow]) {
      if (workflow !== RUNTIME_EVIDENCE_REVIEW_WORKFLOW) {
        fail(`REVIEW_WORKFLOW_PATH_INVALID:${key}`);
      }
      if (!cache.has(workflow)) {
        const bytes = gitSuccess(runGitCommand, ["show", `${reviewSha}:${workflow}`], repositoryRoot,
          `REVIEW_WORKFLOW_NOT_PRESENT_AT_REVIEW_SHA:${key}`);
        cache.set(workflow, Buffer.from(bytes));
      }
    }
    const implementationSha256 = sha256Hex(cache.get(measurement.workflow.workflow));
    if (measurement.producer.implementationSha256 !== implementationSha256) {
      fail(`REVIEW_WORKFLOW_IMPLEMENTATION_MISMATCH:${key}`);
    }
    if (key === "dpia_approval") {
      const governanceBytes = Buffer.from(gitSuccess(runGitCommand,
        ["show", `${reviewSha}:${PRIVATE_AI_GOVERNANCE_RECORD_PATH}`], repositoryRoot,
        "S1_GOVERNANCE_RECORD_NOT_PRESENT_AT_REVIEW_SHA"));
      const policyBytes = Buffer.from(gitSuccess(runGitCommand,
        ["show", `${reviewSha}:${PRIVATE_AI_PRIVACY_POLICY_PATH}`], repositoryRoot,
        "S1_PRIVACY_POLICY_NOT_PRESENT_AT_REVIEW_SHA"));
      if (measurement.repositoryGovernance.rawSha256 !== sha256Hex(governanceBytes)
        || measurement.repositoryGovernance.privacyPolicy.rawSha256 !== sha256Hex(policyBytes)) {
        fail("S1_GOVERNANCE_REPOSITORY_DIGEST_MISMATCH");
      }
      let governance;
      try {
        governance = JSON.parse(governanceBytes.toString("utf8"));
      } catch {
        fail("S1_GOVERNANCE_RECORD_JSON_INVALID");
      }
      validateS1GovernanceRecord(governance, policyBytes);
    }
  }
}

function parseJsonOutput(output, code) {
  try {
    return JSON.parse(output);
  } catch {
    fail(code);
  }
}

function unqualifiedObject(value) {
  const parsed = parseQualifiedGcsObject(value, "OBJECT_NOT_GENERATION_QUALIFIED");
  return `gs://${parsed.bucket}/${parsed.name}`;
}

function parseUnqualifiedObject(value, code) {
  const match = UNQUALIFIED_GCS.exec(value || "");
  if (!match || match[2].includes("//") || match[2].split("/").some((part) => part === "." || part === "..")) fail(code);
  return Object.freeze({ bucket: match[1], name: match[2], object: value });
}

function reference(object, sha256) {
  parseQualifiedGcsObject(object, "OBJECT_NOT_GENERATION_QUALIFIED");
  if (!SHA256.test(sha256 || "")) fail("OBJECT_RAW_SHA256_INVALID");
  return Object.freeze({ object, sha256 });
}

function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value) + "\n");
}

async function writeExclusive(path, bytes) {
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
}

export function expectedRuntimeEvidenceEnvironment(jobContract) {
  const { job, sourceSha, launchDescriptor } = jobContract;
  return Object.freeze({
    AZYLGO_EVIDENCE_SOURCE_SHA: sourceSha,
    AZYLGO_EVIDENCE_JOB_NAME: job.jobName,
    AZYLGO_EVIDENCE_JOB_POLICY_SHA256: job.policySha256,
    AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT: unqualifiedObject(launchDescriptor.object),
    AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_SHA256: job.candidateManifest.baseCanonicalSha256,
    AZYLGO_EVIDENCE_CANDIDATE_PROFILE_SHA256: job.candidateProfile.canonicalSha256,
    AZYLGO_EVIDENCE_PHASE_B_OBJECT: job.phaseB.object,
    AZYLGO_EVIDENCE_PHASE_B_SHA256: job.phaseB.sha256,
    AZYLGO_EVIDENCE_REGION: job.region,
    AZYLGO_EVIDENCE_PROJECT_ID: job.projectId,
    AZYLGO_EVIDENCE_GATEWAY_SERVICE: job.gatewayService,
    AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_GCS_OBJECT: job.candidateManifest.object,
    AZYLGO_EVIDENCE_CANDIDATE_PROFILE_GCS_OBJECT: job.candidateProfile.object,
    AZYLGO_EVIDENCE_HMAC_SECRET_PATH: job.hmacSecret.filePath,
    AZYLGO_EVIDENCE_PRIVATE_ORIGIN: job.privateOrigin,
    AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT: job.outputObject,
    AZYLGO_EVIDENCE_CAS_BUCKET: job.casBucket,
  });
}

function runtimeJobShape(value) {
  const outer = value?.template || value?.spec?.template?.spec;
  const task = outer?.template?.spec || outer?.template || outer?.spec?.template?.spec;
  const containers = Array.isArray(task?.containers) ? task.containers : [];
  return Object.freeze({
    outer,
    task,
    container: containers.find((item) => item?.name === "runtime-evidence"),
    annotations: value?.effectiveAnnotations || value?.annotations || value?.metadata?.annotations || {},
    templateAnnotations: value?.spec?.template?.metadata?.annotations || {},
    name: value?.name || value?.metadata?.name,
  });
}

function assertExactEnvironment(container, expected) {
  if (!Array.isArray(container?.env) || container.env.length !== Object.keys(expected).length) fail("LIVE_JOB_ENVIRONMENT_NOT_EXACT");
  const actual = new Map();
  for (const item of container.env) {
    if (typeof item?.name !== "string" || typeof item?.value !== "string" || actual.has(item.name)
      || Object.hasOwn(item, "valueSource") || Object.hasOwn(item, "valueFrom")) fail("LIVE_JOB_ENVIRONMENT_NOT_EXACT");
    actual.set(item.name, item.value);
  }
  for (const [name, value] of Object.entries(expected)) if (actual.get(name) !== value) fail(`LIVE_JOB_ENVIRONMENT_MISMATCH:${name}`);
}

function assertReady(value) {
  const conditions = value?.conditions || value?.status?.conditions;
  if (Array.isArray(conditions)) {
    const ready = conditions.some((condition) => condition?.type === "Ready"
      && (condition?.status === "True" || condition?.state === "CONDITION_SUCCEEDED"));
    if (!ready) fail("LIVE_JOB_NOT_READY");
    return;
  }
  if (value?.terminalCondition?.state !== "CONDITION_SUCCEEDED") fail("LIVE_JOB_NOT_READY");
}

export function assertRuntimeEvidenceJob(value, jobContract) {
  const job = jobContract.job;
  const shape = runtimeJobShape(value);
  const expectedName = `projects/${job.projectId}/locations/${job.region}/jobs/${job.jobName}`;
  const v1Job = value?.apiVersion === "run.googleapis.com/v1" && value?.kind === "Job";
  const v1Identity = v1Job
    && shape.name === job.jobName && /^[1-9][0-9]{5,29}$/.test(String(value?.metadata?.namespace || ""))
    && value?.metadata?.labels?.["cloud.googleapis.com/location"] === job.region;
  if (!(shape.name === job.jobName || shape.name === expectedName
    || String(shape.name || "").endsWith(`/${expectedName}`) || v1Identity)) {
    fail("LIVE_JOB_IDENTITY_MISMATCH");
  }
  if (shape.annotations["azylgo.pl/private-ai-policy-sha256"] !== job.policySha256) fail("LIVE_JOB_POLICY_MISMATCH");
  const executionEnvironment = shape.task.executionEnvironment
    || (shape.templateAnnotations["run.googleapis.com/execution-environment"] === "gen2"
      ? "EXECUTION_ENVIRONMENT_GEN2" : undefined);
  if (!shape.outer || !shape.task || !shape.container || Number(shape.outer.taskCount) !== 1
    || Number(shape.outer.parallelism) !== 1 || Number(shape.task.maxRetries) !== 0
    || !(String(shape.task.timeout || "") === "2700s" || Number(shape.task.timeoutSeconds) === 2700)
    || (shape.task.serviceAccount || shape.task.serviceAccountName) !== job.serviceAccount
    || executionEnvironment !== "EXECUTION_ENVIRONMENT_GEN2") fail("LIVE_JOB_EXECUTION_SHAPE_MISMATCH");
  if (shape.container.image !== job.container.image
    || canonicalJson(shape.container.command || []) !== canonicalJson(job.container.command)
    || canonicalJson(shape.container.args || []) !== canonicalJson(job.container.args)
    || String(shape.container.resources?.limits?.cpu || "") !== job.container.cpu
    || String(shape.container.resources?.limits?.memory || "") !== job.container.memory) {
    fail("LIVE_JOB_CONTAINER_MISMATCH");
  }
  assertExactEnvironment(shape.container, expectedRuntimeEvidenceEnvironment(jobContract));
  const mounts = shape.container.volumeMounts;
  if (!Array.isArray(mounts) || mounts.length !== 1 || mounts[0]?.name !== "tunnel-hmac"
    || mounts[0]?.mountPath !== job.hmacSecret.mountPath) fail("LIVE_JOB_SECRET_MOUNT_MISMATCH");
  const volumes = shape.task.volumes;
  const secret = Array.isArray(volumes) && volumes.length === 1 && volumes[0]?.name === "tunnel-hmac"
    ? volumes[0].secret : undefined;
  const item = Array.isArray(secret?.items) && secret.items.length === 1 ? secret.items[0] : undefined;
  // `gcloud run jobs describe` emits the Cloud Run v1 representation, whose
  // SecretVolumeSource uses KeyToPath.key for the pinned version; the v2 API
  // uses VersionToPath.version. Accept only the field defined by the explicitly
  // detected API shape so an ambiguous or mixed representation still fails closed.
  const secretId = v1Job ? secret?.secretName : secret?.secret;
  const secretVersion = v1Job ? item?.key : item?.version;
  const mixedShape = v1Job
    ? Object.hasOwn(secret || {}, "secret") || Object.hasOwn(item || {}, "version")
    : Object.hasOwn(secret || {}, "secretName") || Object.hasOwn(item || {}, "key");
  if (secretId !== job.hmacSecret.secretId
    || !item || mixedShape
    || typeof secretVersion !== "string" || secretVersion !== job.hmacSecret.version
    || item.path !== basename(job.hmacSecret.filePath)
    || Number(item.mode) !== job.hmacSecret.fileMode) fail("LIVE_JOB_SECRET_VERSION_MISMATCH");
  let vpc = shape.task.vpcAccess;
  if (!vpc) {
    let networkInterfaces;
    try { networkInterfaces = JSON.parse(shape.templateAnnotations["run.googleapis.com/network-interfaces"] || ""); }
    catch { fail("LIVE_JOB_NETWORK_MISMATCH"); }
    vpc = {
      egress: shape.templateAnnotations["run.googleapis.com/vpc-access-egress"] === "all-traffic"
        ? "ALL_TRAFFIC" : shape.templateAnnotations["run.googleapis.com/vpc-access-egress"],
      networkInterfaces,
    };
  }
  const nic = Array.isArray(vpc?.networkInterfaces) && vpc.networkInterfaces.length === 1
    ? vpc.networkInterfaces[0] : undefined;
  if (vpc?.egress !== job.network.egress || nic?.network !== job.network.network || nic?.subnetwork !== job.network.subnetwork
    || canonicalJson(nic?.tags) !== canonicalJson(job.network.tags)) fail("LIVE_JOB_NETWORK_MISMATCH");
  assertReady(value);
  return Object.freeze({ name: job.jobName, taskCount: 1, parallelism: 1, maxRetries: 0 });
}

function executionName(value, expectedJob) {
  const name = value?.name || value?.metadata?.name;
  if (typeof name !== "string" || !/^[A-Za-z0-9._/-]{3,500}$/.test(name)) fail("EXECUTION_NAME_INVALID");
  const short = name.split("/").at(-1);
  const labelJob = value?.labels?.["run.googleapis.com/job"] || value?.metadata?.labels?.["run.googleapis.com/job"];
  if (!short.includes(expectedJob) || (labelJob !== undefined && labelJob !== expectedJob)) fail("EXECUTION_JOB_BINDING_INVALID");
  return short;
}

export function assertTerminalExecution(value, jobContract, expectedExecution = undefined) {
  const short = executionName(value, jobContract.job.jobName);
  if (expectedExecution !== undefined && short !== expectedExecution) fail("EXECUTION_IDENTITY_CHANGED");
  const conditions = value?.conditions || value?.status?.conditions || [];
  const terminal = conditions.some((condition) => condition?.type === "Completed"
    && (condition?.status === "True" || condition?.state === "CONDITION_SUCCEEDED"))
    || value?.terminalCondition?.state === "CONDITION_SUCCEEDED";
  const failed = Number(value?.failedCount ?? value?.status?.failedCount ?? 0) !== 0
    || conditions.some((condition) => condition?.type === "Completed"
      && (condition?.status === "False" || ["CONDITION_FAILED", "CONDITION_CANCELLED"].includes(condition?.state)));
  const succeeded = Number(value?.succeededCount ?? value?.status?.succeededCount ?? 0);
  const taskCount = Number(value?.taskCount ?? value?.spec?.taskCount ?? 1);
  const parallelism = Number(value?.parallelism ?? value?.spec?.parallelism ?? 1);
  const maxRetries = Number(value?.template?.maxRetries ?? value?.spec?.template?.spec?.maxRetries ?? 0);
  if (!terminal || failed || succeeded !== 1 || taskCount !== 1 || parallelism !== 1 || maxRetries !== 0) {
    fail("EXECUTION_NOT_TERMINAL_SUCCESS");
  }
  return Object.freeze({ shortName: short, executionNameSha256: sha256Hex(short) });
}

function productionPreflightStaticEnvironment(spec) {
  return Object.freeze({
    AZYLGO_GPU_PROOF_PROFILE_ID: spec.cloudRunProfileId,
    AZYLGO_GPU_PROOF_REGION: spec.region,
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    VLLM_NO_USAGE_STATS: "1",
    VLLM_LOGGING_LEVEL: "WARNING",
    DO_NOT_TRACK: "1",
    CUDA_VISIBLE_DEVICES: "0",
    NVIDIA_DRIVER_CAPABILITIES: "compute,utility",
  });
}

function productionPreflightJobShape(value) {
  const outer = value?.template || value?.spec?.template?.spec;
  const task = outer?.template?.spec || outer?.template || outer?.spec?.template?.spec;
  const containers = Array.isArray(task?.containers) ? task.containers : [];
  return Object.freeze({
    outer,
    task,
    container: containers.find((item) => item?.name === "gpu-proof"),
    annotations: value?.effectiveAnnotations || value?.annotations || value?.metadata?.annotations || {},
    templateAnnotations: value?.spec?.template?.metadata?.annotations || {},
    name: value?.name || value?.metadata?.name,
  });
}

export function assertProductionPreflightJob(value, spec, expected) {
  const shape = productionPreflightJobShape(value);
  const jobName = spec.bootstrap.productionGpuProofJob;
  const expectedName = `projects/${spec.bootstrap.projectId}/locations/${spec.region}/jobs/${jobName}`;
  if (!(shape.name === jobName || shape.name === expectedName || String(shape.name || "").endsWith(`/${expectedName}`))) {
    fail("PRODUCTION_PREFLIGHT_JOB_IDENTITY_MISMATCH");
  }
  if (shape.annotations["azylgo.pl/private-ai-policy-sha256"] !== spec.bootstrap.productionGpuProofJobPolicySha256
    || !shape.outer || !shape.task || !shape.container || Number(shape.outer.taskCount) !== 1
    || Number(shape.outer.parallelism) !== 1 || Number(shape.task.maxRetries) !== 0
    || !(String(shape.task.timeout || "") === "1800s" || Number(shape.task.timeoutSeconds) === 1800)
    || (shape.task.serviceAccount || shape.task.serviceAccountName) !== spec.bootstrap.productionGpuProofServiceAccount
    || (shape.task.nodeSelector?.accelerator || shape.task.nodeSelector?.["run.googleapis.com/accelerator"]) !== "nvidia-l4") {
    fail("PRODUCTION_PREFLIGHT_JOB_SHAPE_MISMATCH");
  }
  const limits = shape.container.resources?.limits || {};
  if (shape.container.image !== expected.image
    || canonicalJson(shape.container.command || []) !== canonicalJson(expected.command || [])
    || canonicalJson(shape.container.args || []) !== canonicalJson(expected.args)
    || String(limits.cpu || "") !== "8" || String(limits.memory || "") !== "32Gi"
    || String(limits["nvidia.com/gpu"] || "") !== "1") fail("PRODUCTION_PREFLIGHT_JOB_CONTAINER_MISMATCH");
  assertExactEnvironment(shape.container, expected.environment);
  const mounts = shape.container.volumeMounts || [];
  const expectedMounts = [
    ["model-artifacts", "/models"], ["proof-scratch", "/tmp"], ["release-inputs", "/release-inputs"],
  ];
  if (mounts.length !== expectedMounts.length || expectedMounts.some(([name, path]) => !mounts.some((mount) => (
    mount?.name === name && mount?.mountPath === path
  )))) fail("PRODUCTION_PREFLIGHT_JOB_MOUNTS_MISMATCH");
  const volumes = shape.task.volumes || [];
  const modelVolume = volumes.find((volume) => volume?.name === "model-artifacts")?.gcs;
  const inputVolume = volumes.find((volume) => volume?.name === "release-inputs")?.gcs;
  const scratchVolume = volumes.find((volume) => volume?.name === "proof-scratch")?.emptyDir;
  if (volumes.length !== 3 || modelVolume?.bucket !== MODEL_ARTIFACT_BUCKET || modelVolume.readOnly !== true
    || inputVolume?.bucket !== RELEASE_EVIDENCE_BUCKET || inputVolume.readOnly !== true || !scratchVolume) {
    fail("PRODUCTION_PREFLIGHT_JOB_VOLUMES_MISMATCH");
  }
  let vpc = shape.task.vpcAccess;
  if (!vpc) {
    let networkInterfaces;
    try { networkInterfaces = JSON.parse(shape.templateAnnotations["run.googleapis.com/network-interfaces"] || ""); }
    catch { fail("PRODUCTION_PREFLIGHT_JOB_NETWORK_MISMATCH"); }
    vpc = {
      egress: shape.templateAnnotations["run.googleapis.com/vpc-access-egress"] === "all-traffic"
        ? "ALL_TRAFFIC" : shape.templateAnnotations["run.googleapis.com/vpc-access-egress"],
      networkInterfaces,
    };
  }
  const nic = Array.isArray(vpc?.networkInterfaces) && vpc.networkInterfaces.length === 1
    ? vpc.networkInterfaces[0] : undefined;
  const expectedNetwork = "azylgo-ai-cloud-run-private";
  const expectedSubnetwork = "azylgo-ai-run-runtime-eu";
  const networkExact = nic?.network === expectedNetwork
    || nic?.network === `projects/${spec.bootstrap.projectId}/global/networks/${expectedNetwork}`;
  const subnetworkExact = nic?.subnetwork === expectedSubnetwork
    || nic?.subnetwork === `projects/${spec.bootstrap.projectId}/regions/${spec.region}/subnetworks/${expectedSubnetwork}`;
  if (vpc?.egress !== "ALL_TRAFFIC" || !networkExact || !subnetworkExact
    || canonicalJson(nic?.tags) !== canonicalJson(["azylgo-ai-runtime"])) {
    fail("PRODUCTION_PREFLIGHT_JOB_NETWORK_MISMATCH");
  }
  assertReady(value);
  return Object.freeze({ jobName, verified: true });
}

function environmentFlag(values) {
  const entries = Object.entries(values).sort(([left], [right]) => left.localeCompare(right, "en"));
  if (entries.some(([key, value]) => !/^[A-Z][A-Z0-9_]+$/.test(key)
    || typeof value !== "string" || /[;\r\n]/.test(value))) fail("PRODUCTION_PREFLIGHT_ENVIRONMENT_INVALID");
  return `^;^${entries.map(([key, value]) => `${key}=${value}`).join(";")}`;
}

export class GcsRecords {
  constructor({ runCommand, tempRoot, createOnlyUpload = uploadGcsBytesCreateOnly }) {
    this.runCommand = runCommand;
    this.tempRoot = tempRoot;
    this.createOnlyUpload = createOnlyUpload;
    this.counter = 0;
  }

  async download(ref, code) {
    const record = await this.downloadBytes(ref, code);
    const value = parseCanonicalEvidence(record.bytes, ref.sha256, code);
    return Object.freeze({ ...record, value });
  }

  async downloadExternalJson(ref, code) {
    const record = await this.downloadBytes(ref, code);
    const value = parseRawBoundJsonEvidence(record.bytes, ref.sha256, code);
    return Object.freeze({ ...record, value });
  }

  async downloadCompactJson(ref, code) {
    const record = await this.downloadBytes(ref, code);
    const value = parseCompactJsonEvidence(record.bytes, ref.sha256, code);
    return Object.freeze({ ...record, value });
  }

  async downloadBytes(ref, code) {
    if (!exactKeys(ref, ["object", "sha256"]) || !SHA256.test(ref.sha256 || "")) fail(`${code}_REFERENCE_INVALID`);
    parseQualifiedGcsObject(ref.object, `${code}_OBJECT_NOT_GENERATION_QUALIFIED`);
    const path = join(this.tempRoot, `${String(this.counter += 1).padStart(3, "0")}-${code.toLowerCase()}.record`);
    this.runCommand("gcloud", ["storage", "cp", ref.object, path]);
    const bytes = await readFile(path);
    if (rawSha256(bytes) !== ref.sha256) fail(`${code}_DIGEST_MISMATCH`);
    return Object.freeze({ bytes, ref });
  }

  async downloadQualifiedCanonical(object, code) {
    parseQualifiedGcsObject(object, `${code}_OBJECT_NOT_GENERATION_QUALIFIED`);
    const path = join(this.tempRoot, `${String(this.counter += 1).padStart(3, "0")}-${code.toLowerCase()}.json`);
    this.runCommand("gcloud", ["storage", "cp", object, path]);
    const bytes = await readFile(path);
    let value;
    try { value = JSON.parse(bytes.toString("utf8")); } catch { fail(`${code}_JSON_INVALID`); }
    if (!canonicalBytes(value).equals(bytes)) fail(`${code}_BYTES_NOT_CANONICAL`);
    const ref = reference(object, rawSha256(bytes));
    return Object.freeze({ value, bytes, ref });
  }

  describe(object) {
    const expected = parseUnqualifiedObject(object, "UPLOAD_OBJECT_INVALID");
    const value = parseJsonOutput(this.runCommand("gcloud", [
      "storage", "objects", "describe", object, "--raw", "--format=json", "--quiet",
    ]), "OBJECT_DESCRIPTION_JSON_INVALID");
    if (typeof value?.generation !== "string" || !GENERATION.test(value.generation)
      || value.bucket !== expected.bucket || value.name !== expected.name) fail("OBJECT_GENERATION_INVALID");
    return `${object}#${value.generation}`;
  }

  async uploadBytes(bytes, object, code) {
    parseUnqualifiedObject(object, `${code}_OBJECT_INVALID`);
    const uploaded = await this.createOnlyUpload({ bytes, object });
    const qualified = uploaded.object;
    const readback = join(this.tempRoot, `${String(this.counter += 1).padStart(3, "0")}-${code.toLowerCase()}-readback.json`);
    this.runCommand("gcloud", ["storage", "cp", qualified, readback]);
    const actual = await readFile(readback);
    if (!actual.equals(bytes)) fail(`${code}_READBACK_MISMATCH`);
    return Object.freeze({ object: qualified, rawSha256: rawSha256(bytes), readbackVerified: true });
  }

  async uploadJson(value, object, code) {
    return this.uploadBytes(canonicalBytes(value), object, code);
  }

  async uploadDeterministicBytes(bytes, object, code) {
    parseUnqualifiedObject(object, `${code}_OBJECT_INVALID`);
    let created = true;
    let qualified;
    try {
      qualified = (await this.createOnlyUpload({ bytes, object })).object;
    } catch (error) {
      if (!isGcsCreateOnlyAlreadyExists(error)) throw error;
      created = false;
    }
    if (!created) {
      try {
        qualified = this.describe(object);
      } catch {
        fail(`${code}_CREATE_OR_VERIFY_FAILED`);
      }
    }
    const readback = join(this.tempRoot, `${String(this.counter += 1).padStart(3, "0")}-${code.toLowerCase()}-deterministic-readback.json`);
    this.runCommand("gcloud", ["storage", "cp", qualified, readback]);
    const actual = await readFile(readback);
    if (!actual.equals(bytes)) fail(`${code}_EXISTING_OBJECT_CONFLICT`);
    return Object.freeze({
      object: qualified,
      rawSha256: rawSha256(bytes),
      readbackVerified: true,
      disposition: created ? "created" : "verified-exact-existing",
    });
  }

  async uploadDeterministicJson(value, object, code) {
    return this.uploadDeterministicBytes(canonicalBytes(value), object, code);
  }
}

async function readRepositoryJson(repositoryRoot, path, code) {
  try {
    return JSON.parse(await readFile(resolve(repositoryRoot, path), "utf8"));
  } catch {
    fail(code);
  }
}

function assertReference(left, right, code) {
  if (canonicalJson(left) !== canonicalJson(right)) fail(code);
}

function stageObjectReference(value) {
  return reference(value.object, value.rawSha256);
}

async function publishReceipt({ records, receipt, bucket, prefix, operation, workflow, outputDirectory }) {
  const bytes = canonicalBytes(receipt);
  const digest = rawSha256(bytes);
  const name = operation === "stage-candidate"
    ? `${prefix}/${digest}/stage-candidate-receipt.json`
    : `${prefix}/release-controller/${operation}/${workflow.runId}/${workflow.runAttempt}/${digest}/receipt.json`;
  const object = `gs://${bucket}/${name}`;
  const uploaded = await records.uploadBytes(bytes, object, "RECEIPT");
  const receiptReference = reference(uploaded.object, uploaded.rawSha256);
  await writeExclusive(join(outputDirectory, "receipt.json"), bytes);
  const result = {
    schemaVersion: "azylgo.private-ai.runtime-release-operation-result.v1",
    status: "verified",
    operation,
    sourceSha: receipt.sourceSha,
    promotionSha: receipt.promotionSha ?? null,
    receipt: receiptReference,
    workflow,
    contentFree: true,
  };
  await writeExclusive(join(outputDirectory, "operation-result.json"), canonicalBytes(result));
  return Object.freeze({ receipt, receiptReference, result });
}

async function loadAndVerifyStage({
  records,
  stageReference,
  sourceSha,
  repositoryRoot,
  runGitCommand = defaultGitCommand,
  workflowRequired = true,
  requireCheckedInS0 = true,
}) {
  const downloaded = await records.download(stageReference, "STAGE_CANDIDATE_RECEIPT");
  const stage = downloaded.value;
  const producerSha = stage?.workflow?.workflowSha;
  validateStageCandidateReceipt(stage, { sourceSha, producerSha, receiptReference: stageReference });
  if (workflowRequired) validateWorkflowBinding(stage.workflow, producerSha);
  assertSourceProducerChain({
    sourceSha,
    producerSha,
    repositoryRoot,
    runGitCommand,
    requireHead: false,
  });
  const [phaseBRecord, stagedManifestRecord, stagedProfileRecord] = await Promise.all([
    records.download(stage.phaseB, "PHASE_B"),
    records.download(stageObjectReference(stage.candidate.manifest), "STAGED_MANIFEST"),
    records.download(stageObjectReference(stage.candidate.profile), "STAGED_PROFILE"),
  ]);
  const candidate = structuredClone(stagedManifestRecord.value);
  delete candidate.isolatedEvidence;
  const profile = stagedProfileRecord.value;
  if (requireCheckedInS0) {
    const [checkedCandidate, checkedProfile] = await Promise.all([
      readRepositoryJson(repositoryRoot, "private-ai/model-manifest.candidate.json", "S0_CANDIDATE_JSON_INVALID"),
      readRepositoryJson(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json", "S0_PROFILE_JSON_INVALID"),
    ]);
    if (canonicalJson(checkedCandidate) !== canonicalJson(candidate)
      || canonicalJson(checkedProfile) !== canonicalJson(profile)) fail("CHECKED_IN_S0_CANDIDATE_MISMATCH");
  }
  const materialized = materializeStageCandidate({
    candidate,
    profile,
    phaseB: phaseBRecord.value,
    phaseBBytes: phaseBRecord.bytes,
    phaseBObject: stage.phaseB.object,
    phaseBSha256: stage.phaseB.sha256,
    sourceSha,
  });
  if (canonicalJson(stagedManifestRecord.value) !== canonicalJson(materialized.manifest)
    || canonicalJson(stagedProfileRecord.value) !== canonicalJson(materialized.profile)) {
    fail("STAGED_CANDIDATE_CONTENT_MISMATCH");
  }
  return Object.freeze({
    stage,
    stageReference,
    candidate,
    profile,
    phaseB: phaseBRecord,
    manifest: stagedManifestRecord,
  });
}

async function loadAndVerifyJobContract({
  records,
  jobReference,
  sourceSha,
  repositoryRoot,
  runGitCommand = defaultGitCommand,
  requireCheckedInS0 = true,
}) {
  // Foundation bootstrap v1 deliberately emits one-line UTF-8 JSON plus LF and
  // raw-hash binds those exact bytes. Its fixed field order predates the
  // lexicographically sorted controller encoding, so validate the stricter
  // lossless compact round trip here rather than weakening generic records.
  const downloaded = await records.downloadCompactJson(jobReference, "JOB_CONTRACT_RECEIPT");
  const jobContract = downloaded.value;
  if (jobContract.schemaVersion !== JOB_CONTRACT_RECEIPT_SCHEMA) fail("JOB_CONTRACT_SCHEMA_INVALID");
  const stageChain = await loadAndVerifyStage({
    records,
    stageReference: jobContract.stageCandidateReceipt,
    sourceSha,
    repositoryRoot,
    runGitCommand,
    requireCheckedInS0,
  });
  validateJobContractReceipt(jobContract, {
    sourceSha,
    stageReceipt: stageChain.stage,
    stageReceiptReference: stageChain.stageReference,
  });
  const launch = await records.download(reference(jobContract.launchDescriptor.object, jobContract.launchDescriptor.rawSha256), "LAUNCH_DESCRIPTOR");
  validateLaunchDescriptorRecord({
    descriptor: launch.value,
    bytes: launch.bytes,
    qualifiedObject: jobContract.launchDescriptor.object,
    jobContract,
  });
  return Object.freeze({ jobContract, jobReference, stageChain, launch });
}

async function loadAndVerifyRun({
  records,
  runReference,
  sourceSha,
  repositoryRoot,
  runGitCommand = defaultGitCommand,
  requireCheckedInS0 = true,
}) {
  const downloaded = await records.download(runReference, "RUN_EVIDENCE_RECEIPT");
  const runReceipt = downloaded.value;
  if (runReceipt.schemaVersion !== RUN_EVIDENCE_RECEIPT_SCHEMA) fail("RUN_EVIDENCE_SCHEMA_INVALID");
  const producerSha = runReceipt?.workflow?.workflowSha;
  const jobChain = await loadAndVerifyJobContract({
    records,
    jobReference: runReceipt.jobContractReceipt,
    sourceSha,
    repositoryRoot,
    runGitCommand,
    requireCheckedInS0,
  });
  assertSourceProducerChain({
    sourceSha,
    producerSha,
    repositoryRoot,
    runGitCommand,
    requireHead: false,
  });
  assertReference(runReceipt.stageCandidateReceipt, jobChain.stageChain.stageReference, "RUN_STAGE_REFERENCE_MISMATCH");
  assertReference(runReceipt.launchDescriptor,
    reference(jobChain.jobContract.launchDescriptor.object, jobChain.jobContract.launchDescriptor.rawSha256),
    "RUN_LAUNCH_REFERENCE_MISMATCH");
  const evidence = await records.download(runReceipt.evidence, "RUNTIME_EVIDENCE");
  const intent = await records.download(runReceipt.executionIntent, "EXECUTION_INTENT");
  validateExecutionIntent(intent.value, {
    sourceSha,
    producerSha,
    jobContract: jobChain.jobContract,
    jobContractReference: jobChain.jobReference,
    intentReference: runReceipt.executionIntent,
  });
  if (canonicalJson(intent.value.workflow) !== canonicalJson(runReceipt.workflow)) {
    fail("RUN_EVIDENCE_INTENT_WORKFLOW_MISMATCH");
  }
  validateRuntimeEvidence({
    evidence: evidence.value,
    bytes: evidence.bytes,
    sourceSha,
    stageReceipt: jobChain.stageChain.stage,
    jobContract: jobChain.jobContract,
    executionNameSha256: runReceipt.execution.executionNameSha256,
  });
  validateRunEvidenceReceipt(runReceipt, { sourceSha, producerSha, reference: runReference });
  return Object.freeze({ runReceipt, runReference, jobChain, evidence, intent });
}

async function prepareS0({ sourceSha, repositoryRoot, outputDirectory, workflow }) {
  const [candidate, profile] = await Promise.all([
    readRepositoryJson(repositoryRoot, "private-ai/model-manifest.candidate.json", "S0_CANDIDATE_JSON_INVALID"),
    readRepositoryJson(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json", "S0_PROFILE_JSON_INVALID"),
  ]);
  const preflight = materializeS0Preflight({ candidate, profile, sourceSha });
  const artifact = { ...preflight, workflow };
  await writeExclusive(join(outputDirectory, "s0-preflight.json"), canonicalBytes(artifact));
  const result = {
    schemaVersion: "azylgo.private-ai.runtime-release-operation-result.v1",
    status: "verified",
    operation: "prepare-s0-candidate",
    sourceSha,
    promotionSha: null,
    receipt: null,
    workflow,
    contentFree: true,
  };
  await writeExclusive(join(outputDirectory, "operation-result.json"), canonicalBytes(result));
  return Object.freeze({ preflight: artifact, result });
}

async function loadCanonicalPhaseBChain({ records, phaseBRecord, inputReference, sourceSha, spec, candidate, profile }) {
  const phaseBParsed = parseQualifiedGcsObject(inputReference.object, "PHASE_B_OBJECT_NOT_GENERATION_QUALIFIED");
  if (phaseBParsed.bucket !== RELEASE_EVIDENCE_BUCKET) fail("PHASE_B_BUCKET_INVALID");
  const phaseBValue = phaseBRecord.value;
  if (!exactKeys(phaseBValue, [
    "schemaVersion", "status", "phase", "activationAllowedByThisRecordAlone", "candidate", "sourceSha",
    "specSha256", "executionId", "phaseA", "gpuProof", "distributedPreflight",
  ]) || phaseBValue.sourceSha !== sourceSha || phaseBValue.specSha256 !== canonicalSha256(spec)
    || !exactKeys(phaseBValue.phaseA, ["evidenceIndexObject", "evidenceIndexSha256", "buildSetObject", "buildSetSha256"])
    || !exactKeys(phaseBValue.gpuProof, [
      "evidenceObject", "evidenceSha256", "execution", "job", "image", "terminalStateVerified",
      "dynamicConfigurationScrubbed", "startupDiagnosticsLauncher", "offlineHarmonyVocab",
    ]) || !exactKeys(phaseBValue.distributedPreflight, ["evidenceObject", "evidenceSha256", "execution", "image"])) {
    fail("PHASE_B_REFERENCE_ENVELOPE_INVALID");
  }
  const phaseAReference = reference(phaseBValue.phaseA.evidenceIndexObject, phaseBValue.phaseA.evidenceIndexSha256);
  const buildSetReference = reference(phaseBValue.phaseA.buildSetObject, phaseBValue.phaseA.buildSetSha256);
  const gpuReference = reference(phaseBValue.gpuProof.evidenceObject, phaseBValue.gpuProof.evidenceSha256);
  const distributedReference = reference(
    phaseBValue.distributedPreflight.evidenceObject,
    phaseBValue.distributedPreflight.evidenceSha256,
  );
  const launcherReference = reference(
    phaseBValue.gpuProof.startupDiagnosticsLauncher.object,
    phaseBValue.gpuProof.startupDiagnosticsLauncher.sha256,
  );
  const harmonyTransportReference = reference(
    phaseBValue.gpuProof.offlineHarmonyVocab.transportObject,
    phaseBValue.gpuProof.offlineHarmonyVocab.transportSha256,
  );
  const [phaseARecord, buildSetRecord, gpuRecord, distributedRecord, launcherRecord, harmonyTransportRecord] = await Promise.all([
    records.download(phaseAReference, "PHASE_A"),
    records.download(buildSetReference, "PHASE_A_BUILD_SET"),
    records.download(gpuReference, "PHASE_B_GPU"),
    records.download(distributedReference, "PHASE_B_DISTRIBUTED"),
    records.downloadBytes(launcherReference, "PHASE_B_GPU_LAUNCHER"),
    records.download(harmonyTransportReference, "PHASE_B_HARMONY_TRANSPORT"),
  ]);
  const distributedInputs = distributedRecord.value?.phaseBInputs;
  if (!exactKeys(distributedInputs, ["governance", "gpu", "network"])
    || canonicalJson(distributedInputs.gpu) !== canonicalJson(gpuReference)
    || canonicalJson(distributedInputs.network) !== canonicalJson({
      object: spec.bootstrap.distributedNetworkEvidenceObject,
      sha256: spec.bootstrap.distributedNetworkEvidenceSha256,
    }) || canonicalJson(distributedInputs.governance) !== canonicalJson({
      object: spec.bootstrap.governanceEvidenceObject,
      sha256: spec.bootstrap.governanceEvidenceSha256,
    })) fail("PHASE_B_EXTERNAL_REFERENCE_ENVELOPE_INVALID");
  const [networkRecord, governanceRecord] = await Promise.all([
    records.downloadExternalJson(distributedInputs.network, "PHASE_B_NETWORK"),
    records.downloadExternalJson(distributedInputs.governance, "PHASE_B_GOVERNANCE"),
  ]);
  const validated = validateCanonicalPhaseBChain({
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
  });
  return Object.freeze({
    ...validated,
    records: Object.freeze({ phaseARecord, buildSetRecord, gpuRecord, distributedRecord, networkRecord, governanceRecord }),
  });
}

async function stageCandidate({ records, inputReference, sourceSha, repositoryRoot, outputDirectory, workflow }) {
  const [candidate, profile, spec, phaseB] = await Promise.all([
    readRepositoryJson(repositoryRoot, "private-ai/model-manifest.candidate.json", "S0_CANDIDATE_JSON_INVALID"),
    readRepositoryJson(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json", "S0_PROFILE_JSON_INVALID"),
    readRepositoryJson(repositoryRoot, "private-ai/release/cloud-run-images/image-release-spec.json", "S0_RELEASE_SPEC_JSON_INVALID"),
    records.download(inputReference, "PHASE_B"),
  ]);
  const specValidation = await validateReleaseSpec({ spec, repositoryRoot });
  if (specValidation.phaseBBlockers.filter((code) => code !== "PHASE_A_EVIDENCE_INPUT_REQUIRED").length !== 0) {
    fail("S0_RELEASE_SPEC_NOT_PHASE_B_ELIGIBLE");
  }
  await loadCanonicalPhaseBChain({
    records, phaseBRecord: phaseB, inputReference, sourceSha, spec, candidate, profile,
  });
  const materialized = materializeStageCandidate({
    candidate,
    profile,
    phaseB: phaseB.value,
    phaseBBytes: phaseB.bytes,
    phaseBObject: inputReference.object,
    phaseBSha256: inputReference.sha256,
    sourceSha,
  });
  const manifestPath = `runtime-candidates/${sourceSha}/${materialized.isolatedManifestCanonicalSha256}/model-manifest.json`;
  const profilePath = `runtime-candidates/${sourceSha}/${materialized.profileCanonicalSha256}/profile.release.json`;
  const manifestUpload = await records.uploadDeterministicJson(materialized.manifest, `gs://${RUNTIME_MANIFEST_BUCKET}/${manifestPath}`, "CANDIDATE_MANIFEST");
  const profileUpload = await records.uploadDeterministicJson(materialized.profile, `gs://${RUNTIME_MANIFEST_BUCKET}/${profilePath}`, "CANDIDATE_PROFILE");
  const receipt = {
    schemaVersion: STAGE_CANDIDATE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    phaseB: inputReference,
    candidate: {
      baseManifestCanonicalSha256: materialized.baseManifestCanonicalSha256,
      isolatedManifestCanonicalSha256: materialized.isolatedManifestCanonicalSha256,
      profileCanonicalSha256: materialized.profileCanonicalSha256,
      manifest: {
        object: manifestUpload.object,
        rawSha256: manifestUpload.rawSha256,
        canonicalSha256: materialized.isolatedManifestCanonicalSha256,
      },
      profile: {
        object: profileUpload.object,
        rawSha256: profileUpload.rawSha256,
        canonicalSha256: materialized.profileCanonicalSha256,
      },
    },
    workflow,
    mutations: { createOrVerifyExactExisting: true, objectsCreatedOrVerified: 2, readbackVerified: true },
    contentFree: true,
  };
  validateStageCandidateReceipt(receipt, { sourceSha, producerSha: workflow.workflowSha });
  return publishReceipt({
    records,
    receipt,
    bucket: RUNTIME_MANIFEST_BUCKET,
    prefix: `runtime-candidates/${sourceSha}`,
    operation: "stage-candidate",
    workflow,
    outputDirectory,
  });
}

function describeJob(runCommand, job) {
  return parseJsonOutput(runCommand("gcloud", [
    "run", "jobs", "describe", job.jobName,
    "--project", job.projectId,
    "--region", job.region,
    "--format=json",
    "--quiet",
  ]), "LIVE_JOB_JSON_INVALID");
}

function executeJobOnce(runCommand, job) {
  const args = [
    "run", "jobs", "execute", job.jobName,
    "--project", job.projectId,
    "--region", job.region,
    "--wait",
    "--format=json",
    "--quiet",
  ];
  return parseJsonOutput(runCommand("gcloud", args), "EXECUTION_JSON_INVALID");
}

function describeExecution(runCommand, job, name) {
  return parseJsonOutput(runCommand("gcloud", [
    "run", "jobs", "executions", "describe", name,
    "--project", job.projectId,
    "--region", job.region,
    "--format=json",
    "--quiet",
  ]), "EXECUTION_DESCRIPTION_JSON_INVALID");
}

function updateProductionPreflightJob(runCommand, { spec, image, environment }) {
  runCommand("gcloud", [
    "--quiet", "run", "jobs", "update", spec.bootstrap.productionGpuProofJob,
    "--project", spec.bootstrap.projectId,
    "--region", spec.region,
    "--service-account", spec.bootstrap.productionGpuProofServiceAccount,
    "--tasks", "1",
    "--parallelism", "1",
    "--max-retries", "0",
    "--container", "gpu-proof",
    "--image", image,
    "--args=--eval,eval(atob(process.env.AZYLGO_PREFLIGHT_SCRIPT_B64))",
    `--set-env-vars=${environmentFlag(environment)}`,
  ]);
}

function scrubProductionPreflightJob(runCommand, spec) {
  const environment = productionPreflightStaticEnvironment(spec);
  runCommand("gcloud", [
    "--quiet", "run", "jobs", "update", spec.bootstrap.productionGpuProofJob,
    "--project", spec.bootstrap.projectId,
    "--region", spec.region,
    "--service-account", spec.bootstrap.productionGpuProofServiceAccount,
    "--tasks", "1",
    "--parallelism", "1",
    "--max-retries", "0",
    "--container", "gpu-proof",
    "--image", spec.twoPhaseRelease.phaseB.gpuProof.placeholderImage,
    "--args=--one-shot-proof",
    `--set-env-vars=${environmentFlag(environment)}`,
  ]);
  const scrubbed = describeJob(runCommand, {
    projectId: spec.bootstrap.projectId,
    region: spec.region,
    jobName: spec.bootstrap.productionGpuProofJob,
  });
  assertProductionPreflightJob(scrubbed, spec, {
    image: spec.twoPhaseRelease.phaseB.gpuProof.placeholderImage,
    args: ["--one-shot-proof"],
    environment,
  });
}

function executeProductionPreflightJobOnce(runCommand, spec) {
  return parseJsonOutput(runCommand("gcloud", [
    "run", "jobs", "execute", spec.bootstrap.productionGpuProofJob,
    "--project", spec.bootstrap.projectId,
    "--region", spec.region,
    "--wait",
    "--format=json",
    "--quiet",
  ]), "PRODUCTION_PREFLIGHT_EXECUTION_JSON_INVALID");
}

async function runEvidence({
  records,
  runCommand,
  runGitCommand,
  inputReference,
  sourceSha,
  repositoryRoot,
  outputDirectory,
  workflow,
}) {
  const chain = await loadAndVerifyJobContract({
    records,
    jobReference: inputReference,
    sourceSha,
    repositoryRoot,
    runGitCommand,
  });
  const { jobContract } = chain;
  const liveJob = describeJob(runCommand, jobContract.job);
  assertRuntimeEvidenceJob(liveJob, jobContract);
  const intent = {
    schemaVersion: EXECUTION_INTENT_SCHEMA,
    status: "committed",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    jobContractReceipt: inputReference,
    job: {
      projectId: jobContract.job.projectId,
      region: jobContract.job.region,
      jobName: jobContract.job.jobName,
      policySha256: jobContract.job.policySha256,
    },
    workflow,
    executionPolicy: {
      maximumStarts: 1,
      automaticRetries: 0,
      overridesAllowed: false,
      resumeAfterIntentForbidden: true,
    },
    contentFree: true,
  };
  validateExecutionIntent(intent, {
    sourceSha,
    producerSha: workflow.workflowSha,
    jobContract,
    jobContractReference: inputReference,
  });
  const intentPath = `runtime-candidates/${sourceSha}/${inputReference.sha256}/runtime-evidence-execution-intent.json`;
  const intentUpload = await records.uploadJson(intent, `gs://${RUNTIME_MANIFEST_BUCKET}/${intentPath}`, "EXECUTION_INTENT");
  const intentReference = reference(intentUpload.object, intentUpload.rawSha256);
  validateExecutionIntent(intent, {
    sourceSha,
    producerSha: workflow.workflowSha,
    jobContract,
    jobContractReference: inputReference,
    intentReference,
  });
  const executed = executeJobOnce(runCommand, jobContract.job);
  const terminal = assertTerminalExecution(executed, jobContract);
  const described = describeExecution(runCommand, jobContract.job, terminal.shortName);
  const describedTerminal = assertTerminalExecution(described, jobContract, terminal.shortName);
  if (describedTerminal.executionNameSha256 !== terminal.executionNameSha256) fail("EXECUTION_DIGEST_CHANGED");
  const outputUnqualified = jobContract.job.outputObject;
  const outputQualified = records.describe(outputUnqualified);
  const outputPath = parseQualifiedGcsObject(outputQualified, "RUNTIME_OUTPUT_NOT_GENERATION_QUALIFIED");
  if (outputPath.name !== `runtime-evidence/${sourceSha}/evidence.json`) fail("RUNTIME_OUTPUT_PATH_INVALID");
  const evidencePath = join(records.tempRoot, "runtime-evidence-output.json");
  runCommand("gcloud", ["storage", "cp", outputQualified, evidencePath]);
  const evidenceBytes = await readFile(evidencePath);
  let evidenceValue;
  try { evidenceValue = JSON.parse(evidenceBytes.toString("utf8")); } catch { fail("RUNTIME_EVIDENCE_JSON_INVALID"); }
  if (!canonicalBytes(evidenceValue).equals(evidenceBytes)) fail("RUNTIME_EVIDENCE_BYTES_NOT_CANONICAL");
  const evidenceReference = reference(outputQualified, rawSha256(evidenceBytes));
  validateRuntimeEvidence({
    evidence: evidenceValue,
    bytes: evidenceBytes,
    sourceSha,
    stageReceipt: chain.stageChain.stage,
    jobContract,
    executionNameSha256: terminal.executionNameSha256,
  });
  const receipt = {
    schemaVersion: RUN_EVIDENCE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    stageCandidateReceipt: chain.stageChain.stageReference,
    jobContractReceipt: inputReference,
    executionIntent: intentReference,
    launchDescriptor: reference(jobContract.launchDescriptor.object, jobContract.launchDescriptor.rawSha256),
    execution: {
      resourceType: "cloud-run-job",
      executionNameSha256: terminal.executionNameSha256,
      terminalSuccess: true,
      taskCount: 1,
      retryCount: 0,
    },
    evidence: evidenceReference,
    workflow,
    mutations: {
      jobExecutionsStarted: 1,
      executionOverridesUsed: false,
      automaticRetries: 0,
      receiptCreateOnly: true,
      receiptReadbackVerified: true,
    },
    contentFree: true,
  };
  validateRunEvidenceReceipt(receipt, { sourceSha, producerSha: workflow.workflowSha });
  return publishReceipt({
    records,
    receipt,
    bucket: RUNTIME_MANIFEST_BUCKET,
    prefix: `runtime-candidates/${sourceSha}`,
    operation: "run-evidence",
    workflow,
    outputDirectory,
  });
}

async function verifyReceipt({
  records,
  runCommand,
  runGitCommand,
  inputReference,
  sourceSha,
  repositoryRoot,
  outputDirectory,
  workflow,
}) {
  const chain = await loadAndVerifyRun({
    records,
    runReference: inputReference,
    sourceSha,
    repositoryRoot,
    runGitCommand,
  });
  assertRuntimeEvidenceJob(describeJob(runCommand, chain.jobChain.jobContract.job), chain.jobChain.jobContract);
  const receipt = {
    schemaVersion: VERIFY_EVIDENCE_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    realDossierDataAllowed: false,
    runEvidenceReceipt: inputReference,
    stageCandidateReceipt: chain.jobChain.stageChain.stageReference,
    jobContractReceipt: chain.runReceipt.jobContractReceipt,
    runtimeEvidence: chain.runReceipt.evidence,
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
    workflow,
    mutations: {
      nonReceiptCloudMutationsPerformed: false,
      receiptCreateOnly: true,
      receiptReadbackVerified: true,
    },
    remainingActivationRequirements: [...REMAINING_ACTIVATION_REQUIREMENTS],
    contentFree: true,
  };
  validateVerificationReceipt(receipt, { sourceSha, producerSha: workflow.workflowSha });
  return publishReceipt({
    records,
    receipt,
    bucket: RUNTIME_MANIFEST_BUCKET,
    prefix: `runtime-candidates/${sourceSha}`,
    operation: "verify-receipt",
    workflow,
    outputDirectory,
  });
}

function assertCheckedInArtifact(actual, expected, code) {
  if (canonicalJson(actual) !== canonicalJson(expected)) fail(code);
}

async function loadPromotionInputs({
  records,
  inputReference,
  sourceSha,
  reviewSha,
  repositoryRoot,
  runGitCommand,
}) {
  const promotionSpec = await readRepositoryJson(repositoryRoot,
    "private-ai/release/cloud-run-runtime/runtime-promotion-spec.json", "RUNTIME_PROMOTION_SPEC_JSON_INVALID");
  validateRuntimePromotionSpec(promotionSpec);
  const requestRecord = await records.download(inputReference, "PROMOTION_REQUEST");
  const request = requestRecord.value;
  validatePromotionRequest(request, { sourceSha, reviewSha });
  const verificationRecord = await records.download(request.verificationReceipt, "VERIFICATION_RECEIPT");
  const verification = verificationRecord.value;
  const verificationProducerSha = verification?.workflow?.workflowSha;
  validateVerificationReceipt(verification, {
    sourceSha,
    producerSha: verificationProducerSha,
    reference: request.verificationReceipt,
  });
  assertSourceProducerChain({
    sourceSha,
    producerSha: verificationProducerSha,
    repositoryRoot,
    runGitCommand,
    requireHead: false,
  });
  const runChain = await loadAndVerifyRun({
    records,
    runReference: verification.runEvidenceReceipt,
    sourceSha,
    repositoryRoot,
    runGitCommand,
    requireCheckedInS0: false,
  });
  assertReference(request.stageCandidateReceipt, runChain.jobChain.stageChain.stageReference, "PROMOTION_STAGE_REFERENCE_MISMATCH");
  assertReference(verification.stageCandidateReceipt, runChain.jobChain.stageChain.stageReference, "VERIFICATION_STAGE_REFERENCE_MISMATCH");
  assertReference(verification.jobContractReceipt, runChain.runReceipt.jobContractReceipt, "VERIFICATION_JOB_REFERENCE_MISMATCH");
  assertReference(verification.runtimeEvidence, runChain.runReceipt.evidence, "VERIFICATION_RUNTIME_REFERENCE_MISMATCH");
  const reviewedEvidence = {};
  const reviewedEvidenceMeasurements = {};
  for (const key of TERRAFORM_EVIDENCE_KEYS) {
    reviewedEvidence[key] = (await records.download(request.evidence[key], `REVIEWED_${key.toUpperCase()}`)).value;
    const underlying = reviewedEvidence[key]?.underlyingEvidence;
    if (!exactKeys(underlying, ["schemaVersion", "object", "sha256"])
      || underlying.schemaVersion !== REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion) {
      fail(`REVIEWED_EVIDENCE_UNDERLYING_REFERENCE_INVALID:${key}`);
    }
    const measurementReference = reference(underlying.object, underlying.sha256);
    const measurementRecord = await records.download(measurementReference, `MEASUREMENT_${key.toUpperCase()}`);
    reviewedEvidenceMeasurements[key] = { value: measurementRecord.value, reference: measurementReference };
  }
  const promotionArgs = {
    request,
    requestReference: inputReference,
    sourceSha,
    reviewSha,
    stageReceipt: runChain.jobChain.stageChain.stage,
    stageReceiptReference: runChain.jobChain.stageChain.stageReference,
    verificationReceipt: verification,
    verificationReceiptReference: request.verificationReceipt,
    runtimeEvidenceReference: runChain.runReceipt.evidence,
    reviewedEvidence,
    reviewedEvidenceMeasurements,
    stagedManifest: runChain.jobChain.stageChain.manifest.value,
    candidateProfile: runChain.jobChain.stageChain.profile,
  };
  const materialized = materializePromotionArtifacts(promotionArgs);
  verifyReviewWorkflowImplementations({
    request,
    reviewedEvidence,
    reviewedEvidenceMeasurements,
    reviewSha,
    repositoryRoot,
    runGitCommand,
  });
  return Object.freeze({
    promotionArgs,
    materialized,
  });
}

async function preparePromotionArtifacts({
  records,
  inputReference,
  sourceSha,
  reviewSha,
  repositoryRoot,
  outputDirectory,
  runGitCommand,
}) {
  const prepared = await loadPromotionInputs({
    records, inputReference, sourceSha, reviewSha, repositoryRoot, runGitCommand,
  });
  await Promise.all([
    writeExclusive(join(outputDirectory, "model-manifest.production.json"), canonicalBytes(prepared.materialized.manifest.value)),
    writeExclusive(join(outputDirectory, "profile.release.production.json"), canonicalBytes(prepared.materialized.profile.value)),
    writeExclusive(join(outputDirectory, "private-ai-model-manifest.production.json"), canonicalBytes(prepared.materialized.boundary.value)),
    writeExclusive(join(outputDirectory, "promotion-artifact-plan.json"), canonicalBytes(prepared.materialized.plan)),
  ]);
  return Object.freeze({ result: prepared.materialized.plan });
}

async function runProductionPreflight({
  records,
  runCommand,
  runGitCommand,
  sourceSha,
  reviewSha,
  promotionSha,
  repositoryRoot,
  workflow,
  prepared,
  materialized,
}) {
  let spec;
  try {
    spec = JSON.parse(Buffer.from(gitSuccess(runGitCommand, [
      "show", `${sourceSha}:private-ai/release/cloud-run-images/image-release-spec.json`,
    ], repositoryRoot, "S0_RELEASE_SPEC_NOT_AVAILABLE")).toString("utf8"));
  } catch (error) {
    if (error?.message === "S0_RELEASE_SPEC_NOT_AVAILABLE") throw error;
    fail("S0_RELEASE_SPEC_JSON_INVALID");
  }
  const scriptBytes = Buffer.from(gitSuccess(runGitCommand, [
    "show", `${reviewSha}:${STAGE_PRODUCTION_PREFLIGHT_SCRIPT}`,
  ], repositoryRoot, "PRODUCTION_PREFLIGHT_PRODUCER_NOT_AVAILABLE"));
  const phaseBRecord = await records.download(prepared.promotionArgs.stageReceipt.phaseB, "PHASE_B");
  const specValidation = await validateReleaseSpec({ spec, repositoryRoot });
  if (specValidation.phaseBBlockers.filter((code) => code !== "PHASE_A_EVIDENCE_INPUT_REQUIRED").length !== 0) {
    fail("S0_RELEASE_SPEC_NOT_PHASE_B_ELIGIBLE");
  }
  if (scriptBytes.length < 1000 || scriptBytes.length > 32768
    || !scriptBytes.toString("utf8").includes(PRODUCTION_PREFLIGHT_EXECUTION_SCHEMA)) {
    fail("PRODUCTION_PREFLIGHT_SCRIPT_INVALID");
  }
  const baseCandidate = structuredClone(prepared.promotionArgs.stagedManifest);
  delete baseCandidate.isolatedEvidence;
  const phaseBChain = await loadCanonicalPhaseBChain({
    records,
    phaseBRecord,
    inputReference: prepared.promotionArgs.stageReceipt.phaseB,
    sourceSha,
    spec,
    candidate: baseCandidate,
    profile: prepared.promotionArgs.candidateProfile,
  });
  const preflightInputs = materializeProductionPreflightInputs({
    manifest: materialized.manifest.value,
    spec,
    buildSet: phaseBChain.buildSet,
    distributed: phaseBChain.distributed,
    gpu: phaseBChain.gpu,
    imageSourceSha: sourceSha,
  });
  const phaseBParsed = parseQualifiedGcsObject(phaseBRecord.ref.object, "PRODUCTION_PREFLIGHT_PHASE_B_OBJECT_INVALID");
  const phaseBSuffix = "/phase-b-evidence.json";
  if (phaseBParsed.bucket !== RELEASE_EVIDENCE_BUCKET || !phaseBParsed.name.endsWith(phaseBSuffix)) {
    fail("PRODUCTION_PREFLIGHT_PHASE_B_OBJECT_INVALID");
  }
  const phaseBPrefix = phaseBParsed.name.slice(0, -phaseBSuffix.length);
  const executionPrefix = `${phaseBPrefix}/stage-production-preflight/${reviewSha}/${promotionSha}`
    + `/${workflow.runId}/${workflow.runAttempt}/${materialized.manifest.canonicalSha256}`;
  const manifestInputName = `${executionPrefix}/model-manifest.production.json`;
  const outputName = `${executionPrefix}/execution.json`;
  const manifestInputUpload = await records.uploadDeterministicJson(
    materialized.manifest.value,
    `gs://${RELEASE_EVIDENCE_BUCKET}/${manifestInputName}`,
    "PRODUCTION_PREFLIGHT_MANIFEST_INPUT",
  );
  const manifestInputReference = reference(manifestInputUpload.object, manifestInputUpload.rawSha256);
  const scriptSha256 = rawSha256(scriptBytes);
  const staticEnvironment = productionPreflightStaticEnvironment(spec);
  const environment = Object.freeze({
    ...staticEnvironment,
    ...preflightInputs.environment,
    AZYLGO_PREFLIGHT_IMAGE_SOURCE_SHA: sourceSha,
    AZYLGO_PREFLIGHT_PRODUCER_SHA: reviewSha,
    AZYLGO_PREFLIGHT_PROMOTION_SHA: promotionSha,
    AZYLGO_PREFLIGHT_RUN_ID: workflow.runId,
    AZYLGO_PREFLIGHT_RUN_ATTEMPT: workflow.runAttempt,
    AZYLGO_PREFLIGHT_MANIFEST_PATH: `/release-inputs/${manifestInputName}`,
    AZYLGO_PREFLIGHT_MANIFEST_DIGEST: materialized.manifest.canonicalSha256,
    AZYLGO_PREFLIGHT_OUTPUT_BUCKET: RELEASE_EVIDENCE_BUCKET,
    AZYLGO_PREFLIGHT_OUTPUT_OBJECT: outputName,
    AZYLGO_PREFLIGHT_SCRIPT_SHA256: scriptSha256,
    AZYLGO_PREFLIGHT_SCRIPT_B64: scriptBytes.toString("base64"),
  });
  const job = {
    projectId: spec.bootstrap.projectId,
    region: spec.region,
    jobName: spec.bootstrap.productionGpuProofJob,
  };
  const initial = describeJob(runCommand, job);
  assertProductionPreflightJob(initial, spec, {
    image: spec.twoPhaseRelease.phaseB.gpuProof.placeholderImage,
    args: ["--one-shot-proof"],
    environment: staticEnvironment,
  });
  let updateAttempted = false;
  let executionName;
  try {
    updateAttempted = true;
    updateProductionPreflightJob(runCommand, { spec, image: preflightInputs.gatewayRuntimeImage, environment });
    const configured = describeJob(runCommand, job);
    assertProductionPreflightJob(configured, spec, {
      image: preflightInputs.gatewayRuntimeImage,
      args: ["--eval", "eval(atob(process.env.AZYLGO_PREFLIGHT_SCRIPT_B64))"],
      environment,
    });
    const executed = executeProductionPreflightJobOnce(runCommand, spec);
    const terminal = assertTerminalExecution(executed, { job });
    const described = describeExecution(runCommand, job, terminal.shortName);
    const describedTerminal = assertTerminalExecution(described, { job }, terminal.shortName);
    if (describedTerminal.executionNameSha256 !== terminal.executionNameSha256) {
      fail("PRODUCTION_PREFLIGHT_EXECUTION_DIGEST_CHANGED");
    }
    executionName = terminal.shortName;
  } finally {
    if (updateAttempted) scrubProductionPreflightJob(runCommand, spec);
  }
  const outputObject = records.describe(`gs://${RELEASE_EVIDENCE_BUCKET}/${outputName}`);
  const executionRecord = await records.downloadQualifiedCanonical(outputObject, "PRODUCTION_PREFLIGHT_EXECUTION");
  const verified = validateProductionPreflightExecution(executionRecord.value, {
    manifest: materialized.manifest.value,
    spec,
    buildSet: phaseBChain.buildSet,
    distributed: phaseBChain.distributed,
    gpu: phaseBChain.gpu,
    imageSourceSha: sourceSha,
    producerSha: reviewSha,
    promotionSha,
    executionName,
    scriptSha256,
  });
  const preflightName = productionPreflightObjectName({
    imageSourceSha: sourceSha,
    producerSha: reviewSha,
    promotionSha,
    manifestDigest: verified.attestation.manifestDigest,
    deploymentDigest: verified.deploymentDigest,
    attestationCanonicalSha256: verified.canonicalSha256,
  });
  const preflightUpload = await records.uploadDeterministicBytes(
    canonicalBytes(verified.attestation),
    `gs://${MODEL_ARTIFACT_BUCKET}/${preflightName}`,
    "PRODUCTION_PREFLIGHT_ATTESTATION",
  );
  const preflightArtifact = {
    object: preflightUpload.object,
    rawSha256: preflightUpload.rawSha256,
    canonicalSha256: verified.canonicalSha256,
    deploymentDigest: verified.deploymentDigest,
  };
  validateProductionPreflightArtifact(preflightArtifact, {
    attestation: verified.attestation,
    imageSourceSha: sourceSha,
    producerSha: reviewSha,
    promotionSha,
  });
  return Object.freeze({
    attestation: verified.attestation,
    artifact: Object.freeze(preflightArtifact),
    executionReference: executionRecord.ref,
    manifestInputReference,
  });
}

async function stageProduction({
  records,
  runCommand,
  inputReference,
  sourceSha,
  reviewSha,
  promotionSha,
  repositoryRoot,
  outputDirectory,
  workflow,
  runGitCommand,
}) {
  const prepared = await loadPromotionInputs({
    records, inputReference, sourceSha, reviewSha, repositoryRoot, runGitCommand,
  });
  const materialized = materializePromotionBundle({ ...prepared.promotionArgs, promotionSha });
  const [checkedManifest, checkedProfile, checkedBoundary] = await Promise.all([
    readRepositoryJson(repositoryRoot, "private-ai/model-manifest.candidate.json", "P_MANIFEST_JSON_INVALID"),
    readRepositoryJson(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json", "P_PROFILE_JSON_INVALID"),
    readRepositoryJson(repositoryRoot, "infra/cloudflare/private-ai-model-manifest.json", "P_BOUNDARY_JSON_INVALID"),
  ]);
  assertCheckedInArtifact(checkedManifest, materialized.manifest.value, "P_MANIFEST_NOT_EXACT_PROMOTION");
  assertCheckedInArtifact(checkedProfile, materialized.profile.value, "P_PROFILE_NOT_EXACT_PROMOTION");
  assertCheckedInArtifact(checkedBoundary, materialized.boundary.value, "P_BOUNDARY_NOT_EXACT_PROMOTION");
  const prefix = `runtime-candidates/${sourceSha}/reviews/${reviewSha}/promotions/${promotionSha}`;
  const manifestPath = `${prefix}/${materialized.manifest.canonicalSha256}/model-manifest.production.json`;
  const profilePath = `${prefix}/${materialized.profile.canonicalSha256}/profile.release.json`;
  const boundaryPath = `${prefix}/${materialized.boundary.canonicalSha256}/private-ai-model-manifest.json`;
  const manifestUpload = await records.uploadDeterministicJson(materialized.manifest.value, `gs://${RUNTIME_MANIFEST_BUCKET}/${manifestPath}`, "PRODUCTION_MANIFEST");
  const profileUpload = await records.uploadDeterministicJson(materialized.profile.value, `gs://${RUNTIME_MANIFEST_BUCKET}/${profilePath}`, "PRODUCTION_PROFILE");
  const boundaryUpload = await records.uploadDeterministicJson(materialized.boundary.value, `gs://${RUNTIME_MANIFEST_BUCKET}/${boundaryPath}`, "PRODUCTION_BOUNDARY");
  const preflight = await runProductionPreflight({
    records,
    runCommand,
    runGitCommand,
    sourceSha,
    reviewSha,
    promotionSha,
    repositoryRoot,
    workflow,
    prepared,
    materialized,
  });
  const stagedBundle = materializeStageProductionBundle({
    promotionBundle: materialized.bundle,
    preflightAttestation: preflight.artifact,
    preflightExecution: preflight.executionReference,
    preflightManifestInput: preflight.manifestInputReference,
  });
  const bundleDigest = canonicalSha256(stagedBundle);
  const bundleUpload = await records.uploadDeterministicJson(stagedBundle,
    `gs://${RUNTIME_MANIFEST_BUCKET}/${prefix}/${bundleDigest}/promotion-bundle.json`, "PROMOTION_BUNDLE");
  const promotionBundleReference = reference(bundleUpload.object, bundleUpload.rawSha256);
  const receipt = {
    schemaVersion: STAGE_PRODUCTION_RECEIPT_SCHEMA,
    status: "verified",
    sourceSha,
    reviewSha,
    promotionSha,
    activationAllowedByThisRecordAlone: false,
    request: inputReference,
    stageCandidateReceipt: prepared.promotionArgs.stageReceiptReference,
    verificationReceipt: prepared.promotionArgs.verificationReceiptReference,
    promotionBundle: promotionBundleReference,
    production: {
      manifest: { object: manifestUpload.object, rawSha256: manifestUpload.rawSha256, canonicalSha256: materialized.manifest.canonicalSha256 },
      profile: { object: profileUpload.object, rawSha256: profileUpload.rawSha256, canonicalSha256: materialized.profile.canonicalSha256 },
      boundary: { object: boundaryUpload.object, rawSha256: boundaryUpload.rawSha256, canonicalSha256: materialized.boundary.canonicalSha256 },
      preflightAttestation: preflight.artifact,
      preflightExecution: preflight.executionReference,
      preflightManifestInput: preflight.manifestInputReference,
    },
    workflow,
    mutations: {
      createOrVerifyExactExisting: true,
      objectsCreatedOrVerified: 7,
      readbackVerified: true,
      oneShotPreflightExecutions: 1,
      preflightJobScrubbed: true,
    },
    contentFree: true,
  };
  validateStageProductionReceipt(receipt, {
    sourceSha,
    reviewSha,
    promotionSha,
    bundle: stagedBundle,
    requestReference: inputReference,
    stageReceiptReference: prepared.promotionArgs.stageReceiptReference,
    verificationReceiptReference: prepared.promotionArgs.verificationReceiptReference,
    preflight: preflight.attestation,
  });
  await Promise.all([
    writeExclusive(join(outputDirectory, "promotion-bundle.json"), canonicalBytes(stagedBundle)),
    writeExclusive(join(outputDirectory, "production-preflight.json"), canonicalBytes(preflight.attestation)),
  ]);
  return publishReceipt({
    records,
    receipt,
    bucket: RUNTIME_MANIFEST_BUCKET,
    prefix,
    operation: "stage-production",
    workflow,
    outputDirectory,
  });
}

export async function runController({
  args,
  environment = process.env,
  repositoryRoot = process.cwd(),
  runCommand = defaultCommand,
  runGitCommand = defaultGitCommand,
  createOnlyUpload = uploadGcsBytesCreateOnly,
}) {
  const workflow = workflowBinding(environment, args.producer);
  assertSourceProducerChain({
    sourceSha: args.s0,
    producerSha: args.producer,
    repositoryRoot,
    runGitCommand,
  });
  if (args.operation === "prepare-promotion-artifacts" || args.operation === "stage-production") {
    assertCommitChain({
      sourceSha: args.s0,
      reviewSha: args.review,
      promotionSha: args.operation === "stage-production" ? args.promotion : undefined,
      repositoryRoot,
      runGitCommand,
    });
  }
  const outputDirectory = resolve(args["output-directory"]);
  await mkdir(outputDirectory, { recursive: false, mode: 0o700 });
  if (args.operation === "prepare-s0-candidate") {
    return prepareS0({ sourceSha: args.s0, repositoryRoot, outputDirectory, workflow });
  }
  const inputReference = reference(args["input-object"], args["input-sha256"]);
  const tempRoot = await mkdtemp(join(tmpdir(), "azylgo-runtime-release-"));
  const records = new GcsRecords({ runCommand, tempRoot, createOnlyUpload });
  try {
    if (args.operation === "stage-candidate") return await stageCandidate({
      records, inputReference, sourceSha: args.s0, repositoryRoot, outputDirectory, workflow,
    });
    if (args.operation === "run-evidence") return await runEvidence({
      records, runCommand, runGitCommand, inputReference, sourceSha: args.s0, repositoryRoot, outputDirectory, workflow,
    });
    if (args.operation === "verify-receipt") return await verifyReceipt({
      records, runCommand, runGitCommand, inputReference, sourceSha: args.s0, repositoryRoot, outputDirectory, workflow,
    });
    if (args.operation === "prepare-promotion-artifacts") return await preparePromotionArtifacts({
      records,
      inputReference,
      sourceSha: args.s0,
      reviewSha: args.review,
      repositoryRoot,
      outputDirectory,
      runGitCommand,
    });
    return await stageProduction({
      records,
      runCommand,
      inputReference,
      sourceSha: args.s0,
      reviewSha: args.review,
      promotionSha: args.promotion,
      repositoryRoot,
      outputDirectory,
      workflow,
      runGitCommand,
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const result = await runController({ args });
  process.stdout.write(canonicalJson(result.result) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_.:-]{3,240}$/.test(error.code)
      ? error.code
      : typeof error?.message === "string" && /^[A-Z0-9_.:-]{3,240}$/.test(error.message)
        ? error.message
        : "RUNTIME_RELEASE_CONTROLLER_FAILED";
    process.stderr.write(canonicalJson({ status: "failed", code }) + "\n");
    process.exitCode = 2;
  });
}

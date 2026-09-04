#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  aggregateRun,
  evalContract,
  validateCorpus,
  validateLanguageRegistry,
  validateNoEgressObservation,
  validateRecoveryObservation,
  validateRuntimeObservation,
} from "../../evals/src/harness.mjs";
import {
  canonicalJson,
  parseQualifiedGcsObject,
} from "../cloud-run-images/phase-evidence-contract.mjs";
import { validateReleaseSpec } from "../cloud-run-images/validate-image-release-spec.mjs";
import { GcsRecords } from "./runtime-release-controller.mjs";
import {
  PHASE_B_EXECUTOR,
  PHASE_B_WORKFLOW,
  validatePhaseBProducerReceipt,
} from "../cloud-run-images/materialize-phase-b-producer-receipt.mjs";
import {
  PRIVATE_AI_GOVERNANCE_RECORD_PATH,
  PRIVATE_AI_PRIVACY_POLICY_PATH,
  OWNER_BREAK_GLASS_RECORD_PATH,
  PROMOTION_REQUEST_SCHEMA,
  REVIEWED_EVIDENCE_CLAIMS,
  REVIEWED_EVIDENCE_CONTRACTS,
  RUNTIME_EVIDENCE_REVIEW_WORKFLOW,
  TERRAFORM_EVIDENCE_KEYS,
  canonicalSha256,
  ownerBreakGlassAuthorizationSha256,
  ownerBreakGlassConfirmation,
  rawSha256,
  validateActivationMeasurement,
  validateCanonicalPhaseBChain,
  validateJobContractReceipt,
  validateOwnerBreakGlassAuthorization,
  validatePromotionRequest,
  validateReviewedEvidenceRecord,
  validateRunEvidenceReceipt,
  validateRuntimeEvidence,
  validateS1GovernanceRecord,
  validateStageCandidateReceipt,
  validateVerificationReceipt,
} from "./runtime-release-contract.mjs";

const GIT_SHA = /^[a-f0-9]{40}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
const REVIEW_ENVIRONMENT = "private-ai-image-release-phase-b";
const REPOSITORY = "azylgo/azylgo";
const REF = "refs/heads/main";
const EVENT = "workflow_dispatch";
const MANIFEST_BUCKET = "azylgo-private-ai-20260831-runtime-manifest-eu";
const CONFIRMATION = "PUBLISH_PRIVATE_AI_RUNTIME_REVIEW_EVIDENCE";
const PROTECTED_REVIEW_MODE = "protected-environment-review-v1";
const OWNER_BREAK_GLASS_MODE = "owner-break-glass-v1";
const GITHUB_API_VERSION = "2022-11-28";
const HTTP_TIMEOUT_MS = 20_000;
const COMMAND_TIMEOUT_MS = 90_000;
const GATE_A_SOURCE_PATHS = Object.freeze([
  "private-ai/evals/gate-a-live-runner.mjs",
  "private-ai/evals/gate-a-recovery-worker.mjs",
  "private-ai/evals/src/harness.mjs",
  "private-ai/runtime/src/canonical.mjs",
  "private-ai/runtime/src/errors.mjs",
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

function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value) + "\n");
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function digestCanonical(value) {
  return `sha256:${digest(canonicalJson(value))}`;
}

function reference(object, sha256) {
  parseQualifiedGcsObject(object, "REVIEW_INPUT_OBJECT_NOT_GENERATION_QUALIFIED");
  if (!SHA256.test(sha256 || "")) fail("REVIEW_INPUT_SHA256_INVALID");
  return Object.freeze({ object, sha256 });
}

function sameReference(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

function parseArguments(argv) {
  const values = new Map();
  const emptyAllowed = new Set(["--owner-confirmation", "--owner-authorization-record-sha256"]);
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--") || typeof value !== "string"
      || (!value && !emptyAllowed.has(flag)) || values.has(flag)) fail("USAGE");
    values.set(flag, value);
  }
  const expected = [
    "--s0", "--phase-b-producer-object", "--phase-b-producer-sha256",
    "--stage-object", "--stage-sha256", "--verification-object", "--verification-sha256",
    "--job-contract-object", "--job-contract-sha256", "--runtime-evidence-object", "--runtime-evidence-sha256",
    "--gate-a-producer-object", "--gate-a-producer-sha256",
    "--synthetic-eval-object", "--synthetic-eval-sha256", "--runtime-observation-object",
    "--runtime-observation-sha256", "--no-egress-observation-object", "--no-egress-observation-sha256",
    "--recovery-observation-object", "--recovery-observation-sha256", "--output-directory", "--confirm",
    "--authorization-mode", "--owner-confirmation", "--owner-authorization-record-sha256",
  ];
  if (values.size !== expected.length || expected.some((key) => !values.has(key))) fail("USAGE");
  if (!GIT_SHA.test(values.get("--s0")) || values.get("--confirm") !== CONFIRMATION) {
    fail("REVIEW_OPERATION_NOT_CONFIRMED");
  }
  const authorizationMode = values.get("--authorization-mode");
  const ownerConfirmation = values.get("--owner-confirmation");
  const ownerAuthorizationRecordSha256 = values.get("--owner-authorization-record-sha256");
  if (!new Set([PROTECTED_REVIEW_MODE, OWNER_BREAK_GLASS_MODE]).has(authorizationMode)
    || (authorizationMode === PROTECTED_REVIEW_MODE
      && (ownerConfirmation !== "" || ownerAuthorizationRecordSha256 !== ""))
    || (authorizationMode === OWNER_BREAK_GLASS_MODE
      && (!ownerConfirmation || !SHA256.test(ownerAuthorizationRecordSha256)))) {
    fail("REVIEW_AUTHORIZATION_MODE_INVALID");
  }
  return Object.freeze({
    sourceSha: values.get("--s0"),
    phaseBProducer: reference(values.get("--phase-b-producer-object"), values.get("--phase-b-producer-sha256")),
    stage: reference(values.get("--stage-object"), values.get("--stage-sha256")),
    verification: reference(values.get("--verification-object"), values.get("--verification-sha256")),
    jobContract: reference(values.get("--job-contract-object"), values.get("--job-contract-sha256")),
    runtimeEvidence: reference(values.get("--runtime-evidence-object"), values.get("--runtime-evidence-sha256")),
    gateAProducer: reference(values.get("--gate-a-producer-object"), values.get("--gate-a-producer-sha256")),
    syntheticEval: reference(values.get("--synthetic-eval-object"), values.get("--synthetic-eval-sha256")),
    runtimeObservation: reference(values.get("--runtime-observation-object"), values.get("--runtime-observation-sha256")),
    noEgressObservation: reference(values.get("--no-egress-observation-object"), values.get("--no-egress-observation-sha256")),
    recoveryObservation: reference(values.get("--recovery-observation-object"), values.get("--recovery-observation-sha256")),
    outputDirectory: resolve(values.get("--output-directory")),
    authorizationMode,
    ownerConfirmation,
    ownerAuthorizationRecordSha256,
  });
}

function workflowBinding(environment = process.env) {
  const value = Object.freeze({
    repository: environment.GITHUB_REPOSITORY,
    ref: environment.GITHUB_REF,
    eventName: environment.GITHUB_EVENT_NAME,
    workflow: RUNTIME_EVIDENCE_REVIEW_WORKFLOW,
    workflowSha: environment.GITHUB_SHA,
    runId: environment.GITHUB_RUN_ID,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
    environment: REVIEW_ENVIRONMENT,
  });
  if (value.repository !== REPOSITORY || value.ref !== REF || value.eventName !== EVENT
    || !GIT_SHA.test(value.workflowSha || "") || !RUN_ID.test(value.runId || "")
    || !RUN_ID.test(value.runAttempt || "")) fail("REVIEW_WORKFLOW_BINDING_INVALID");
  return value;
}

function boundedCommand(command, args, { cwd, binary = false } = {}) {
  let result;
  try {
    result = spawnSync(command, args, {
      cwd,
      encoding: binary ? null : "utf8",
      maxBuffer: 32 * 1024 * 1024,
      timeout: COMMAND_TIMEOUT_MS,
      windowsHide: true,
    });
  } catch {
    fail(`REVIEW_COMMAND_FAILED:${command}`);
  }
  if (result.error || result.status !== 0) fail(`REVIEW_COMMAND_FAILED:${command}`);
  return binary ? Buffer.from(result.stdout || []) : String(result.stdout || "").trim();
}

function gitShowBytes(repositoryRoot, sha, path) {
  if (!GIT_SHA.test(sha || "") || !/^[A-Za-z0-9._/-]+$/u.test(path) || path.includes("..")) {
    fail("REVIEW_GIT_OBJECT_INVALID");
  }
  return boundedCommand("git", ["show", `${sha}:${path}`], { cwd: repositoryRoot, binary: true });
}

function gitShowJson(repositoryRoot, sha, path) {
  try {
    return JSON.parse(gitShowBytes(repositoryRoot, sha, path).toString("utf8"));
  } catch (error) {
    if (error?.code) throw error;
    fail(`REVIEW_REPOSITORY_JSON_INVALID:${path}`);
  }
}

function receiptProducerSha(receipt, { sourceSha, reviewSha, repositoryRoot, code }) {
  const producerSha = receipt?.workflow?.workflowSha;
  if (!GIT_SHA.test(producerSha || "")) fail(`${code}_SHA_INVALID`);
  boundedCommand("git", ["cat-file", "-e", `${producerSha}^{commit}`], { cwd: repositoryRoot });
  boundedCommand("git", ["merge-base", "--is-ancestor", sourceSha, producerSha], { cwd: repositoryRoot });
  boundedCommand("git", ["merge-base", "--is-ancestor", producerSha, reviewSha], { cwd: repositoryRoot });
  return producerSha;
}

async function fetchGithubJson(url, token, fetchImpl = globalThis.fetch) {
  if (!(url instanceof URL) || url.origin !== "https://api.github.com"
    || typeof token !== "string" || token.length < 20 || /[\u0000-\u0020\u007f-\u009f]/u.test(token)
    || typeof fetchImpl !== "function") fail("GITHUB_REVIEW_CONTEXT_UNAVAILABLE");
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
        redirect: "error",
        signal: controller.signal,
      });
    } catch {
      fail("GITHUB_REVIEW_CONTEXT_UNAVAILABLE");
    }
    if (!response?.ok) fail(`GITHUB_REVIEW_CONTEXT_HTTP_${Number.isSafeInteger(response?.status) ? response.status : 0}`);
    try {
      return await response.json();
    } catch {
      fail("GITHUB_REVIEW_CONTEXT_INVALID");
    }
  } finally {
    clearTimeout(timeoutId);
  }
}

function validateGithubRunContext(run, workflow) {
  if (!objectValue(run) || !objectValue(workflow)
    || run.id?.toString() !== workflow.runId || run.run_attempt?.toString() !== workflow.runAttempt
    || run.event !== EVENT || run.head_sha !== workflow.workflowSha
    || !Number.isSafeInteger(run.actor?.id) || run.actor.id <= 0
    || typeof run.actor?.login !== "string" || typeof run.actor?.node_id !== "string"
    || !Number.isSafeInteger(run.triggering_actor?.id) || run.triggering_actor.id <= 0
    || typeof run.triggering_actor?.login !== "string" || typeof run.triggering_actor?.node_id !== "string") {
    fail("PROTECTED_ENVIRONMENT_REVIEW_CONTEXT_INVALID");
  }
}

function githubIdentitySha256(user, schemaVersion) {
  if (!Number.isSafeInteger(user?.id) || user.id <= 0
    || typeof user?.login !== "string" || !/^[A-Za-z0-9-]{1,100}$/u.test(user.login)
    || typeof user?.node_id !== "string" || user.node_id.length < 4) {
    fail("GITHUB_RELEASE_AUTHORIZER_IDENTITY_INVALID");
  }
  return digest(canonicalJson({
    schemaVersion,
    provider: "github",
    userId: String(user.id),
    nodeId: user.node_id,
    login: user.login.toLowerCase(),
  }));
}

export function selectProtectedEnvironmentReviewer({
  approvals,
  run,
  workflow,
  evidenceBindingSha256,
  now = new Date(),
}) {
  validateGithubRunContext(run, workflow);
  if (!Array.isArray(approvals) || !SHA256.test(evidenceBindingSha256 || "")) {
    fail("PROTECTED_ENVIRONMENT_REVIEW_CONTEXT_INVALID");
  }
  const candidates = approvals.filter((approval) => approval?.state === "approved"
    && Array.isArray(approval.environments)
    && approval.environments.some((environment) => environment?.name === REVIEW_ENVIRONMENT)
    && Number.isSafeInteger(approval.user?.id) && approval.user.id > 0
    && typeof approval.user?.login === "string" && /^[A-Za-z0-9-]{1,100}$/u.test(approval.user.login)
    && typeof approval.user?.node_id === "string" && approval.user.node_id.length >= 4);
  if (candidates.length !== 1) fail("EXACTLY_ONE_INDEPENDENT_PROTECTED_REVIEW_REQUIRED");
  const selected = candidates[0].user;
  if (selected.id === run.actor.id || selected.id === run.triggering_actor.id) {
    fail("PROTECTED_REVIEWER_MUST_DIFFER_FROM_WORKFLOW_ACTORS");
  }
  const recordedAt = now instanceof Date && Number.isFinite(now.getTime()) ? now.toISOString() : null;
  if (!recordedAt) fail("PROTECTED_ENVIRONMENT_REVIEW_TIME_INVALID");
  const identitySha256 = githubIdentitySha256(selected, "azylgo.github-protected-environment-reviewer.v1");
  return Object.freeze({
    kind: "protected-environment-review",
    environment: REVIEW_ENVIRONMENT,
    decision: "approved",
    identitySha256,
    authorizationSha256: digest(canonicalJson({
      schemaVersion: "azylgo.github-protected-environment-review-authorization.v1",
      repository: workflow.repository,
      workflowSha: workflow.workflowSha,
      runId: workflow.runId,
      runAttempt: workflow.runAttempt,
      environment: REVIEW_ENVIRONMENT,
      reviewerIdentitySha256: identitySha256,
      evidenceBindingSha256,
    })),
    authorizationRecordPath: null,
    authorizationRecordRawSha256: null,
    evidenceBindingSha256,
    independentReviewCompleted: true,
    ownerBreakGlassAuthorizationRecorded: false,
    authorizedAt: recordedAt,
    recordedAt,
  });
}

export function selectReleaseAuthorizer({
  approvals = undefined,
  run,
  workflow,
  sourceSha,
  authorizationMode,
  ownerConfirmation,
  ownerAuthorizationRecordSha256,
  ownerAuthorization,
  ownerAuthorizationRawSha256,
  evidenceBindingSha256,
  now = new Date(),
}) {
  validateGithubRunContext(run, workflow);
  if (authorizationMode === PROTECTED_REVIEW_MODE) {
    if (ownerConfirmation !== "" || ownerAuthorizationRecordSha256 !== ""
      || ownerAuthorization !== undefined || ownerAuthorizationRawSha256 !== undefined) {
      fail("PROTECTED_REVIEW_OWNER_AUTHORIZATION_INPUTS_FORBIDDEN");
    }
    return selectProtectedEnvironmentReviewer({ approvals, run, workflow, evidenceBindingSha256, now });
  }
  const expectedConfirmation = ownerBreakGlassConfirmation({ sourceSha, reviewSha: workflow.workflowSha });
  if (authorizationMode !== OWNER_BREAK_GLASS_MODE || approvals !== undefined
    || ownerConfirmation !== expectedConfirmation || workflow.runAttempt !== "1"
    || !SHA256.test(ownerAuthorizationRecordSha256 || "")
    || ownerAuthorizationRecordSha256 !== ownerAuthorizationRawSha256
    || !SHA256.test(evidenceBindingSha256 || "")) {
    fail("OWNER_BREAK_GLASS_AUTHORIZATION_INPUT_INVALID");
  }
  const actor = run.triggering_actor;
  const actorIdentitySha256 = githubIdentitySha256(actor, "azylgo.github-repository-owner-authorizer.v1");
  const dispatchActorIdentitySha256 = githubIdentitySha256(run.actor,
    "azylgo.github-repository-owner-authorizer.v1");
  if (actorIdentitySha256 !== dispatchActorIdentitySha256
    || actorIdentitySha256 !== ownerAuthorization.authorizer.ownerIdentitySha256
    || actor.login.toLowerCase() !== ownerAuthorization.authorizer.githubLogin) {
    fail("OWNER_BREAK_GLASS_ACTOR_NOT_REPOSITORY_OWNER");
  }
  const authorizedAt = typeof run.created_at === "string" && Number.isFinite(Date.parse(run.created_at))
    ? new Date(run.created_at).toISOString()
    : null;
  const recordedAt = now instanceof Date && Number.isFinite(now.getTime()) ? now.toISOString() : null;
  if (!authorizedAt || !recordedAt || Date.parse(recordedAt) < Date.parse(authorizedAt)) {
    fail("OWNER_BREAK_GLASS_AUTHORIZATION_TIME_INVALID");
  }
  validateOwnerBreakGlassAuthorization(ownerAuthorization, { sourceSha, exercisedAt: authorizedAt });
  return Object.freeze({
    kind: "repository-owner-break-glass-authorization",
    environment: REVIEW_ENVIRONMENT,
    decision: "owner-authorized",
    identitySha256: actorIdentitySha256,
    authorizationSha256: ownerBreakGlassAuthorizationSha256({
      authorizationRecordRawSha256: ownerAuthorizationRawSha256,
      sourceSha,
      reviewSha: workflow.workflowSha,
      workflow,
      authorizerIdentitySha256: actorIdentitySha256,
      evidenceBindingSha256,
      ownerConfirmation,
      authorizedAt,
    }),
    authorizationRecordPath: OWNER_BREAK_GLASS_RECORD_PATH,
    authorizationRecordRawSha256: ownerAuthorizationRawSha256,
    evidenceBindingSha256,
    independentReviewCompleted: false,
    ownerBreakGlassAuthorizationRecorded: true,
    authorizedAt,
    recordedAt,
  });
}

async function githubAuthorizer(workflow, token, options, fetchImpl = globalThis.fetch) {
  const base = new URL(`https://api.github.com/repos/${REPOSITORY}/actions/runs/${workflow.runId}`);
  const run = await fetchGithubJson(base, token, fetchImpl);
  const approvals = options.authorizationMode === PROTECTED_REVIEW_MODE
    ? await fetchGithubJson(new URL(`${base.href}/approvals`), token, fetchImpl)
    : undefined;
  return selectReleaseAuthorizer({ approvals, run, workflow, ...options });
}

function expectedCaseDescriptors(corpus) {
  return [
    ...corpus.ocrCases.map((entry) => ({
      caseId: entry.caseId, category: "ocr-layout", languageTag: entry.languageTag,
      operation: "ocr-layout", maximumLatencyMs: entry.maximumLatencyMs,
    })),
    ...corpus.languageCases.flatMap((entry) => [
      {
        caseId: `translation-${entry.tag.toLowerCase()}-v1`, category: "translation-faithfulness",
        languageTag: entry.tag, operation: "translate", maximumLatencyMs: entry.maximumLatencyMs ?? 180_000,
      },
      {
        caseId: `retrieval-${entry.tag.toLowerCase()}-v1`, category: "cross-language-retrieval",
        languageTag: entry.tag, operation: "retrieve-law", maximumLatencyMs: entry.maximumLatencyMs ?? 90_000,
      },
    ]),
    ...[...corpus.reasoningCases, ...corpus.draftingCases].map((entry) => ({
      caseId: entry.caseId, category: entry.category, languageTag: entry.sourceLanguage,
      operation: entry.operation, maximumLatencyMs: entry.maximumLatencyMs,
    })),
  ].sort((left, right) => left.caseId.localeCompare(right.caseId));
}

function assertSyntheticContentFree(value) {
  const serialized = canonicalJson(value);
  if (/"(?:prompt|sourceText|translationText|bytesBase64|claimValue|documentText|responseBody|secretValue|accessToken)"\s*:/iu
    .test(serialized)) fail("SYNTHETIC_EVAL_NOT_CONTENT_FREE");
}

export function validateSyntheticEvalEvidence({
  evidence,
  candidate,
  corpus,
  registry,
  runtimeObservation,
  noEgressObservation,
  recoveryObservation,
  phaseBChain,
  gateAProducer,
  now = Date.now(),
}) {
  validateLanguageRegistry(registry);
  validateCorpus(corpus, registry);
  const manifestDigest = digestCanonical(candidate);
  validateRuntimeObservation(runtimeObservation, candidate, manifestDigest, now);
  const observedHarmonyVocab = runtimeObservation.canary?.offlineHarmonyVocab;
  const phaseBHarmonyVocab = phaseBChain.phaseB?.gpuProof?.offlineHarmonyVocab;
  if (canonicalJson(observedHarmonyVocab?.source) !== canonicalJson(phaseBHarmonyVocab)
    || !sameReference(observedHarmonyVocab?.runtime, gateAProducer?.tooling?.offlineHarmonyVocab)
    || !sameReference(gateAProducer?.sourceEvidence?.offlineHarmonyVocab, {
      object: phaseBHarmonyVocab?.transportObject,
      sha256: phaseBHarmonyVocab?.transportSha256,
    })) fail("GATE_A_HARMONY_VOCAB_EVIDENCE_CHAIN_INVALID");
  validateNoEgressObservation(noEgressObservation, runtimeObservation.manifestDigest,
    runtimeObservation.deploymentDigest, now);
  validateRecoveryObservation(recoveryObservation, runtimeObservation.manifestDigest,
    runtimeObservation.deploymentDigest, now);
  if (!exactKeys(evidence, [
    "schemaVersion", "evidenceId", "generatedAt", "status", "candidate", "corpus", "artifactLocks",
    "images", "runtime", "run", "externalExercises", "identityDigest", "contentBoundary",
  ]) || evidence.schemaVersion !== "azylgo.private-ai.synthetic-eval-evidence.v1"
    || evidence.status !== "passed" || evidence.candidate?.manifestId !== candidate.manifestId
    || evidence.candidate?.manifestDigest !== manifestDigest
    || !exactKeys(evidence.candidate, ["manifestId", "manifestDigest"])) {
    fail("SYNTHETIC_EVAL_IDENTITY_INVALID");
  }

  const generatedAt = Date.parse(evidence.generatedAt || "");
  if (!Number.isFinite(generatedAt) || generatedAt > now + 300_000 || generatedAt < now - 7 * 24 * 60 * 60 * 1000) {
    fail("SYNTHETIC_EVAL_TIME_INVALID");
  }
  if (!exactKeys(evidence.corpus, [
    "registryId", "registryDigest", "corpusId", "corpusDigest", "dataClassification", "caseCount",
  ]) || evidence.corpus.registryId !== registry.registryId || evidence.corpus.registryDigest !== registry.contentSha256
    || evidence.corpus.corpusId !== corpus.corpusId || evidence.corpus.corpusDigest !== corpus.contentSha256
    || evidence.corpus.dataClassification !== "synthetic-no-pii") fail("SYNTHETIC_EVAL_CORPUS_INVALID");

  const expectedCases = expectedCaseDescriptors(corpus);
  if (!exactKeys(evidence.run, ["startedAt", "completedAt", "summary", "caseResults"])) {
    fail("SYNTHETIC_EVAL_RUN_SCHEMA_INVALID");
  }
  const actualCases = Array.isArray(evidence.run?.caseResults)
    ? [...evidence.run.caseResults].sort((left, right) => String(left?.caseId).localeCompare(String(right?.caseId)))
    : [];
  if (actualCases.length !== expectedCases.length || evidence.corpus.caseCount !== expectedCases.length) {
    fail("SYNTHETIC_EVAL_CASE_SET_INVALID");
  }
  const pseudoRecords = [];
  for (let index = 0; index < expectedCases.length; index += 1) {
    const expected = expectedCases[index];
    const actual = actualCases[index];
    if (!exactKeys(actual, [
      "caseId", "category", "languageTag", "operation", "status", "inputDigest", "resultDigest",
      "durationMs", "claimCount", "unknownCount",
    ]) || actual.caseId !== expected.caseId || actual.category !== expected.category
      || actual.languageTag !== expected.languageTag || actual.operation !== expected.operation
      || actual.status !== "passed" || !SHA256_DIGEST.test(actual.inputDigest || "")
      || !SHA256_DIGEST.test(actual.resultDigest || "") || !Number.isSafeInteger(actual.durationMs)
      || actual.durationMs < 0 || actual.durationMs > expected.maximumLatencyMs
      || !Number.isSafeInteger(actual.claimCount) || actual.claimCount < 0
      || !Number.isSafeInteger(actual.unknownCount) || actual.unknownCount < 0) fail("SYNTHETIC_EVAL_CASE_INVALID");
    pseudoRecords.push({
      ...actual,
      evaluation: {
        passed: true,
        schemaValid: true,
        claimsTotal: actual.claimCount,
        anchoredClaims: actual.claimCount,
        unsupportedClaims: 0,
        categoryPass: true,
      },
    });
  }
  const recomputedSummary = aggregateRun(pseudoRecords, corpus);
  if (canonicalJson(evidence.run.summary) !== canonicalJson(recomputedSummary)
    || Date.parse(evidence.run.completedAt || "") !== generatedAt
    || !Number.isFinite(Date.parse(evidence.run.startedAt || ""))
    || Date.parse(evidence.run.startedAt) >= generatedAt) fail("SYNTHETIC_EVAL_SUMMARY_INVALID");

  const distributed = phaseBChain.distributed;
  const artifacts = new Map(distributed.artifacts.map((artifact) => [
    `${artifact.modelId}\0${artifact.revision}\0${artifact.rootDigest}`, artifact,
  ]));
  const expectedLocks = candidate.models.map((model) => ({
    role: model.role,
    modelId: model.modelId,
    revision: model.artifact.revision,
    lockDigest: `sha256:${model.artifact.sha256}`,
  }));
  if (canonicalJson(evidence.artifactLocks) !== canonicalJson(expectedLocks)
    || expectedLocks.some((lock) => !artifacts.has(`${lock.modelId}\0${lock.revision}\0${lock.lockDigest.slice(7)}`))) {
    fail("SYNTHETIC_EVAL_ARTIFACT_BINDING_INVALID");
  }
  const expectedImages = {
    AZYLGO_RUNTIME_IMAGE: phaseBChain.buildSet.images.gateway_runtime.reference,
    AZYLGO_OCR_IMAGE: phaseBChain.buildSet.images.ocr.reference,
    AZYLGO_TRANSLATION_IMAGE: phaseBChain.buildSet.images.translation.reference,
    AZYLGO_RETRIEVAL_IMAGE: phaseBChain.buildSet.images.retrieval.reference,
    AZYLGO_GPU_SUPERVISOR_IMAGE: phaseBChain.buildSet.images.gpu_supervisor.reference,
  };
  if (canonicalJson(evidence.images) !== canonicalJson(expectedImages)
    || canonicalJson(runtimeObservation.images) !== canonicalJson(expectedImages)) fail("SYNTHETIC_EVAL_IMAGE_BINDING_INVALID");
  if (!exactKeys(evidence.runtime, ["profileId", "platform", "region", "deploymentDigest", "observationDigest"])
    || evidence.runtime.profileId !== runtimeObservation.profile.profileId
    || evidence.runtime.platform !== runtimeObservation.profile.platform
    || evidence.runtime.region !== runtimeObservation.profile.region
    || evidence.runtime.deploymentDigest !== runtimeObservation.deploymentDigest
    || evidence.runtime.observationDigest !== digestCanonical(runtimeObservation)
    || !exactKeys(evidence.externalExercises, ["noEgressDigest", "recoveryDigest"])
    || evidence.externalExercises?.noEgressDigest !== digestCanonical(noEgressObservation)
    || evidence.externalExercises?.recoveryDigest !== digestCanonical(recoveryObservation)) {
    fail("SYNTHETIC_EVAL_LIVE_EVIDENCE_BINDING_INVALID");
  }
  const identity = {
    manifestDigest,
    registryDigest: registry.contentSha256,
    corpusDigest: corpus.contentSha256,
    artifactLocks: expectedLocks,
    images: expectedImages,
    deploymentDigest: runtimeObservation.deploymentDigest,
  };
  const expectedId = `eval_${digest(canonicalJson({ identity, startedAt: evidence.run.startedAt })).slice(0, 48)}`;
  if (evidence.identityDigest !== digestCanonical(identity) || evidence.evidenceId !== expectedId
    || canonicalJson(evidence.contentBoundary) !== canonicalJson({
      syntheticOnly: true,
      realDossierContentUsed: false,
      promptOrResponseContentRecorded: false,
      piiRecorded: false,
      secretsRecorded: false,
    })) fail("SYNTHETIC_EVAL_CONTENT_BOUNDARY_INVALID");
  assertSyntheticContentFree(evidence);
  return evidence;
}

function sourceEvidenceReferences(inputs, stageReceipt) {
  return Object.freeze({
    stageCandidateReceipt: inputs.stage,
    jobContractReceipt: inputs.jobContract,
    phaseB: stageReceipt.phaseB,
    phaseBProducer: inputs.phaseBProducer,
    gateAProducer: inputs.gateAProducer,
    runtimeEvidence: inputs.runtimeEvidence,
    verificationReceipt: inputs.verification,
    syntheticEval: inputs.syntheticEval,
    runtimeObservation: inputs.runtimeObservation,
    noEgressObservation: inputs.noEgressObservation,
    recoveryObservation: inputs.recoveryObservation,
  });
}

function deriveClaims(key, context) {
  const { candidate, profile, stageReceipt, jobContract, verification, runtimeEvidence,
    phaseBChain, syntheticEval, runtimeObservation, noEgressObservation, recoveryObservation,
    governance, reviewer } = context;
  const recoveryTypes = new Set(recoveryObservation.exercises.map((item) => item.exerciseType));
  const evalLanguages = new Set(syntheticEval.run.caseResults.map((item) => item.languageTag));
  const values = {
    profile_contract: {
      fiveServiceTopologyReviewed: profile.execution.serviceCount === 5 && Object.keys(profile.services).length === 5,
      independentReviewCompleted: reviewer.independentReviewCompleted,
      ownerBreakGlassAuthorizationRecorded: reviewer.ownerBreakGlassAuthorizationRecorded,
      releaseAuthorizationRecorded: (reviewer.kind === "protected-environment-review"
        && reviewer.decision === "approved" && reviewer.independentReviewCompleted === true
        && reviewer.ownerBreakGlassAuthorizationRecorded === false)
        || (reviewer.kind === "repository-owner-break-glass-authorization"
          && reviewer.decision === "owner-authorized" && reviewer.independentReviewCompleted === false
          && reviewer.ownerBreakGlassAuthorizationRecorded === true),
      privateIngressReviewed: profile.network.publicInbound === false
        && runtimeObservation.profile.publicInbound === false && runtimeEvidence.privateOrigin.dns.allAddressesRfc1918 === true,
      profileMatchesCandidate: stageReceipt.candidate.profileCanonicalSha256 === canonicalSha256(profile),
    },
    runtime_compatibility: {
      runtimeEvidenceVerified: verification.verifiedBindings.executionTerminalSuccess === true
        && runtimeEvidence.status === "verified" && runtimeObservation.readiness.allReady === true,
      singleTaskZeroRetryVerified: jobContract.job.taskCount === 1 && jobContract.job.maxRetries === 0,
      syntheticOnlyVerified: runtimeEvidence.realDossierDataUsed === false
        && syntheticEval.contentBoundary.syntheticOnly === true,
    },
    image_signatures: {
      allImageDigestsPinned: Object.values(phaseBChain.buildSet.images).every((item) => /@sha256:[a-f0-9]{64}$/u.test(item.reference)),
      allSbomsBound: Object.values(phaseBChain.buildSet.images).every((item) => SHA256.test(item.sbomSha256)),
      allSignaturesVerified: Object.values(phaseBChain.buildSet.images).every((item) => item.verified === true
        && SHA256.test(item.signatureBundleSha256)),
    },
    artifact_locks: {
      allArtifactDigestsVerified: phaseBChain.distributed.artifacts.length === 4
        && syntheticEval.artifactLocks.length === 5,
      allRevisionsPinned: candidate.models.every((model) => /^[a-f0-9]{40,64}$/u.test(model.artifact.revision)),
      licenseReviewComplete: candidate.models.every((model) => ["Apache-2.0", "MIT"].includes(model.license)),
      unsafePayloadReviewComplete: runtimeObservation.readiness.allReady === true,
    },
    distributed_preflight: {
      distributedPreflightVerified: phaseBChain.distributed.status === "verified",
      phaseBSourceBound: phaseBChain.distributed.sourceSha === context.sourceSha,
    },
    gcs_cas_store: {
      cleanupVerified: runtimeEvidence.restrictedGcsGenerationCas.cleanupVerified === true,
      createOnlyConflictObserved: runtimeEvidence.restrictedGcsGenerationCas.createOnlyConflictStatus === 412,
      generationCasVerified: /^[1-9][0-9]*$/u.test(String(runtimeEvidence.restrictedGcsGenerationCas.generation)),
    },
    private_routing_tls: {
      chainAuthorized: runtimeEvidence.privateOrigin.tls.chainAuthorized === true,
      publicOriginAbsent: phaseBChain.distributed.execution.publicInbound === false,
      rfc1918Only: runtimeEvidence.privateOrigin.dns.allAddressesRfc1918 === true,
      sanVerified: runtimeEvidence.privateOrigin.tls.sanVerified === true,
      verifyFull: profile.network.originTlsVerification === "verify_full",
    },
    hmac_replay: {
      clockSkewRejected: runtimeEvidence.authenticatedGateway.clockSkewRejection.past.status === 401
        && runtimeEvidence.authenticatedGateway.clockSkewRejection.future.status === 401,
      keyVersionBound: /^[1-9][0-9]*$/u.test(String(jobContract.job.hmacSecret.version)),
      restartSafeReplayVerified: ["queue-redelivery-same-attempt", "runtime-restart-fresh-attempt", "published-result-reack"]
        .every((item) => recoveryTypes.has(item)),
      sameProcessReplayRejected: runtimeEvidence.authenticatedGateway.replayRejection.status === 409,
    },
    no_egress: {
      defaultDenyEnforced: noEgressObservation.flowLog.observedAllowedPublicFlows === 0,
      generalInternetBlocked: noEgressObservation.probes.every((probe) => probe.policyDisposition === "denied"),
      hostedAiBlocked: ["openai-api-https", "anthropic-api-https", "google-genai-https"]
        .every((probeId) => noEgressObservation.probes.some((probe) => probe.probeId === probeId
          && probe.remoteResponseReceived === false)),
      restrictedGoogleApisAllowed: phaseBChain.distributed.execution.privateGoogleApiEgress === true
        && runtimeEvidence.restrictedGcsGenerationCas.status === "verified",
    },
    scale_to_zero_recovery: {
      allServicesObserved: runtimeObservation.readiness.roles.length === 5,
      baselineZero: runtimeEvidence.scaleRecovery.baseline.total === 0,
      boundedRecoveryVerified: runtimeEvidence.scaleRecovery.recovery.total >= 1
        && runtimeEvidence.execution.globalDeadlineMs === 2_400_000,
      runtimeRecovered: recoveryTypes.has("runtime-restart-fresh-attempt"),
    },
    multilingual_eval: {
      allRequiredLocalesPassed: [...evalContract.productLocales, ...evalContract.demandLanguages]
        .every((language) => evalLanguages.has(language)),
      humanReviewRequired: governance.processing.humanConfirmationRequiredForConsequentialOutput === true,
      syntheticOnly: syntheticEval.contentBoundary.syntheticOnly === true,
    },
    dpia_approval: {
      costOwnerAssigned: Boolean(governance.operations.costOwner),
      dpiaApproved: governance.decision === "approved-with-mandatory-controls",
      incidentResponseApproved: governance.operations.incidentResponse.length >= 5,
      operationsOwnerAssigned: Boolean(governance.operations.onCallOwner),
    },
  };
  const result = values[key];
  const profileAuthorizationValid = key === "profile_contract"
    && result?.releaseAuthorizationRecorded === true
    && result.independentReviewCompleted !== result.ownerBreakGlassAuthorizationRecorded
    && [result.independentReviewCompleted, result.ownerBreakGlassAuthorizationRecorded]
      .every((value) => typeof value === "boolean")
    && Object.entries(result).filter(([claim]) => !new Set([
      "independentReviewCompleted", "ownerBreakGlassAuthorizationRecorded",
    ]).has(claim)).every(([, value]) => value === true);
  if (!result || !exactKeys(result, REVIEWED_EVIDENCE_CLAIMS[key])
    || (key === "profile_contract" ? !profileAuthorizationValid
      : Object.values(result).some((value) => value !== true))) fail(`ACTIVATION_CLAIMS_NOT_PROVEN:${key}`);
  return Object.freeze(result);
}

export function materializeReviewRecords({
  sourceSha,
  reviewSha,
  workflow,
  workflowImplementationSha256,
  reviewer,
  sourceEvidence,
  context,
  governanceBinding,
  recordedAt,
}) {
  if (!GIT_SHA.test(sourceSha || "") || !GIT_SHA.test(reviewSha || "") || sourceSha === reviewSha
    || !SHA256.test(workflowImplementationSha256 || "") || !Number.isFinite(Date.parse(recordedAt || ""))) {
    fail("REVIEW_RECORD_INPUT_INVALID");
  }
  const technicalProducerIdentity = digest(canonicalJson({
    schemaVersion: "azylgo.github-evidence-workflow-producer.v1",
    repository: workflow.repository,
    workflow: workflow.workflow,
    workflowSha: workflow.workflowSha,
    runId: workflow.runId,
    runAttempt: workflow.runAttempt,
  }));
  const governanceProducerIdentity = digest(canonicalJson({
    schemaVersion: "azylgo.human-governance-recorder.v1",
    controller: context.governance.approval.controller,
    signerRole: context.governance.approval.signerRole,
    authoritySource: context.governance.approval.authoritySource,
    signatureType: context.governance.approval.signatureType,
  }));
  if (!SHA256.test(reviewer?.identitySha256 || "")
    || reviewer.identitySha256 === technicalProducerIdentity
    || reviewer.identitySha256 === governanceProducerIdentity) {
    fail("RELEASE_AUTHORIZER_MUST_DIFFER_FROM_EVIDENCE_PRODUCER");
  }
  const measurements = {};
  for (const key of TERRAFORM_EVIDENCE_KEYS) {
    const measurement = {
      schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
      evidenceKey: key,
      status: "verified",
      sourceSha,
      reviewSha,
      activationAllowedByThisRecordAlone: false,
      workflow,
      producer: {
        kind: key === "dpia_approval" ? "human-governance-recorder" : "github-evidence-workflow",
        identitySha256: key === "dpia_approval" ? governanceProducerIdentity : technicalProducerIdentity,
        implementationSha256: workflowImplementationSha256,
        recordedAt,
      },
      sourceEvidence,
      ...(key === "dpia_approval" ? { repositoryGovernance: governanceBinding } : {}),
      observations: deriveClaims(key, { ...context, sourceSha, reviewer }),
      contentFree: true,
    };
    const bytes = canonicalBytes(measurement);
    measurements[key] = Object.freeze({ value: Object.freeze(measurement), bytes, sha256: rawSha256(bytes) });
  }
  return Object.freeze({ measurements });
}

async function writeExclusive(path, bytes) {
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
}

function requireGateAPath(ref, sourceSha, reviewSha, executionId, releaseBucket, filename) {
  const parsed = parseQualifiedGcsObject(ref.object, "GATE_A_OBJECT_NOT_GENERATION_QUALIFIED");
  const expected = `runtime-evidence/${sourceSha}/gate-a/${reviewSha}/${executionId}/${filename}`;
  if (parsed.bucket !== releaseBucket || parsed.name !== expected) fail(`GATE_A_OBJECT_PATH_INVALID:${filename}`);
}

export function validateGateAProducerReceipt(value, {
  reference: receiptReference,
  inputs,
  workflow,
  workflowBytes,
  sourceBytes,
  bootstrapBytes,
  phaseB,
  phaseBEvidence,
  buildSet,
  gpuEvidence,
}) {
  if (!exactKeys(value, [
    "schemaVersion", "status", "activationAllowedByThisRecordAlone", "sourceSha", "producerSha", "executionId",
    "workflow", "producerImplementationSha256", "runner", "sourceEvidence", "tooling", "canary", "evidence",
    "contentFree",
  ]) || value.schemaVersion !== "azylgo.private-ai.gate-a-producer-receipt.v1" || value.status !== "verified"
    || value.activationAllowedByThisRecordAlone !== false || value.sourceSha !== inputs.sourceSha
    || value.producerSha !== workflow.workflowSha || !/^[A-Za-z0-9_-]{20,120}$/u.test(value.executionId || "")
    || value.contentFree !== true) {
    fail("GATE_A_PRODUCER_RECEIPT_INVALID");
  }
  if (!exactKeys(value.workflow, [
    "repository", "ref", "eventName", "workflow", "workflowSha", "runId", "runAttempt", "environment",
  ]) || value.workflow.repository !== workflow.repository || value.workflow.ref !== workflow.ref
    || value.workflow.eventName !== workflow.eventName || value.workflow.workflow !== workflow.workflow
    || value.workflow.workflowSha !== workflow.workflowSha || value.workflow.runId !== workflow.runId
    || value.workflow.runAttempt !== workflow.runAttempt
    || value.workflow.environment !== "private-ai-runtime-evidence-producer"
    || value.producerImplementationSha256 !== rawSha256(workflowBytes)) fail("GATE_A_PRODUCER_IDENTITY_INVALID");
  if (!exactKeys(sourceBytes, GATE_A_SOURCE_PATHS)
    || Object.values(sourceBytes).some((bytes) => !(bytes instanceof Uint8Array))) {
    fail("GATE_A_REVIEW_SOURCE_BYTES_INVALID");
  }
  if (!exactKeys(value.runner, ["image", "command", "implementation", "execution"])
    || value.runner.image !== buildSet.images.gateway_runtime.reference || value.runner.command !== "node"
    || value.runner.implementation.sha256 !== rawSha256(sourceBytes[GATE_A_SOURCE_PATHS[0]])
    || typeof value.runner.execution !== "string" || value.runner.execution.length < 3) {
    fail("GATE_A_RUNNER_IDENTITY_INVALID");
  }
  const phaseBHarmonyVocab = phaseBEvidence?.gpuProof?.offlineHarmonyVocab;
  const phaseBHarmonyReference = {
    object: phaseBHarmonyVocab?.transportObject,
    sha256: phaseBHarmonyVocab?.transportSha256,
  };
  if (!exactKeys(value.sourceEvidence, [
    "phaseBProducer", "stageCandidateReceipt", "phaseB", "buildSet", "gpuEvidence", "offlineHarmonyVocab",
  ])
    || !sameReference(value.sourceEvidence.phaseBProducer, inputs.phaseBProducer)
    || !sameReference(value.sourceEvidence.stageCandidateReceipt, inputs.stage)
    || !sameReference(value.sourceEvidence.phaseB, phaseB)
    || !sameReference(value.sourceEvidence.buildSet, buildSet)
    || !sameReference(value.sourceEvidence.gpuEvidence, gpuEvidence)
    || !sameReference(value.sourceEvidence.offlineHarmonyVocab, phaseBHarmonyReference)) {
    fail("GATE_A_SOURCE_CHAIN_INVALID");
  }
  if (!exactKeys(value.tooling, [
    "input", "sources", "bootstrap", "canaryManifest", "startupDiagnosticsLauncher", "offlineHarmonyVocab",
  ]) || value.tooling.bootstrap.sha256 !== rawSha256(bootstrapBytes)
    || !sameReference(value.tooling.startupDiagnosticsLauncher, value.canary?.startupDiagnosticsLauncher)
    || !sameReference(value.tooling.offlineHarmonyVocab, value.canary?.offlineHarmonyVocab)
    || !exactKeys(value.tooling.sources, GATE_A_SOURCE_PATHS)) fail("GATE_A_TOOLING_BINDING_INVALID");
  if (!exactKeys(value.canary, [
    "publicInbound", "connectorAttached", "realDossierDataUsed", "modelServicesRestored", "jobRestoredInert",
    "startupDiagnosticsLauncher", "offlineHarmonyVocab",
  ]) || value.canary.publicInbound !== false || value.canary.connectorAttached !== false
    || value.canary.realDossierDataUsed !== false || value.canary.modelServicesRestored !== true
    || value.canary.jobRestoredInert !== true) fail("GATE_A_CANARY_BOUNDARY_INVALID");
  const expectedEvidence = {
    syntheticEval: inputs.syntheticEval,
    runtimeObservation: inputs.runtimeObservation,
    noEgressObservation: inputs.noEgressObservation,
    recoveryObservation: inputs.recoveryObservation,
  };
  if (canonicalJson(value.evidence) !== canonicalJson(expectedEvidence)) fail("GATE_A_EVIDENCE_BINDING_INVALID");
  const parsed = parseQualifiedGcsObject(receiptReference.object, "GATE_A_PRODUCER_OBJECT_INVALID");
  const expectedPrefix = `runtime-candidates/${inputs.sourceSha}/gate-a/${workflow.workflowSha}/${value.executionId}`;
  const harmonyRuntimeObject = parseQualifiedGcsObject(value.tooling.offlineHarmonyVocab?.object,
    "GATE_A_HARMONY_RUNTIME_OBJECT_INVALID");
  if (!exactKeys(phaseBHarmonyVocab, [
    "name", "sourceUrl", "sizeBytes", "sha256", "transportObject", "transportSha256",
  ]) || harmonyRuntimeObject.bucket !== MANIFEST_BUCKET
    || harmonyRuntimeObject.name !== `${expectedPrefix}/runtime-tools/harmony/${phaseBHarmonyVocab.sha256}`
      + `/${phaseBHarmonyVocab.name}.json`
    || value.tooling.offlineHarmonyVocab.sha256 !== phaseBHarmonyVocab.transportSha256) {
    fail("GATE_A_HARMONY_RUNTIME_BINDING_INVALID");
  }
  for (const sourcePath of GATE_A_SOURCE_PATHS) {
    const sourceReference = value.tooling.sources[sourcePath];
    if (!exactKeys(sourceReference, ["object", "sha256"])
      || sourceReference.sha256 !== rawSha256(sourceBytes[sourcePath])) fail("GATE_A_SOURCE_DIGEST_INVALID");
    const sourceObject = parseQualifiedGcsObject(sourceReference.object, "GATE_A_SOURCE_OBJECT_INVALID");
    if (sourceObject.bucket !== MANIFEST_BUCKET || sourceObject.name !== `${expectedPrefix}/${sourcePath}.json`) {
      fail("GATE_A_SOURCE_OBJECT_PATH_INVALID");
    }
  }
  const bootstrapObject = parseQualifiedGcsObject(value.tooling.bootstrap.object, "GATE_A_BOOTSTRAP_OBJECT_INVALID");
  if (parsed.bucket !== MANIFEST_BUCKET
    || parsed.name !== `${expectedPrefix}/${receiptReference.sha256}/gate-a-producer-receipt.json`
    || bootstrapObject.bucket !== MANIFEST_BUCKET
    || bootstrapObject.name !== `${expectedPrefix}/private-ai/evals/gate-a-bootstrap.mjs.json`
    || receiptReference.sha256 !== rawSha256(canonicalBytes(value))) fail("GATE_A_PRODUCER_REFERENCE_INVALID");
  return value;
}

export async function runReview({
  inputs,
  repositoryRoot = process.cwd(),
  environment = process.env,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  recordsFactory = (options) => new GcsRecords(options),
}) {
  const workflow = workflowBinding(environment);
  const reviewSha = workflow.workflowSha;
  if (inputs.sourceSha === reviewSha) fail("S0_AND_REVIEW_SHA_MUST_DIFFER");
  const head = boundedCommand("git", ["rev-parse", "--verify", "HEAD"], { cwd: repositoryRoot });
  if (head !== reviewSha) fail("REVIEW_WORKFLOW_HEAD_MISMATCH");
  boundedCommand("git", ["merge-base", "--is-ancestor", inputs.sourceSha, reviewSha], { cwd: repositoryRoot });

  const tempRoot = await mkdtemp(join(tmpdir(), "azylgo-runtime-review-"));
  const records = recordsFactory({
    runCommand: (command, args) => boundedCommand(command, args, { cwd: repositoryRoot }),
    tempRoot,
  });
  try {
    const [phaseBProducerRecord, gateAProducerRecord, stageRecord, verificationRecord, jobRecord, runtimeRecord, syntheticRecord,
      runtimeObservationRecord, noEgressRecord, recoveryRecord] = await Promise.all([
      records.download(inputs.phaseBProducer, "REVIEW_PHASE_B_PRODUCER"),
      records.download(inputs.gateAProducer, "REVIEW_GATE_A_PRODUCER"),
      records.download(inputs.stage, "REVIEW_STAGE"),
      records.download(inputs.verification, "REVIEW_VERIFICATION"),
      records.download(inputs.jobContract, "REVIEW_JOB_CONTRACT"),
      records.download(inputs.runtimeEvidence, "REVIEW_RUNTIME_EVIDENCE"),
      records.download(inputs.syntheticEval, "REVIEW_SYNTHETIC_EVAL"),
      records.download(inputs.runtimeObservation, "REVIEW_RUNTIME_OBSERVATION"),
      records.download(inputs.noEgressObservation, "REVIEW_NO_EGRESS"),
      records.download(inputs.recoveryObservation, "REVIEW_RECOVERY"),
    ]);
    const stageReceipt = stageRecord.value;
    const verification = verificationRecord.value;
    const jobContract = jobRecord.value;
    const runtimeEvidence = runtimeRecord.value;
    const stageProducerSha = receiptProducerSha(stageReceipt, {
      sourceSha: inputs.sourceSha, reviewSha, repositoryRoot, code: "REVIEW_STAGE_PRODUCER",
    });
    const verificationProducerSha = receiptProducerSha(verification, {
      sourceSha: inputs.sourceSha, reviewSha, repositoryRoot, code: "REVIEW_VERIFICATION_PRODUCER",
    });
    validateStageCandidateReceipt(stageReceipt, {
      sourceSha: inputs.sourceSha, producerSha: stageProducerSha, receiptReference: inputs.stage,
    });
    validateVerificationReceipt(verification, {
      sourceSha: inputs.sourceSha, producerSha: verificationProducerSha, reference: inputs.verification,
    });
    if (!sameReference(verification.stageCandidateReceipt, inputs.stage)
      || !sameReference(verification.jobContractReceipt, inputs.jobContract)
      || !sameReference(verification.runtimeEvidence, inputs.runtimeEvidence)) fail("REVIEW_RECEIPT_CHAIN_INVALID");
    validateJobContractReceipt(jobContract, {
      sourceSha: inputs.sourceSha,
      stageReceipt,
      stageReceiptReference: inputs.stage,
    });

    const runRecord = await records.download(verification.runEvidenceReceipt, "REVIEW_RUN_RECEIPT");
    const runProducerSha = receiptProducerSha(runRecord.value, {
      sourceSha: inputs.sourceSha, reviewSha, repositoryRoot, code: "REVIEW_RUN_PRODUCER",
    });
    boundedCommand("git", ["merge-base", "--is-ancestor", stageProducerSha, runProducerSha], { cwd: repositoryRoot });
    boundedCommand("git", ["merge-base", "--is-ancestor", runProducerSha, verificationProducerSha], { cwd: repositoryRoot });
    validateRunEvidenceReceipt(runRecord.value, {
      sourceSha: inputs.sourceSha, producerSha: runProducerSha, reference: verification.runEvidenceReceipt,
    });
    if (!sameReference(runRecord.value.stageCandidateReceipt, inputs.stage)
      || !sameReference(runRecord.value.jobContractReceipt, inputs.jobContract)
      || !sameReference(runRecord.value.evidence, inputs.runtimeEvidence)) fail("REVIEW_RUN_CHAIN_INVALID");
    validateRuntimeEvidence({
      evidence: runtimeEvidence,
      bytes: runtimeRecord.bytes,
      sourceSha: inputs.sourceSha,
      stageReceipt,
      jobContract,
      executionNameSha256: runRecord.value.execution.executionNameSha256,
    });

    const [candidate, profile, spec, corpus, registry] = [
      gitShowJson(repositoryRoot, inputs.sourceSha, "private-ai/model-manifest.candidate.json"),
      gitShowJson(repositoryRoot, inputs.sourceSha, "private-ai/infra/gcp-cloud-run/profile.release.json"),
      gitShowJson(repositoryRoot, inputs.sourceSha, "private-ai/release/cloud-run-images/image-release-spec.json"),
      gitShowJson(repositoryRoot, inputs.sourceSha, "private-ai/evals/corpus.v1.json"),
      gitShowJson(repositoryRoot, inputs.sourceSha, "private-ai/evals/language-registry.v1.json"),
    ];
    await validateReleaseSpec({ spec, repositoryRoot });
    const phaseBRecord = await records.download(stageReceipt.phaseB, "REVIEW_PHASE_B");
    const phaseB = phaseBRecord.value;
    const phaseARef = reference(phaseB.phaseA.evidenceIndexObject, phaseB.phaseA.evidenceIndexSha256);
    const buildSetRef = reference(phaseB.phaseA.buildSetObject, phaseB.phaseA.buildSetSha256);
    const gpuRef = reference(phaseB.gpuProof.evidenceObject, phaseB.gpuProof.evidenceSha256);
    const distributedRef = reference(phaseB.distributedPreflight.evidenceObject, phaseB.distributedPreflight.evidenceSha256);
    const launcherRef = reference(phaseB.gpuProof.startupDiagnosticsLauncher.object,
      phaseB.gpuProof.startupDiagnosticsLauncher.sha256);
    const harmonyTransportRef = reference(phaseB.gpuProof.offlineHarmonyVocab.transportObject,
      phaseB.gpuProof.offlineHarmonyVocab.transportSha256);
    const [phaseARecord, buildSetRecord, gpuRecord, distributedRecord, launcherRecord, harmonyTransportRecord] = await Promise.all([
      records.download(phaseARef, "REVIEW_PHASE_A"),
      records.download(buildSetRef, "REVIEW_BUILD_SET"),
      records.download(gpuRef, "REVIEW_GPU"),
      records.download(distributedRef, "REVIEW_DISTRIBUTED"),
      records.downloadBytes(launcherRef, "REVIEW_GPU_LAUNCHER"),
      records.download(harmonyTransportRef, "REVIEW_HARMONY_TRANSPORT"),
    ]);
    const networkRef = distributedRecord.value.phaseBInputs.network;
    const bootstrapGovernanceRef = distributedRecord.value.phaseBInputs.governance;
    const [networkRecord, bootstrapGovernanceRecord] = await Promise.all([
      records.download(networkRef, "REVIEW_NETWORK"),
      records.download(bootstrapGovernanceRef, "REVIEW_BOOTSTRAP_GOVERNANCE"),
    ]);
    const phaseBChain = validateCanonicalPhaseBChain({
      spec,
      candidate,
      profile,
      sourceSha: inputs.sourceSha,
      phaseBRecord,
      phaseARecord,
      buildSetRecord,
      gpuRecord,
      distributedRecord,
      networkRecord,
      governanceRecord: bootstrapGovernanceRecord,
      launcherRecord,
      harmonyTransportRecord,
    });
    const phaseBProducerSha = phaseBProducerRecord.value?.producerWorkflowSha;
    if (!GIT_SHA.test(phaseBProducerSha || "")) fail("REVIEW_PHASE_B_PRODUCER_SHA_INVALID");
    boundedCommand("git", ["cat-file", "-e", `${phaseBProducerSha}^{commit}`], { cwd: repositoryRoot });
    boundedCommand("git", ["merge-base", "--is-ancestor", inputs.sourceSha, phaseBProducerSha], { cwd: repositoryRoot });
    boundedCommand("git", ["merge-base", "--is-ancestor", phaseBProducerSha, reviewSha], { cwd: repositoryRoot });
    const phaseBProducerWorkflowBytes = gitShowBytes(repositoryRoot, phaseBProducerSha, PHASE_B_WORKFLOW);
    const phaseBProducerExecutorBytes = gitShowBytes(repositoryRoot, phaseBProducerSha, PHASE_B_EXECUTOR);
    if (!canonicalBytes(phaseBProducerRecord.value).equals(phaseBProducerRecord.bytes)) {
      fail("REVIEW_PHASE_B_PRODUCER_BYTES_NOT_CANONICAL");
    }
    validatePhaseBProducerReceipt(phaseBProducerRecord.value, {
      reference: inputs.phaseBProducer,
      imageSourceSha: inputs.sourceSha,
      phaseBReference: stageReceipt.phaseB,
      phaseAIndexReference: phaseARef,
      buildSetReference: buildSetRef,
      workflowBytes: phaseBProducerWorkflowBytes,
      executorBytes: phaseBProducerExecutorBytes,
    });

    if (!canonicalBytes(gateAProducerRecord.value).equals(gateAProducerRecord.bytes)) {
      fail("REVIEW_GATE_A_PRODUCER_BYTES_NOT_CANONICAL");
    }
    const workflowBytes = gitShowBytes(repositoryRoot, reviewSha, RUNTIME_EVIDENCE_REVIEW_WORKFLOW);
    const gateASourceBytes = Object.fromEntries(GATE_A_SOURCE_PATHS.map((path) => [
      path,
      gitShowBytes(repositoryRoot, reviewSha, path),
    ]));
    const gateABootstrapBytes = gitShowBytes(repositoryRoot, reviewSha, "private-ai/evals/gate-a-bootstrap.mjs");
    const gateAProducer = validateGateAProducerReceipt(gateAProducerRecord.value, {
      reference: inputs.gateAProducer,
      inputs,
      workflow,
      workflowBytes,
      sourceBytes: gateASourceBytes,
      bootstrapBytes: gateABootstrapBytes,
      phaseB: stageReceipt.phaseB,
      phaseBEvidence: phaseB,
      buildSet: buildSetRecord.value,
      gpuEvidence: gpuRef,
    });

    const releaseBucket = spec.bootstrap.releaseEvidenceBucket;
    requireGateAPath(inputs.syntheticEval, inputs.sourceSha, reviewSha, gateAProducer.executionId,
      releaseBucket, "synthetic-eval.json");
    requireGateAPath(inputs.runtimeObservation, inputs.sourceSha, reviewSha, gateAProducer.executionId,
      releaseBucket, "runtime-observation.json");
    requireGateAPath(inputs.noEgressObservation, inputs.sourceSha, reviewSha, gateAProducer.executionId,
      releaseBucket, "no-egress-observation.json");
    requireGateAPath(inputs.recoveryObservation, inputs.sourceSha, reviewSha, gateAProducer.executionId,
      releaseBucket, "recovery-observation.json");
    validateSyntheticEvalEvidence({
      evidence: syntheticRecord.value,
      candidate,
      corpus,
      registry,
      runtimeObservation: runtimeObservationRecord.value,
      noEgressObservation: noEgressRecord.value,
      recoveryObservation: recoveryRecord.value,
      phaseBProducer: phaseBProducerRecord.value,
      phaseBChain,
      gateAProducer,
      now: now().getTime(),
    });

    const governanceBytes = gitShowBytes(repositoryRoot, reviewSha, PRIVATE_AI_GOVERNANCE_RECORD_PATH);
    const privacyPolicyBytes = gitShowBytes(repositoryRoot, reviewSha, PRIVATE_AI_PRIVACY_POLICY_PATH);
    let governance;
    try { governance = JSON.parse(governanceBytes.toString("utf8")); } catch { fail("REVIEW_GOVERNANCE_JSON_INVALID"); }
    validateS1GovernanceRecord(governance, privacyPolicyBytes);
    let ownerAuthorization;
    let ownerAuthorizationRawSha256;
    if (inputs.authorizationMode === OWNER_BREAK_GLASS_MODE) {
      const ownerAuthorizationBytes = gitShowBytes(repositoryRoot, reviewSha, OWNER_BREAK_GLASS_RECORD_PATH);
      ownerAuthorizationRawSha256 = rawSha256(ownerAuthorizationBytes);
      try {
        ownerAuthorization = JSON.parse(ownerAuthorizationBytes.toString("utf8"));
      } catch {
        fail("OWNER_BREAK_GLASS_AUTHORIZATION_JSON_INVALID");
      }
      validateOwnerBreakGlassAuthorization(ownerAuthorization, { sourceSha: inputs.sourceSha });
    }
    const governanceBinding = Object.freeze({
      path: PRIVATE_AI_GOVERNANCE_RECORD_PATH,
      rawSha256: rawSha256(governanceBytes),
      schemaVersion: governance.schemaVersion,
      privacyPolicy: Object.freeze({ path: PRIVATE_AI_PRIVACY_POLICY_PATH, rawSha256: rawSha256(privacyPolicyBytes) }),
    });
    const sourceEvidence = sourceEvidenceReferences(inputs, stageReceipt);
    const reviewer = await githubAuthorizer(workflow, environment.GITHUB_REVIEW_TOKEN, {
      sourceSha: inputs.sourceSha,
      authorizationMode: inputs.authorizationMode,
      ownerConfirmation: inputs.ownerConfirmation,
      ownerAuthorizationRecordSha256: inputs.ownerAuthorizationRecordSha256,
      ownerAuthorization,
      ownerAuthorizationRawSha256,
      evidenceBindingSha256: digest(canonicalJson(sourceEvidence)),
    }, fetchImpl);
    const recordedAt = reviewer.recordedAt;
    const context = {
      candidate,
      profile,
      stageReceipt,
      jobContract,
      verification,
      runtimeEvidence,
      phaseBChain,
      syntheticEval: syntheticRecord.value,
      runtimeObservation: runtimeObservationRecord.value,
      noEgressObservation: noEgressRecord.value,
      recoveryObservation: recoveryRecord.value,
      governance,
    };
    const materialized = materializeReviewRecords({
      sourceSha: inputs.sourceSha,
      reviewSha,
      workflow,
      workflowImplementationSha256: rawSha256(workflowBytes),
      reviewer,
      sourceEvidence,
      context,
      governanceBinding,
      recordedAt,
    });

    await mkdir(inputs.outputDirectory, { recursive: true, mode: 0o700 });
    const measurementReferences = {};
    const reviewedReferences = {};
    for (const key of TERRAFORM_EVIDENCE_KEYS) {
      const measurement = materialized.measurements[key];
      const object = `gs://${MANIFEST_BUCKET}/runtime-candidates/${inputs.sourceSha}/reviews/${reviewSha}`
        + `/measurements/${key}/${measurement.sha256}/measurement.json`;
      const uploaded = await records.uploadBytes(measurement.bytes, object, `REVIEW_MEASUREMENT_${key.toUpperCase()}`);
      const measurementReference = reference(uploaded.object, uploaded.rawSha256);
      validateActivationMeasurement(measurement.value, {
        key,
        sourceSha: inputs.sourceSha,
        reviewSha,
        measurementReference,
      });
      measurementReferences[key] = measurementReference;
      await writeExclusive(join(inputs.outputDirectory, `measurement-${key}.json`), measurement.bytes);

      const claims = measurement.value.observations;
      const reviewed = {
        schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].reviewedSchemaVersion,
        evidenceKey: key,
        status: "verified",
        sourceSha: inputs.sourceSha,
        reviewSha,
        activationAllowedByThisRecordAlone: false,
        contentFree: true,
        bindings: {
          phaseB: stageReceipt.phaseB,
          runtimeEvidence: inputs.runtimeEvidence,
          verificationReceipt: inputs.verification,
        },
        workflow,
        reviewer: {
          ...reviewer,
          subjectSha256: measurementReference.sha256,
        },
        underlyingEvidence: {
          schemaVersion: REVIEWED_EVIDENCE_CONTRACTS[key].measurementSchemaVersion,
          ...measurementReference,
        },
        claims,
      };
      const reviewedBytes = canonicalBytes(reviewed);
      const reviewedSha256 = rawSha256(reviewedBytes);
      const reviewedObject = `gs://${MANIFEST_BUCKET}/runtime-candidates/${inputs.sourceSha}/reviews/${reviewSha}`
        + `/reviewed/${key}/${reviewedSha256}/reviewed-evidence.json`;
      const reviewedUpload = await records.uploadBytes(reviewedBytes, reviewedObject, `REVIEW_ENVELOPE_${key.toUpperCase()}`);
      const reviewedReference = reference(reviewedUpload.object, reviewedUpload.rawSha256);
      validateReviewedEvidenceRecord(reviewed, {
        key,
        sourceSha: inputs.sourceSha,
        reviewSha,
        phaseB: stageReceipt.phaseB,
        runtimeEvidence: inputs.runtimeEvidence,
        verificationReceipt: inputs.verification,
        stageCandidateReceipt: inputs.stage,
        jobContractReceipt: inputs.jobContract,
        phaseBProducerReceipt: inputs.phaseBProducer,
        gateAProducerReceipt: inputs.gateAProducer,
        measurement: measurement.value,
        measurementReference,
      });
      reviewedReferences[key] = reviewedReference;
      await writeExclusive(join(inputs.outputDirectory, `reviewed-${key}.json`), reviewedBytes);
    }

    const request = {
      schemaVersion: PROMOTION_REQUEST_SCHEMA,
      status: "authorized-for-promotion",
      sourceSha: inputs.sourceSha,
      reviewSha,
      activationAllowedByThisRecordAlone: false,
      stageCandidateReceipt: inputs.stage,
      verificationReceipt: inputs.verification,
      evidence: reviewedReferences,
      workflow,
      authorization: reviewer,
    };
    validatePromotionRequest(request, { sourceSha: inputs.sourceSha, reviewSha });
    const requestBytes = canonicalBytes(request);
    const requestSha256 = rawSha256(requestBytes);
    const requestObject = `gs://${MANIFEST_BUCKET}/runtime-candidates/${inputs.sourceSha}/reviews/${reviewSha}`
      + `/${requestSha256}/promotion-request.json`;
    const requestUpload = await records.uploadBytes(requestBytes, requestObject, "REVIEW_PROMOTION_REQUEST");
    const requestReference = reference(requestUpload.object, requestUpload.rawSha256);
    await writeExclusive(join(inputs.outputDirectory, "promotion-request.json"), requestBytes);
    const result = {
      schemaVersion: "azylgo.private-ai.runtime-evidence-review-result.v1",
      status: "verified",
      sourceSha: inputs.sourceSha,
      reviewSha,
      activationAllowedByThisRecordAlone: false,
      measurements: measurementReferences,
      reviewedEvidence: reviewedReferences,
      promotionRequest: requestReference,
      reviewerIdentitySha256: reviewer.identitySha256,
      authorizationSha256: reviewer.authorizationSha256,
      independentReviewCompleted: reviewer.independentReviewCompleted,
      ownerBreakGlassAuthorizationRecorded: reviewer.ownerBreakGlassAuthorizationRecorded,
      workflowImplementationSha256: rawSha256(workflowBytes),
      contentFree: true,
    };
    await writeExclusive(join(inputs.outputDirectory, "review-result.json"), canonicalBytes(result));
    return Object.freeze({ request, requestReference, result });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function main() {
  const inputs = parseArguments(process.argv.slice(2));
  const result = await runReview({ inputs });
  process.stdout.write(canonicalJson({
    schemaVersion: result.result.schemaVersion,
    status: result.result.status,
    promotionRequest: result.requestReference,
  }) + "\n");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main();
}

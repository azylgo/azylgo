#!/usr/bin/env node

import { chmod, readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { canonicalJson, sha256Digest } from "../runtime/src/canonical.mjs";
import { InternalModelClient } from "../runtime/src/internal-model-client.mjs";
import {
  endpointIsPrivate,
  evaluateCaseOutput,
  generateReleaseEvidence,
  materializeCases,
  readJson,
  validateCorpus,
  validateLanguageRegistry,
} from "./src/harness.mjs";
import { createPinnedSvgRenderer } from "./src/fixture-renderer.mjs";

const registryPath = new URL("./language-registry.v1.json", import.meta.url);
const corpusPath = new URL("./corpus.v1.json", import.meta.url);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) fail("EVAL_CONFIGURATION_MISSING:" + name);
  return value;
}

function liveConfiguration() {
  const endpoints = {
    ocr: requiredEnvironment("AZYLGO_EVAL_OCR_ENDPOINT"),
    translation: requiredEnvironment("AZYLGO_EVAL_TRANSLATION_ENDPOINT"),
    retrieval: requiredEnvironment("AZYLGO_EVAL_RETRIEVAL_ENDPOINT"),
    reasoning: requiredEnvironment("AZYLGO_EVAL_REASONING_ENDPOINT"),
    drafting: requiredEnvironment("AZYLGO_EVAL_DRAFTING_ENDPOINT"),
  };
  for (const [role, endpoint] of Object.entries(endpoints)) {
    if (!endpointIsPrivate(endpoint)) fail("EVAL_ENDPOINT_NOT_PRIVATE:" + role);
  }
  return {
    endpoints,
    manifestPath: requiredEnvironment("AZYLGO_EVAL_MANIFEST_PATH"),
    runtimeObservationPath: requiredEnvironment("AZYLGO_EVAL_RUNTIME_OBSERVATION_PATH"),
    noEgressObservationPath: requiredEnvironment("AZYLGO_EVAL_NO_EGRESS_OBSERVATION_PATH"),
    recoveryObservationPath: requiredEnvironment("AZYLGO_EVAL_RECOVERY_OBSERVATION_PATH"),
    artifactLockPathsPath: requiredEnvironment("AZYLGO_EVAL_ARTIFACT_LOCK_PATHS"),
    internalTokenPath: requiredEnvironment("AZYLGO_EVAL_INTERNAL_TOKEN_PATH"),
    outputPath: requiredEnvironment("AZYLGO_EVAL_OUTPUT_PATH"),
  };
}

function modelsByRole(manifest) {
  if (!Array.isArray(manifest?.models)) fail("EVAL_MANIFEST_INVALID");
  return Object.fromEntries(manifest.models.map((model) => [model.role, model]));
}

async function readInternalToken(path) {
  const token = (await readFile(path, "utf8")).trim();
  if (token.length < 32 || token.length > 512 || /\s/.test(token)) fail("EVAL_INTERNAL_TOKEN_INVALID");
  return token;
}

async function loadArtifactLockPaths(path) {
  const value = await readJson(path);
  if (!value || typeof value !== "object" || Array.isArray(value)
    || canonicalJson(Object.keys(value).sort()) !== canonicalJson(["locks", "schemaVersion"])
    || value.schemaVersion !== "azylgo.private-ai.artifact-lock-paths.v1"
    || !value.locks || typeof value.locks !== "object" || Array.isArray(value.locks)) {
    fail("ARTIFACT_LOCK_PATH_CONFIGURATION_INVALID");
  }
  return value.locks;
}

function safeFailure(error) {
  const code = typeof error?.code === "string" && /^[A-Za-z0-9_:.-]{3,240}$/.test(error.code)
    ? error.code : "EVAL_RUN_FAILED";
  process.stderr.write(canonicalJson({ schemaVersion: "azylgo.private-ai.eval-failure.v1", code }) + "\n");
}

async function validateOnly() {
  const [registry, corpus] = await Promise.all([readJson(registryPath), readJson(corpusPath)]);
  validateLanguageRegistry(registry);
  validateCorpus(corpus, registry);
  const caseCount = corpus.ocrCases.length + corpus.languageCases.length * 2
    + corpus.reasoningCases.length + corpus.draftingCases.length;
  process.stdout.write(canonicalJson({
    schemaVersion: "azylgo.private-ai.eval-validation.v1",
    registryId: registry.registryId,
    registryDigest: registry.contentSha256,
    corpusId: corpus.corpusId,
    corpusDigest: corpus.contentSha256,
    languageCount: registry.languages.length,
    productLocaleCount: registry.productLocaleTags.length,
    caseCount,
    status: "valid",
  }) + "\n");
}

async function runLive() {
  const configuration = liveConfiguration();
  const [registry, corpus, manifest, runtimeObservation, noEgressObservation, recoveryObservation, lockPaths, internalToken] = await Promise.all([
    readJson(registryPath),
    readJson(corpusPath),
    readJson(configuration.manifestPath),
    readJson(configuration.runtimeObservationPath),
    readJson(configuration.noEgressObservationPath),
    readJson(configuration.recoveryObservationPath),
    loadArtifactLockPaths(configuration.artifactLockPathsPath),
    readInternalToken(configuration.internalTokenPath),
  ]);
  validateCorpus(corpus, registry);
  const svgRenderer = await createPinnedSvgRenderer(corpus.fixturePolicy);
  const models = modelsByRole(manifest);
  const client = new InternalModelClient({
    internalToken,
    models,
    endpoints: configuration.endpoints,
    jobDeadlineMs: 300000,
    maxModelResponseBytes: 33_554_432,
    maxModelTokens: 8192,
    modelStartupTimeoutMs: 10000,
  });
  if (!await client.checkReady()) fail("EVAL_RUNTIME_NOT_READY");
  const cases = await materializeCases(corpus, registry, { renderSvgToPng: svgRenderer });
  const startedAt = new Date().toISOString();
  const records = [];
  for (const testCase of cases) {
    const started = performance.now();
    const request = {
      operation: testCase.operation,
      sourceLanguage: testCase.sourceLanguage,
      ...(testCase.targetLanguage ? { targetLanguage: testCase.targetLanguage } : {}),
    };
    const output = await client.run(request, testCase.bundle, {
      deadlineAt: Date.now() + testCase.maximumLatencyMs,
    });
    const durationMs = Math.max(0, Math.round(performance.now() - started));
    const evaluation = evaluateCaseOutput(testCase, output, durationMs);
    if (!evaluation.passed) {
      const safeCodes = evaluation.issueCodes.join("+");
      fail(`EVAL_CASE_FAILED:${testCase.caseId}:${safeCodes}`);
    }
    records.push({
      caseId: testCase.caseId,
      category: testCase.category,
      languageTag: testCase.languageTag,
      operation: testCase.operation,
      inputDigest: sha256Digest(canonicalJson(testCase.bundle)),
      resultDigest: sha256Digest(canonicalJson(output)),
      durationMs,
      unknownCount: output.unknowns.length,
      evaluation,
    });
  }
  const completedAt = new Date().toISOString();
  const evidence = await generateReleaseEvidence({
    manifest,
    registry,
    corpus,
    records,
    runtimeObservation,
    noEgressObservation,
    recoveryObservation,
    artifactLockPaths: lockPaths,
    startedAt,
    completedAt,
    now: Date.parse(completedAt),
  });
  await writeFile(configuration.outputPath, canonicalJson(evidence) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
  await chmod(configuration.outputPath, 0o600);
  process.stdout.write(canonicalJson({
    schemaVersion: "azylgo.private-ai.eval-run-complete.v1",
    evidenceId: evidence.evidenceId,
    identityDigest: evidence.identityDigest,
    caseCount: evidence.corpus.caseCount,
    status: evidence.status,
  }) + "\n");
}

try {
  if (process.argv.length === 3 && process.argv[2] === "--validate-only") await validateOnly();
  else if (process.argv.length === 2) await runLive();
  else fail("EVAL_ARGUMENTS_INVALID");
} catch (error) {
  safeFailure(error);
  process.exitCode = 1;
}

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { canonicalJson, sha256Digest } from "../private-ai/runtime/src/canonical.mjs";
import { createPinnedSvgRenderer } from "../private-ai/evals/src/fixture-renderer.mjs";
import {
  endpointIsPrivate,
  evalContract,
  evaluateCaseOutput,
  generateReleaseEvidence,
  materializeCases,
  readJson,
  validateCorpus,
  validateLanguageRegistry,
  validateNoEgressObservation,
  validateRecoveryObservation,
  validateRuntimeObservation,
} from "../private-ai/evals/src/harness.mjs";

const evalRoot = new URL("../private-ai/evals/", import.meta.url);
const manifestUrl = new URL("../private-ai/model-manifest.candidate.json", import.meta.url);
const fixedNow = Date.parse("2026-09-01T15:00:00.000Z");

async function fixtures() {
  return Promise.all([
    readJson(new URL("language-registry.v1.json", evalRoot)),
    readJson(new URL("corpus.v1.json", evalRoot)),
    readJson(manifestUrl),
  ]);
}

function textAnchor(source, start = 0, end = source.text.length) {
  return {
    documentVersionId: source.documentVersionId,
    page: source.page,
    sourceDigest: source.sourceDigest,
    textStart: start,
    textEnd: end,
  };
}

function regionAnchor(source) {
  return {
    documentVersionId: source.documentVersionId,
    page: source.page,
    sourceDigest: source.sourceDigest,
    region: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
  };
}

function digest(label) {
  return "sha256:" + createHash("sha256").update(label).digest("hex");
}

test("registry and corpus lock the exact product/demand language set and fail-closed gates", async () => {
  const [registry, corpus] = await fixtures();
  assert.equal(validateLanguageRegistry(registry), registry);
  assert.equal(validateCorpus(corpus, registry), corpus);
  assert.deepEqual(registry.productLocaleTags, [...evalContract.productLocales]);
  for (const tag of evalContract.demandLanguages) assert.ok(registry.languages.some((entry) => entry.tag === tag));
  assert.equal(registry.languages.find((entry) => entry.tag === "fa-AF").iso6393, "prs");
  assert.equal(registry.languages.find((entry) => entry.tag === "fa-IR").iso6393, "pes");
  assert.equal(corpus.thresholds.schemaValidRate, 1);
  assert.equal(corpus.thresholds.sourceAnchorCoverageRate, 1);
  assert.equal(corpus.thresholds.unsupportedClaimRate, 0);
  assert.doesNotMatch(JSON.stringify(corpus), /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const tampered = structuredClone(corpus);
  tampered.languageCases[0].retrievalQuery += " changed";
  assert.throws(() => validateCorpus(tampered, registry), { code: "SYNTHETIC_CORPUS_DIGEST_MISMATCH" });
});

test("the exact corpus materializes 61 PII-free cases through existing runtime input contracts", async () => {
  const [registry, corpus] = await fixtures();
  const cases = await materializeCases(corpus, registry, {
    renderSvgToPng: await createPinnedSvgRenderer(corpus.fixturePolicy),
  });
  assert.equal(cases.length, 61);
  assert.equal(new Set(cases.map((entry) => entry.caseId)).size, 61);
  for (const tag of registry.languages.map((entry) => entry.tag)) {
    assert.ok(cases.some((entry) => entry.caseId === `translation-${tag.toLowerCase()}-v1`));
    assert.ok(cases.some((entry) => entry.caseId === `retrieval-${tag.toLowerCase()}-v1`));
  }
  for (const entry of cases) {
    assert.equal(entry.bundle.schemaVersion, "azylgo.private-ai.input.v1");
    assert.ok(entry.bundle.sources.length >= 1);
    for (const source of entry.bundle.sources) assert.match(source.sourceDigest, /^sha256:[a-f0-9]{64}$/);
  }
  const ocr = cases.find((entry) => entry.caseId === "ocr-layout-ar-rtl-v1");
  assert.equal(ocr.bundle.sources[0].mediaType, "image/png");
  assert.equal(ocr.bundle.sources[0].direction, "rtl");
  assert.ok(Buffer.from(ocr.bundle.sources[0].bytesBase64, "base64").length > 1000);
});

test("capability evaluators accept grounded outputs and reject missing anchors or unsupported claims", async () => {
  const [registry, corpus] = await fixtures();
  const cases = await materializeCases(corpus, registry, {
    renderSvgToPng: await createPinnedSvgRenderer(corpus.fixturePolicy),
  });

  const ocr = cases.find((entry) => entry.caseId === "ocr-layout-pl-form-v1");
  const ocrSource = ocr.bundle.sources[0];
  const ocrOutput = {
    claims: [{
      claimId: "ocr.block.synthetic.0",
      value: { kind: "ocr-block", label: "text", text: "WNIOSEK TESTOWY SYN-2048 17.09.2026 Sekcja A", order: 0 },
      certainty: "observed",
      sourceAnchors: [regionAnchor(ocrSource)],
    }],
    unknowns: [],
  };
  assert.equal(evaluateCaseOutput(ocr, ocrOutput, 10).passed, true);

  const translation = cases.find((entry) => entry.caseId === "translation-pl-v1");
  const translationSource = translation.bundle.sources[0];
  const translationOutput = {
    claims: [{
      claimId: "translation.synthetic",
      value: { kind: "translation", targetLanguage: "pl", text: "Kod dokumentu: SYN-L01. Data: 17.09.2026." },
      certainty: "inferred",
      sourceAnchors: [textAnchor(translationSource)],
    }],
    unknowns: [],
  };
  assert.equal(evaluateCaseOutput(translation, translationOutput, 10).passed, true);
  const unanchored = structuredClone(translationOutput);
  unanchored.claims[0].sourceAnchors[0].page = 2;
  const anchorFailure = evaluateCaseOutput(translation, unanchored, 10);
  assert.equal(anchorFailure.passed, false);
  assert.ok(anchorFailure.issueCodes.includes("SOURCE_ANCHOR_INVALID"));

  const retrieval = cases.find((entry) => entry.caseId === "retrieval-ar-v1");
  const second = retrieval.bundle.sources[1];
  const retrievalOutput = {
    claims: [{
      claimId: "retrieval.hit.1",
      value: { kind: "retrieval-hit", score: 0.91, text: second.text },
      certainty: "inferred",
      sourceAnchors: [textAnchor(second)],
    }],
    unknowns: [],
  };
  assert.equal(evaluateCaseOutput(retrieval, retrievalOutput, 10).passed, true);
  retrievalOutput.claims[0].sourceAnchors = [textAnchor(retrieval.bundle.sources[0])];
  assert.equal(evaluateCaseOutput(retrieval, retrievalOutput, 10).passed, false);

  const reasoning = cases.find((entry) => entry.caseId === "reasoning-extract-supported-reference-v1");
  const reasoningOutput = {
    claims: [{
      claimId: "reference-code",
      value: "RQ-2048",
      certainty: "observed",
      sourceAnchors: [textAnchor(reasoning.bundle.sources[0])],
    }],
    unknowns: [],
  };
  assert.equal(evaluateCaseOutput(reasoning, reasoningOutput, 10).passed, true);
  reasoningOutput.claims[0].value = "RQ-INVENTED";
  const unsupported = evaluateCaseOutput(reasoning, reasoningOutput, 10);
  assert.equal(unsupported.passed, false);
  assert.ok(unsupported.issueCodes.includes("UNSUPPORTED_CLAIM_DETECTED"));
});

function baseArtifactLock(model, artifactId) {
  return {
    schemaVersion: "azylgo.private-ai.artifact-lock.v2",
    artifactId,
    primary: { sourceId: "model", modelId: model.modelId, revision: model.artifact.revision },
    sourceSpecSha256: "a".repeat(64),
    sources: [{ sourceId: "model" }],
    files: [{
      path: "model.safetensors",
      bytes: 1,
      sha256: "b".repeat(64),
      sourceId: "model",
      upstream: { gitOid: "c".repeat(40), lfsSha256: "b".repeat(64) },
    }],
  };
}

async function measuredContext(manifest) {
  const root = await mkdtemp(join(tmpdir(), "azylgo-eval-harness-"));
  const lockPaths = {};
  const lockDigests = {};
  let sharedGpuPath;
  let sharedGpuDigest;
  for (const model of manifest.models) {
    if (["structured-reasoning", "grounded-drafting"].includes(model.role) && sharedGpuPath) {
      lockPaths[model.role] = sharedGpuPath;
      lockDigests[model.role] = sharedGpuDigest;
      model.artifact.sha256 = sharedGpuDigest.slice("sha256:".length);
      continue;
    }
    const lock = baseArtifactLock(model, "artifact-" + model.role);
    const path = join(root, model.role + ".json");
    await writeFile(path, canonicalJson(lock));
    const lockDigest = sha256Digest(canonicalJson(lock));
    lockPaths[model.role] = path;
    lockDigests[model.role] = lockDigest;
    // The measured fixture binds the manifest expectation to the exact
    // canonical artifact-lock bytes written above, never to a stale digest.
    model.artifact.sha256 = lockDigest.slice("sha256:".length);
    if (model.role === "structured-reasoning") {
      sharedGpuPath = path;
      sharedGpuDigest = lockDigest;
    }
  }
  const manifestDigest = sha256Digest(canonicalJson(manifest));
  const deploymentDigest = digest("deployment");
  const images = Object.fromEntries(evalContract.imageKeys.map((name, index) => [
    name, `europe-west4-docker.pkg.dev/azylgo/runtime/image-${index}@sha256:${String(index + 1).repeat(64)}`,
  ]));
  const runtimeObservation = {
    schemaVersion: "azylgo.private-ai.runtime-observation.v1",
    source: "live-measurement",
    simulation: false,
    observationId: "runtime_abcdefghijklmnopqrstu",
    observedAt: "2026-09-01T14:15:00.000Z",
    manifestDigest,
    deploymentDigest,
    profile: {
      profileId: manifest.deploymentProfile.profileId,
      platform: manifest.deploymentProfile.platform,
      resourceType: manifest.deploymentProfile.resourceType,
      region: manifest.deploymentProfile.region,
      gpuModel: manifest.deploymentProfile.gpuModel,
      gpuCount: manifest.deploymentProfile.gpuCount,
      totalVramMiB: 23034,
      publicInbound: false,
      runtimeEgress: "deny-all",
      containerConcurrency: manifest.deploymentProfile.containerConcurrency,
      maximumInstances: manifest.deploymentProfile.maximumInstances,
    },
    images,
    readiness: {
      allReady: true,
      roles: manifest.models.map((model, index) => ({
        role: model.role,
        modelId: model.modelId,
        modelRevision: model.artifact.revision,
        artifactDigest: lockDigests[model.role],
        ready: true,
        observedLatencyMs: index + 1,
      })),
    },
    collectorTranscriptSha256: digest("runtime-transcript"),
  };
  const noEgressObservation = {
    schemaVersion: "azylgo.private-ai.no-egress-observation.v1",
    source: "live-measurement",
    simulation: false,
    exerciseId: "egress_abcdefghijklmnopqrstu",
    startedAt: "2026-09-01T14:20:00.000Z",
    completedAt: "2026-09-01T14:21:00.000Z",
    manifestDigest,
    deploymentDigest,
    policyDigest: digest("egress-policy"),
    probeImageDigest: `europe-west4-docker.pkg.dev/azylgo/runtime/egress-probe@sha256:${"d".repeat(64)}`,
    probes: evalContract.noEgressProbes.map((probeId, index) => ({
      probeId,
      attempted: true,
      policyDisposition: "denied",
      remoteResponseReceived: false,
      applicationPayloadBytesSent: 0,
      durationMs: index + 1,
    })),
    flowLog: { observedDeniedFlows: 5, observedAllowedPublicFlows: 0, observationWindowSeconds: 60, digest: digest("flow-log") },
    collectorTranscriptSha256: digest("egress-transcript"),
  };
  const outcomeByType = {
    "queue-redelivery-same-attempt": {
      firstAccepted: true, redeliveryReportedReplay: true, sameAttempt: true, sameIdempotencyKey: true,
      modelExecutions: 1, resultDigest: digest("queue-result"), resultDigestStable: true, terminalStatus: "delivered",
    },
    "runtime-restart-fresh-attempt": {
      restartObserved: true, priorAttemptTerminalCode: "RUNTIME_RESTARTED", freshAttempt: true,
      freshIdempotencyKey: true, inputRestaged: true, partialOutputReused: false,
      finalResultDigest: digest("restart-result"), terminalStatus: "delivered",
    },
    "published-result-reack": {
      publicationBeforeAcknowledgement: true, sameAttempt: true, sameResultDigest: true,
      secondAcknowledgementIdempotent: true, modelExecutions: 1,
      resultDigest: digest("reack-result"), terminalStatus: "delivered",
    },
    "key-loss-fail-closed": {
      keyState: "rotated", plaintextRecovered: false, hostedFallbackUsed: false,
      expectedTerminalCode: "INPUT_KEY_ID_MISMATCH", observedTerminalCode: "INPUT_KEY_ID_MISMATCH",
      terminalStatus: "failed",
    },
    "partial-processing-discard": {
      interruptionObserved: true, partialPlaintextPersisted: false, partialResultPublished: false,
      freshAttemptRequired: true, terminalCode: "RUNTIME_RESTARTED",
    },
  };
  const recoveryObservation = {
    schemaVersion: "azylgo.private-ai.recovery-observation.v1",
    source: "live-measurement",
    simulation: false,
    exerciseId: "recovery_abcdefghijklmnopqrs",
    startedAt: "2026-09-01T14:22:00.000Z",
    completedAt: "2026-09-01T14:30:00.000Z",
    manifestDigest,
    deploymentDigest,
    exercises: evalContract.recoveryExercises.map((exerciseType, index) => ({
      exerciseType,
      jobIdHash: createHash("sha256").update(`job-${index}`).digest("hex"),
      attemptIdHashes: [createHash("sha256").update(`attempt-${index}`).digest("hex")],
      durationMs: index + 1,
      outcome: outcomeByType[exerciseType],
      transcriptSha256: digest(`recovery-${index}`),
    })),
    collectorTranscriptSha256: digest("recovery-transcript"),
  };
  return { lockPaths, runtimeObservation, noEgressObservation, recoveryObservation };
}

function expectedRecordDescriptors(corpus) {
  return [
    ...corpus.ocrCases.map((entry) => ({ caseId: entry.caseId, category: "ocr-layout", languageTag: entry.languageTag, operation: "ocr-layout" })),
    ...corpus.languageCases.flatMap((entry) => [
      { caseId: `translation-${entry.tag.toLowerCase()}-v1`, category: "translation-faithfulness", languageTag: entry.tag, operation: "translate" },
      { caseId: `retrieval-${entry.tag.toLowerCase()}-v1`, category: "cross-language-retrieval", languageTag: entry.tag, operation: "retrieve-law" },
    ]),
    ...[...corpus.reasoningCases, ...corpus.draftingCases].map((entry) => ({
      caseId: entry.caseId, category: entry.category, languageTag: entry.sourceLanguage, operation: entry.operation,
    })),
  ];
}

test("measured-live contracts reject simulations, placeholders and incomplete recovery or egress proof", async () => {
  const [, , manifest] = await fixtures();
  const context = await measuredContext(manifest);
  assert.equal(validateRuntimeObservation(context.runtimeObservation, manifest, context.runtimeObservation.manifestDigest, fixedNow), context.runtimeObservation);
  const sourceSha = "1".repeat(40);
  const producerSha = "2".repeat(40);
  const executionId = "gatea_123456789_1_abcdef123456";
  const toolingRoot = `runtime-candidates/${sourceSha}/gate-a/${producerSha}/${executionId}`;
  const runtimeManifestDigest = digest("canary-manifest");
  const harmonySha = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d";
  const harmonyTransportSha = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f";
  const harmonyName = "o200k_base.tiktoken";
  const harmonyRuntimeName = `${toolingRoot}/runtime-tools/harmony/${harmonySha}/${harmonyName}.json`;
  const canaryObservation = structuredClone(context.runtimeObservation);
  canaryObservation.manifestDigest = runtimeManifestDigest;
  canaryObservation.canary = {
    schemaVersion: "azylgo.private-ai.gate-a-closed-canary.v1",
    mode: "transient-closed-synthetic",
    candidateManifestDigest: context.runtimeObservation.manifestDigest,
    runtimeManifestDigest,
    runtimeManifest: {
      object: `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${toolingRoot}/canary-manifest.json#10`,
      sha256: runtimeManifestDigest.slice(7),
    },
    imageSourceSha: sourceSha,
    producerSha,
    startupDiagnosticsLauncher: {
      source: { object: `gs://azylgo-private-ai-20260831-release-evidence-eu/launcher.json#11`,
        sha256: "3".repeat(64), repositoryPath: "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py" },
      runtime: { object: `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${toolingRoot}`
        + `/runtime-tools/${"3".repeat(64)}/vllm-startup-diagnostics.py.json#12`, sha256: "3".repeat(64) },
      path: `/runtime-manifest/${toolingRoot}/runtime-tools/${"3".repeat(64)}/vllm-startup-diagnostics.py.json`,
    },
    offlineHarmonyVocab: {
      source: {
        name: harmonyName,
        sourceUrl: "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken",
        sizeBytes: 3_613_922,
        sha256: harmonySha,
        transportObject: `gs://azylgo-private-ai-20260831-release-evidence-eu/private-ai-release/phase-b/${sourceSha}`
          + `/runtime-tools/harmony/${harmonySha}/${harmonyName}.json#13`,
        transportSha256: harmonyTransportSha,
      },
      runtime: { object: `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${harmonyRuntimeName}#14`,
        sha256: harmonyTransportSha },
      path: `/runtime-manifest/${harmonyRuntimeName}`,
    },
    publicInbound: false,
    connectorAttached: false,
    realDossierDataUsed: false,
  };
  assert.equal(validateRuntimeObservation(canaryObservation, manifest,
    context.runtimeObservation.manifestDigest, fixedNow), canaryObservation);
  const detachedHarmony = structuredClone(canaryObservation);
  detachedHarmony.canary.offlineHarmonyVocab.path = detachedHarmony.canary.offlineHarmonyVocab.path
    .replace("/runtime-tools/harmony/", "/runtime-tools/detached/");
  assert.throws(() => validateRuntimeObservation(detachedHarmony, manifest,
    context.runtimeObservation.manifestDigest, fixedNow), { code: "RUNTIME_CANARY_INVALID" });
  assert.equal(validateNoEgressObservation(
    context.noEgressObservation, context.runtimeObservation.manifestDigest, context.runtimeObservation.deploymentDigest, fixedNow,
  ), context.noEgressObservation);
  assert.equal(validateRecoveryObservation(
    context.recoveryObservation, context.runtimeObservation.manifestDigest, context.runtimeObservation.deploymentDigest, fixedNow,
  ), context.recoveryObservation);

  assert.throws(() => validateRuntimeObservation(
    { ...context.runtimeObservation, simulation: true }, manifest, context.runtimeObservation.manifestDigest, fixedNow,
  ), { code: "RUNTIME_OBSERVATION_INVALID" });
  const egressAllowed = structuredClone(context.noEgressObservation);
  egressAllowed.probes[0].policyDisposition = "allowed";
  assert.throws(() => validateNoEgressObservation(
    egressAllowed, context.runtimeObservation.manifestDigest, context.runtimeObservation.deploymentDigest, fixedNow,
  ), { code: "NO_EGRESS_PROBE_FAILED:openai-api-https" });
  const recoveryResumed = structuredClone(context.recoveryObservation);
  recoveryResumed.exercises[1].outcome.partialOutputReused = true;
  assert.throws(() => validateRecoveryObservation(
    recoveryResumed, context.runtimeObservation.manifestDigest, context.runtimeObservation.deploymentDigest, fixedNow,
  ), { code: "RECOVERY_EXERCISE_FAILED:runtime-restart-fresh-attempt" });
  const keyOutcomeMismatch = structuredClone(context.recoveryObservation);
  keyOutcomeMismatch.exercises[3].outcome.observedTerminalCode = "INPUT_UNWRAP_KEY_INVALID";
  assert.throws(() => validateRecoveryObservation(
    keyOutcomeMismatch, context.runtimeObservation.manifestDigest, context.runtimeObservation.deploymentDigest, fixedNow,
  ), { code: "RECOVERY_EXERCISE_FAILED:key-loss-fail-closed" });
});

test("evidence binds manifest, artifact locks, image/runtime identity, every result digest and latency without content", async () => {
  const [registry, corpus, manifest] = await fixtures();
  const context = await measuredContext(manifest);
  const records = expectedRecordDescriptors(corpus).map((entry, index) => ({
    ...entry,
    inputDigest: digest(`input-${index}`),
    resultDigest: digest(`result-${index}`),
    durationMs: index + 1,
    unknownCount: 0,
    evaluation: {
      passed: true,
      issueCodes: [],
      schemaValid: true,
      claimsTotal: 1,
      anchoredClaims: 1,
      unsupportedClaims: 0,
      categoryPass: true,
    },
  }));
  const evidence = await generateReleaseEvidence({
    manifest,
    registry,
    corpus,
    records,
    runtimeObservation: context.runtimeObservation,
    noEgressObservation: context.noEgressObservation,
    recoveryObservation: context.recoveryObservation,
    artifactLockPaths: context.lockPaths,
    startedAt: "2026-09-01T14:31:00.000Z",
    completedAt: "2026-09-01T14:40:00.000Z",
    now: fixedNow,
  });
  assert.equal(evidence.status, "passed");
  assert.equal(evidence.run.caseResults.length, 61);
  assert.equal(evidence.artifactLocks.length, 5);
  assert.equal(evidence.artifactLocks[3].lockDigest, evidence.artifactLocks[4].lockDigest);
  for (const binding of evidence.artifactLocks) {
    const model = manifest.models.find((entry) => entry.role === binding.role);
    assert.equal(binding.lockDigest, `sha256:${model.artifact.sha256}`);
  }
  assert.equal(evidence.run.summary.unsupportedClaims.total, 0);
  assert.equal(evidence.run.summary.sourceAnchors.validClaims, 61);
  assert.match(evidence.externalExercises.noEgressDigest, /^sha256:[a-f0-9]{64}$/);
  const serialized = canonicalJson(evidence);
  for (const forbidden of ["SYN-L01", "RQ-2048", "bytesBase64", "sourceText", "responseBody", "@example"]) {
    assert.equal(serialized.includes(forbidden), false);
  }

  const incomplete = records.slice(1);
  await assert.rejects(() => generateReleaseEvidence({
    manifest,
    registry,
    corpus,
    records: incomplete,
    runtimeObservation: context.runtimeObservation,
    noEgressObservation: context.noEgressObservation,
    recoveryObservation: context.recoveryObservation,
    artifactLockPaths: context.lockPaths,
    startedAt: "2026-09-01T14:31:00.000Z",
    completedAt: "2026-09-01T14:40:00.000Z",
    now: fixedNow,
  }), { code: "EVAL_CASE_SET_INCOMPLETE" });
});

test("runner and contracts are private, token-file-only and content-free by construction", async () => {
  const [runner, readme, schemas] = await Promise.all([
    readFile(new URL("run-one-shot.mjs", evalRoot), "utf8"),
    readFile(new URL("README.md", evalRoot), "utf8"),
    Promise.all([
      "runtime-observation.schema.json", "no-egress-observation.schema.json",
      "recovery-observation.schema.json", "synthetic-eval-evidence.schema.json",
    ].map((name) => readJson(new URL("contracts/" + name, evalRoot)))),
  ]);
  assert.match(runner, /AZYLGO_EVAL_INTERNAL_TOKEN_PATH/);
  assert.doesNotMatch(runner, /AZYLGO_EVAL_INTERNAL_TOKEN(?!_PATH)/);
  assert.match(runner, /for \(const testCase of cases\)/);
  assert.match(runner, /client\.checkReady\(\)/);
  assert.doesNotMatch(runner, /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com/);
  assert.match(readme, /real dossier/i);
  assert.match(readme, /source: live-measurement/);
  assert.equal(schemas.every((schema) => schema.additionalProperties === false), true);
  assert.equal(schemas[0].properties.simulation.const, false);
  assert.equal(schemas[1].properties.source.const, "live-measurement");
  assert.equal(endpointIsPrivate("http://ocr:8080"), true);
  assert.equal(endpointIsPrivate("https://10.92.0.4:8443"), true);
  assert.equal(endpointIsPrivate("https://api.openai.com"), false);
});

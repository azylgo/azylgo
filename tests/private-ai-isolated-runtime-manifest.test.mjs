import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  canonicalJson,
  sha256Hex,
} from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";
import { materializeIsolatedCandidateManifest } from "../private-ai/release/cloud-run-runtime/materialize-isolated-manifest.mjs";

const SOURCE_SHA = "a".repeat(40);
const PHASE_B_OBJECT = `gs://azylgo-private-ai-20260831-release-evidence-eu/private-ai-release/phase-b/${SOURCE_SHA}/${"b".repeat(64)}/phase-b-evidence.json#7`;

const candidate = JSON.parse(await readFile(
  new URL("../private-ai/model-manifest.candidate.json", import.meta.url),
  "utf8",
));

function fixture(overrides = {}) {
  const phaseB = {
    schemaVersion: "azylgo.private-ai.cloud-run-phase-b-evidence.v1",
    status: "verified",
    phase: "B",
    activationAllowedByThisRecordAlone: false,
    sourceSha: SOURCE_SHA,
    specSha256: "b".repeat(64),
    candidate: {
      manifestSha256: sha256Hex(canonicalJson(candidate)),
      status: "candidate-disabled",
      activationAllowed: false,
    },
    gpuProof: {
      evidenceObject: "gs://azylgo-private-ai-20260831-release-evidence-eu/gpu.json#2",
      evidenceSha256: "c".repeat(64),
      image: `europe-west4-docker.pkg.dev/project/repo/gpu@sha256:${"d".repeat(64)}`,
      terminalStateVerified: true,
      dynamicConfigurationScrubbed: true,
    },
    distributedPreflight: {
      evidenceObject: "gs://azylgo-private-ai-20260831-release-evidence-eu/preflight.json#3",
      evidenceSha256: "e".repeat(64),
      image: `europe-west4-docker.pkg.dev/project/repo/preflight@sha256:${"f".repeat(64)}`,
    },
    ...overrides,
  };
  const phaseBBytes = Buffer.from(canonicalJson(phaseB) + "\n");
  return {
    phaseB,
    phaseBBytes,
    phaseBSha256: sha256Hex(phaseBBytes),
  };
}

test("materializes one fail-closed isolated-evidence contract from exact Phase-B evidence", () => {
  const phase = fixture();
  const result = materializeIsolatedCandidateManifest({
    candidate,
    ...phase,
    phaseBObject: PHASE_B_OBJECT,
    imageSourceSha: SOURCE_SHA,
  });
  assert.equal(result.status, "candidate-disabled");
  assert.equal(result.activation.allowed, false);
  assert.ok(result.activation.blockers.length > 0);
  assert.deepEqual(result.isolatedEvidence, {
    schemaVersion: "azylgo.private-ai.isolated-evidence-stage.v1",
    mode: "isolated-evidence",
    allowed: true,
    servingAllowed: false,
    realDossierDataAllowed: false,
    imageSourceSha: SOURCE_SHA,
    phaseBEvidence: {
      object: PHASE_B_OBJECT,
      sha256: phase.phaseBSha256,
    },
  });
});

test("rejects a raw Phase-B digest mismatch", () => {
  const phase = fixture();
  assert.throws(() => materializeIsolatedCandidateManifest({
    candidate,
    ...phase,
    phaseBSha256: "0".repeat(64),
    phaseBObject: PHASE_B_OBJECT,
    imageSourceSha: SOURCE_SHA,
  }), /ISOLATED_PHASE_B_DIGEST_MISMATCH/);
});

test("rejects Phase-B evidence bound to a different candidate manifest", () => {
  const phase = fixture({
    candidate: {
      manifestSha256: "1".repeat(64),
      status: "candidate-disabled",
      activationAllowed: false,
    },
  });
  assert.throws(() => materializeIsolatedCandidateManifest({
    candidate,
    ...phase,
    phaseBObject: PHASE_B_OBJECT,
    imageSourceSha: SOURCE_SHA,
  }), /ISOLATED_PHASE_B_EVIDENCE_INVALID/);
});

test("rejects active or already-materialized input manifests", () => {
  const phase = fixture();
  for (const invalidCandidate of [
    { ...candidate, status: "production-active" },
    { ...candidate, isolatedEvidence: {} },
  ]) {
    assert.throws(() => materializeIsolatedCandidateManifest({
      candidate: invalidCandidate,
      ...phase,
      phaseBObject: PHASE_B_OBJECT,
      imageSourceSha: SOURCE_SHA,
    }), /ISOLATED_CANDIDATE_MANIFEST_INVALID/);
  }
});

test("requires a generation-qualified Phase-B object", () => {
  const phase = fixture();
  assert.throws(() => materializeIsolatedCandidateManifest({
    candidate,
    ...phase,
    phaseBObject: PHASE_B_OBJECT.replace(/#7$/, ""),
    imageSourceSha: SOURCE_SHA,
  }), /ISOLATED_PHASE_B_OBJECT_NOT_GENERATION_QUALIFIED/);
});

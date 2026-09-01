#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  canonicalJson,
  parseQualifiedGcsObject,
  sha256Hex,
} from "../cloud-run-images/phase-evidence-contract.mjs";

const GIT_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;

function fail(code) {
  throw new Error(code);
}

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    const key = values[index].slice(2);
    if (Object.hasOwn(result, key)) fail("DUPLICATE_ARGUMENT:" + key);
    result[key] = values[index + 1];
  }
  for (const key of [
    "candidate-manifest",
    "phase-b-evidence",
    "phase-b-object",
    "phase-b-sha256",
    "image-source-sha",
    "output",
  ]) {
    if (!result[key]) fail("USAGE");
  }
  return result;
}

function validateCandidate(candidate) {
  if (candidate?.schemaVersion !== "azylgo.private-ai.manifest.v1"
    || candidate.status !== "candidate-disabled"
    || candidate.activation?.allowed !== false
    || !Array.isArray(candidate.activation?.blockers)
    || candidate.activation.blockers.length < 1
    || !Array.isArray(candidate.models)
    || candidate.models.length < 1
    || candidate.deploymentProfile?.profileId !== "gcp-cloud-run-europe-west4-split-l4-v1"
    || candidate.deploymentProfile?.region !== "europe-west4"
    || candidate.deploymentProfile?.ingress !== "internal"
    || candidate.deploymentProfile?.defaultUrlEnabled !== false
    || candidate.isolatedEvidence !== undefined) {
    fail("ISOLATED_CANDIDATE_MANIFEST_INVALID");
  }
}

function validatePhaseBEvidence({ candidate, phaseB, phaseBBytes, phaseBObject, phaseBSha256, imageSourceSha }) {
  if (!GIT_SHA.test(imageSourceSha || "") || !SHA256.test(phaseBSha256 || "")) {
    fail("ISOLATED_EVIDENCE_BINDING_INVALID");
  }
  parseQualifiedGcsObject(phaseBObject, "ISOLATED_PHASE_B_OBJECT_NOT_GENERATION_QUALIFIED");
  if (sha256Hex(phaseBBytes) !== phaseBSha256) fail("ISOLATED_PHASE_B_DIGEST_MISMATCH");
  const candidateSha256 = sha256Hex(canonicalJson(candidate));
  if (phaseB?.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-evidence.v1"
    || phaseB.status !== "verified"
    || phaseB.phase !== "B"
    || phaseB.activationAllowedByThisRecordAlone !== false
    || phaseB.sourceSha !== imageSourceSha
    || !SHA256.test(phaseB.specSha256 || "")
    || phaseB.candidate?.manifestSha256 !== candidateSha256
    || phaseB.candidate?.status !== "candidate-disabled"
    || phaseB.candidate?.activationAllowed !== false
    || phaseB.gpuProof?.terminalStateVerified !== true
    || phaseB.gpuProof?.dynamicConfigurationScrubbed !== true
    || phaseB.gpuProof?.image === undefined
    || phaseB.distributedPreflight?.image === undefined) {
    fail("ISOLATED_PHASE_B_EVIDENCE_INVALID");
  }
  parseQualifiedGcsObject(
    phaseB.gpuProof.evidenceObject,
    "ISOLATED_GPU_EVIDENCE_OBJECT_NOT_GENERATION_QUALIFIED",
  );
  parseQualifiedGcsObject(
    phaseB.distributedPreflight.evidenceObject,
    "ISOLATED_PREFLIGHT_EVIDENCE_OBJECT_NOT_GENERATION_QUALIFIED",
  );
}

export function materializeIsolatedCandidateManifest({
  candidate,
  phaseB,
  phaseBBytes,
  phaseBObject,
  phaseBSha256,
  imageSourceSha,
}) {
  validateCandidate(candidate);
  validatePhaseBEvidence({ candidate, phaseB, phaseBBytes, phaseBObject, phaseBSha256, imageSourceSha });
  return {
    ...candidate,
    isolatedEvidence: {
      schemaVersion: "azylgo.private-ai.isolated-evidence-stage.v1",
      mode: "isolated-evidence",
      allowed: true,
      servingAllowed: false,
      realDossierDataAllowed: false,
      imageSourceSha,
      phaseBEvidence: {
        object: phaseBObject,
        sha256: phaseBSha256,
      },
    },
  };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const [candidateBytes, phaseBBytes] = await Promise.all([
    readFile(resolve(args["candidate-manifest"])),
    readFile(resolve(args["phase-b-evidence"])),
  ]);
  let candidate;
  let phaseB;
  try {
    candidate = JSON.parse(candidateBytes.toString("utf8"));
    phaseB = JSON.parse(phaseBBytes.toString("utf8"));
  } catch {
    fail("ISOLATED_RELEASE_INPUT_JSON_INVALID");
  }
  const manifest = materializeIsolatedCandidateManifest({
    candidate,
    phaseB,
    phaseBBytes,
    phaseBObject: args["phase-b-object"],
    phaseBSha256: args["phase-b-sha256"].toLowerCase(),
    imageSourceSha: args["image-source-sha"].toLowerCase(),
  });
  const outputBytes = canonicalJson(manifest) + "\n";
  await writeFile(resolve(args.output), outputBytes, { flag: "wx", mode: 0o600 });
  process.stdout.write(canonicalJson({
    status: "materialized",
    activationAllowedByThisRecordAlone: false,
    servingAllowed: false,
    imageSourceSha: args["image-source-sha"].toLowerCase(),
    manifestSha256: sha256Hex(canonicalJson(manifest)),
  }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({
      status: "failed",
      code: error instanceof Error ? error.message : "UNKNOWN",
    }) + "\n");
    process.exitCode = 2;
  });
}

#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY } from "./generate-distributed-preflight.mjs";

function normalize(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalize);
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key])]));
}

function canonicalJson(value) { return JSON.stringify(normalize(value)); }
function sha256Hex(value) { return createHash("sha256").update(value).digest("hex"); }
function fail(code) { throw new Error(code); }

function argumentsFrom(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "phase-b-plan", "source-sha", "execution-id", "evidence-prefix", "gpu-evidence-object", "gpu-evidence-sha256", "output"]) {
    if (!result[key]) fail("USAGE");
  }
  return result;
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2));
  const spec = JSON.parse(await readFile(resolve(args.spec), "utf8"));
  const phaseB = JSON.parse(await readFile(resolve(args["phase-b-plan"]), "utf8"));
  if (!/^[a-f0-9]{40}$/.test(args["source-sha"]) || !/^[A-Za-z0-9._-]{8,100}$/.test(args["execution-id"])
    || !/^[a-z0-9][a-z0-9/_-]{8,300}$/.test(args["evidence-prefix"])
    || !/^gs:\/\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]\/[A-Za-z0-9._/-]+\.json#[1-9]\d*$/.test(args["gpu-evidence-object"])
    || !/^[a-f0-9]{64}$/.test(args["gpu-evidence-sha256"])
    || spec.schemaVersion !== "azylgo.private-ai.cloud-run-image-release-spec.v3"
    || phaseB.schemaVersion !== "azylgo.private-ai.cloud-run-phase-b-plan.v1"
    || phaseB.status !== "confirmed" || phaseB.phase !== "B" || phaseB.sourceSha !== args["source-sha"]
    || phaseB.evidencePrefix !== args["evidence-prefix"]
    || phaseB.specSha256 !== sha256Hex(canonicalJson(spec))) fail("INPUT_INVALID");
  const base = `/evidence/${args["evidence-prefix"]}`;
  const request = {
    schemaVersion: "azylgo.private-ai.distributed-preflight-request.v3",
    releaseBinding: {
      sourceSha: args["source-sha"],
      specSha256: sha256Hex(canonicalJson(spec)),
    },
    candidateEligibility: JSON.parse(canonicalJson(DISTRIBUTED_PREFLIGHT_CANDIDATE_ELIGIBILITY)),
    phaseABinding: {
      evidenceIndexObject: phaseB.phaseA.evidenceIndexObject,
      evidenceIndexSha256: phaseB.phaseA.evidenceIndexSha256,
      buildSetObject: phaseB.phaseA.buildSetObject,
      buildSetSha256: phaseB.phaseA.buildSetSha256,
    },
    phaseBEvidence: {
      gpu: { object: args["gpu-evidence-object"], sha256: args["gpu-evidence-sha256"] },
      network: phaseB.externalEvidence.network,
      governance: phaseB.externalEvidence.governance,
    },
    execution: {
      jobName: spec.bootstrap.distributedPreflightJob,
      executionId: args["execution-id"],
      region: spec.region,
      serviceAccount: spec.bootstrap.distributedPreflightServiceAccount,
      networkPolicyDigest: spec.bootstrap.distributedPreflightNetworkPolicyEvidenceSha256,
    },
    inputs: {
      releaseSpec: `${base}/image-release-spec.json`,
      manifest: `${base}/model-manifest.candidate.json`,
      profile: `${base}/profile.release.json`,
      buildSet: `${base}/build-set.json`,
      gpuEvidence: `${base}/production-gpu-evidence.json`,
      networkEvidence: `${base}/distributed-network-evidence.json`,
      governanceEvidence: `${base}/governance-evidence.json`,
    },
    artifactMount: {
      bucket: spec.artifactStagingEvidence.bucket,
      access: "read-only",
      root: "/models",
      artifacts: spec.artifacts.map((artifact) => ({
        artifactId: artifact.artifactId,
        directory: artifact.objectPath,
        objectPath: artifact.objectPath,
        revision: artifact.revision,
        rootDigest: artifact.rootDigest,
      })).sort((left, right) => left.artifactId.localeCompare(right.artifactId, "en")),
    },
  };
  await writeFile(resolve(args.output), canonicalJson(request) + "\n", { flag: "wx", mode: 0o600 });
}

main().catch((error) => {
  process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
  process.exitCode = 2;
});

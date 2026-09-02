#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  canonicalJson,
  cloudBuildExecutionProfileDigest,
  materializeCloudBuildConfig,
  validateCloudBuildExecutionProfile,
} from "./cloud-build-execution-profile.mjs";

function fail(code) { throw new Error(code); }

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "build", "source-sha", "build-id", "output"]) if (!result[key]) fail("USAGE");
  return result;
}

export function verifyManagedCloudBuildResult({ spec, build, sourceSha, buildId }) {
  const profile = validateCloudBuildExecutionProfile(spec, { requireProvisioned: true });
  const expectedServiceAccount = `projects/${profile.projectId}/serviceAccounts/${spec.bootstrap.cloudBuildServiceAccount}`;
  const expectedStep = materializeCloudBuildConfig({ spec, sourceSha }).steps[0];
  const expectedEnvironment = expectedStep.env.map((entry) => entry === "AZYLGO_CLOUD_BUILD_ID=$BUILD_ID"
    ? `AZYLGO_CLOUD_BUILD_ID=${buildId}` : entry);
  if (build.status !== "SUCCESS" || build.id !== buildId || build.projectId !== profile.projectId
    || build.serviceAccount !== expectedServiceAccount
    || build.timeout !== `${profile.timeoutSeconds}s` || build.queueTtl !== `${profile.queueTtlSeconds}s`
    || build.options?.machineType !== profile.machineType || Number(build.options?.diskSizeGb) !== profile.diskSizeGb
    || build.options?.logging !== profile.logging || build.steps?.length !== 1
    || build.steps[0]?.id !== expectedStep.id || build.steps[0]?.name !== expectedStep.name
    || build.steps[0]?.entrypoint !== expectedStep.entrypoint
    || canonicalJson(build.steps[0]?.args) !== canonicalJson(expectedStep.args)
    || canonicalJson(build.steps[0]?.env) !== canonicalJson(expectedEnvironment)) {
    fail("CLOUD_BUILD_TERMINAL_CONTRACT_MISMATCH");
  }
  return {
    schemaVersion: "azylgo.private-ai.cloud-build-terminal-evidence.v1",
    status: "verified",
    activationAllowedByThisRecordAlone: false,
    buildId,
    createTime: build.createTime,
    finishTime: build.finishTime,
    projectId: profile.projectId,
    region: profile.region,
    sourceSha,
    buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
    executionProfileSha256: cloudBuildExecutionProfileDigest(spec),
  };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const spec = JSON.parse(await readFile(resolve(args.spec), "utf8"));
  const build = JSON.parse(await readFile(resolve(args.build), "utf8"));
  const evidence = verifyManagedCloudBuildResult({
    spec,
    build,
    sourceSha: args["source-sha"].toLowerCase(),
    buildId: args["build-id"],
  });
  await writeFile(resolve(args.output), canonicalJson(evidence) + "\n", { flag: "wx", mode: 0o600 });
  process.stdout.write(canonicalJson({ status: "verified", buildId: evidence.buildId,
    executionProfileSha256: evidence.executionProfileSha256 }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

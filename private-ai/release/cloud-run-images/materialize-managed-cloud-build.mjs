#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  canonicalJson,
  cloudBuildExecutionProfileDigest,
  materializeCloudBuildConfig,
  sha256Hex,
} from "./cloud-build-execution-profile.mjs";
import { validateReleaseSpec } from "./validate-image-release-spec.mjs";

function fail(code) { throw new Error(code); }

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "confirmed-plan", "repository-root", "source-sha", "output"]) {
    if (!result[key]) fail("USAGE");
  }
  return result;
}

export async function materializeManagedCloudBuild({ specPath, confirmedPlanPath, repositoryRoot, sourceSha }) {
  if (!/^[a-f0-9]{40}$/.test(sourceSha)) fail("SOURCE_SHA_INVALID");
  const spec = JSON.parse(await readFile(specPath, "utf8"));
  const plan = JSON.parse(await readFile(confirmedPlanPath, "utf8"));
  await validateReleaseSpec({ spec, repositoryRoot });
  const specSha256 = sha256Hex(canonicalJson(spec));
  if (plan.schemaVersion !== "azylgo.private-ai.cloud-run-image-plan.v2"
    || plan.status !== "phase-a-confirmed" || plan.phase !== "A" || plan.mutationAllowed !== true
    || plan.repository !== spec.repository || plan.ref !== spec.ref
    || plan.sourceSha !== sourceSha || plan.specSha256 !== specSha256
    || !Array.isArray(plan.phaseABlockers) || plan.phaseABlockers.length !== 0) {
    fail("CONFIRMED_PLAN_INVALID");
  }
  return {
    config: materializeCloudBuildConfig({ spec, sourceSha }),
    profileSha256: cloudBuildExecutionProfileDigest(spec),
    specSha256,
  };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"]);
  const result = await materializeManagedCloudBuild({
    specPath: resolve(repositoryRoot, args.spec),
    confirmedPlanPath: resolve(repositoryRoot, args["confirmed-plan"]),
    repositoryRoot,
    sourceSha: args["source-sha"].toLowerCase(),
  });
  await writeFile(resolve(args.output), canonicalJson(result.config) + "\n", { flag: "wx", mode: 0o600 });
  process.stdout.write(canonicalJson({
    status: "materialized",
    mutationAllowed: false,
    profileSha256: result.profileSha256,
    specSha256: result.specSha256,
  }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import {
  canonicalJson,
  cloudBuildExecutionProfileDigest,
  validateCloudBuildExecutionProfile,
} from "./cloud-build-execution-profile.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const CONTENT_FREE_FAILURE_CODE = /^[A-Z][A-Z0-9_]*(?::[A-Za-z0-9_.@/+:-]{1,160})*$/;

function fail(code) { throw new Error(code); }

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "confirmed-plan", "repository-root", "output-directory"]) if (!result[key]) fail("USAGE");
  return result;
}

export function extractContentFreeChildFailure(stderr) {
  const lines = String(stderr || "").trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    try {
      const payload = JSON.parse(line);
      if (payload?.status === "failed" && typeof payload.code === "string"
        && payload.code.length <= 512 && CONTENT_FREE_FAILURE_CODE.test(payload.code)) {
        return payload.code;
      }
    } catch {
      // Child command output is untrusted; only exact content-free JSON is eligible.
    }
  }
  return null;
}

function run(command, args, { cwd, env = process.env, code = "COMMAND_FAILED" } = {}) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    const childFailure = extractContentFreeChildFailure(result.stderr);
    fail(childFailure ? `${code}:${childFailure}` : `${code}:${command}`);
  }
  return String(result.stdout || "").trim();
}

async function fileSha256(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function downloadExact(url, target, expectedSha256) {
  if (!SHA256.test(expectedSha256 || "")) fail("TOOL_DIGEST_INVALID");
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body || response.url.slice(0, 8) !== "https://") fail("TOOL_DOWNLOAD_FAILED");
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target, { flags: "wx", mode: 0o500 }));
  if (await fileSha256(target) !== expectedSha256) fail("TOOL_DIGEST_MISMATCH:" + basename(target));
}

async function writeExclusive(path, bytes) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
}

async function walkRegularFiles(root, current = root) {
  const files = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) files.push(...await walkRegularFiles(root, path));
    else if (entry.isFile() && !entry.isSymbolicLink()) files.push({ path, relativePath: relative(root, path).split(sep).join("/") });
    else fail("EVIDENCE_TREE_ENTRY_INVALID");
  }
  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "en"));
}

function uploadCreateOnly(path, object, env) {
  run("gcloud", ["storage", "cp", "--if-generation-match=0", path, object], {
    env,
    code: "GENERATION_PRECONDITION_UPLOAD_FAILED",
  });
}

function describeObject(object, env) {
  const output = run("gcloud", ["storage", "objects", "describe", object, "--format=json"], {
    env,
    code: "EVIDENCE_OBJECT_DESCRIBE_FAILED",
  });
  const description = JSON.parse(output);
  if (!/^\d+$/.test(String(description.generation || ""))) fail("EVIDENCE_OBJECT_GENERATION_MISSING");
  return String(description.generation);
}

function assertExecutionEnvironment(spec) {
  const profile = validateCloudBuildExecutionProfile(spec, { requireProvisioned: true });
  const expectedDigest = cloudBuildExecutionProfileDigest(spec);
  if (process.env.AZYLGO_CLOUD_BUILD_EXECUTION_PROFILE_SHA256 !== expectedDigest
    || process.env.AZYLGO_CLOUD_BUILD_PROJECT !== profile.projectId
    || process.env.AZYLGO_CLOUD_BUILD_REGION !== profile.region
    || !/^[a-z0-9-]{8,128}$/i.test(process.env.AZYLGO_CLOUD_BUILD_ID || "")
    || process.env.GITHUB_REPOSITORY !== spec.repository
    || process.env.GITHUB_REF !== spec.ref
    || !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA || "")) {
    fail("CLOUD_BUILD_EXECUTION_ENVIRONMENT_MISMATCH");
  }
  return { profile, profileSha256: expectedDigest, sourceSha: process.env.GITHUB_SHA,
    buildId: process.env.AZYLGO_CLOUD_BUILD_ID };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"]);
  const outputDirectory = resolve(args["output-directory"]);
  const specPath = resolve(repositoryRoot, args.spec);
  const confirmedPlanPath = resolve(repositoryRoot, args["confirmed-plan"]);
  const spec = JSON.parse(await readFile(specPath, "utf8"));
  const execution = assertExecutionEnvironment(spec);
  if (execution.sourceSha !== JSON.parse(await readFile(confirmedPlanPath, "utf8")).sourceSha) fail("CONFIRMED_PLAN_SOURCE_MISMATCH");
  if (typeof process.getuid !== "function" || process.getuid() !== 0) fail("CLOUD_BUILD_ROOT_EXECUTION_REQUIRED");

  const privateToolRoot = await mkdtemp(join(tmpdir(), "azylgo-private-ai-cloud-build-"));
  const toolsRoot = join(privateToolRoot, "tools");
  const dockerConfig = join(privateToolRoot, "docker");
  const cosignPath = join(toolsRoot, "cosign");
  const syftArchivePath = join(toolsRoot, "syft.tar.gz");
  const syftPath = join(toolsRoot, "syft");
  const buildxPath = join(dockerConfig, "cli-plugins", "docker-buildx");
  await mkdir(join(dockerConfig, "cli-plugins"), { recursive: true, mode: 0o700 });
  await Promise.all([
    downloadExact(spec.toolchain.cosign.url, cosignPath, spec.toolchain.cosign.sha256),
    downloadExact(spec.toolchain.syft.url, syftArchivePath, spec.toolchain.syft.archiveSha256),
    downloadExact(spec.toolchain.buildx.url, buildxPath, spec.toolchain.buildx.sha256),
  ]);
  run("tar", ["--extract", "--gzip", "--file", syftArchivePath, "--directory", toolsRoot, "syft"], {
    code: "SYFT_EXTRACT_FAILED",
  });
  if (await fileSha256(syftPath) !== spec.toolchain.syft.binarySha256) fail("TOOL_DIGEST_MISMATCH:syft");
  await Promise.all([chmod(cosignPath, 0o500), chmod(syftPath, 0o500), chmod(buildxPath, 0o500)]);

  const childEnv = {
    ...process.env,
    BUILDX_BIN: buildxPath,
    COSIGN_BIN: cosignPath,
    DOCKER_CONFIG: dockerConfig,
    SYFT_BIN: syftPath,
  };
  run("gcloud", ["auth", "configure-docker", `${execution.profile.region}-docker.pkg.dev`, "--quiet"], {
    env: childEnv,
    code: "ARTIFACT_REGISTRY_DOCKER_AUTH_FAILED",
  });
  run("docker", ["buildx", "version"], {
    env: childEnv,
    code: "BUILDX_PLUGIN_UNAVAILABLE",
  });
  run("docker", ["info", "--format", "{{.ServerVersion}}"], {
    env: childEnv,
    code: "DOCKER_DAEMON_ACCESS_FAILED",
  });
  run(process.execPath, [
    resolve(repositoryRoot, "private-ai/release/cloud-run-images/publish-immutable-images.mjs"),
    "--spec", specPath,
    "--confirmed-plan", confirmedPlanPath,
    "--repository-root", repositoryRoot,
    "--output-directory", outputDirectory,
  ], { cwd: repositoryRoot, env: childEnv, code: "IMMUTABLE_IMAGE_PUBLISH_FAILED" });

  await writeExclusive(join(outputDirectory, "cloud-build-execution.json"), canonicalJson({
    schemaVersion: "azylgo.private-ai.cloud-build-execution-evidence.v1",
    status: "verified",
    activationAllowedByThisRecordAlone: false,
    buildId: execution.buildId,
    buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
    executionProfileSha256: execution.profileSha256,
    projectId: execution.profile.projectId,
    region: execution.profile.region,
    sourceSha: execution.sourceSha,
  }) + "\n");

  const specSha256 = createHash("sha256").update(canonicalJson(spec)).digest("hex");
  const evidencePrefix = `${spec.twoPhaseRelease.phaseA.evidencePrefix}/${execution.sourceSha}/${specSha256}/${execution.buildId}`;
  const evidenceObjects = [];
  for (const { path, relativePath } of await walkRegularFiles(outputDirectory)) {
    const object = `gs://${spec.bootstrap.releaseEvidenceBucket}/${evidencePrefix}/${relativePath}`;
    uploadCreateOnly(path, object, childEnv);
    const generation = describeObject(object, childEnv);
    evidenceObjects.push({ object: `${object}#${generation}`, relativePath, sha256: await fileSha256(path) });
  }
  const buildSetObject = evidenceObjects.find((item) => item.relativePath === "build-set.json");
  if (!buildSetObject) fail("BUILD_SET_EVIDENCE_MISSING");
  const candidateManifestPath = resolve(repositoryRoot, "private-ai/model-manifest.candidate.json");
  const candidateProfilePath = resolve(repositoryRoot, "private-ai/infra/gcp-cloud-run/profile.release.json");
  const [candidateManifest, candidateProfile] = await Promise.all([
    JSON.parse(await readFile(candidateManifestPath, "utf8")),
    JSON.parse(await readFile(candidateProfilePath, "utf8")),
  ]);
  if (candidateManifest.status !== "candidate-disabled" || candidateManifest.activation?.allowed !== false
    || candidateProfile.status !== "candidate-disabled" || candidateProfile.activation?.allowed !== false) {
    fail("CANDIDATE_STATE_NOT_DISABLED");
  }
  const indexPath = join(outputDirectory, "phase-a-evidence.json");
  await writeExclusive(indexPath, canonicalJson({
    schemaVersion: spec.twoPhaseRelease.phaseA.evidenceSchemaVersion,
    status: "verified",
    phase: "A",
    activationAllowedByThisRecordAlone: false,
    postBuildEvidenceConsumed: false,
    repository: spec.repository,
    ref: spec.ref,
    region: spec.region,
    profileId: spec.cloudRunProfileId,
    buildId: execution.buildId,
    executionProfileSha256: execution.profileSha256,
    sourceSha: execution.sourceSha,
    specSha256,
    candidate: {
      manifestSha256: createHash("sha256").update(canonicalJson(candidateManifest)).digest("hex"),
      manifestStatus: candidateManifest.status,
      manifestActivationAllowed: candidateManifest.activation.allowed,
      profileSha256: createHash("sha256").update(canonicalJson(candidateProfile)).digest("hex"),
      profileStatus: candidateProfile.status,
      profileActivationAllowed: candidateProfile.activation.allowed,
    },
    buildSet: buildSetObject,
    objects: evidenceObjects,
  }) + "\n");
  const indexObject = `gs://${spec.bootstrap.releaseEvidenceBucket}/${evidencePrefix}/phase-a-evidence.json`;
  uploadCreateOnly(indexPath, indexObject, childEnv);
  const indexGeneration = describeObject(indexObject, childEnv);
  process.stdout.write(canonicalJson({
    status: "ok",
    phase: "A",
    buildId: execution.buildId,
    evidenceIndex: `${indexObject}#${indexGeneration}`,
    evidenceIndexSha256: await fileSha256(indexPath),
    executionProfileSha256: execution.profileSha256,
  }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

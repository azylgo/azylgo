#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cloudBuildExecutionProfileDigest, validateCloudBuildExecutionProfile } from "./cloud-build-execution-profile.mjs";
import {
  SBOM_FORMAT,
  SBOM_REFERENCE_PREDICATE_TYPE,
  canonicalJson,
  createSbomReferencePredicate,
  sha256Hex,
  validateCosignSbomVerificationOutput,
  validateSbomAttestationBundle,
} from "./phase-evidence-contract.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;

function fail(code) { throw new Error(code); }

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: "utf8",
    env: options.env || process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) fail(options.code || `COMMAND_FAILED:${command}`);
  return String(result.stdout || "").trim();
}

async function fileDigest(path) { return sha256Hex(await readFile(path)); }

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "confirmed-plan", "repository-root", "output-directory"]) if (!result[key]) fail("USAGE");
  return result;
}

function dotted(spec, value, buildOutputs) {
  if (value === "buildOutputs.specialistRuntimeBase.digestReference") {
    if (!buildOutputs.specialistRuntimeBase?.digestReference) fail("SPECIALIST_BASE_NOT_BUILT");
    return buildOutputs.specialistRuntimeBase.digestReference;
  }
  const parts = value.split(".");
  let current = spec;
  for (const part of parts) current = current?.[part];
  if (typeof current !== "string" || !current) fail("BUILD_ARGUMENT_REFERENCE_INVALID:" + value);
  return current;
}

function versionProbe(name, reference, expected) {
  let script;
  if (name === "cloudflared") {
    const output = run("docker", ["run", "--rm", "--network", "none", "--entrypoint", "cloudflared", reference, "--version"], {
      code: "RUNTIME_PROBE_FAILED:" + name,
    });
    const match = output.match(/\b(\d+\.\d+\.\d+)\b/);
    if (!match) fail("RUNTIME_PROBE_OUTPUT_INVALID:" + name);
    return { cloudflared: match[1] };
  }
  if (["ocr", "translation", "retrieval", "specialist_runtime_base", "gpu_supervisor"].includes(name)) {
    const distributions = Object.keys(expected).filter((key) => !["python", "cuda"].includes(key));
    const harmonyProbe = name === "gpu_supervisor" ? [
      "import os",
      "from harmony_vocab import verified_harmony_encoding_base",
      "os.environ['TIKTOKEN_ENCODINGS_BASE']=str(verified_harmony_encoding_base())",
      "from openai_harmony import HarmonyEncodingName,load_harmony_encoding",
      "load_harmony_encoding(HarmonyEncodingName.HARMONY_GPT_OSS)",
    ] : [];
    script = [
      "import importlib.metadata as m,json,platform",
      `names=${JSON.stringify(distributions)}`,
      "out={name:m.version(name) for name in names}",
      "out['python']=platform.python_version()" + (Object.hasOwn(expected, "cuda") ? ";import torch;out['cuda']=str(torch.version.cuda)" : ""),
      ...harmonyProbe,
      "print(json.dumps(out,sort_keys=True,separators=(',',':')))",
    ].join(";");
    const output = run("docker", ["run", "--rm", "--network", "none", "--entrypoint", "python3", reference, "-c", script], {
      code: "RUNTIME_PROBE_FAILED:" + name,
    });
    try { return JSON.parse(output); } catch { fail("RUNTIME_PROBE_OUTPUT_INVALID:" + name); }
  }
  script = name === "gateway_runtime"
    ? "const p=require('/opt/azylgo/private-ai/package.json');console.log(JSON.stringify({node:process.versions.node,'azylgo-private-ai-runtime':p.version}))"
    : "console.log(JSON.stringify({node:process.versions.node}))";
  const output = run("docker", ["run", "--rm", "--network", "none", "--entrypoint", "node", reference, "-e", script], {
    code: "RUNTIME_PROBE_FAILED:" + name,
  });
  try { return JSON.parse(output); } catch { fail("RUNTIME_PROBE_OUTPUT_INVALID:" + name); }
}

function assertVersions(name, expected, actual) {
  if (canonicalJson(Object.keys(actual).sort()) !== canonicalJson(Object.keys(expected).sort())) {
    fail("RUNTIME_VERSION_SET_MISMATCH:" + name);
  }
  for (const [key, wanted] of Object.entries(expected)) {
    if (wanted === "probe-after-build") {
      if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(actual[key] || "")) fail("RUNTIME_VERSION_INVALID:" + name + ":" + key);
    } else if (actual[key] !== wanted) fail("RUNTIME_VERSION_MISMATCH:" + name + ":" + key);
  }
}

async function buildAndAttest({ name, definition, spec, repositoryRoot, evidenceRoot, registry, sourceSha, specSha256, buildOutputs }) {
  const tag = `${registry}/${definition.target}:${sourceSha}`;
  const targetDirectory = join(evidenceRoot, name);
  await mkdir(targetDirectory, { recursive: true });
  const metadataPath = join(targetDirectory, "build-metadata.json");
  const args = [
    "buildx", "build", "--builder", "azylgo-private-ai-release", "--platform", spec.platform,
    "--file", resolve(repositoryRoot, definition.dockerfile), "--tag", tag, "--push", "--no-cache",
    "--provenance", "mode=max", "--metadata-file", metadataPath,
  ];
  for (const key of Object.keys(definition.buildArgs || {}).sort()) {
    args.push("--build-arg", `${key}=${dotted(spec, definition.buildArgs[key], buildOutputs)}`);
  }
  args.push(resolve(repositoryRoot, definition.context));
  run("docker", args, { cwd: repositoryRoot, code: "IMAGE_BUILD_FAILED:" + name });
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  const manifestDigest = metadata["containerimage.digest"] || metadata["containerimage.descriptor"]?.digest;
  if (!DIGEST.test(manifestDigest || "")) fail("IMAGE_DIGEST_MISSING:" + name);
  const reference = `${registry}/${definition.target}@${manifestDigest}`;
  const provenance = metadata["buildx.build.provenance"];
  if (!provenance || typeof provenance !== "object") fail("SLSA_PROVENANCE_MISSING:" + name);
  const provenancePath = join(targetDirectory, "slsa-provenance.json");
  await writeFile(provenancePath, canonicalJson(provenance) + "\n", { flag: "wx", mode: 0o600 });
  const sbomPath = join(targetDirectory, "sbom.spdx.json");
  run(process.env.SYFT_BIN, ["scan", reference, "-o", `spdx-json=${sbomPath}`], { code: "SBOM_GENERATION_FAILED:" + name });
  const rawSbom = await readFile(sbomPath);
  const sbomSha256 = sha256Hex(rawSbom);
  const sbomRelativePath = `${name}/sbom.spdx.json`;
  const sbomReferenceValues = {
    imageName: name,
    reference,
    manifestDigest,
    repository: spec.repository,
    ref: spec.ref,
    sourceSha,
    specSha256,
    sbomRelativePath,
    sbomSha256,
    sbomBytes: rawSbom.length,
  };
  const sbomReferencePath = join(targetDirectory, "sbom-reference.json");
  await writeFile(sbomReferencePath, canonicalJson(createSbomReferencePredicate(sbomReferenceValues)) + "\n", {
    flag: "wx", mode: 0o600,
  });
  const signatureBundle = join(targetDirectory, "signature.bundle.json");
  run(process.env.COSIGN_BIN, ["sign", "--yes", "--key", spec.bootstrap.cosignKmsKeyVersion, "--bundle", signatureBundle, reference], {
    code: "IMAGE_SIGNATURE_FAILED:" + name,
  });
  const sbomAttestationBundle = join(targetDirectory, "sbom-reference.bundle.json");
  run(process.env.COSIGN_BIN, ["attest", "--yes", "--key", spec.bootstrap.cosignKmsKeyVersion,
    "--new-bundle-format=true", "--bundle", sbomAttestationBundle,
    "--predicate", sbomReferencePath, "--type", SBOM_REFERENCE_PREDICATE_TYPE, reference], {
    code: "SBOM_ATTESTATION_FAILED:" + name,
  });
  let sbomBundle;
  try { sbomBundle = JSON.parse(await readFile(sbomAttestationBundle, "utf8")); } catch { fail("SBOM_ATTESTATION_BUNDLE_INVALID:" + name); }
  try { validateSbomAttestationBundle({ bundle: sbomBundle, ...sbomReferenceValues }); } catch { fail("SBOM_ATTESTATION_BUNDLE_INVALID:" + name); }
  run(process.env.COSIGN_BIN, ["attest", "--yes", "--key", spec.bootstrap.cosignKmsKeyVersion,
    "--predicate", provenancePath, "--type", "slsaprovenance", reference], { code: "PROVENANCE_ATTESTATION_FAILED:" + name });
  run(process.env.COSIGN_BIN, ["verify", "--key", spec.bootstrap.cosignKmsKeyVersion, reference], {
    code: "IMAGE_SIGNATURE_VERIFY_FAILED:" + name,
  });
  const sbomVerification = run(process.env.COSIGN_BIN, ["verify-attestation", "--key", spec.bootstrap.cosignKmsKeyVersion,
    "--check-claims=true", "--type", SBOM_REFERENCE_PREDICATE_TYPE, reference], {
    code: "SBOM_VERIFY_FAILED:" + name,
  });
  try { validateCosignSbomVerificationOutput({ output: sbomVerification, ...sbomReferenceValues }); } catch { fail("SBOM_EXACT_VERIFY_FAILED:" + name); }
  run(process.env.COSIGN_BIN, ["verify-attestation", "--key", spec.bootstrap.cosignKmsKeyVersion,
    "--type", "slsaprovenance", reference], { code: "PROVENANCE_VERIFY_FAILED:" + name });
  const runtimeVersions = versionProbe(name, reference, definition.runtimeVersions);
  assertVersions(name, definition.runtimeVersions, runtimeVersions);
  return {
    imageName: name,
    reference,
    manifestDigest,
    sbomSha256,
    sbomBytes: rawSbom.length,
    sbomFormat: SBOM_FORMAT,
    sbomReferencePredicateSha256: await fileDigest(sbomReferencePath),
    sbomAttestationPredicateType: SBOM_REFERENCE_PREDICATE_TYPE,
    sbomAttestationBundleSha256: await fileDigest(sbomAttestationBundle),
    signatureBundleSha256: await fileDigest(signatureBundle),
    provenanceSha256: await fileDigest(provenancePath),
    signerPublicKeySha256: spec.bootstrap.cosignPublicKeySha256,
    runtimeVersions,
    verified: true,
  };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const repositoryRoot = resolve(args["repository-root"]);
  const spec = JSON.parse(await readFile(resolve(args.spec), "utf8"));
  const executionProfile = validateCloudBuildExecutionProfile(spec, { requireProvisioned: true });
  const plan = JSON.parse(await readFile(resolve(args["confirmed-plan"]), "utf8"));
  const outputDirectory = resolve(args["output-directory"]);
  const sourceSha = String(process.env.GITHUB_SHA || "").toLowerCase();
  const specSha256 = sha256Hex(canonicalJson(spec));
  if (process.env.GITHUB_REPOSITORY !== spec.repository || process.env.GITHUB_REF !== spec.ref
    || process.env.AZYLGO_CLOUD_BUILD_PROJECT !== executionProfile.projectId
    || process.env.AZYLGO_CLOUD_BUILD_REGION !== executionProfile.region
    || !/^[a-z0-9-]{8,128}$/i.test(process.env.AZYLGO_CLOUD_BUILD_ID || "")
    || process.env.AZYLGO_CLOUD_BUILD_EXECUTION_PROFILE_SHA256 !== cloudBuildExecutionProfileDigest(spec)
    || plan.schemaVersion !== "azylgo.private-ai.cloud-run-image-plan.v2"
    || plan.status !== "phase-a-confirmed" || plan.phase !== "A" || plan.mutationAllowed !== true || plan.sourceSha !== sourceSha
    || plan.specSha256 !== specSha256 || plan.phaseABlockers?.length !== 0) fail("CONFIRMED_PLAN_INVALID");
  if (!process.env.COSIGN_BIN || !process.env.SYFT_BIN || !process.env.BUILDX_BIN) fail("TOOL_PATH_MISSING");
  for (const [key, path, expected] of [
    ["cosign", process.env.COSIGN_BIN, spec.toolchain.cosign.sha256],
    ["syft", process.env.SYFT_BIN, spec.toolchain.syft.binarySha256],
    ["buildx", process.env.BUILDX_BIN, spec.toolchain.buildx.sha256],
  ]) {
    if (!SHA256.test(expected || "") || await fileDigest(path) !== expected) {
      fail("TOOL_DIGEST_MISMATCH:" + key);
    }
  }
  const publicKey = run(process.env.COSIGN_BIN, ["public-key", "--key", spec.bootstrap.cosignKmsKeyVersion], {
    code: "SIGNER_PUBLIC_KEY_READ_FAILED",
  }) + "\n";
  if (sha256Hex(publicKey) !== spec.bootstrap.cosignPublicKeySha256) fail("SIGNER_PUBLIC_KEY_DIGEST_MISMATCH");
  const registry = `${spec.region}-docker.pkg.dev/${spec.bootstrap.projectId}/${spec.bootstrap.artifactRegistryRepository}`;
  await mkdir(outputDirectory, { recursive: true });
  run("docker", ["buildx", "create", "--name", "azylgo-private-ai-release", "--use", "--driver", "docker-container",
    "--driver-opt", `image=${spec.toolchain.buildkit.reference}`], { code: "BUILDX_CREATE_FAILED" });
  const buildOutputs = {};
  const dependencies = {};
  try {
    dependencies.specialist_runtime_base = await buildAndAttest({
      name: "specialist_runtime_base", definition: spec.buildDependencies.specialist_runtime_base, spec,
      repositoryRoot, evidenceRoot: outputDirectory, registry, sourceSha, specSha256, buildOutputs,
    });
    buildOutputs.specialistRuntimeBase = { digestReference: dependencies.specialist_runtime_base.reference };
    dependencies.distributed_preflight = await buildAndAttest({
      name: "distributed_preflight", definition: spec.buildDependencies.distributed_preflight, spec,
      repositoryRoot, evidenceRoot: outputDirectory, registry, sourceSha, specSha256, buildOutputs,
    });
    const images = {};
    for (const name of Object.keys(spec.images).sort()) {
      images[name] = await buildAndAttest({
        name, definition: spec.images[name], spec, repositoryRoot, evidenceRoot: outputDirectory,
        registry, sourceSha, specSha256, buildOutputs,
      });
    }
    const buildSet = {
      schemaVersion: "azylgo.private-ai.cloud-run-image-build-set.v3",
      repository: spec.repository,
      ref: spec.ref,
      sourceSha,
      specSha256,
      region: spec.region,
      profileId: spec.cloudRunProfileId,
      builderExecution: {
        schemaVersion: executionProfile.schemaVersion,
        provider: "gcp-cloud-build",
        projectId: executionProfile.projectId,
        region: executionProfile.region,
        machineType: executionProfile.machineType,
        diskSizeGb: executionProfile.diskSizeGb,
        timeoutSeconds: executionProfile.timeoutSeconds,
        queueTtlSeconds: executionProfile.queueTtlSeconds,
        retryCount: executionProfile.retryCount,
        executorImage: executionProfile.executorImage,
        buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
        profileSha256: cloudBuildExecutionProfileDigest(spec),
        buildId: process.env.AZYLGO_CLOUD_BUILD_ID,
      },
      dependencies,
      images,
    };
    await writeFile(join(outputDirectory, "build-set.json"), canonicalJson(buildSet) + "\n", { flag: "wx", mode: 0o600 });
    process.stdout.write(canonicalJson({ status: "ok", sourceSha, imageCount: Object.keys(images).length,
      dependencyCount: Object.keys(dependencies).length, buildSetSha256: sha256Hex(canonicalJson(buildSet)) }) + "\n");
  } finally {
    run("docker", ["buildx", "rm", "azylgo-private-ai-release"], { code: "BUILDX_CLEANUP_FAILED" });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, opendir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson, sha256Hex } from "../src/canonical.mjs";

const REVISION = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GIT_OID = /^[a-f0-9]{40}$/;
const SOURCE_ID = /^[a-z][a-z0-9_-]{1,63}$/;
const ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,159}$/;
const MODEL_ID = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SOURCE_KEYS = [
  "license", "modelId", "repositoryBytes", "repositoryFileCount", "repositoryUrl",
  "requiresSafetensors", "revision", "reviewedUnsafeFiles", "root", "selectedBytes",
  "selectedFileCount", "sourceId",
];

function parseArguments(values) {
  const result = { write: false };
  for (let index = 0; index < values.length; index += 1) {
    const argument = values[index];
    if (argument === "--write") result.write = true;
    else if (["--model-dir", "--provenance-file"].includes(argument)) result[argument.slice(2)] = values[++index];
    else throw new Error("UNKNOWN_ARGUMENT:" + argument);
  }
  if (typeof result["model-dir"] !== "string" || !result["model-dir"]
    || typeof result["provenance-file"] !== "string" || !result["provenance-file"]) {
    throw new Error("USAGE: --model-dir <staged-directory> --provenance-file <reviewed-json> [--write]");
  }
  return result;
}

async function digestFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function listFiles(root, directory = root, files = []) {
  for await (const entry of await opendir(directory)) {
    const target = join(directory, entry.name);
    const details = await lstat(target);
    if (details.isSymbolicLink()) throw new Error("SYMLINK_NOT_ALLOWED:" + relative(root, target));
    if (details.isDirectory()) await listFiles(root, target, files);
    else if (details.isFile()) {
      const path = relative(root, target).split(sep).join("/");
      if (path !== "artifact-lock.json") files.push({ path, bytes: details.size });
    } else throw new Error("NON_REGULAR_ARTIFACT_NOT_ALLOWED:" + relative(root, target));
    if (files.length > 100_000) throw new Error("TOO_MANY_ARTIFACT_FILES");
  }
  return files;
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

function validRelative(value, { allowEmpty = false } = {}) {
  if (allowEmpty && value === "") return true;
  return typeof value === "string" && value.length > 0 && value.length <= 500
    && !isAbsolute(value) && !value.includes("\\")
    && !value.split("/").some((part) => !part || part === "." || part === "..");
}

function validateMetadata(metadata, paths) {
  if (!exactKeys(metadata, ["artifactId", "fileProvenance", "primary", "sourceSpecSha256", "sources"])
    || typeof metadata.artifactId !== "string" || !ARTIFACT_ID.test(metadata.artifactId)
    || typeof metadata.sourceSpecSha256 !== "string" || !SHA256.test(metadata.sourceSpecSha256)
    || !exactKeys(metadata.primary, ["modelId", "revision", "sourceId"])
    || !MODEL_ID.test(metadata.primary.modelId) || !REVISION.test(metadata.primary.revision)
    || !SOURCE_ID.test(metadata.primary.sourceId)
    || !Array.isArray(metadata.sources) || metadata.sources.length < 1
    || !exactKeys(metadata.fileProvenance, paths)) {
    throw new Error("ARTIFACT_PROVENANCE_INVALID");
  }
  const sources = new Map();
  let previousSource = "";
  for (const source of metadata.sources) {
    if (!exactKeys(source, SOURCE_KEYS) || !SOURCE_ID.test(source.sourceId) || source.sourceId <= previousSource
      || sources.has(source.sourceId) || !MODEL_ID.test(source.modelId) || !REVISION.test(source.revision)
      || !["apache-2.0", "mit"].includes(source.license) || !validRelative(source.root, { allowEmpty: true })
      || typeof source.repositoryUrl !== "string"
      || source.repositoryUrl !== `https://huggingface.co/${source.modelId}/tree/${source.revision}`
      || !Number.isSafeInteger(source.repositoryFileCount) || source.repositoryFileCount < 1
      || !Number.isSafeInteger(source.repositoryBytes) || source.repositoryBytes < 1
      || !Number.isSafeInteger(source.selectedFileCount) || source.selectedFileCount < 1
      || !Number.isSafeInteger(source.selectedBytes) || source.selectedBytes < 1
      || typeof source.requiresSafetensors !== "boolean" || !Array.isArray(source.reviewedUnsafeFiles)) {
      throw new Error("ARTIFACT_PROVENANCE_INVALID");
    }
    sources.set(source.sourceId, source);
    previousSource = source.sourceId;
  }
  const primary = sources.get(metadata.primary.sourceId);
  if (!primary || primary.modelId !== metadata.primary.modelId || primary.revision !== metadata.primary.revision) {
    throw new Error("ARTIFACT_PROVENANCE_INVALID");
  }
  for (const path of paths) {
    const provenance = metadata.fileProvenance[path];
    if (!exactKeys(provenance, ["sourceId", "upstream"]) || !sources.has(provenance.sourceId)
      || !exactKeys(provenance.upstream, ["gitOid", "lfsSha256"])
      || !GIT_OID.test(provenance.upstream.gitOid)
      || !(provenance.upstream.lfsSha256 === null || SHA256.test(provenance.upstream.lfsSha256))) {
      throw new Error("ARTIFACT_PROVENANCE_INVALID");
    }
    const root = sources.get(provenance.sourceId).root;
    if (root && !path.startsWith(root + "/")) throw new Error("ARTIFACT_PROVENANCE_INVALID");
  }
}

export async function buildArtifactLock({ modelDirectory, artifactMetadata }) {
  if (isAbsolute(modelDirectory) === false) modelDirectory = resolve(modelDirectory);
  const root = await realpath(modelDirectory);
  const discovered = (await listFiles(root)).sort((left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  ));
  if (discovered.length < 1) throw new Error("NO_ARTIFACT_FILES");
  const paths = discovered.map((entry) => entry.path);
  validateMetadata(artifactMetadata, paths);
  const files = [];
  for (const entry of discovered) {
    const target = resolve(root, entry.path);
    const fromRoot = relative(root, target);
    if (fromRoot === ".." || fromRoot.startsWith(".." + sep)) throw new Error("ARTIFACT_PATH_ESCAPE");
    files.push({
      path: entry.path,
      bytes: entry.bytes,
      sha256: await digestFile(target),
      sourceId: artifactMetadata.fileProvenance[entry.path].sourceId,
      upstream: artifactMetadata.fileProvenance[entry.path].upstream,
    });
  }
  const lock = {
    schemaVersion: "azylgo.private-ai.artifact-lock.v2",
    artifactId: artifactMetadata.artifactId,
    primary: artifactMetadata.primary,
    sourceSpecSha256: artifactMetadata.sourceSpecSha256,
    sources: artifactMetadata.sources,
    files,
  };
  return { lock, rootDigest: sha256Hex(canonicalJson(lock)) };
}

async function main() {
  const arguments_ = parseArguments(process.argv.slice(2));
  let artifactMetadata;
  try {
    artifactMetadata = JSON.parse(await readFile(resolve(arguments_["provenance-file"]), "utf8"));
  } catch (error) {
    throw new Error("ARTIFACT_PROVENANCE_INVALID", { cause: error });
  }
  const result = await buildArtifactLock({
    modelDirectory: arguments_["model-dir"],
    artifactMetadata,
  });
  const output = JSON.stringify(result.lock, null, 2) + "\n";
  if (arguments_.write) {
    const lockPath = join(await realpath(arguments_["model-dir"]), "artifact-lock.json");
    try {
      await readFile(lockPath, "utf8");
      throw new Error("ARTIFACT_LOCK_ALREADY_EXISTS");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    await writeFile(lockPath, output, { encoding: "utf8", flag: "wx", mode: 0o444 });
  } else {
    process.stdout.write(output);
  }
  process.stderr.write(JSON.stringify({ status: "ok", rootDigest: result.rootDigest, files: result.lock.files.length }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(JSON.stringify({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 1;
  });
}

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const QUALIFIED_GCS = /^gs:\/\/([a-z0-9][a-z0-9._-]+)\/([A-Za-z0-9._/-]+)#([1-9][0-9]*)$/;
const UNQUALIFIED_GCS = /^gs:\/\/([a-z0-9][a-z0-9._-]+)\/([A-Za-z0-9._/-]+)$/;
const SHA256 = /^[a-f0-9]{64}$/;

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function safePath(root, relativePath) {
  if (typeof relativePath !== "string" || !/^[A-Za-z0-9._/-]+$/.test(relativePath)
    || relativePath.startsWith("/") || relativePath.split("/").some((part) => !part || part === "." || part === "..")) {
    fail("GATE_A_BOOTSTRAP_PATH_INVALID");
  }
  const path = resolve(root, relativePath);
  if (!path.startsWith(`${resolve(root)}/`) && !path.startsWith(`${resolve(root)}\\`)) {
    fail("GATE_A_BOOTSTRAP_PATH_ESCAPE");
  }
  return path;
}

async function metadataToken(fetchImpl) {
  const response = await fetchImpl("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
    headers: { "Metadata-Flavor": "Google" }, redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  const value = await response.json();
  if (!response.ok || value?.token_type !== "Bearer" || typeof value.access_token !== "string"
    || value.access_token.length < 20) fail("GATE_A_BOOTSTRAP_TOKEN_INVALID");
  return value.access_token;
}

async function fetchGeneration({ bucket, name, generation, token, fetchImpl }) {
  const url = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`);
  url.searchParams.set("alt", "media");
  url.searchParams.set("generation", generation);
  url.searchParams.set("ifGenerationMatch", generation);
  const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` }, redirect: "error",
    signal: AbortSignal.timeout(60_000) });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!response.ok || bytes.length < 1 || bytes.length > 64 * 1024 * 1024) fail("GATE_A_BOOTSTRAP_GET_FAILED");
  return bytes;
}

async function exactGeneration(reference, token, fetchImpl) {
  const match = UNQUALIFIED_GCS.exec(reference || "");
  if (!match) fail("GATE_A_BOOTSTRAP_OBJECT_INVALID");
  const metadata = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(match[1])}/o/${encodeURIComponent(match[2])}`);
  metadata.searchParams.set("fields", "name,generation,size");
  const response = await fetchImpl(metadata, { headers: { authorization: `Bearer ${token}` }, redirect: "error",
    signal: AbortSignal.timeout(30_000) });
  const value = await response.json();
  if (!response.ok || value?.name !== match[2] || !/^[1-9][0-9]*$/.test(String(value.generation || ""))) {
    fail("GATE_A_BOOTSTRAP_METADATA_INVALID");
  }
  return { bucket: match[1], name: match[2], generation: String(value.generation) };
}

export async function main(descriptor, { fetchImpl = globalThis.fetch } = {}) {
  if (!descriptor || descriptor.schemaVersion !== "azylgo.private-ai.gate-a-bootstrap.v1"
    || descriptor.root !== "/tmp/azylgo-gate-a" || !Array.isArray(descriptor.files)
    || descriptor.files.length !== 5 || typeof fetchImpl !== "function") fail("GATE_A_BOOTSTRAP_INVALID");
  const token = await metadataToken(fetchImpl);
  for (const file of descriptor.files) {
    const match = QUALIFIED_GCS.exec(file?.object || "");
    if (!match || !SHA256.test(file?.sha256 || "")) fail("GATE_A_BOOTSTRAP_FILE_INVALID");
    const bytes = await fetchGeneration({ bucket: match[1], name: match[2], generation: match[3], token, fetchImpl });
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) fail("GATE_A_BOOTSTRAP_SHA_MISMATCH");
    const path = safePath(descriptor.root, file.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
  }
  const inputPath = safePath(descriptor.root, descriptor.inputPath);
  let input;
  try { input = JSON.parse(await readFile(inputPath, "utf8")); }
  catch { fail("GATE_A_BOOTSTRAP_INPUT_INVALID"); }
  const roles = ["ocr-layout", "document-translation", "multilingual-retrieval", "structured-reasoning", "grounded-drafting"];
  if (Object.keys(input.artifactLockObjects || {}).sort().join("\0") !== [...roles].sort().join("\0")) {
    fail("GATE_A_BOOTSTRAP_ARTIFACT_SET_INVALID");
  }
  for (const role of roles) {
    const targetPath = safePath(descriptor.root, `artifact-locks/${role}.json`);
    const object = await exactGeneration(input.artifactLockObjects[role], token, fetchImpl);
    const bytes = await fetchGeneration({ ...object, token, fetchImpl });
    await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
    await writeFile(targetPath, bytes, { flag: "wx", mode: 0o600 });
    if (input.artifactLockPaths?.[role] !== targetPath) fail("GATE_A_BOOTSTRAP_ARTIFACT_PATH_INVALID");
  }
  const entry = safePath(descriptor.root, descriptor.entryPath);
  const runner = await import(pathToFileURL(entry).href);
  return runner.runGateAMain(inputPath);
}

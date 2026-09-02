#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson, sha256Hex, validatePhaseAIndexHeader, verifyPhaseAEvidence } from "./phase-evidence-contract.mjs";

function fail(code) { throw new Error(code); }

function argumentsFrom(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  for (const key of ["spec", "index", "expected-index-object", "expected-index-sha256", "source-sha", "output"]) {
    if (!result[key]) fail("USAGE");
  }
  return result;
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2));
  const [spec, indexBytes] = await Promise.all([
    readFile(resolve(args.spec), "utf8").then(JSON.parse),
    readFile(resolve(args.index)),
  ]);
  const index = JSON.parse(indexBytes.toString("utf8"));
  const values = {
    spec, index, indexBytes,
    expectedObject: args["expected-index-object"],
    expectedSha256: args["expected-index-sha256"].toLowerCase(),
    sourceSha: args["source-sha"].toLowerCase(),
  };
  let evidenceBytes;
  if (args["evidence-root"]) {
    if (!args["build-set"]) fail("EVIDENCE_ROOT_REQUIRES_BUILD_SET");
    const root = resolve(args["evidence-root"]);
    evidenceBytes = new Map();
    for (const item of index.objects) {
      const bytes = await readFile(join(root, ...item.relativePath.split("/"))).catch(() => null);
      if (!bytes || sha256Hex(bytes) !== item.sha256) throw new Error("PHASE_A_INDEXED_EVIDENCE_DIGEST_MISMATCH:" + item.relativePath);
      evidenceBytes.set(item.relativePath, bytes);
    }
  }
  const result = args["build-set"]
    ? verifyPhaseAEvidence({
      ...values,
      buildSetBytes: await readFile(resolve(args["build-set"])),
      evidenceBytes,
    })
    : validatePhaseAIndexHeader(values);
  if (evidenceBytes) {
    result.indexedEvidenceVerified = true;
  }
  await writeFile(resolve(args.output), canonicalJson(result) + "\n", { flag: "wx", mode: 0o600 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }) + "\n");
    process.exitCode = 2;
  });
}

#!/usr/bin/env node
import { readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { validateActiveManifest, verifyActivation } from "./activation-preflight.mjs";
import { errorCode } from "./errors.mjs";
import { probeNvidiaGpus } from "./gpu-probe.mjs";

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const manifestPath = argument("--manifest") || process.env.AZYLGO_MANIFEST_PATH;
const attestationPath = argument("--attestation");
if (!manifestPath) {
  process.stderr.write(JSON.stringify({ status: "blocked", code: "MANIFEST_PATH_REQUIRED" }) + "\n");
  process.exitCode = 2;
} else {
  try {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    validateActiveManifest(manifest);
    const gpuInventory = await probeNvidiaGpus();
    const result = await verifyActivation({ manifest, environment: process.env, verifyArtifacts: true, gpuInventory });
    if (attestationPath) {
      const temporary = attestationPath + "." + randomUUID() + ".tmp";
      await writeFile(temporary, JSON.stringify({ status: "ok", ...result }) + "\n", {
        encoding: "utf8", flag: "wx", mode: 0o600,
      });
      await rename(temporary, attestationPath);
    }
    process.stdout.write(JSON.stringify({ status: "ok", ...result }) + "\n");
  } catch (error) {
    process.stderr.write(JSON.stringify({
      status: "blocked",
      code: errorCode(error),
      blockers: Array.isArray(error?.blockers) ? error.blockers : undefined,
    }) + "\n");
    process.exitCode = 2;
  }
}

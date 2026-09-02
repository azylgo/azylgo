#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const spec = JSON.parse(await readFile(process.argv[2], "utf8"));
const phase = process.argv[3];
if (!["phase-a", "phase-b"].includes(phase)) throw new Error("USAGE");
const wifProvider = spec.bootstrap.githubWifProvider;
const wifProviderMatch = typeof wifProvider === "string"
  ? /^projects\/([1-9][0-9]*)\/locations\/global\/workloadIdentityPools\/[^/]+\/providers\/[^/]+$/.exec(wifProvider)
  : null;
if (!wifProviderMatch) throw new Error("WORKFLOW_VALUE_INVALID:wif_provider");
const common = {
  project_id: spec.bootstrap.projectId,
  project_number: wifProviderMatch[1],
  cloud_build_region: spec.cloudBuildExecution.region,
  wif_provider: wifProvider,
};
const values = phase === "phase-a" ? {
  ...common,
  repository: spec.bootstrap.artifactRegistryRepository,
  submitter_service_account: spec.bootstrap.cloudBuildSubmitterServiceAccount,
  build_service_account: spec.bootstrap.cloudBuildServiceAccount,
  release_evidence_bucket: spec.bootstrap.releaseEvidenceBucket,
} : {
  ...common,
  phase_b_service_account: spec.bootstrap.phaseBOrchestratorServiceAccount,
  release_evidence_bucket: spec.bootstrap.releaseEvidenceBucket,
};
for (const [key, value] of Object.entries(values)) {
  if (typeof value !== "string" || !value || /[\r\n]/.test(value)) throw new Error("WORKFLOW_VALUE_INVALID:" + key);
  process.stdout.write(`${key}=${value}\n`);
}

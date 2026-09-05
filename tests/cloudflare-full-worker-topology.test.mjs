import assert from "node:assert/strict";
import test from "node:test";

import {
  assertExistingWorkerRollbackTopologySafe,
  hasIdenticalNonVersionedTopology,
  workerVersionBuildSha,
} from "../scripts/cloudflare-full-worker-release.mjs";

const versionId = "11111111-2222-4333-8444-555555555555";
const buildSha = "a".repeat(40);
const spec = {
  file: "audit.wrangler.jsonc",
  worker: "azylgo-audit-eu",
  config: {
    name: "azylgo-audit-eu",
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: true },
    vars: { AZYLGO_BUILD_SHA: "candidate" },
  },
};
const baselines = new Map([[spec.file, {
  config: spec.file,
  worker: spec.worker,
  state: "existing",
  versionId,
  buildSha,
}]]);

test("reads the exact build SHA from active Worker version metadata", () => {
  assert.equal(workerVersionBuildSha({
    id: versionId,
    resources: { bindings: [{ name: "AZYLGO_BUILD_SHA", type: "plain_text", text: buildSha }] },
  }, versionId), buildSha);
});

test("allows an existing Worker only when non-versioned topology is unchanged", () => {
  const historical = {
    ...spec.config,
    vars: { AZYLGO_BUILD_SHA: "historical" },
  };
  assert.equal(hasIdenticalNonVersionedTopology(spec.config, historical), true);
  assert.equal(
    assertExistingWorkerRollbackTopologySafe([spec], baselines, new Map([[spec.file, historical]])),
    true,
  );
});

test("rejects a changed or unverified non-versioned topology", () => {
  assert.throws(
    () => assertExistingWorkerRollbackTopologySafe([spec], baselines),
    /changed or unverified non-versioned topology/,
  );
  assert.throws(
    () => assertExistingWorkerRollbackTopologySafe([spec], baselines, new Map([[spec.file, {
      ...spec.config,
      workers_dev: true,
    }]])),
    /changed or unverified non-versioned topology/,
  );
});

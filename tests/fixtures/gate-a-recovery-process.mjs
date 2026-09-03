#!/usr/bin/env node

import { join, resolve } from "node:path";

import { main } from "../../private-ai/evals/gate-a-recovery-worker.mjs";
import { sha256Hex } from "../../private-ai/runtime/src/canonical.mjs";
import { IdempotencyStore } from "../../private-ai/runtime/src/idempotency-store.mjs";
import { FileMetadataBackend } from "../../private-ai/runtime/src/metadata-backend.mjs";
import * as sealed from "../../private-ai/runtime/src/sealed-input.mjs";

const [mode, inputPath, sharedRoot] = process.argv.slice(2);
if (!["prepare", "recover"].includes(mode) || !inputPath || !sharedRoot) {
  throw new Error("GATE_A_RECOVERY_PROCESS_FIXTURE_USAGE");
}

class ProcessSharedGenerationBackend extends FileMetadataBackend {
  constructor({ bucket, objectPrefix }) {
    super({ directory: join(resolve(sharedRoot), "metadata", sha256Hex(`${bucket}\0${objectPrefix}`)) });
    this.distributed = true;
  }

  async list() {
    throw new Error("GATE_A_RECOVERY_DELEGATE_LIST_FORBIDDEN");
  }
}

const prepareNow = new Date("2026-09-03T01:02:03.000Z");
const recoverNow = new Date("2026-09-03T01:03:03.000Z");
await main(mode, inputPath, {
  metadata: { GcsGenerationCasMetadataBackend: ProcessSharedGenerationBackend },
  idempotency: { IdempotencyStore },
  sealed,
  scratchDirectory: join(resolve(sharedRoot), "scratch"),
  leaseTtlMs: 30_000,
  now: () => mode === "prepare" ? prepareNow : recoverNow,
  sleepImpl: async () => {},
});

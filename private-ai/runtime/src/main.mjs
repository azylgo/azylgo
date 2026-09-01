#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import { createContentFreeLogger } from "./content-free-log.mjs";
import { loadRuntimeConfig } from "./config.mjs";
import { errorCode } from "./errors.mjs";
import { IdempotencyStore } from "./idempotency-store.mjs";
import { InternalModelClient } from "./internal-model-client.mjs";
import { createMetadataBackend } from "./metadata-backend.mjs";
import { PrivateAiOrchestrator } from "./orchestrator.mjs";
import { close, createPrivateAiServers, listen } from "./server.mjs";

function defaultStore(config) {
  return new IdempotencyStore({
    metadataDirectory: config.metadataDirectory,
    metadataBackend: createMetadataBackend(config.metadataStore),
    scratchDirectory: config.scratchDirectory,
    stagedInputTtlMs: config.stagedInputTtlMs,
  });
}

function defaultOrchestrator({ config, store, modelClient, logger }) {
  return new PrivateAiOrchestrator({
    store,
    modelClient,
    logger,
    maxQueueDepth: config.maxQueueDepth,
    jobDeadlineMs: config.jobDeadlineMs,
    resultTtlMs: config.resultTtlMs,
  });
}

export function waitsForModelsBeforeListening(config) {
  return config?.runtimeStage !== "isolated-evidence";
}

export async function startPrivateAiRuntime({
  environment = process.env,
  logger = createContentFreeLogger(),
  loadConfig = loadRuntimeConfig,
  createStore = defaultStore,
  createModelClient = (config) => new InternalModelClient(config),
  createOrchestrator = defaultOrchestrator,
  createServers = createPrivateAiServers,
  listenServer = listen,
  closeServer = close,
  registerSignalHandlers = true,
} = {}) {
  const config = await loadConfig(environment);
  const store = createStore(config);
  let expired = 0;
  if (waitsForModelsBeforeListening(config)) {
    await store.initialize();
    expired = await store.expireInterruptedJobs();
  }
  const modelClient = createModelClient(config);
  if (waitsForModelsBeforeListening(config)) await modelClient.waitUntilReady();
  const orchestrator = createOrchestrator({ config, store, modelClient, logger });
  const servers = createServers({ config, store, orchestrator, modelClient });
  await listenServer(servers.health, config.healthPort, "127.0.0.1");
  try {
    await listenServer(servers.gateway, config.port, config.bindHost);
  } catch (error) {
    await closeServer(servers.health).catch(() => {});
    throw error;
  }
  logger.emit("runtime.started", {
    service: "private-ai",
    result: "ok",
    manifestId: config.manifest.manifestId,
    queueDepth: expired,
    runtimeStage: config.runtimeStage,
  });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    logger.emit("runtime.stopping", { service: "private-ai", result: "ok" });
    await Promise.all([closeServer(servers.gateway), closeServer(servers.health)]);
  };
  if (registerSignalHandlers) {
    process.once("SIGTERM", () => void shutdown());
    process.once("SIGINT", () => void shutdown());
  }
  return Object.freeze({ config, modelClient, orchestrator, servers, shutdown });
}

async function main() {
  const logger = createContentFreeLogger();
  try {
    await startPrivateAiRuntime({ logger });
  } catch (error) {
    logger.emit("runtime.start_failed", { service: "private-ai", result: "failed", errorCode: errorCode(error) });
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

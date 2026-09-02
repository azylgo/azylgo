#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const EXPECTED_DOMAINS = Object.freeze(["azylgo.pl"]);
export const EXPECTED_AUTH_EMAIL_SENDER = "no-reply@auth.azylgo.pl";
export const EXPECTED_RELEASE_SMOKE_CRON = "17 * * * *";
export const EXPECTED_PRIVATE_AI_ACK_CRON = "*/5 * * * *";
export const EXPECTED_PRIVATE_AI_SERVICE = Object.freeze({
  binding: "PRIVATE_AI_SERVICE",
  service: "azylgo-private-ai-eu",
});
export const EXPECTED_PRIVATE_AI_WORKFLOW = Object.freeze({
  name: "azylgo-private-ai-document-analysis",
  binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
  class_name: "PrivateAiDocumentAnalysisWorkflow",
});
export const EXPECTED_FLAGS = Object.freeze({
  AZYLGO_LIFE_TO_LAW_ENABLED: "true",
  AZYLGO_INTAKE_R1_ENABLED: "true",
  AZYLGO_ADMIN_UI_ENABLED: "false",
  AZYLGO_REVIEW_UI_ENABLED: "false",
  AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
  AZYLGO_DOCUMENT_UPLOAD_MODE: "worker_proxy",
});
export const FORBIDDEN_BINDING_KEYS = Object.freeze([
  "analytics_engine_datasets",
  "browser",
  "containers",
  "dispatch_namespaces",
  "durable_objects",
  "hyperdrive",
  "queues",
  "vectorize",
]);

function exactScheduledReconciliation(config) {
  if (
    !config.triggers
    || JSON.stringify(Object.keys(config.triggers)) !== JSON.stringify(["crons"])
    || JSON.stringify(config.triggers.crons) !== JSON.stringify([
      EXPECTED_RELEASE_SMOKE_CRON,
      EXPECTED_PRIVATE_AI_ACK_CRON,
    ])
  ) {
    fail(`triggers must contain only the release-smoke cron and private-AI ACK recovery cron.`);
  }
}

function fail(message) {
  throw new Error(`AzylGo v1 production baseline rejected: ${message}`);
}

function exactRoutes(config) {
  if (!Array.isArray(config.routes)) fail("routes must be an array.");
  const domains = config.routes.map((route) => {
    if (!route || route.custom_domain !== true || typeof route.pattern !== "string") {
      fail("every route must be an explicit custom domain.");
    }
    return route.pattern;
  });
  if (JSON.stringify(domains) !== JSON.stringify(EXPECTED_DOMAINS)) {
    fail(`expected only ${EXPECTED_DOMAINS.join(", ")}; received ${domains.join(", ") || "<none>"}.`);
  }
}

function exactFlags(config) {
  const vars = config.vars;
  if (!vars || typeof vars !== "object" || Array.isArray(vars)) fail("vars are missing.");
  for (const [name, value] of Object.entries(EXPECTED_FLAGS)) {
    if (vars[name] !== value) fail(`${name} must equal ${JSON.stringify(value)}.`);
  }
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(String(vars.INTAKE_PII_KEY_ID || ""))) {
    fail("INTAKE_PII_KEY_ID must be a stable non-secret key identifier.");
  }
}

function noAdvancedBindings(config) {
  for (const key of FORBIDDEN_BINDING_KEYS) {
    if (Object.hasOwn(config, key)) fail(`${key} is not allowed in the baseline.`);
  }
  if (Object.hasOwn(config, "secrets")) {
    fail("checked-in secret declarations are not allowed in the baseline.");
  }
}

function exactStaticBindings(config, { sourceConfig }) {
  const expectedDirectory = sourceConfig ? "./dist/client" : "../client";
  if (config.assets?.binding !== "ASSETS" || config.assets?.directory !== expectedDirectory) {
    fail(`ASSETS must bind ${expectedDirectory}.`);
  }
  if (config.images?.binding !== "IMAGES") fail("IMAGES binding is required.");
  if (Object.hasOwn(config, "ai")) fail("hosted Workers AI bindings are forbidden.");
  if (
    !Array.isArray(config.services)
    || config.services.length !== 1
    || JSON.stringify(config.services[0]) !== JSON.stringify(EXPECTED_PRIVATE_AI_SERVICE)
  ) {
    fail("PRIVATE_AI_SERVICE must be the only exact Worker service binding.");
  }
  if (
    !Array.isArray(config.workflows)
    || config.workflows.length !== 1
    || JSON.stringify(config.workflows[0]) !== JSON.stringify(EXPECTED_PRIVATE_AI_WORKFLOW)
  ) {
    fail("PRIVATE_AI_DOCUMENT_ANALYSIS must be the only exact Workflow binding.");
  }
}

function exactAuthEmailBinding(config) {
  if (!Array.isArray(config.send_email) || config.send_email.length !== 1) {
    fail("AUTH_EMAIL must be the only send_email binding.");
  }
  const [binding] = config.send_email;
  if (
    binding?.name !== "AUTH_EMAIL"
    || JSON.stringify(Object.keys(binding).sort())
      !== JSON.stringify(["allowed_sender_addresses", "name"])
    || JSON.stringify(binding.allowed_sender_addresses) !== JSON.stringify([EXPECTED_AUTH_EMAIL_SENDER])
  ) {
    fail(`AUTH_EMAIL must allow only ${EXPECTED_AUTH_EMAIL_SENDER}.`);
  }
}

function exactPiiBinding(config, { sourceConfig }) {
  if (sourceConfig) {
    if (Object.hasOwn(config, "secrets_store_secrets")) {
      fail("checked-in source config must not contain a Secrets Store identifier.");
    }
    return;
  }
  if (!Array.isArray(config.secrets_store_secrets) || config.secrets_store_secrets.length !== 1) {
    fail("generated config must preserve exactly one existing PII Secrets Store binding.");
  }
  const binding = config.secrets_store_secrets[0];
  if (
    binding?.binding !== "INTAKE_PII_KEY_CURRENT"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(String(binding?.store_id || ""))
    || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(String(binding?.secret_name || ""))
  ) {
    fail("generated PII Secrets Store binding is invalid.");
  }
}

function exactDataBindings(config, { sourceConfig }) {
  if (sourceConfig) {
    if (Object.hasOwn(config, "d1_databases") || Object.hasOwn(config, "r2_buckets")) {
      fail("checked-in source config must not contain production resource IDs.");
    }
    return;
  }
  if (!Array.isArray(config.d1_databases) || config.d1_databases.length !== 1) {
    fail("generated config must contain exactly one D1 binding.");
  }
  const database = config.d1_databases[0];
  if (database.binding !== "DB" || database.database_name !== "azylgo-portal"
    || !/^[a-f0-9-]{32,64}$/i.test(String(database.database_id || ""))) {
    fail("generated DB binding is invalid.");
  }
  if (!Array.isArray(config.r2_buckets) || config.r2_buckets.length !== 1) {
    fail("generated config must contain exactly one R2 binding.");
  }
  const bucket = config.r2_buckets[0];
  if (bucket.binding !== "BUCKET" || bucket.bucket_name !== "azylgo-documents") {
    fail("generated BUCKET binding is invalid.");
  }
}

export function verifyLifeToLawBaseline(config, { sourceConfig = false } = {}) {
  if (!config || typeof config !== "object" || Array.isArray(config)) fail("config must be an object.");
  if (config.name !== "azylgo") fail("Worker name must be azylgo.");
  const allowedEntrypoints = sourceConfig
    ? ["./dist/server/index.js"]
    : ["index.js", "./index.js", "./dist/server/index.js"];
  if (!allowedEntrypoints.includes(config.main)) fail("Worker entry point is invalid.");
  if (config.workers_dev !== false || config.preview_urls !== false) {
    fail("workers.dev and preview URLs must be disabled.");
  }
  exactRoutes(config);
  exactScheduledReconciliation(config);
  exactFlags(config);
  noAdvancedBindings(config);
  exactStaticBindings(config, { sourceConfig });
  exactAuthEmailBinding(config);
  exactPiiBinding(config, { sourceConfig });
  exactDataBindings(config, { sourceConfig });
  return true;
}

function parseArgs(argv) {
  let configPath = "wrangler.jsonc";
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--config") {
      configPath = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return resolve(configPath);
}

async function main() {
  const configPath = parseArgs(process.argv.slice(2));
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const normalizedConfigPath = configPath.replaceAll("\\", "/");
  const sourceConfig = normalizedConfigPath.endsWith("/wrangler.jsonc")
    && !normalizedConfigPath.includes("/dist/");
  verifyLifeToLawBaseline(config, { sourceConfig });
  console.log(JSON.stringify({
    verified: true,
    config: configPath,
    domains: EXPECTED_DOMAINS,
    release: "v1",
    lifeToLaw: true,
    intakeR1: true,
  }));
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (entry === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

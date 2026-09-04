#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${AZYLGO_WORKER_ENV_READY:-}" != "1" ]]; then
  exec bash "${script_dir}/worker-env.sh" -- "$0" "$@"
fi

worker="${AZYLGO_PROJECT_ROOT}/dist/server/index.js"
deploy_config="${AZYLGO_PROJECT_ROOT}/dist/server/wrangler.json"

cd "${AZYLGO_PROJECT_ROOT}"

[[ -f "${worker}" ]] || {
  echo "Missing Cloudflare Worker entry: dist/server/index.js" >&2
  exit 66
}

node --experimental-loader "./scripts/cloudflare-test-loader.mjs" --input-type=module - "${worker}" <<'NODE'
import { pathToFileURL } from "node:url";

const [workerPath] = process.argv.slice(2);

const workerUrl = pathToFileURL(workerPath);
workerUrl.searchParams.set("worker-validation", `${process.pid}-${Date.now()}`);
const worker = await import(workerUrl.href);
if (!worker.default || typeof worker.default.fetch !== "function") {
  throw new Error("dist/server/index.js must have an ESM default export with fetch(request, env, ctx)");
}
NODE

[[ -f "${deploy_config}" ]] || {
  echo "Missing Workers deploy config: dist/server/wrangler.json" >&2
  exit 66
}

WORKERS_CI="${WORKERS_CI:-}" node --input-type=module - "${deploy_config}" <<'NODE'
import { readFile } from "node:fs/promises";

const [configPath] = process.argv.slice(2);
const config = JSON.parse(await readFile(configPath, "utf8"));
const database = config.d1_databases?.find((item) => item.binding === "DB");
const bucket = config.r2_buckets?.find((item) => item.binding === "BUCKET");
const exportsBucket = config.r2_buckets?.find((item) => item.binding === "EXPORTS");
const derivativeBucket = config.r2_buckets?.find((item) => item.binding === "DERIVATIVES");
const emailBindings = Array.isArray(config.send_email) ? config.send_email : [];
const email = emailBindings[0];
const privateAiServices = [{
  binding: "PRIVATE_AI_SERVICE",
  service: "azylgo-private-ai-eu",
}];
const privateAiWorkflows = [{
  name: "azylgo-private-ai-document-analysis",
  binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
  class_name: "PrivateAiDocumentAnalysisWorkflow",
}];

if (!database || !bucket || !exportsBucket || !derivativeBucket) {
  throw new Error("Worker artifact must contain the logical DB, BUCKET, EXPORTS and DERIVATIVES bindings");
}

const dossierQueueProducers = [
  { binding: "DOCUMENT_PROCESSING_QUEUE" },
  { binding: "NOTIFICATION_QUEUE" },
  { binding: "DOSSIER_EXPORT_QUEUE" },
  { binding: "DOSSIER_DELETION_QUEUE" },
];
const producers = config.queues?.producers ?? [];
if (
  producers.length !== dossierQueueProducers.length
  || dossierQueueProducers.some((expected, index) => producers[index]?.binding !== expected.binding)
) {
  throw new Error("Worker artifact must contain exactly the four dossier queue producer bindings");
}
if (config.queues?.consumers) {
  throw new Error("The public apex Worker must not consume dossier queues");
}

if (
  emailBindings.length !== 1
  || email?.name !== "AUTH_EMAIL"
  || JSON.stringify(email.allowed_sender_addresses) !== JSON.stringify(["no-reply@auth.azylgo.pl"])
  || Object.hasOwn(email, "destination_address")
  || Object.hasOwn(email, "allowed_destination_addresses")
) {
  throw new Error("Worker artifact must restrict AUTH_EMAIL to the reviewed sending identity");
}

if (config.assets?.binding !== "ASSETS" || config.images?.binding !== "IMAGES") {
  throw new Error("Worker artifact must contain the ASSETS and IMAGES bindings");
}

if (Object.hasOwn(config, "ai")) {
  throw new Error("Worker artifact must not contain the hosted AI binding");
}
if (JSON.stringify(config.services) !== JSON.stringify(privateAiServices)) {
  throw new Error("Worker artifact must contain only the exact private AI service binding");
}
if (JSON.stringify(config.workflows) !== JSON.stringify(privateAiWorkflows)) {
  throw new Error("Worker artifact must contain only the exact private AI document-analysis workflow binding");
}

if (process.env.WORKERS_CI === "1") {
  if (database.database_name !== "azylgo-portal" || database.database_id) {
    throw new Error("Workers build must provision the account-owned azylgo-portal D1 binding");
  }
  if (bucket.bucket_name !== "azylgo-documents") {
    throw new Error("Workers build must use the account-owned azylgo-documents R2 binding");
  }
  if (exportsBucket.bucket_name !== "azylgo-exports-eu") {
    throw new Error("Workers build must use the private EU export R2 binding");
  }
  if (derivativeBucket.bucket_name !== "azylgo-derivatives-eu") {
    throw new Error("Workers build must use the private EU derivative R2 binding");
  }
}
NODE

if [[ "${WORKERS_CI:-}" == "1" ]]; then
  echo "Validated production Cloudflare Worker artifact and exact private runtime bindings."
else
  echo "Validated local Cloudflare Worker artifact and exact private runtime bindings."
fi

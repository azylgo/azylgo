#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${SITES_ENV_READY:-}" != "1" ]]; then
  exec "${script_dir}/sites-env.sh" -- "$0" "$@"
fi

worker="${SITES_PROJECT_ROOT}/dist/server/index.js"
hosting="${SITES_PROJECT_ROOT}/dist/.openai/hosting.json"
deploy_config="${SITES_PROJECT_ROOT}/dist/server/wrangler.json"

[[ -f "${worker}" ]] || {
  echo "Missing Sites Worker entry: dist/server/index.js" >&2
  exit 66
}
[[ -f "${hosting}" ]] || {
  echo "Missing packaged Sites manifest: dist/.openai/hosting.json" >&2
  exit 66
}

node --experimental-loader "${script_dir}/cloudflare-test-loader.mjs" --input-type=module - "${worker}" "${hosting}" <<'NODE'
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const [workerPath, hostingPath] = process.argv.slice(2);
JSON.parse(await readFile(hostingPath, "utf8"));

const workerUrl = pathToFileURL(workerPath);
workerUrl.searchParams.set("sites-validation", `${process.pid}-${Date.now()}`);
const worker = await import(workerUrl.href);
if (!worker.default || typeof worker.default.fetch !== "function") {
  throw new Error("dist/server/index.js must have an ESM default export with fetch(request, env, ctx)");
}
NODE

if [[ "${WORKERS_CI:-}" == "1" ]]; then
  [[ -f "${deploy_config}" ]] || {
    echo "Missing Workers deploy config: dist/server/wrangler.json" >&2
    exit 66
  }

  node --input-type=module - "${deploy_config}" <<'NODE'
import { readFile } from "node:fs/promises";

const [configPath] = process.argv.slice(2);
const config = JSON.parse(await readFile(configPath, "utf8"));
const database = config.d1_databases?.find((item) => item.binding === "DB");
const bucket = config.r2_buckets?.find((item) => item.binding === "BUCKET");

if (!database || database.database_name !== "azylgo-portal" || database.database_id) {
  throw new Error("Workers build must provision the account-owned azylgo-portal D1 binding");
}

if (!bucket || bucket.bucket_name !== "azylgo-documents") {
  throw new Error("Workers build must use the account-owned azylgo-documents R2 binding");
}
NODE
fi

echo "Validated Sites artifact: ESM Worker default.fetch and hosting manifest are present."


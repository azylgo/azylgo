#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${AZYLGO_WORKER_ENV_READY:-}" != "1" ]]; then
  exec bash "${script_dir}/worker-env.sh" -- "$0" "$@"
fi

command -v timeout >/dev/null || {
  echo "build-verified.sh requires GNU timeout." >&2
  exit 69
}

vinext="${AZYLGO_PROJECT_ROOT}/node_modules/.bin/vinext"
if [[ ! -x "${vinext}" ]]; then
  echo "vinext is unavailable. Run npm run install:ci and wait for it to finish before building." >&2
  exit 69
fi

echo "Running bounded vinext build..."
timeout \
  --signal=TERM \
  --kill-after="${AZYLGO_BUILD_KILL_AFTER:-10s}" \
  "${AZYLGO_BUILD_TIMEOUT:-3m}" \
  "${vinext}" build

generated_wrangler_config="${AZYLGO_PROJECT_ROOT}/dist/server/wrangler.json"
node --input-type=module - "${generated_wrangler_config}" <<'NODE'
import { readFile, writeFile } from "node:fs/promises";

const configPath = process.argv[2];
const config = JSON.parse(await readFile(configPath, "utf8"));

if (Object.hasOwn(config, "legacy_env")) {
  delete config.legacy_env;
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  console.log("Removed obsolete legacy_env from generated Wrangler configuration.");
}
NODE

generated_config="${SITES_PROJECT_ROOT}/dist/server/wrangler.json"
if [[ -f "${generated_config}" ]]; then
  node --input-type=module - "${generated_config}" <<'NODE'
import { readFile, writeFile } from "node:fs/promises";

const [configPath] = process.argv.slice(2);
const config = JSON.parse(await readFile(configPath, "utf8"));
if (Object.hasOwn(config, "legacy_env")) {
  delete config.legacy_env;
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  console.log("Removed unsupported legacy_env from the generated Wrangler configuration.");
}
NODE
fi

"${script_dir}/validate-artifact.sh"


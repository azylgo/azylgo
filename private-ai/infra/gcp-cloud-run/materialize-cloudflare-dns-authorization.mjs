import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXACT_KEYS = Object.freeze([
  "certificateHostname",
  "projectId",
  "publicOriginRouteCreated",
  "record",
  "region",
  "schemaVersion",
  "validationOnly",
]);

function exactKeys(value, expected) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

function fail(code) {
  process.stderr.write(JSON.stringify({ event: "gcp.dns_authorization.materialize_failed", errorCode: code }) + "\n");
  process.exit(2);
}

async function main() {
  if (process.argv.length !== 2) fail("ARGUMENTS_FORBIDDEN");
  process.stdin.setEncoding("utf8");
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    fail("INPUT_JSON_INVALID");
  }
  if (!exactKeys(value, EXACT_KEYS)
    || value.schemaVersion !== "azylgo.gcp.cloudflare-dns-authorization.v1"
    || typeof value.projectId !== "string" || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value.projectId)
    || value.region !== "europe-west4"
    || value.certificateHostname !== "private-ai-origin.azylgo.pl"
    || value.validationOnly !== true || value.publicOriginRouteCreated !== false
    || !exactKeys(value.record, ["data", "name", "type"])
    || value.record.type !== "CNAME"
    || typeof value.record.name !== "string" || !value.record.name.endsWith(".azylgo.pl.")
    || typeof value.record.data !== "string" || !value.record.data.endsWith(".authorize.certificatemanager.goog.")) {
    fail("CONTRACT_INVALID");
  }
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const outputPath = resolve(moduleDirectory, "cloudflare-dns-authorization.json");
  await writeFile(outputPath, JSON.stringify(value, null, 2) + "\n", {
    encoding: "utf8",
    flag: "wx",
    mode: 0o644,
  });
  process.stdout.write(JSON.stringify({
    event: "gcp.dns_authorization.materialized",
    result: "ok",
    path: "private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
  }) + "\n");
}

main().catch((error) => fail(error?.code === "EEXIST" ? "OUTPUT_ALREADY_EXISTS" : "MATERIALIZE_FAILED"));

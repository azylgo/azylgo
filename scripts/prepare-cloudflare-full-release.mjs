import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_FILES } from "./verify-cloudflare-full-release.mjs";

const SOURCE_DIR = fileURLToPath(new URL("../infra/cloudflare/", import.meta.url));
const PLACEHOLDERS = {
  __ACCESS_TEAM_DOMAIN__: ["AZYLGO_ACCESS_TEAM_DOMAIN", /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.cloudflareaccess\.com$/],
  __ACCESS_APPLICATION_AUD__: ["AZYLGO_ACCESS_APPLICATION_AUD", /^[A-Za-z0-9_-]{20,128}$/],
  __CORE_D1_ID__: ["AZYLGO_CORE_D1_ID", /^[a-f0-9-]{32,64}$/i],
  __AUDIT_D1_ID__: ["AZYLGO_AUDIT_D1_ID", /^[a-f0-9-]{32,64}$/i],
  __SECRETS_STORE_ID__: ["AZYLGO_SECRETS_STORE_ID", /^[A-Za-z0-9_-]{8,128}$/],
};
const RELEASE_SHA = /^[a-f0-9]{40}$/;

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function repositoryRelativeMain(main) {
  const normalized = path.posix.normalize(path.posix.join("infra/cloudflare", main));
  if (normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    throw new Error("Rendered Worker main must resolve inside the repository");
  }
  return normalized;
}

export async function prepareFullRelease(outDir, env = process.env, evidenceOut = undefined) {
  if (!outDir) throw new Error("Output directory is required");
  const buildSha = String(env.AZYLGO_BUILD_SHA ?? "").trim().toLowerCase();
  if (!RELEASE_SHA.test(buildSha)) throw new Error("AZYLGO_BUILD_SHA is missing or invalid");
  const resolved = path.resolve(outDir);
  if (resolved === path.resolve(SOURCE_DIR) || resolved.startsWith(`${path.resolve(SOURCE_DIR)}${path.sep}`)) {
    throw new Error("Refusing to overwrite source templates");
  }
  await mkdir(resolved, { recursive: true });
  if ((await readdir(resolved)).length !== 0) throw new Error("Output directory must be empty");
  const values = new Map();
  for (const [placeholder, [name, pattern]] of Object.entries(PLACEHOLDERS)) {
    const value = env[name] ?? "";
    if (!pattern.test(value)) throw new Error(`${name} is missing or invalid`);
    values.set(placeholder, value);
  }
  const written = [];
  const order = [];
  for (const file of CONFIG_FILES) {
    let source = await readFile(path.join(SOURCE_DIR, file), "utf8");
    for (const [placeholder, value] of values) source = source.replaceAll(placeholder, value);
    if (/__[A-Z0-9_]+__/.test(source)) throw new Error(`${file} contains an unresolved placeholder`);
    const config = JSON.parse(source);
    if (config.vars !== undefined && (config.vars === null || Array.isArray(config.vars)
      || typeof config.vars !== "object")) {
      throw new Error(`${file} has invalid vars`);
    }
    if (Object.hasOwn(config.vars ?? {}, "AZYLGO_BUILD_SHA")) {
      throw new Error(`${file} source template must not pin AZYLGO_BUILD_SHA`);
    }
    config.vars = { ...(config.vars ?? {}), AZYLGO_BUILD_SHA: buildSha };
    source = `${JSON.stringify(config, null, 2)}\n`;
    const destination = path.join(resolved, file);
    await writeFile(destination, source, { encoding: "utf8", flag: "wx", mode: 0o600 });
    written.push(destination);
    order.push(Object.freeze({
      config: file,
      worker: config.name,
      main: repositoryRelativeMain(config.main),
      configSha256: sha256(source),
    }));
  }
  if (evidenceOut) {
    const evidence = Object.freeze({
      schemaVersion: 1,
      kind: "azylgo-full-worker-render",
      result: "pass",
      buildSha,
      order,
      sourceTemplatesMutated: false,
      sensitiveValuesRecorded: false,
    });
    await writeFile(path.resolve(evidenceOut), `${JSON.stringify(evidence, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
  }
  return written;
}

export async function main(args = process.argv.slice(2)) {
  if ((args.length !== 2 && args.length !== 4) || args[0] !== "--out"
    || (args.length === 4 && args[2] !== "--evidence-out")) {
    throw new Error("Usage: node scripts/prepare-cloudflare-full-release.mjs --out <empty-temporary-directory> [--evidence-out <new-json-file>]");
  }
  const written = await prepareFullRelease(args[1], process.env, args[3]);
  console.log(JSON.stringify({ ok: true, files: written.length, buildSha: process.env.AZYLGO_BUILD_SHA }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();

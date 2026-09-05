#!/usr/bin/env node

// Arms the production maintenance scheduler after a full-cabinet deploy.
//
// The scheduler's only entry point is worker/maintenance-entry.ts's
// `/v1/scheduler/arm` route, which is reachable exclusively through the
// azylgo-maintenance-eu Worker's own fetch handler (never a public route or
// binding this script creates). To reach it from a CI runner without
// exposing the maintenance service, this script starts a short-lived
// authenticated `wrangler dev --remote` preview with one service binding to
// the already-deployed Worker. Only the exact ARM request with a fresh 256-bit
// capability is accepted; the runner reaches the preview through loopback.
// The scheduler's own EU-jurisdiction check and private service boundary remain.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { observeWranglerRunner } from "./wrangler-runner-diagnostics.mjs";

export const MAINTENANCE_WORKER_NAME = "azylgo-maintenance-eu";
const MAINTENANCE_SERVICE_BINDING = "MAINTENANCE_SERVICE";
const MAINTENANCE_ARM_PATH = "/v1/scheduler/arm";

function fail(code) {
  throw new Error(code);
}

async function bounded(response, maximumBytes) {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maximumBytes) fail("MAINTENANCE_ARM_RESPONSE_TOO_LARGE");
  const text = await response.text();
  if (Buffer.byteLength(text) > maximumBytes) fail("MAINTENANCE_ARM_RESPONSE_TOO_LARGE");
  try {
    return JSON.parse(text);
  } catch {
    fail("MAINTENANCE_ARM_RESPONSE_INVALID");
  }
}

async function availableLoopbackPort() {
  const server = createServer();
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const address = server.address();
  await new Promise((accept, reject) => server.close((error) => error ? reject(error) : accept()));
  if (!address || typeof address === "string" || !Number.isSafeInteger(address.port)) {
    fail("MAINTENANCE_ARM_PORT_UNAVAILABLE");
  }
  return address.port;
}

async function waitForExit(child, milliseconds) {
  if (child.exitCode !== null) return;
  await Promise.race([
    new Promise((accept) => child.once("exit", accept)),
    delay(milliseconds),
  ]);
}

export function maintenanceArmLocalShimSource() {
  return `
async function bounded(response) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > 4096) throw new Error("too-large");
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > 4096) throw new Error("too-large");
  return JSON.parse(text);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/arm" || url.search
      || !env.MAINTENANCE_ARM_NONCE
      || request.headers.get("x-azylgo-maintenance-arm") !== env.MAINTENANCE_ARM_NONCE) {
      return new Response(null, { status: 404 });
    }
    try {
      const response = await env.${MAINTENANCE_SERVICE_BINDING}.fetch(new Request(
        "https://maintenance.internal${MAINTENANCE_ARM_PATH}",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ schemaVersion: 1, command: "ARM" }),
          // workerd's Request constructor supports follow/manual, not error.
          redirect: "manual",
        },
      ));
      if (response.status >= 300 && response.status < 400) {
        if (response.body) await response.body.cancel();
        return new Response(JSON.stringify({ upstreamStatus: response.status, failure: "upstream-redirect" }), {
          status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      }
      if (!response.headers.get("content-type")?.includes("application/json")) {
        if (response.body) await response.body.cancel();
        return new Response(JSON.stringify({ upstreamStatus: response.status, failure: "upstream-non-json" }), {
          status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      }
      const body = await bounded(response);
      return new Response(JSON.stringify({ upstreamStatus: response.status, body }), {
        status: 200,
        headers: { "content-type": "application/json", "cache-control": "private, no-store, max-age=0" },
      });
    } catch (error) {
      const message = String(error?.message ?? "");
      const failure = /connection.*reset/i.test(message) ? "connection-reset"
        : error instanceof SyntaxError ? "upstream-invalid-json" : "service-binding-exception";
      return new Response(JSON.stringify({ failure }), {
        status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }
  },
};
`;
}

export async function armMaintenanceScheduler({
  token,
  wranglerPath,
  tempDir,
  output,
  timeoutMs = 60_000,
  fetcher = fetch,
  spawnImpl = spawn,
}) {
  if (typeof token !== "string" || token.length < 20 || token.length > 2048) fail("CLOUDFLARE_API_TOKEN_UNAVAILABLE");
  if (typeof wranglerPath !== "string" || wranglerPath.length === 0) fail("MAINTENANCE_ARM_WRANGLER_PATH_MISSING");
  if (typeof tempDir !== "string" || tempDir.length === 0) fail("MAINTENANCE_ARM_TEMP_DIR_MISSING");
  if (typeof output !== "string" || output.length === 0) fail("MAINTENANCE_ARM_OUTPUT_PATH_MISSING");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 5_000 || timeoutMs > 300_000) {
    fail("MAINTENANCE_ARM_TIMEOUT_INVALID");
  }

  const directory = resolve(tempDir);
  const armNonce = randomBytes(32).toString("hex");
  // Register before Wrangler can display preview configuration diagnostics.
  if (process.env.GITHUB_ACTIONS === "true") process.stdout.write(`::add-mask::${armNonce}\n`);
  await mkdir(directory, { recursive: false, mode: 0o700 });
  const configPath = resolve(directory, "wrangler.jsonc");
  const entryPath = resolve(directory, "arm-entry.mjs");
  await Promise.all([
    writeFile(entryPath, maintenanceArmLocalShimSource(), { encoding: "utf8", flag: "wx", mode: 0o600 }),
    writeFile(configPath, JSON.stringify({
      name: "azylgo-maintenance-arm-local",
      main: "./arm-entry.mjs",
      compatibility_date: "2026-08-06",
      workers_dev: false,
      preview_urls: false,
      vars: { MAINTENANCE_ARM_NONCE: armNonce },
      services: [{ binding: MAINTENANCE_SERVICE_BINDING, service: MAINTENANCE_WORKER_NAME }],
    }, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 }),
  ]);

  const port = await availableLoopbackPort();
  const deadline = Date.now() + timeoutMs;
  const child = spawnImpl(process.execPath, [
    resolve(wranglerPath), "dev", "--remote", "--config", configPath,
    "--ip", "127.0.0.1", "--port", String(port),
    "--log-level", "error", "--show-interactive-dev-session=false",
  ], {
    cwd: directory,
    env: {
      ...process.env,
      CLOUDFLARE_API_TOKEN: token,
      WRANGLER_LOG_PATH: resolve(directory, "wrangler.log"),
      NO_COLOR: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const runnerDiagnostic = observeWranglerRunner(child);

  let armedBody = null;
  try {
    while (true) {
      if (Date.now() >= deadline) fail("MAINTENANCE_ARM_TIMEOUT");
      if (child.exitCode !== null) fail("MAINTENANCE_ARM_RUNNER_EXITED");
      try {
        const response = await fetcher(`http://127.0.0.1:${port}/arm`, {
          method: "POST",
          headers: { "x-azylgo-maintenance-arm": armNonce },
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        });
        if (response.status === 404) {
          if (response.body) await response.body.cancel();
          await delay(1_000);
          continue;
        }
        if (response.status !== 200) {
          const detail = response.headers.get("content-type")?.includes("application/json")
            ? await bounded(response, 4096) : {};
          const startup = runnerDiagnostic();
          process.stderr.write(JSON.stringify({ kind: "maintenance-arm-diagnostic", localStatus: response.status,
            upstreamStatus: Number.isInteger(detail.upstreamStatus) ? detail.upstreamStatus : null,
            failure: ["upstream-redirect", "upstream-non-json", "upstream-invalid-json", "connection-reset", "service-binding-exception"].includes(detail.failure)
              ? detail.failure : "local-response-rejected",
            runnerConnectionReset: /ConnectionReset|connection.*reset/i.test(startup.startupDiagnostic),
            runnerExited: startup.exitCode !== null, spawnFailed: startup.spawnFailed,
          }) + "\n");
          fail(`MAINTENANCE_ARM_LOCAL_HTTP_${response.status}`);
        }
        const local = await bounded(response, 4_096);
        if (
          local?.upstreamStatus !== 200
          || local.body?.code !== "ARMED"
          || local.body?.jurisdiction !== "eu"
        ) {
          fail("MAINTENANCE_ARM_REJECTED");
        }
        armedBody = local.body;
        break;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("MAINTENANCE_ARM_")) throw error;
      }
      await delay(1_000);
    }
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await waitForExit(child, 5_000);
    if (child.exitCode === null) child.kill("SIGKILL");
  }

  const evidence = Object.freeze({
    schemaVersion: "azylgo.maintenance.scheduler-arm.v1",
    result: "pass",
    workerName: MAINTENANCE_WORKER_NAME,
    serviceBinding: MAINTENANCE_SERVICE_BINDING,
    path: MAINTENANCE_ARM_PATH,
    httpStatus: 200,
    code: "ARMED",
    jurisdiction: armedBody.jurisdiction,
    publicEndpointExposed: false,
    transport: "authenticated-temporary-preview",
    sensitiveValuesRecorded: false,
  });
  await writeFile(resolve(output), JSON.stringify(evidence, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
  return evidence;
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => {
    if (item.startsWith("--") && typeof all[index + 1] === "string" && !all[index + 1].startsWith("--")) {
      pairs.push([item.slice(2), all[index + 1]]);
    }
    return pairs;
  }, []));
  const evidence = await armMaintenanceScheduler({
    token: process.env.CLOUDFLARE_API_TOKEN,
    wranglerPath: args["wrangler-path"],
    tempDir: args["temp-dir"],
    output: args.output,
    timeoutMs: Number(args["timeout-ms"] ?? 60_000),
  });
  process.stdout.write(JSON.stringify({ result: evidence.result, workerName: evidence.workerName, code: evidence.code }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "MAINTENANCE_ARM_FAILED"}\n`);
    process.exitCode = 1;
  });
}

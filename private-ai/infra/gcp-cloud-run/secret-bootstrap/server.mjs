import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const OUTPUTS = Object.freeze([
  ["AZYLGO_SECRET_INTERNAL_MODEL_TOKEN", "internal_model_token", 32],
  ["AZYLGO_SECRET_TUNNEL_HMAC", "tunnel_hmac_secret", 43],
  ["AZYLGO_SECRET_GATEWAY_TLS_CERT", "gateway_tls_cert", 100],
  ["AZYLGO_SECRET_GATEWAY_TLS_CA", "gateway_tls_ca", 100],
  ["AZYLGO_SECRET_GATEWAY_TLS_KEY", "gateway_tls_key", 100],
  ["AZYLGO_SECRET_INPUT_UNWRAP_KEY", "input_unwrap_key", 100],
]);

async function main() {
  const directory = process.env.AZYLGO_SECRET_OUTPUT_DIRECTORY;
  if (directory !== "/runtime-secrets") throw new Error("OUTPUT_DIRECTORY_INVALID");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let written = 0;
  for (const [name, filename, minimumLength] of OUTPUTS) {
    const value = process.env[name];
    delete process.env[name];
    if (value === undefined) continue;
    if (value.trim().length < minimumLength) throw new Error("SECRET_INVALID:" + name);
    const path = join(directory, filename);
    try {
      await writeFile(path, value, { encoding: "utf8", flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const [existing, details] = await Promise.all([readFile(path), stat(path)]);
      const expected = Buffer.from(value, "utf8");
      if (!details.isFile() || (details.mode & 0o777) !== 0o600 || existing.length !== expected.length
        || !timingSafeEqual(existing, expected)) throw new Error("SECRET_RESTART_MISMATCH:" + name);
    }
    written += 1;
  }
  if (written < 1) throw new Error("NO_SECRETS_CONFIGURED");
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/health/ready") {
      response.writeHead(404, { "cache-control": "no-store" });
      response.end();
      return;
    }
    const body = Buffer.from('{"status":"ok","mode":"secret-bootstrap"}');
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-type": "application/json",
      "content-length": String(body.length),
    });
    response.end(body);
  });
  server.listen(18000, "0.0.0.0", () => {
    process.stdout.write(JSON.stringify({ event: "secret-bootstrap.ready", result: "ok", files: written }) + "\n");
  });
  process.on("SIGTERM", () => server.close());
  process.on("SIGINT", () => server.close());
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({
    event: "secret-bootstrap.failed",
    result: "failed",
    errorCode: String(error?.message || "BOOTSTRAP_FAILED").split(":")[0],
  }) + "\n");
  process.exit(2);
});

import { createServer } from "node:http";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { readFileSync } from "node:fs";
import { pipeline } from "node:stream";

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
]);

function fail(code) {
  process.stderr.write(JSON.stringify({ event: "proxy.start_failed", result: "failed", errorCode: code }) + "\n");
  process.exit(2);
}

function parseRoutes() {
  let value;
  try {
    value = JSON.parse(process.env.AZYLGO_PROXY_ROUTES_JSON || "");
  } catch {
    fail("ROUTES_INVALID");
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) fail("ROUTES_INVALID");
  const ports = new Set();
  return value.map((route, index) => {
    const keys = Object.keys(route || {}).sort().join(",");
    if (keys !== "allowedPaths,listenPort,name,startupRetrySeconds,targetHost,targetPort,targetProtocol,tlsCaPath,tlsServerName"
      || typeof route.name !== "string" || !/^[a-z][a-z0-9-]{1,40}$/.test(route.name)
      || !Number.isSafeInteger(route.listenPort) || route.listenPort < 1 || route.listenPort > 65535
      || ports.has(route.listenPort)
      || !["http", "https"].includes(route.targetProtocol)
      || typeof route.targetHost !== "string" || !/^(?:127\.0\.0\.1|10\.[0-9.]+|172\.(?:1[6-9]|2[0-9]|3[01])\.[0-9.]+|192\.168\.[0-9.]+)$/.test(route.targetHost)
      || !Number.isSafeInteger(route.targetPort) || route.targetPort < 1 || route.targetPort > 65535
      || !Number.isSafeInteger(route.startupRetrySeconds) || route.startupRetrySeconds < 0
      || route.startupRetrySeconds > 1800
      || !Array.isArray(route.allowedPaths) || route.allowedPaths.length < 1
      || route.allowedPaths.some((path) => typeof path !== "string" || !/^\/[A-Za-z0-9_/{}/.-]{1,160}$/.test(path))
      || (route.targetProtocol === "https"
        && (typeof route.tlsServerName !== "string" || route.tlsServerName !== "private-ai-origin.azylgo.pl"
          || typeof route.tlsCaPath !== "string" || route.tlsCaPath !== "/runtime-secrets/gateway_tls_ca"))
      || (route.targetProtocol === "http" && (route.tlsServerName !== "" || route.tlsCaPath !== ""))) {
      fail("ROUTE_INVALID:" + index);
    }
    ports.add(route.listenPort);
    return Object.freeze({
      ...route,
      allowedPaths: route.allowedPaths.map((path) => new RegExp("^" + path.split("{id}")
        .map((part) => part.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("[A-Za-z0-9_-]{20,120}") + "$")),
      ca: route.targetProtocol === "https" ? readFileSync(route.tlsCaPath) : undefined,
    });
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function targetDial(route) {
  return new Promise((resolve, reject) => {
    const options = {
      host: route.targetHost,
      port: route.targetPort,
      timeout: 2_000,
    };
    const socket = route.targetProtocol === "https"
      ? tlsConnect({ ...options, servername: route.tlsServerName, ca: route.ca, rejectUnauthorized: true })
      : netConnect(options);
    socket.once(route.targetProtocol === "https" ? "secureConnect" : "connect", () => {
      socket.destroy();
      resolve();
    });
    socket.once("timeout", () => socket.destroy(new Error("TARGET_DIAL_TIMEOUT")));
    socket.once("error", reject);
  });
}

async function waitForTarget(route, incoming) {
  const deadline = Date.now() + route.startupRetrySeconds * 1_000;
  for (;;) {
    if (incoming.destroyed) throw new Error("CLIENT_CLOSED");
    try {
      await targetDial(route);
      return;
    } catch {
      if (Date.now() >= deadline) throw new Error("TARGET_STARTUP_TIMEOUT");
      await delay(Math.min(1_000, Math.max(1, deadline - Date.now())));
    }
  }
}

function safeHeaders(headers) {
  return Object.fromEntries(Object.entries(headers).filter(([name, value]) => !HOP_BY_HOP.has(name.toLowerCase())
    && value !== undefined));
}

function sendJson(response, status, code) {
  const body = Buffer.from(JSON.stringify({ error: { code } }));
  response.writeHead(status, {
    "cache-control": "private, no-store, max-age=0",
    "content-type": "application/json",
    "content-length": String(body.length),
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

function contentFreeLog(route, status, startedAt) {
  process.stdout.write(JSON.stringify({
    event: "proxy.request",
    route: route.name,
    result: status >= 200 && status < 500 ? "completed" : "failed",
    status,
    durationMs: Date.now() - startedAt,
  }) + "\n");
}

function serve(route) {
  const server = createServer(async (incoming, outgoing) => {
    const startedAt = Date.now();
    let parsed;
    try {
      parsed = new URL(incoming.url || "/", "http://proxy.internal");
    } catch {
      sendJson(outgoing, 400, "INVALID_URL");
      return;
    }
    if (parsed.search || !route.allowedPaths.some((pattern) => pattern.test(parsed.pathname))) {
      sendJson(outgoing, 404, "NOT_FOUND");
      return;
    }
    if (incoming.method === "GET" && parsed.pathname === "/health/live") {
      const body = Buffer.from('{"status":"ok","mode":"content-free-proxy"}');
      outgoing.writeHead(200, {
        "cache-control": "no-store",
        "content-type": "application/json",
        "content-length": String(body.length),
      });
      outgoing.end(body);
      return;
    }
    try {
      await waitForTarget(route, incoming);
    } catch (error) {
      if (!incoming.destroyed && !outgoing.headersSent) sendJson(outgoing, 503, "UPSTREAM_STARTING");
      if (error?.message !== "CLIENT_CLOSED") contentFreeLog(route, 503, startedAt);
      return;
    }
    const implementation = route.targetProtocol === "https" ? httpsRequest : httpRequest;
    const upstream = implementation({
      protocol: route.targetProtocol + ":",
      hostname: route.targetHost,
      port: route.targetPort,
      method: incoming.method,
      path: parsed.pathname,
      headers: safeHeaders(incoming.headers),
      servername: route.tlsServerName || undefined,
      ca: route.ca,
      rejectUnauthorized: route.targetProtocol === "https",
      timeout: 1_805_000,
    }, (upstreamResponse) => {
      const status = upstreamResponse.statusCode || 502;
      outgoing.writeHead(status, safeHeaders(upstreamResponse.headers));
      pipeline(upstreamResponse, outgoing, () => contentFreeLog(route, status, startedAt));
    });
    upstream.once("timeout", () => upstream.destroy(new Error("UPSTREAM_TIMEOUT")));
    upstream.once("error", () => {
      if (!outgoing.headersSent) sendJson(outgoing, 503, "UPSTREAM_UNAVAILABLE");
      else outgoing.destroy();
      contentFreeLog(route, 503, startedAt);
    });
    pipeline(incoming, upstream, () => {});
  });
  server.requestTimeout = 1_830_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 100;
  server.listen(route.listenPort, "0.0.0.0", () => {
    process.stdout.write(JSON.stringify({ event: "proxy.started", route: route.name, result: "ok" }) + "\n");
  });
  return server;
}

const servers = parseRoutes().map(serve);
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  for (const server of servers) server.close();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

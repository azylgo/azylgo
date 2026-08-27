/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import {
  analyzeDocumentWithAi,
  decodeAnalysisFilename,
  MAX_ANALYSIS_FILE_BYTES,
  verifyDocumentAnalysisRequest,
} from "../lib/document-analysis";
import { AZYLGO_RELEASE } from "../lib/release";
import { reconcileStaleReleaseSmoke } from "../lib/release-smoke-reconciler";
import { handleReleaseSmokeEmail } from "./release-smoke-email";

type Env = CloudflareEnv & {
  AI?: Ai;
  DB?: D1Database;
  BUCKET?: R2Bucket;
  AZYLGO_BUILD_SHA?: string;
  AZYLGO_RELEASE_SMOKE_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
  BETTER_AUTH_SECRET?: string;
  INTAKE_R2_ACCOUNT_ID?: string;
  INTAKE_R2_JURISDICTION?: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
};

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const R2_ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const BUILD_SHA_PATTERN = /^[a-f0-9]{40}$/;
const CANONICAL_PUBLIC_HOST = "azylgo.pl";
const PUBLIC_ALIAS_HOSTS = new Set(["www.azylgo.pl", "app.azylgo.pl"]);

export function normalizeBuildSha(value: unknown) {
  const candidate = String(value || "").trim().toLowerCase();
  return BUILD_SHA_PATTERN.test(candidate) ? candidate : "unknown";
}

export function contentSecurityPolicy(
  intakeR2AccountId: unknown,
  intakeR2Jurisdiction: unknown = "eu",
) {
  const accountId = String(intakeR2AccountId || "").trim().toLowerCase();
  const jurisdiction = String(intakeR2Jurisdiction || "").trim().toLowerCase();
  const connectSources = ["'self'"];
  if (R2_ACCOUNT_ID_PATTERN.test(accountId) && (jurisdiction === "eu" || jurisdiction === "default")) {
    const regionalLabel = jurisdiction === "eu" ? ".eu" : "";
    connectSources.push(`https://${accountId}${regionalLabel}.r2.cloudflarestorage.com`);
  }
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

const PRIVATE_PATH_PREFIXES = [
  "/api/auth/",
  "/api/portal",
  "/konto",
  "/onboarding",
  "/navigator",
  "/sprawa",
] as const;

function withSecurityHeaders(request: Request, response: Response, env: Env): Response {
  const headers = new Headers(response.headers);
  const url = new URL(request.url);
  headers.set(
    "Permissions-Policy",
    "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  );
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");

  if (url.protocol === "https:") {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  if (PRIVATE_PATH_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) {
    headers.set("Cache-Control", "private, no-store, max-age=0");
  }

  if (headers.get("content-type")?.toLowerCase().includes("text/html")) {
    headers.set(
      "Content-Security-Policy",
      contentSecurityPolicy(env.INTAKE_R2_ACCOUNT_ID, env.INTAKE_R2_JURISDICTION),
    );
  }

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

function internalJson(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function canonicalPublicHostRedirect(url: URL): Response | null {
  if (!PUBLIC_ALIAS_HOSTS.has(url.hostname.toLowerCase())) return null;

  const location = new URL(url.href);
  location.protocol = "https:";
  location.hostname = CANONICAL_PUBLIC_HOST;
  location.port = "";

  return new Response(null, {
    status: 308,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      location: location.href,
      "referrer-policy": "no-referrer",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "x-content-type-options": "nosniff",
    },
  });
}

function healthResponse(request: Request, env: Env) {
  const ready = Boolean(
    env.DB
    && env.BUCKET
    && env.AUTH_EMAIL
    && env.BETTER_AUTH_SECRET
    && env.BETTER_AUTH_SECRET.length >= 32,
  );
  const buildSha = normalizeBuildSha(env.AZYLGO_BUILD_SHA);
  const body = request.method === "HEAD"
    ? null
    : JSON.stringify({
        status: ready ? "ok" : "degraded",
        service: "azylgo",
        release: AZYLGO_RELEASE,
        buildSha,
      });
  return new Response(body, {
    status: ready ? 200 : 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-azylgo-release": AZYLGO_RELEASE,
      "x-azylgo-build-sha": buildSha,
    },
  });
}

async function handleInternalDocumentAnalysis(request: Request, env: Env) {
  if (request.method !== "POST") return internalJson({ error: "Method not allowed." }, 405);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_ANALYSIS_FILE_BYTES) {
    return internalJson({ error: "Document too large." }, 413);
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(contentType)) {
    return internalJson({ error: "Unsupported document type." }, 415);
  }

  const filenameHeader = request.headers.get("x-azylgo-filename") ?? "";
  const timestamp = request.headers.get("x-azylgo-timestamp") ?? "";
  const nonce = request.headers.get("x-azylgo-nonce") ?? "";
  const signature = request.headers.get("x-azylgo-signature") ?? "";
  if (!timestamp || !nonce || !signature || !filenameHeader) return internalJson({ error: "Unauthorized." }, 401);
  const body = await request.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > MAX_ANALYSIS_FILE_BYTES) {
    return internalJson({ error: "Invalid document size." }, body.byteLength > MAX_ANALYSIS_FILE_BYTES ? 413 : 400);
  }

  const verified = await verifyDocumentAnalysisRequest({
    body,
    contentType,
    filenameHeader,
    timestamp,
    nonce,
    signature,
  });
  if (!verified) return internalJson({ error: "Unauthorized." }, 401);
  if (!env.AI) return internalJson({ error: "Document analysis unavailable." }, 503);

  try {
    const filename = decodeAnalysisFilename(filenameHeader) || "dokument";
    return internalJson(await analyzeDocumentWithAi(env.AI, { body, contentType, filename }), 200);
  } catch {
    return internalJson({ error: "Document analysis failed." }, 503);
  }
}

const worker = {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    await handleReleaseSmokeEmail(message, env);
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    if (!env.DB || !env.BUCKET) throw new Error("RELEASE_SMOKE_RECONCILE_UNAVAILABLE");
    await reconcileStaleReleaseSmoke({
      bindings: { db: env.DB, bucket: env.BUCKET },
      now: new Date(controller.scheduledTime),
      maxItems: 25,
    });
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const canonicalRedirect = canonicalPublicHostRedirect(url);
    if (canonicalRedirect) return canonicalRedirect;

    if (url.pathname === "/healthz" && (request.method === "GET" || request.method === "HEAD")) {
      return withSecurityHeaders(request, healthResponse(request, env), env);
    }

    if (url.pathname === "/favicon.ico" && request.method === "GET") {
      return withSecurityHeaders(request, await env.ASSETS.fetch(new Request(new URL("/favicon.svg", request.url))), env);
    }

    if (url.pathname === "/api/internal/document-analysis") {
      return withSecurityHeaders(request, await handleInternalDocumentAnalysis(request, env), env);
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      const response = await handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
      return withSecurityHeaders(request, response, env);
    }

    const response = await handler.fetch(request, env, ctx);
    return withSecurityHeaders(request, response, env);
  },
};

export default worker;

import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import {
  completeCaseDocumentAnalysis,
  failCaseDocumentAnalysis,
  getCaseDocumentAnalysisText,
  portalBucket,
  PortalActionError,
  startCaseDocumentAnalysis,
} from "../../../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../../../db/v118";
import {
  analyzeDocumentWithAi,
  encodeAnalysisFilename,
  MAX_ANALYSIS_FILE_BYTES,
  parseDocumentAnalysisResult,
  signDocumentAnalysisRequest,
  type DocumentAnalysisResult,
} from "../../../../../../lib/document-analysis";
import { getPortalUser } from "../../../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

type AnalysisRuntimeEnv = CloudflareEnv & {
  AI?: Ai;
  AZYLGO_ANALYSIS_PRIVATE_JWK?: string;
  AZYLGO_ANALYSIS_WORKER_URL?: string;
};

class AnalysisUnavailableError extends Error {}

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function validId(value: string) {
  return /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

function safeFilename(value: string) {
  const cleaned = value.normalize("NFKC").replace(/[\\/\u0000-\u001F\u007F]/g, "_").trim().slice(0, 150);
  return cleaned || "dokument";
}

function encodedFilename(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function runtimeEnv() {
  return env as AnalysisRuntimeEnv;
}

function privateJwk(value: string | undefined): JsonWebKey | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const candidate = parsed as Record<string, unknown>;
    if (candidate.kty !== "EC" || candidate.crv !== "P-256" || typeof candidate.d !== "string") return null;
    return candidate;
  } catch {
    return null;
  }
}

async function analyzeThroughOwnedWorker(
  body: ArrayBuffer,
  contentType: string,
  filename: string,
  analysisEnv: AnalysisRuntimeEnv,
): Promise<DocumentAnalysisResult> {
  const key = privateJwk(analysisEnv.AZYLGO_ANALYSIS_PRIVATE_JWK);
  const endpointValue = analysisEnv.AZYLGO_ANALYSIS_WORKER_URL;
  if (!key || !endpointValue) throw new AnalysisUnavailableError("Brak bezpiecznego kanału analizy.");

  let endpoint: URL;
  try {
    endpoint = new URL(endpointValue);
  } catch {
    throw new AnalysisUnavailableError("Nieprawidłowy adres usługi analizy.");
  }
  if (endpoint.protocol !== "https:" || endpoint.pathname !== "/api/internal/document-analysis") {
    throw new AnalysisUnavailableError("Nieprawidłowy adres usługi analizy.");
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const filenameHeader = encodeAnalysisFilename(filename);
  const signature = await signDocumentAnalysisRequest({ body, contentType, filenameHeader, timestamp, nonce }, key);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": contentType,
        "x-azylgo-filename": filenameHeader,
        "x-azylgo-timestamp": timestamp,
        "x-azylgo-nonce": nonce,
        "x-azylgo-signature": signature,
      },
      body,
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new AnalysisUnavailableError("Usługa analizy jest chwilowo niedostępna.");
  }
  if (!response.ok) {
    throw new AnalysisUnavailableError("Usługa analizy nie przyjęła dokumentu.");
  }
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 2 * 1024 * 1024) {
    throw new AnalysisUnavailableError("Odpowiedź usługi analizy jest zbyt duża.");
  }
  const parsed: unknown = await response.json();
  const result = parseDocumentAnalysisResult(parsed, filename);
  if (!result) throw new AnalysisUnavailableError("Usługa zwróciła nieprawidłowy wynik.");
  return result;
}

async function runAnalysis(body: ArrayBuffer, contentType: string, filename: string) {
  const analysisEnv = runtimeEnv();
  if (analysisEnv.AI) return analyzeDocumentWithAi(analysisEnv.AI, { body, contentType, filename });
  return analyzeThroughOwnedWorker(body, contentType, filename, analysisEnv);
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const requestLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(requestLength) && requestLength > 4_096) return jsonError("Żądanie jest zbyt duże.", 413);

  let documentId = "";
  try {
    await assertR1LegacyRouteAccess(user);
    const payload: unknown = await request.json();
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const candidate = (payload as Record<string, unknown>).documentId;
    documentId = typeof candidate === "string" ? candidate.slice(0, 64) : "";
    if (!validId(documentId)) return jsonError("Nieprawidłowy identyfikator dokumentu.");

    const document = await startCaseDocumentAnalysis(user, documentId);
    if (document.sizeBytes <= 0 || document.sizeBytes > MAX_ANALYSIS_FILE_BYTES) {
      throw new PortalActionError("Dokument ma nieprawidłowy rozmiar.", 413);
    }
    const object = await portalBucket().get(document.objectKey);
    if (!object) throw new PortalActionError("Plik nie istnieje w prywatnym magazynie.", 404);
    const body = await object.arrayBuffer();
    if (body.byteLength !== document.sizeBytes || body.byteLength > MAX_ANALYSIS_FILE_BYTES) {
      throw new PortalActionError("Nie udało się bezpiecznie odczytać dokumentu.", 409);
    }

    const result = await runAnalysis(body, document.contentType, document.originalFilename);
    const extractedObjectKey = `case-analysis/${document.profileId}/${document.caseId}/${document.id}/ocr.md`;
    await portalBucket().put(extractedObjectKey, result.extractedText, {
      httpMetadata: { contentType: "text/markdown; charset=utf-8" },
      customMetadata: { caseId: document.caseId, profileId: document.profileId, documentId: document.id },
    });
    return NextResponse.json(await completeCaseDocumentAnalysis(user, document.id, {
      provider: result.provider,
      extractedObjectKey,
      extractedText: result.extractedText,
      analysis: result.analysis,
    }));
  } catch (error) {
    if (documentId && validId(documentId)) {
      try {
        const unavailable = error instanceof AnalysisUnavailableError;
        await failCaseDocumentAnalysis(
          user,
          documentId,
          unavailable ? "unavailable" : "failed",
          unavailable ? "Analiza jest chwilowo niedostępna. Spróbuj ponownie później." : "Analiza nie powiodła się. Spróbuj ponownie lub sprawdź dokument ręcznie.",
        );
      } catch {
        // The original safe error is returned even if status persistence is unavailable.
      }
    }
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof AnalysisUnavailableError) return jsonError("Analiza jest chwilowo niedostępna. Spróbuj ponownie później.", 503);
    console.error(JSON.stringify({ message: "portal.case.document.analysis_failed" }));
    return jsonError("Nie udało się przeanalizować dokumentu. Sprawdź plik i spróbuj ponownie.", 503);
  }
}

export async function GET(request: Request) {
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  const documentId = new URL(request.url).searchParams.get("documentId")?.slice(0, 64) ?? "";
  if (!validId(documentId)) return jsonError("Nieprawidłowy identyfikator dokumentu.");
  try {
    await assertR1LegacyRouteAccess(user);
    const { document, objectKey } = await getCaseDocumentAnalysisText(user, documentId);
    const object = await portalBucket().get(objectKey);
    if (!object) return jsonError("Rozpoznany tekst nie istnieje w prywatnym magazynie.", 404);
    const filename = `${safeFilename(document.originalFilename)}-rozpoznany-tekst.md`;
    return new Response(object.body, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="rozpoznany-tekst.md"; filename*=UTF-8''${encodedFilename(filename)}`,
        "cache-control": "private, no-store, max-age=0",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    return jsonError("Nie udało się pobrać rozpoznanego tekstu.", 503);
  }
}

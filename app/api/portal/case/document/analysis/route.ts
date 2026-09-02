import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import {
  failCaseDocumentAnalysis,
  getCaseDocumentAnalysisText,
  getPortalCase,
  portalBucket,
  PortalActionError,
  startCaseDocumentAnalysis,
} from "../../../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../../../db/v118";
import { MAX_ANALYSIS_FILE_BYTES } from "../../../../../../lib/document-analysis";
import {
  PRIVATE_AI_PDF_UNSUPPORTED,
  PRIVATE_AI_IMAGE_TOO_LARGE,
  PRIVATE_AI_IMAGE_UNSUPPORTED,
  MAX_PRIVATE_AI_IMAGE_BYTES,
  isPrivateAiSupportedImage,
  normalizePrivateAiContentType,
  privateAiFailureReason,
} from "../../../../../../lib/private-ai-document-analysis";
import { getPortalUser } from "../../../../../../lib/portal-auth";
import {
  ensurePrivateAiDocumentAnalysisWorkflow,
  healTerminalPrivateAiWorkflowAdmission,
  type PrivateAiWorkflowBinding,
} from "../../../../../../lib/private-ai-workflow-dispatch";

export const dynamic = "force-dynamic";

type AnalysisRuntimeEnv = CloudflareEnv & {
  PRIVATE_AI_DOCUMENT_ANALYSIS?: PrivateAiWorkflowBinding;
};

const MAX_REQUEST_BYTES = 4_096;

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

async function boundedJson(request: Request) {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    throw new PortalActionError("Żądanie jest zbyt duże.", 413);
  }
  if (!request.body) throw new PortalActionError("Nieprawidłowe dane.", 400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new PortalActionError("Żądanie jest zbyt duże.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  try {
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new PortalActionError("Nieprawidłowe dane.", 400);
    }
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof PortalActionError) throw error;
    throw new PortalActionError("Nieprawidłowe dane.", 400);
  } finally {
    bytes.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
}

function safeFilename(value: string) {
  const cleaned = value.normalize("NFKC").replace(/[\\/\u0000-\u001F\u007F]/g, "_").trim().slice(0, 150);
  return cleaned || "dokument";
}

function encodedFilename(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function closePendingAnalysis(
  user: NonNullable<Awaited<ReturnType<typeof getPortalUser>>>,
  documentId: string,
  provider: string,
  code: string,
) {
  await failCaseDocumentAnalysis(user, documentId, "unavailable", privateAiFailureReason(code), provider);
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }

  let documentId = "";
  let provider = "";
  let attemptStarted = false;
  try {
    await assertR1LegacyRouteAccess(user);
    const payload = await boundedJson(request);
    if (Object.keys(payload).length !== 1 || !Object.hasOwn(payload, "documentId")) {
      return jsonError("Nieprawidłowe dane.");
    }
    if (!validId(payload.documentId)) return jsonError("Nieprawidłowy identyfikator dokumentu.");
    documentId = payload.documentId;

    const { document, admission } = await startCaseDocumentAnalysis(user, documentId);
    const token = admission.token;
    provider = admission.provider;
    attemptStarted = admission.state === "started";
    if (document.sizeBytes <= 0 || document.sizeBytes > MAX_ANALYSIS_FILE_BYTES) {
      throw new PortalActionError("Dokument ma nieprawidłowy rozmiar.", 413);
    }
    if (normalizePrivateAiContentType(document.contentType) === "application/pdf") {
      await closePendingAnalysis(user, documentId, provider, PRIVATE_AI_PDF_UNSUPPORTED);
      return response({
        error: "Analiza PDF nie jest jeszcze obsługiwana. Dokument pozostał zapisany i wymaga sprawdzenia ręcznego.",
        code: PRIVATE_AI_PDF_UNSUPPORTED,
        state: await getPortalCase(user, document.caseId),
      }, 415);
    }
    if (!isPrivateAiSupportedImage(document.contentType)) {
      await closePendingAnalysis(user, documentId, provider, PRIVATE_AI_IMAGE_UNSUPPORTED);
      return response({
        error: "Ten format obrazu nie jest obsługiwany. Dokument pozostał zapisany i wymaga sprawdzenia ręcznego.",
        code: PRIVATE_AI_IMAGE_UNSUPPORTED,
        state: await getPortalCase(user, document.caseId),
      }, 415);
    }
    if (document.sizeBytes > MAX_PRIVATE_AI_IMAGE_BYTES) {
      await closePendingAnalysis(user, documentId, provider, PRIVATE_AI_IMAGE_TOO_LARGE);
      return response({
        error: "To zdjęcie jest zbyt duże do bezpiecznej analizy. Dokument pozostał zapisany; zmniejsz plik poniżej 4 MB albo sprawdź go ręcznie.",
        code: PRIVATE_AI_IMAGE_TOO_LARGE,
        state: await getPortalCase(user, document.caseId),
      }, 413);
    }

    const workflow = (env as AnalysisRuntimeEnv).PRIVATE_AI_DOCUMENT_ANALYSIS;
    if (!workflow) {
      if (attemptStarted) await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_WORKFLOW_BINDING_MISSING");
      return response({
        error: "Analiza jest chwilowo niedostępna. Dokument pozostał bezpiecznie zapisany.",
        state: await getPortalCase(user, document.caseId),
      }, 503);
    }
    const dispatch = await ensurePrivateAiDocumentAnalysisWorkflow(workflow, { kind: "case", documentId, token });
    if (await healTerminalPrivateAiWorkflowAdmission(
      dispatch,
      (code) => closePendingAnalysis(user, documentId, provider, code),
    )) {
      return response({
        error: "Poprzednia analiza zakończyła się bez publikacji. Spróbuj ponownie.",
        state: await getPortalCase(user, document.caseId),
      }, 503);
    }
    if (dispatch.state === "unavailable") {
      if (attemptStarted) await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_WORKFLOW_CREATE_FAILED");
      return response({
        error: "Nie udało się rozpocząć analizy. Dokument pozostał bezpiecznie zapisany.",
        state: await getPortalCase(user, document.caseId),
      }, 503);
    }
    return response({
      operationId: token,
      code: admission.state === "existing" ? "PRIVATE_AI_ANALYSIS_IN_PROGRESS" : undefined,
      state: await getPortalCase(user, document.caseId),
    }, 202);
  } catch (error) {
    if (attemptStarted && documentId && provider) {
      try {
        await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_REQUEST_FAILED");
      } catch {
        // The original safe response remains authoritative.
      }
    }
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "portal.case.document.analysis_failed" }));
    return jsonError("Nie udało się rozpocząć analizy. Dokument pozostał bezpiecznie zapisany.", 503);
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

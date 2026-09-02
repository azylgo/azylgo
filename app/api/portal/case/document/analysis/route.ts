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
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const requestLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(requestLength) && requestLength > 4_096) return jsonError("Żądanie jest zbyt duże.", 413);

  let documentId = "";
  let provider = "";
  let attemptStarted = false;
  try {
    await assertR1LegacyRouteAccess(user);
    const payload: unknown = await request.json();
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const candidate = (payload as Record<string, unknown>).documentId;
    documentId = typeof candidate === "string" ? candidate.slice(0, 64) : "";
    if (!validId(documentId)) return jsonError("Nieprawidłowy identyfikator dokumentu.");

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
      await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_IMAGE_UNSUPPORTED");
      return response({
        error: "Ten format obrazu nie jest obsługiwany. Dokument pozostał zapisany i wymaga sprawdzenia ręcznego.",
        code: "PRIVATE_AI_IMAGE_UNSUPPORTED",
        state: await getPortalCase(user, document.caseId),
      }, 415);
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

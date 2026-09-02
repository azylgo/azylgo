import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import {
  failV118DocumentAnalysis,
  getV118WorkspaceState,
  startV118DocumentAnalysis,
} from "../../../../../../db/v118";
import { PortalActionError } from "../../../../../../db/portal";
import { getV118DocumentSubject } from "../../../../../../db/v118-subjects";
import { MAX_ANALYSIS_FILE_BYTES } from "../../../../../../lib/document-analysis";
import {
  PRIVATE_AI_PDF_UNSUPPORTED,
  isPrivateAiSupportedImage,
  normalizePrivateAiContentType,
  privateAiFailureReason,
} from "../../../../../../lib/private-ai-document-analysis";
import { getPortalUser } from "../../../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../../../lib/v118-feature";
import {
  ensurePrivateAiDocumentAnalysisWorkflow,
  healTerminalPrivateAiWorkflowAdmission,
  type PrivateAiWorkflowBinding,
} from "../../../../../../lib/private-ai-workflow-dispatch";

export const dynamic = "force-dynamic";

type AnalysisEnv = CloudflareEnv & {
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

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

async function closePendingAnalysis(
  user: NonNullable<Awaited<ReturnType<typeof getPortalUser>>>,
  documentId: string,
  provider: string,
  code: string,
) {
  await failV118DocumentAnalysis(user, documentId, true, privateAiFailureReason(code), provider);
}

export async function POST(request: Request) {
  if (!isV118Enabled()) return jsonError("Funkcja nie jest jeszcze włączona.", 404);
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 4096) return jsonError("Żądanie jest zbyt duże.", 413);

  let documentId = "";
  let provider = "";
  let attemptStarted = false;
  try {
    const payload: unknown = await request.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const candidate = (payload as Record<string, unknown>).documentId;
    if (!validId(candidate)) return jsonError("Nieprawidłowy dokument.");
    documentId = candidate;
    await getV118DocumentSubject(user, documentId);
    const { document, admission } = await startV118DocumentAnalysis(user, documentId);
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
        state: await getV118WorkspaceState(user),
      }, 415);
    }
    if (!isPrivateAiSupportedImage(document.contentType)) {
      await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_IMAGE_UNSUPPORTED");
      return response({
        error: "Ten format obrazu nie jest obsługiwany. Dokument pozostał zapisany i wymaga sprawdzenia ręcznego.",
        code: "PRIVATE_AI_IMAGE_UNSUPPORTED",
        state: await getV118WorkspaceState(user),
      }, 415);
    }

    const workflow = (env as AnalysisEnv).PRIVATE_AI_DOCUMENT_ANALYSIS;
    if (!workflow) {
      if (attemptStarted) await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_WORKFLOW_BINDING_MISSING");
      return response({
        error: "Analiza jest chwilowo niedostępna. Dokument pozostał bezpiecznie zapisany.",
        state: await getV118WorkspaceState(user),
      }, 503);
    }
    const dispatch = await ensurePrivateAiDocumentAnalysisWorkflow(workflow, { kind: "v118", documentId, token });
    if (await healTerminalPrivateAiWorkflowAdmission(
      dispatch,
      (code) => closePendingAnalysis(user, documentId, provider, code),
    )) {
      return response({
        error: "Poprzednia analiza zakończyła się bez publikacji. Spróbuj ponownie.",
        state: await getV118WorkspaceState(user),
      }, 503);
    }
    if (dispatch.state === "unavailable") {
      if (attemptStarted) await closePendingAnalysis(user, documentId, provider, "PRIVATE_AI_WORKFLOW_CREATE_FAILED");
      return response({
        error: "Nie udało się rozpocząć analizy. Dokument pozostał bezpiecznie zapisany.",
        state: await getV118WorkspaceState(user),
      }, 503);
    }
    return response({
      operationId: token,
      code: admission.state === "existing" ? "PRIVATE_AI_ANALYSIS_IN_PROGRESS" : undefined,
      state: await getV118WorkspaceState(user),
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
    console.error(JSON.stringify({ message: "v118.document_analysis_failed" }));
    return jsonError("Nie udało się rozpocząć analizy. Plik pozostał bezpiecznie zapisany.", 503);
  }
}

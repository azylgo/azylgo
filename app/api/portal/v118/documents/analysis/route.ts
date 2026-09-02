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
  PRIVATE_AI_IMAGE_TOO_LARGE,
  PRIVATE_AI_IMAGE_UNSUPPORTED,
  MAX_PRIVATE_AI_IMAGE_BYTES,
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

function sameOrigin(request: Request) {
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
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }

  let documentId = "";
  let provider = "";
  let attemptStarted = false;
  try {
    const payload = await boundedJson(request);
    if (Object.keys(payload).length !== 1 || !Object.hasOwn(payload, "documentId")) {
      return jsonError("Nieprawidłowe dane.");
    }
    const candidate = payload.documentId;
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
      await closePendingAnalysis(user, documentId, provider, PRIVATE_AI_IMAGE_UNSUPPORTED);
      return response({
        error: "Ten format obrazu nie jest obsługiwany. Dokument pozostał zapisany i wymaga sprawdzenia ręcznego.",
        code: PRIVATE_AI_IMAGE_UNSUPPORTED,
        state: await getV118WorkspaceState(user),
      }, 415);
    }
    if (document.sizeBytes > MAX_PRIVATE_AI_IMAGE_BYTES) {
      await closePendingAnalysis(user, documentId, provider, PRIVATE_AI_IMAGE_TOO_LARGE);
      return response({
        error: "To zdjęcie jest zbyt duże do bezpiecznej analizy. Plik pozostał zapisany; zmniejsz go poniżej 4 MB albo sprawdź ręcznie.",
        code: PRIVATE_AI_IMAGE_TOO_LARGE,
        state: await getV118WorkspaceState(user),
      }, 413);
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
